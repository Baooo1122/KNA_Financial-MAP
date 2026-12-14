import {
  buildBusinessKeyDocId,
  canUserPerformAction,
  detectDuplicateBusinessKey,
  filterSubmissionsForUser,
  isValidCalendarDate,
  normalizeCodeValue,
  parseAndValidateCalendarDate,
} from './engine.ts';
import type {
  BusinessKeyRecord,
  ContractRecord,
  ExpenseRecord,
  LedgerCategory,
  SubmissionLine,
  SubmissionRecord,
  TransactionRecord,
  UserProfile,
} from './types.ts';

export class LedgerServiceError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface LedgerStoreState {
  contracts: ContractRecord[];
  expenses: ExpenseRecord[];
  transactions: TransactionRecord[];
  submissions: SubmissionRecord[];
  businessKeys: BusinessKeyRecord[];
  users: UserProfile[];
  /** Internal sequence for simulating optimistic concurrency retries in tests/memory. */
  txEpoch: number;
}

const MAX_PAYLOAD_BYTES = 64 * 1024; // 64KB limit for draft line/record edits

/**
 * Bộ xử lý giao dịch sổ cái & hàng chờ hồ sơ chuẩn KNA:
 * - Dùng chung cho In-Memory Demo Store, Express API backend (`/api/ledger/:category/:id`,
 *   `/api/submissions/:id/lines/:lineIndex`) và bộ kiểm thử tự động Vitest.
 * - Đảm bảo atomic business_keys lock, kiểm tra dữ liệu cũ, đổi mã giải phóng khóa cũ,
 *   lọc phạm vi nghiêm ngặt, và kiểm tra phiên bản đồng thời (`expectedVersion`).
 */
export function upsertLedgerRecordTransactional(params: {
  state: LedgerStoreState;
  actor: UserProfile | null;
  category: LedgerCategory;
  recordId: string;
  payload: Partial<ContractRecord> | Partial<ExpenseRecord>;
  expectedVersion?: number;
  maxRetries?: number;
}): {
  state: LedgerStoreState;
  record: ContractRecord | ExpenseRecord;
} {
  const { actor, category, recordId, payload, expectedVersion, maxRetries = 2 } = params;

  if (!actor || !actor.active) {
    throw new LedgerServiceError(401, 'UNAUTHENTICATED', 'Tài khoản chưa xác thực hoặc đang bị tạm khóa.');
  }

  const serializedSize = new TextEncoder().encode(JSON.stringify(payload)).length;
  if (serializedSize > MAX_PAYLOAD_BYTES) {
    throw new LedgerServiceError(413, 'PAYLOAD_TOO_LARGE', 'Dữ liệu gửi lên vượt quá giới hạn cho phép (64 KB).');
  }

  const entityId = String(payload.entityId ?? '').trim();
  const rawCode = String(payload.code ?? '').trim();
  if (!entityId || !rawCode) {
    throw new LedgerServiceError(400, 'INVALID_INPUT', 'Thiếu Pháp nhân hoặc Mã nghiệp vụ.');
  }

  const requiredAction =
    category === 'contract'
      ? expectedVersion
        ? 'edit_contract'
        : 'create_contract'
      : expectedVersion
        ? 'edit_expense'
        : 'create_expense';

  if (!canUserPerformAction(actor, requiredAction, entityId)) {
    throw new LedgerServiceError(
      403,
      'FORBIDDEN_SCOPE',
      `Tài khoản không có quyền thao tác sổ ${category === 'contract' ? 'hợp đồng' : 'khoản chi'} cho pháp nhân ${entityId}.`,
    );
  }

  let attempt = 0;
  let state = params.state;

  while (attempt <= maxRetries) {
    attempt += 1;
    const startEpoch = state.txEpoch;
    const nowISO = new Date().toISOString();

    if (category === 'contract') {
      const contractPayload = payload as Partial<ContractRecord>;
      const existing = state.contracts.find((c) => c.id === recordId);

      if (existing && expectedVersion !== undefined && existing.version !== expectedVersion) {
        throw new LedgerServiceError(
          409,
          'VERSION_CONFLICT',
          'Hợp đồng đã được người khác cập nhật trước đó. Vui lòng tải lại dữ liệu mới nhất.',
        );
      }

      // Kiểm tra hợp lệ toàn bộ ngày trong lịch đợt thu (chặn ngày 31/02...)
      const installments = contractPayload.installments ?? existing?.installments ?? [];
      if (installments.length === 0) {
        throw new LedgerServiceError(400, 'EMPTY_SCHEDULE', 'Hợp đồng cần ít nhất 1 đợt thu.');
      }
      const validatedInstallments = installments.map((inst) => {
        const trimmedDate = (inst.dueDate || '').trim();
        let normalizedDueDate = '';
        if (trimmedDate) {
          const parsed = parseAndValidateCalendarDate(trimmedDate);
          if (!parsed) {
            throw new LedgerServiceError(
              400,
              'INVALID_DATE',
              `Ngày dự kiến thu "${trimmedDate}" ở đợt ${inst.code} không hợp lệ theo lịch thực.`,
            );
          }
          normalizedDueDate = parsed;
        }
        return {
          ...inst,
          code: inst.code.trim(),
          label: inst.label.trim(),
          dueDate: normalizedDueDate,
          expectedAmount: Number(inst.expectedAmount),
        };
      });

      const dupCheck = detectDuplicateBusinessKey({
        ledgerType: 'contract',
        entityId,
        rawCode,
        currentRecordId: existing?.id,
        existingKeys: state.businessKeys,
        existingRecords: state.contracts,
      });
      if (dupCheck.isDuplicate) {
        throw new LedgerServiceError(409, 'DUPLICATE_BUSINESS_KEY', dupCheck.message || 'Trùng mã hợp đồng.');
      }

      const nextRecord: ContractRecord = {
        id: recordId,
        knaRowId: contractPayload.knaRowId ?? existing?.knaRowId,
        code: rawCode,
        entityId,
        department: contractPayload.department ?? existing?.department ?? 'Kinh doanh',
        counterparty: (contractPayload.counterparty ?? existing?.counterparty ?? '').trim(),
        title: (contractPayload.title ?? existing?.title ?? '').trim(),
        totalValue: Number(contractPayload.totalValue ?? existing?.totalValue ?? 0),
        installments: validatedInstallments,
        version: (existing?.version ?? 0) + 1,
        updatedAt: nowISO,
      };

      if (!nextRecord.counterparty || nextRecord.totalValue < 0) {
        throw new LedgerServiceError(400, 'INVALID_CONTRACT', 'Thiếu tên đối tác hoặc giá trị hợp đồng không hợp lệ.');
      }

      // Giải phóng khóa cũ nếu đổi mã hoặc pháp nhân, đồng thời chiếm khóa mới trong cùng giao dịch
      let nextKeys = [...state.businessKeys];
      if (existing) {
        const oldKeyId = buildBusinessKeyDocId('contract', existing.entityId, existing.code);
        nextKeys = nextKeys.filter((k) => k.id !== oldKeyId && k.recordId !== existing.id);
      }
      const newKeyId = buildBusinessKeyDocId('contract', nextRecord.entityId, nextRecord.code);
      if (nextKeys.some((k) => k.id === newKeyId && k.recordId !== nextRecord.id)) {
        if (attempt <= maxRetries) continue;
        throw new LedgerServiceError(409, 'DUPLICATE_BUSINESS_KEY', 'Tranh chấp khóa mã hợp đồng khi ghi đồng thời.');
      }
      nextKeys.push({
        id: newKeyId,
        ledgerType: 'contract',
        entityId: nextRecord.entityId,
        normalizedCode: normalizeCodeValue(nextRecord.code),
        recordId: nextRecord.id,
        updatedAt: nowISO,
      });

      const nextContracts = existing
        ? state.contracts.map((c) => (c.id === recordId ? nextRecord : c))
        : [...state.contracts, nextRecord];

      if (state.txEpoch !== startEpoch) {
        continue;
      }

      state = {
        ...state,
        contracts: nextContracts,
        businessKeys: nextKeys,
        txEpoch: state.txEpoch + 1,
      };
      return { state, record: nextRecord };
    }

    // ==================== EXPENSE ====================
    const expPayload = payload as Partial<ExpenseRecord>;
    const existing = state.expenses.find((e) => e.id === recordId);

    if (existing && expectedVersion !== undefined && existing.version !== expectedVersion) {
      throw new LedgerServiceError(
        409,
        'VERSION_CONFLICT',
        'Khoản chi đã được người khác cập nhật trước đó. Vui lòng tải lại.',
      );
    }

    const rawDue = (expPayload.dueDate ?? existing?.dueDate ?? '').trim();
    let normalizedDueDate = '';
    if (rawDue) {
      const parsed = parseAndValidateCalendarDate(rawDue);
      if (!parsed) {
        throw new LedgerServiceError(
          400,
          'INVALID_DATE',
          `Ngày dự chi "${rawDue}" không hợp lệ theo lịch thực.`,
        );
      }
      normalizedDueDate = parsed;
    }

    const dupCheck = detectDuplicateBusinessKey({
      ledgerType: 'expense',
      entityId,
      rawCode,
      currentRecordId: existing?.id,
      existingKeys: state.businessKeys,
      existingRecords: state.expenses,
    });
    if (dupCheck.isDuplicate) {
      throw new LedgerServiceError(409, 'DUPLICATE_BUSINESS_KEY', dupCheck.message || 'Trùng mã khoản chi.');
    }

    const nextExpense: ExpenseRecord = {
      id: recordId,
      knaRowId: expPayload.knaRowId ?? existing?.knaRowId,
      code: rawCode,
      entityId,
      sourceRole:
        expPayload.sourceRole ??
        existing?.sourceRole ??
        (actor.role === 'admin' ? 'finance' : actor.role),
      department: expPayload.department ?? existing?.department ?? 'Vận hành',
      vendor: (expPayload.vendor ?? existing?.vendor ?? '').trim(),
      category: (expPayload.category ?? existing?.category ?? 'Chi phí vận hành').trim(),
      description: (expPayload.description ?? existing?.description ?? '').trim(),
      dueDate: normalizedDueDate,
      plannedAmount: Number(expPayload.plannedAmount ?? existing?.plannedAmount ?? 0),
      actualPaidAmount: Number(expPayload.actualPaidAmount ?? existing?.actualPaidAmount ?? 0),
      status: expPayload.status ?? existing?.status ?? 'pending',
      version: (existing?.version ?? 0) + 1,
      updatedAt: nowISO,
    };

    if (!nextExpense.vendor || nextExpense.plannedAmount < 0) {
      throw new LedgerServiceError(400, 'INVALID_EXPENSE', 'Thiếu nhà cung cấp hoặc số tiền dự chi không hợp lệ.');
    }

    let nextKeys = [...state.businessKeys];
    if (existing) {
      const oldKeyId = buildBusinessKeyDocId('expense', existing.entityId, existing.code);
      nextKeys = nextKeys.filter((k) => k.id !== oldKeyId && k.recordId !== existing.id);
    }
    const newKeyId = buildBusinessKeyDocId('expense', nextExpense.entityId, nextExpense.code);
    if (nextKeys.some((k) => k.id === newKeyId && k.recordId !== nextExpense.id)) {
      if (attempt <= maxRetries) continue;
      throw new LedgerServiceError(409, 'DUPLICATE_BUSINESS_KEY', 'Tranh chấp khóa mã khoản chi khi ghi đồng thời.');
    }
    nextKeys.push({
      id: newKeyId,
      ledgerType: 'expense',
      entityId: nextExpense.entityId,
      normalizedCode: normalizeCodeValue(nextExpense.code),
      recordId: nextExpense.id,
      updatedAt: nowISO,
    });

    const nextExpenses = existing
      ? state.expenses.map((e) => (e.id === recordId ? nextExpense : e))
      : [...state.expenses, nextExpense];

    state = {
      ...state,
      expenses: nextExpenses,
      businessKeys: nextKeys,
      txEpoch: state.txEpoch + 1,
    };
    return { state, record: nextExpense };
  }

  throw new LedgerServiceError(409, 'CONCURRENCY_RETRY_EXHAUSTED', 'Xung đột ghi đồng thời. Vui lòng thử lại.');
}

/**
 * Sửa một dòng trong hồ sơ chờ duyệt với kiểm tra phạm vi, phiên bản gốc và giới hạn payload (chuẩn 11/12/2026).
 */
export function updateSubmissionLineTransactional(params: {
  state: LedgerStoreState;
  actor: UserProfile | null;
  submissionId: string;
  lineIndex: number;
  expectedVersion: number;
  patch: Partial<SubmissionLine>;
}): {
  state: LedgerStoreState;
  submission: SubmissionRecord;
} {
  const { state, actor, submissionId, lineIndex, expectedVersion, patch } = params;

  if (!actor || !actor.active) {
    throw new LedgerServiceError(401, 'UNAUTHENTICATED', 'Tài khoản chưa xác thực hoặc đang bị tạm khóa.');
  }

  const payloadBytes = new TextEncoder().encode(JSON.stringify(patch)).length;
  if (payloadBytes > MAX_PAYLOAD_BYTES) {
    throw new LedgerServiceError(413, 'PAYLOAD_TOO_LARGE', 'Dữ liệu dòng sửa vượt quá kích thước cho phép.');
  }

  const target = state.submissions.find((s) => s.id === submissionId);
  if (!target) {
    throw new LedgerServiceError(404, 'NOT_FOUND', 'Không tìm thấy hồ sơ yêu cầu.');
  }

  // Kiểm tra quyền nhìn thấy hồ sơ (chặn người duyệt bị giới hạn phạm vi sửa hồ sơ trộn phạm vi/thiếu dòng)
  const visible = filterSubmissionsForUser([target], actor);
  if (visible.length === 0) {
    throw new LedgerServiceError(
      403,
      'FORBIDDEN_SCOPE',
      'Hồ sơ nằm ngoài phạm vi pháp nhân/phòng ban được phân quyền hoặc là hồ sơ trộn phạm vi.',
    );
  }

  if (target.status === 'approved' || target.status === 'rejected') {
    throw new LedgerServiceError(
      409,
      'SUBMISSION_FINALIZED',
      'Hồ sơ đã được duyệt hoặc từ chối, không thể chỉnh sửa dòng nháp.',
    );
  }

  if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= target.lines.length) {
    throw new LedgerServiceError(400, 'INVALID_LINE_INDEX', 'Chỉ số dòng hồ sơ không hợp lệ.');
  }

  // Kiểm tra phiên bản gốc (optimistic locking chống ghi đè bản sửa đồng thời của người khác)
  if (target.version !== expectedVersion) {
    throw new LedgerServiceError(
      409,
      'STALE_VERSION',
      `Phiên bản hồ sơ đã cũ (hiện tại v${target.version}, bản bạn mở v${expectedVersion}). Dữ liệu vừa được người khác sửa; vui lòng tải lại trước khi lưu.`,
    );
  }

  const currentLine = target.lines[lineIndex];
  const nextEntityId = (patch.entityId ?? currentLine.entityId).trim();
  const nextDept = (patch.department ?? currentLine.department).trim();

  // Chặn chỉnh sửa đưa dòng ra ngoài phạm vi của người gọi
  if (actor.role !== 'admin') {
    if (actor.entityScopes.length > 0 && !actor.entityScopes.includes(nextEntityId)) {
      throw new LedgerServiceError(
        403,
        'OUT_OF_ENTITY_SCOPE',
        `Không thể đổi pháp nhân sang "${nextEntityId}" ngoài phạm vi được cấp.`,
      );
    }
    if (actor.departmentScopes.length > 0 && !actor.departmentScopes.includes(nextDept)) {
      throw new LedgerServiceError(
        403,
        'OUT_OF_DEPARTMENT_SCOPE',
        `Không thể đổi phòng ban sang "${nextDept}" ngoài phạm vi được cấp.`,
      );
    }
  }

  const nextDue = (patch.dueDate ?? currentLine.dueDate ?? '').trim();
  let normalizedDate = '';
  if (nextDue) {
    const parsed = parseAndValidateCalendarDate(nextDue);
    if (!parsed) {
      throw new LedgerServiceError(
        400,
        'INVALID_DATE',
        `Ngày "${nextDue}" không hợp lệ theo lịch thực.`,
      );
    }
    normalizedDate = parsed;
  }

  const nextAmount = Number(patch.amount ?? currentLine.amount);
  if (!Number.isFinite(nextAmount) || nextAmount <= 0) {
    throw new LedgerServiceError(400, 'INVALID_AMOUNT', 'Số tiền dòng hồ sơ phải lớn hơn 0.');
  }

  const updatedLine: SubmissionLine = {
    ...currentLine,
    ...patch,
    entityId: nextEntityId,
    department: nextDept,
    code: (patch.code ?? currentLine.code).trim(),
    counterpartyOrVendor: (patch.counterpartyOrVendor ?? currentLine.counterpartyOrVendor).trim(),
    description: (patch.description ?? currentLine.description).trim(),
    amount: nextAmount,
    dueDate: normalizedDate,
  };

  if (!updatedLine.code) {
    throw new LedgerServiceError(400, 'MISSING_CODE', 'Mã nghiệp vụ trên dòng hồ sơ không được để trống.');
  }

  const updatedSubmission: SubmissionRecord = {
    ...target,
    lines: target.lines.map((l, idx) => (idx === lineIndex ? updatedLine : l)),
    version: target.version + 1,
    updatedAt: new Date().toISOString(),
  };

  const nextState: LedgerStoreState = {
    ...state,
    submissions: state.submissions.map((s) => (s.id === submissionId ? updatedSubmission : s)),
    txEpoch: state.txEpoch + 1,
  };

  return { state: nextState, submission: updatedSubmission };
}

/**
 * Duyệt hồ sơ nhiều dòng: ghi sổ nguyên tử qua `upsertLedgerRecordTransactional`
 * để áp dụng chung cơ chế chống trùng mã `business_keys` (tránh tạo trực tiếp rồi duyệt hồ sơ trùng mã).
 */
export function approveSubmissionTransactional(params: {
  state: LedgerStoreState;
  actor: UserProfile | null;
  submissionId: string;
  reviewNote?: string;
}): {
  state: LedgerStoreState;
  submission: SubmissionRecord;
} {
  const { actor, submissionId, reviewNote } = params;
  if (!actor || !actor.active || !canUserPerformAction(actor, 'approve_submission')) {
    throw new LedgerServiceError(403, 'FORBIDDEN', 'Chỉ Tài chính hoặc Quản trị viên mới có quyền duyệt hồ sơ.');
  }

  const target = params.state.submissions.find((s) => s.id === submissionId);
  if (!target) {
    throw new LedgerServiceError(404, 'NOT_FOUND', 'Không tìm thấy hồ sơ.');
  }
  if (target.status !== 'pending') {
    throw new LedgerServiceError(409, 'INVALID_STATE', 'Chỉ có thể duyệt hồ sơ đang chờ duyệt.');
  }

  const visible = filterSubmissionsForUser([target], actor);
  if (visible.length === 0) {
    throw new LedgerServiceError(403, 'FORBIDDEN_SCOPE', 'Hồ sơ nằm ngoài phạm vi phê duyệt của tài khoản.');
  }

  let workingState = params.state;

  // Áp dụng từng dòng trong giao dịch giả lập toàn phần (nếu 1 dòng trùng mã => rollback toàn bộ)
  for (let i = 0; i < target.lines.length; i += 1) {
    const line = target.lines[i];
    if (line.lineType === 'contract_new') {
      const id = `hd-sub-${target.id}-${i + 1}`.replace(/[^a-zA-Z0-9_-]/g, '-');
      const res = upsertLedgerRecordTransactional({
        state: workingState,
        actor,
        category: 'contract',
        recordId: id,
        payload: {
          id,
          knaRowId: line.knaRowId,
          code: line.code,
          entityId: line.entityId,
          department: line.department,
          counterparty: line.counterpartyOrVendor,
          title: line.description,
          totalValue: line.amount,
          installments: [
            {
              code: line.installmentCode || 'DOT-1',
              label: 'Đợt 1 — Theo hồ sơ phê duyệt',
              dueDate: line.dueDate && isValidCalendarDate(line.dueDate) ? line.dueDate : '',
              expectedAmount: line.amount,
            },
          ],
        },
      });
      workingState = res.state;
    } else if (line.lineType === 'expense_new') {
      const id = `cp-sub-${target.id}-${i + 1}`.replace(/[^a-zA-Z0-9_-]/g, '-');
      const res = upsertLedgerRecordTransactional({
        state: workingState,
        actor,
        category: 'expense',
        recordId: id,
        payload: {
          id,
          knaRowId: line.knaRowId,
          code: line.code,
          entityId: line.entityId,
          sourceRole: target.submitterRole === 'admin' ? 'finance' : target.submitterRole,
          department: line.department,
          vendor: line.counterpartyOrVendor,
          category: line.category || 'Chi phí đề xuất',
          description: line.description,
          dueDate: line.dueDate,
          plannedAmount: line.amount,
          actualPaidAmount: 0,
          status: 'approved',
        },
      });
      workingState = res.state;
    } else if (line.lineType === 'contract_due_date') {
      const contract = workingState.contracts.find(
        (c) =>
          (line.targetContractId && c.id === line.targetContractId) ||
          (c.entityId === line.entityId &&
            normalizeCodeValue(c.code) === normalizeCodeValue(line.code)),
      );
      if (!contract) {
        throw new LedgerServiceError(
          404,
          'CONTRACT_NOT_FOUND',
          `Không tìm thấy hợp đồng "${line.code}" (${line.entityId}) để cập nhật ngày dự kiến thu.`,
        );
      }
      const parsedDate = parseAndValidateCalendarDate(line.dueDate);
      if (!parsedDate) {
        throw new LedgerServiceError(400, 'INVALID_DATE', `Ngày dự kiến thu "${line.dueDate}" không hợp lệ.`);
      }
      const nextInstallments = contract.installments.map((inst) => {
        if (
          !line.installmentCode ||
          normalizeCodeValue(inst.code) === normalizeCodeValue(line.installmentCode)
        ) {
          return {
            ...inst,
            dueDate: parsedDate,
            pendingDueDate: undefined,
            pendingNote: undefined,
          };
        }
        return inst;
      });
      const res = upsertLedgerRecordTransactional({
        state: workingState,
        actor,
        category: 'contract',
        recordId: contract.id,
        expectedVersion: contract.version,
        payload: {
          ...contract,
          installments: nextInstallments,
        },
      });
      workingState = res.state;
    }
  }

  const approvedSub: SubmissionRecord = {
    ...target,
    status: 'approved',
    reviewNote: reviewNote?.trim() || 'Đã phê duyệt và ghi sổ hợp nhất.',
    reviewedByUid: actor.uid,
    version: target.version + 1,
    updatedAt: new Date().toISOString(),
  };

  workingState = {
    ...workingState,
    submissions: workingState.submissions.map((s) => (s.id === submissionId ? approvedSub : s)),
    txEpoch: workingState.txEpoch + 1,
  };

  return { state: workingState, submission: approvedSub };
}
