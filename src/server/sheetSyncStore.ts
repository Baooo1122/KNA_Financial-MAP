// ============================================================================
// KNA FINANCE HUB V3.1.1 — DURABLE ATOMIC IDEMPOTENCY & SLOT RESERVATION STORE
// Tách biệt hoàn toàn:
// - ID nghiệp vụ website (`businessId` / `idempotencyKey`, ổn định qua mọi lần retry)
// - ID cố định Google Sheets (`sheetFixedRowId` như Q-000001..Q-000750)
// - Metadata kỹ thuật (email người nhập, thời điểm, số lần thử, payloadHash) lưu tại
//   kho bền vững (Firestore / File-backed atomic ledger), KHÔNG ghi vào cột K/L/M của Sheet.
//
// Chống trùng bền vững qua:
// 1. Server restart (đọc từ kho bền vững, không dựa duy nhất vào RAM Map/Set)
// 2. Hai người gửi đồng thời (hàng đợi nguyên tử cấp phát 2 dòng trống khác nhau)
// 3. Mất mạng sau khi Google Sheets đã ghi nhưng server chưa nhận phản hồi
//    (giữ `writeDispatched = true` + `reservedRowNumber` + `reservedFixedId` để retry
//    đọc đối chiếu đúng dòng đã giữ chỗ trước khi quyết định).
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import type { SheetWriteStatus } from '../domain/types.ts';

export interface DurableSyncLedgerRecord {
  idempotencyKey: string;
  businessId: string;
  targetFile: 'KNA_Quy_chi_chung' | 'KNA_Dau_tu';
  targetTab: string;
  actorEmail: string;
  payloadHash: string;
  status: SheetWriteStatus | 'in_progress';
  attempts: number;
  spreadsheetId?: string;
  reservedRowNumber?: number;
  reservedFixedId?: string; // VD: Q-000001..Q-000750
  writeDispatched: boolean; // True ngay trước khi gọi HTTP mutation sang Google Sheets
  updatedRange?: string;
  readbackVerified: boolean;
  retryLocked: boolean;
  sandboxMode: boolean;
  controlStatus?: string; // Cột R trên Nhật ký quỹ
  checkStatus?: string; // Cột J trên Nhật ký quỹ
  code?: string;
  message: string;
  createdAt: string;
  updatedAt: string;
  syncedAt?: string;
}

export interface SlotReservationEntry {
  slotKey: string; // `${spreadsheetId}__${targetTab}__${rowNumber}`
  spreadsheetId: string;
  targetTab: string;
  rowNumber: number;
  fixedId: string;
  idempotencyKey: string;
  businessId: string;
  actorEmail: string;
  status: 'reserved' | 'committed' | 'needs_reconciliation';
  reservedAt: string;
  updatedAt: string;
}

interface PersistedLedgerSnapshot {
  version: number;
  records: Record<string, DurableSyncLedgerRecord>;
  reservations: Record<string, SlotReservationEntry>;
}

export type AcquireLeaseResult =
  | { kind: 'acquired'; record: DurableSyncLedgerRecord }
  | { kind: 'already_synced'; record: DurableSyncLedgerRecord }
  | { kind: 'in_progress'; record: DurableSyncLedgerRecord }
  | { kind: 'retry_locked'; record: DurableSyncLedgerRecord };

export interface DurableSheetSyncStore {
  acquireWriteLease(params: {
    idempotencyKey: string;
    businessId: string;
    targetFile: 'KNA_Quy_chi_chung' | 'KNA_Dau_tu';
    targetTab: string;
    actorEmail: string;
    payloadHash: string;
    sandboxMode: boolean;
    nowISO: string;
  }): Promise<AcquireLeaseResult>;

  reserveCommonFundSlot(params: {
    idempotencyKey: string;
    businessId: string;
    actorEmail: string;
    spreadsheetId: string;
    targetTab: string;
    candidateRows: Array<{ rowNumber: number; fixedId: string }>;
    nowISO: string;
  }): Promise<{ ok: true; rowNumber: number; fixedId: string; reused: boolean } | { ok: false; code: string; message: string }>;

  markWriteDispatched(params: {
    idempotencyKey: string;
    spreadsheetId?: string;
    reservedRowNumber?: number;
    reservedFixedId?: string;
    nowISO: string;
  }): Promise<void>;

  commitWriteOutcome(params: {
    idempotencyKey: string;
    status: SheetWriteStatus;
    updatedRange?: string;
    reservedRowNumber?: number;
    reservedFixedId?: string;
    readbackVerified: boolean;
    retryLocked?: boolean;
    sandboxMode?: boolean;
    controlStatus?: string;
    checkStatus?: string;
    code?: string;
    message: string;
    releaseUnwrittenReservation?: boolean;
    nowISO: string;
  }): Promise<DurableSyncLedgerRecord | null>;

  getRecord(idempotencyKey: string): DurableSyncLedgerRecord | null;
  listRecords(): DurableSyncLedgerRecord[];
  listReservations(): SlotReservationEntry[];
  clearInMemoryCacheOnly(): void;
  resetAll(): void;
}

function buildSlotKey(spreadsheetId: string, targetTab: string, rowNumber: number): string {
  return `${spreadsheetId}__${targetTab.trim().toLowerCase()}__${rowNumber}`;
}

/**
 * Kho trạng thái giao dịch nguyên tử bền vững:
 * - Tuần tự hóa mọi thao tác biến đổi bằng mutex chain (chống race condition khi 2 yêu cầu đến cùng lúc).
 * - Ghi nguyên tử ra tệp bền vững (temp file + rename) khi có `persistenceFilePath`, giúp sống sót qua server restart.
 * - Hỗ trợ chế độ memory-only có chia sẻ snapshot cho unit/integration test.
 */
export class AtomicSheetSyncStore implements DurableSheetSyncStore {
  private readonly persistenceFilePath: string | null;
  private snapshot: PersistedLedgerSnapshot;
  private mutexTail: Promise<void> = Promise.resolve();

  constructor(options?: { persistenceFilePath?: string | null }) {
    this.persistenceFilePath = options?.persistenceFilePath ?? null;
    this.snapshot = this.loadFromDisk();
  }

  private loadFromDisk(): PersistedLedgerSnapshot {
    if (!this.persistenceFilePath) {
      return { version: 1, records: {}, reservations: {} };
    }
    try {
      if (fs.existsSync(this.persistenceFilePath)) {
        const raw = fs.readFileSync(this.persistenceFilePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedLedgerSnapshot>;
        return {
          version: 1,
          records: parsed.records && typeof parsed.records === 'object' ? { ...parsed.records } : {},
          reservations:
            parsed.reservations && typeof parsed.reservations === 'object'
              ? { ...parsed.reservations }
              : {},
        };
      }
    } catch {
      // Nếu file bị hỏng/trống, khởi tạo rỗng an toàn
    }
    return { version: 1, records: {}, reservations: {} };
  }

  private flushToDisk(): void {
    if (!this.persistenceFilePath) return;
    try {
      const dir = path.dirname(this.persistenceFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tmpPath = `${this.persistenceFilePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(this.snapshot, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.persistenceFilePath);
    } catch {
      // Không làm sập tiến trình nếu môi trường chỉ đọc
    }
  }

  private runAtomic<T>(fn: () => T): Promise<T> {
    const run = this.mutexTail.then(() => fn());
    this.mutexTail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async acquireWriteLease(params: {
    idempotencyKey: string;
    businessId: string;
    targetFile: 'KNA_Quy_chi_chung' | 'KNA_Dau_tu';
    targetTab: string;
    actorEmail: string;
    payloadHash: string;
    sandboxMode: boolean;
    nowISO: string;
  }): Promise<AcquireLeaseResult> {
    return this.runAtomic(() => {
      // Đồng bộ lại từ đĩa nếu cache đã bị xóa sau restart
      if (this.persistenceFilePath) {
        this.snapshot = this.loadFromDisk();
      }
      const existing = this.snapshot.records[params.idempotencyKey];

      if (existing) {
        if (existing.status === 'synced') {
          return { kind: 'already_synced', record: { ...existing } };
        }
        if (existing.status === 'needs_reconciliation' || existing.retryLocked) {
          return { kind: 'retry_locked', record: { ...existing } };
        }
        if (existing.status === 'in_progress') {
          return { kind: 'in_progress', record: { ...existing } };
        }
        const updated: DurableSyncLedgerRecord = {
          ...existing,
          status: 'in_progress',
          attempts: existing.attempts + 1,
          updatedAt: params.nowISO,
        };
        this.snapshot.records[params.idempotencyKey] = updated;
        this.flushToDisk();
        return { kind: 'acquired', record: { ...updated } };
      }

      const fresh: DurableSyncLedgerRecord = {
        idempotencyKey: params.idempotencyKey,
        businessId: params.businessId,
        targetFile: params.targetFile,
        targetTab: params.targetTab,
        actorEmail: params.actorEmail,
        payloadHash: params.payloadHash,
        status: 'in_progress',
        attempts: 1,
        writeDispatched: false,
        readbackVerified: false,
        retryLocked: false,
        sandboxMode: params.sandboxMode,
        message: 'Đang giữ chỗ và đồng bộ Google Sheets...',
        createdAt: params.nowISO,
        updatedAt: params.nowISO,
      };
      this.snapshot.records[params.idempotencyKey] = fresh;
      this.flushToDisk();
      return { kind: 'acquired', record: { ...fresh } };
    });
  }

  async reserveCommonFundSlot(params: {
    idempotencyKey: string;
    businessId: string;
    actorEmail: string;
    spreadsheetId: string;
    targetTab: string;
    candidateRows: Array<{ rowNumber: number; fixedId: string }>;
    nowISO: string;
  }): Promise<
    | { ok: true; rowNumber: number; fixedId: string; reused: boolean }
    | { ok: false; code: string; message: string }
  > {
    return this.runAtomic(() => {
      if (this.persistenceFilePath) {
        this.snapshot = this.loadFromDisk();
      }
      const rec = this.snapshot.records[params.idempotencyKey];
      // Nếu giao dịch này đã từng giữ chỗ trước đó (ví dụ retry sau mất mạng) -> tái sử dụng đúng dòng cũ!
      if (
        rec &&
        typeof rec.reservedRowNumber === 'number' &&
        rec.reservedFixedId &&
        rec.spreadsheetId === params.spreadsheetId
      ) {
        return {
          ok: true,
          rowNumber: rec.reservedRowNumber,
          fixedId: rec.reservedFixedId,
          reused: true,
        };
      }

      for (const cand of params.candidateRows) {
        const slotKey = buildSlotKey(params.spreadsheetId, params.targetTab, cand.rowNumber);
        const existingSlot = this.snapshot.reservations[slotKey];
        if (!existingSlot || existingSlot.idempotencyKey === params.idempotencyKey) {
          this.snapshot.reservations[slotKey] = {
            slotKey,
            spreadsheetId: params.spreadsheetId,
            targetTab: params.targetTab,
            rowNumber: cand.rowNumber,
            fixedId: cand.fixedId,
            idempotencyKey: params.idempotencyKey,
            businessId: params.businessId,
            actorEmail: params.actorEmail,
            status: 'reserved',
            reservedAt: params.nowISO,
            updatedAt: params.nowISO,
          };
          if (rec) {
            rec.spreadsheetId = params.spreadsheetId;
            rec.reservedRowNumber = cand.rowNumber;
            rec.reservedFixedId = cand.fixedId;
            rec.updatedAt = params.nowISO;
          }
          this.flushToDisk();
          return {
            ok: true,
            rowNumber: cand.rowNumber,
            fixedId: cand.fixedId,
            reused: false,
          };
        }
      }

      return {
        ok: false,
        code: 'SHEET_CAPACITY_FULL',
        message:
          'Đã hết 750 dòng ID chuẩn bị sẵn (Q-000001..Q-000750) hoặc toàn bộ dòng trống đang được giữ chỗ. Vui lòng báo Admin mở rộng cấu trúc sổ — hệ thống không ghi ra ngoài vùng công thức.',
      };
    });
  }

  async markWriteDispatched(params: {
    idempotencyKey: string;
    spreadsheetId?: string;
    reservedRowNumber?: number;
    reservedFixedId?: string;
    nowISO: string;
  }): Promise<void> {
    await this.runAtomic(() => {
      if (this.persistenceFilePath) {
        this.snapshot = this.loadFromDisk();
      }
      const rec = this.snapshot.records[params.idempotencyKey];
      if (!rec) return;
      rec.writeDispatched = true;
      if (params.spreadsheetId) rec.spreadsheetId = params.spreadsheetId;
      if (typeof params.reservedRowNumber === 'number') rec.reservedRowNumber = params.reservedRowNumber;
      if (params.reservedFixedId) rec.reservedFixedId = params.reservedFixedId;
      rec.updatedAt = params.nowISO;
      this.flushToDisk();
    });
  }

  async commitWriteOutcome(params: {
    idempotencyKey: string;
    status: SheetWriteStatus;
    updatedRange?: string;
    reservedRowNumber?: number;
    reservedFixedId?: string;
    readbackVerified: boolean;
    retryLocked?: boolean;
    sandboxMode?: boolean;
    controlStatus?: string;
    checkStatus?: string;
    code?: string;
    message: string;
    releaseUnwrittenReservation?: boolean;
    nowISO: string;
  }): Promise<DurableSyncLedgerRecord | null> {
    return this.runAtomic(() => {
      if (this.persistenceFilePath) {
        this.snapshot = this.loadFromDisk();
      }
      const rec = this.snapshot.records[params.idempotencyKey];
      if (!rec) return null;

      rec.status = params.status;
      if (params.updatedRange !== undefined) rec.updatedRange = params.updatedRange;
      if (typeof params.reservedRowNumber === 'number') rec.reservedRowNumber = params.reservedRowNumber;
      if (params.reservedFixedId !== undefined) rec.reservedFixedId = params.reservedFixedId;
      rec.readbackVerified = params.readbackVerified;
      rec.retryLocked = Boolean(params.retryLocked || params.status === 'needs_reconciliation');
      if (typeof params.sandboxMode === 'boolean') rec.sandboxMode = params.sandboxMode;
      if (params.controlStatus !== undefined) rec.controlStatus = params.controlStatus;
      if (params.checkStatus !== undefined) rec.checkStatus = params.checkStatus;
      rec.code = params.code;
      rec.message = params.message;
      rec.updatedAt = params.nowISO;
      if (params.status === 'synced') {
        rec.syncedAt = params.nowISO;
      }

      if (rec.spreadsheetId && typeof rec.reservedRowNumber === 'number') {
        const slotKey = buildSlotKey(rec.spreadsheetId, rec.targetTab, rec.reservedRowNumber);
        const slot = this.snapshot.reservations[slotKey];
        if (slot && slot.idempotencyKey === rec.idempotencyKey) {
          if (params.releaseUnwrittenReservation && !rec.writeDispatched) {
            delete this.snapshot.reservations[slotKey];
            rec.reservedRowNumber = undefined;
            rec.reservedFixedId = undefined;
          } else if (params.status === 'synced') {
            slot.status = 'committed';
            slot.updatedAt = params.nowISO;
          } else if (params.status === 'needs_reconciliation') {
            slot.status = 'needs_reconciliation';
            slot.updatedAt = params.nowISO;
          }
        }
      }

      this.flushToDisk();
      return { ...rec };
    });
  }

  getRecord(idempotencyKey: string): DurableSyncLedgerRecord | null {
    if (this.persistenceFilePath) {
      this.snapshot = this.loadFromDisk();
    }
    const found = this.snapshot.records[idempotencyKey];
    return found ? { ...found } : null;
  }

  listRecords(): DurableSyncLedgerRecord[] {
    if (this.persistenceFilePath) {
      this.snapshot = this.loadFromDisk();
    }
    return Object.values(this.snapshot.records).map((r) => ({ ...r }));
  }

  listReservations(): SlotReservationEntry[] {
    if (this.persistenceFilePath) {
      this.snapshot = this.loadFromDisk();
    }
    return Object.values(this.snapshot.reservations).map((r) => ({ ...r }));
  }

  /**
   * Mô phỏng server restart: xóa sạch trạng thái RAM nhưng GIỮ NGUYÊN tệp bền vững trên đĩa.
   */
  clearInMemoryCacheOnly(): void {
    this.snapshot = { version: 1, records: {}, reservations: {} };
    if (this.persistenceFilePath) {
      this.snapshot = this.loadFromDisk();
    }
  }

  resetAll(): void {
    this.snapshot = { version: 1, records: {}, reservations: {} };
    if (this.persistenceFilePath) {
      try {
        if (fs.existsSync(this.persistenceFilePath)) {
          fs.unlinkSync(this.persistenceFilePath);
        }
      } catch {
        // ignore in read-only or edge runtimes
      }
    }
  }
}

function isEdgeWorkerRuntime(): boolean {
  if (typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers') {
    return true;
  }
  if (typeof process === 'undefined' || typeof process.cwd !== 'function') {
    return true;
  }
  if (process.env.CLOUDFLARE_WORKER === 'true' || process.env.CF_PAGES === '1') {
    return true;
  }
  return false;
}

export function createDefaultPersistentSyncStore(): AtomicSheetSyncStore {
  const isTestEnv = Boolean(
    typeof process !== 'undefined' && (process.env.VITEST || process.env.NODE_ENV === 'test'),
  );
  if (isTestEnv || isEdgeWorkerRuntime()) {
    return new AtomicSheetSyncStore({ persistenceFilePath: null });
  }
  try {
    const ledgerPath = path.resolve(process.cwd(), '.kna-runtime', 'sheet-sync-ledger.json');
    return new AtomicSheetSyncStore({ persistenceFilePath: ledgerPath });
  } catch {
    return new AtomicSheetSyncStore({ persistenceFilePath: null });
  }
}
