/**
 * KNA Finance Hub — Group 4: Firestore Security Rules Emulator Test Suite
 *
 * Yêu cầu môi trường chạy:
 *   - Java 17+ (cho Firebase Firestore Emulator)
 *   - firebase-tools & @firebase/rules-unit-testing (devDependency trên máy CI / Staging)
 *
 * Lệnh chạy:
 *   firebase emulators:exec --only firestore "node tests/firestore-rules/reconciliationRules.test.mjs"
 *
 * Lưu ý: KHÔNG chạy trực tiếp trên Production Firebase. Chỉ chạy với Emulator cục bộ hoặc Staging CI.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

let initializeTestEnvironment;
let assertFails;
let assertSucceeds;

try {
  const mod = await import('@firebase/rules-unit-testing');
  initializeTestEnvironment = mod.initializeTestEnvironment;
  assertFails = mod.assertFails;
  assertSucceeds = mod.assertSucceeds;
} catch {
  console.error(
    '[SKIP] Thiếu @firebase/rules-unit-testing. Cài đặt trên máy có Java/Firebase CLI bằng:\n' +
      '  npm install -D @firebase/rules-unit-testing\n' +
      'Sau đó chạy: firebase emulators:exec --only firestore "node tests/firestore-rules/reconciliationRules.test.mjs"',
  );
  process.exit(2);
}

import { doc, getDoc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const rules = fs.readFileSync(rulesPath, 'utf8');

const testEnv = await initializeTestEnvironment({
  projectId: 'kna-finance-hub-emulator-test',
  firestore: {
    rules,
    host: '127.0.0.1',
    port: 8080,
  },
});

try {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'workspace_members', 'uid-root-admin'), {
      uid: 'uid-root-admin',
      email: 'baophamgia.work@gmail.com',
      displayName: 'Phạm Gia Bảo',
      roleId: 'ROOT_ADMIN',
      roles: ['ROOT_ADMIN'],
      status: 'ACTIVE',
      allEntitiesAllowed: true,
    });
    await setDoc(doc(db, 'workspace_members', 'uid-lead-p04'), {
      uid: 'uid-lead-p04',
      email: 'tung.nguyen@kna.vn',
      displayName: 'Nguyễn Thanh Tùng',
      roleId: 'PROJECT_MEMBER',
      roles: ['PROJECT_MEMBER'],
      status: 'ACTIVE',
      allEntitiesAllowed: false,
    });
    await setDoc(doc(db, 'workspace_members', 'uid-assignee-p04'), {
      uid: 'uid-assignee-p04',
      email: 'nam.le@kna.vn',
      displayName: 'Lê Hoàng Nam',
      roleId: 'PROJECT_MEMBER',
      roles: ['PROJECT_MEMBER'],
      status: 'ACTIVE',
      allEntitiesAllowed: false,
    });
    await setDoc(doc(db, 'workspace_members', 'uid-locked'), {
      uid: 'uid-locked',
      email: 'locked@k-capital.vn',
      displayName: 'Locked User',
      roleId: 'FINANCE_MANAGER',
      roles: ['FINANCE_MANAGER'],
      status: 'SUSPENDED',
      allEntitiesAllowed: true,
    });
    await setDoc(doc(db, 'workspace_members', 'uid-legacy-removed'), {
      uid: 'uid-legacy-removed',
      email: 'anhanknguyen05@gmail.com',
      displayName: 'Removed Legacy Admin',
      roleId: 'ROOT_ADMIN',
      roles: ['ROOT_ADMIN'],
      status: 'ACTIVE',
      allEntitiesAllowed: true,
    });
    await setDoc(doc(db, 'project_memberships', 'pm-lead-004'), {
      id: 'pm-lead-004',
      projectId: 'proj-004',
      uid: 'uid-lead-p04',
      role: 'PROJECT_LEAD',
      active: true,
      canViewContractTotal: false,
      canViewInstallmentAmounts: false,
    });
    await setDoc(doc(db, 'project_memberships', 'pm-assignee-004'), {
      id: 'pm-assignee-004',
      projectId: 'proj-004',
      uid: 'uid-assignee-p04',
      role: 'PROJECT_ASSIGNEE',
      active: true,
      canViewContractTotal: false,
      canViewInstallmentAmounts: false,
    });
    await setDoc(doc(db, 'receipt_allocations', 'ra-008'), {
      id: 'ra-008',
      entityId: 'kna-legal',
      contractCode: 'HD-2026-004',
      installmentCode: 'DOT-99',
      allocatedAmount: 45_000_000,
    });
    await setDoc(doc(db, 'collection_forecast_changes', 'cfc-001'), {
      id: 'cfc-001',
      projectId: 'proj-004',
      changedByUid: 'uid-lead-p04',
      reason: 'Điều chỉnh ngày dự kiến thu',
    });
  });

  const adminDb = testEnv.authenticatedContext('uid-root-admin', {
    email: 'baophamgia.work@gmail.com',
    email_verified: true,
  }).firestore();
  const leadDb = testEnv.authenticatedContext('uid-lead-p04', {
    email: 'tung.nguyen@kna.vn',
    email_verified: true,
  }).firestore();
  const assigneeDb = testEnv.authenticatedContext('uid-assignee-p04', {
    email: 'nam.le@kna.vn',
    email_verified: true,
  }).firestore();
  const lockedDb = testEnv.authenticatedContext('uid-locked', {
    email: 'locked@k-capital.vn',
    email_verified: true,
  }).firestore();
  const legacyDb = testEnv.authenticatedContext('uid-legacy-removed', {
    email: 'anhanknguyen05@gmail.com',
    email_verified: true,
  }).firestore();
  const uninvitedDb = testEnv.authenticatedContext('uid-stranger', {
    email: 'stranger@external.com',
    email_verified: true,
  }).firestore();

  // 1. P04-only Lead & Assignee CANNOT read receipt_allocations or reconciliation_overrides
  await assertFails(getDoc(doc(leadDb, 'receipt_allocations', 'ra-008')));
  await assertFails(getDoc(doc(assigneeDb, 'receipt_allocations', 'ra-008')));
  await assertFails(getDoc(doc(lockedDb, 'receipt_allocations', 'ra-008')));
  await assertFails(getDoc(doc(legacyDb, 'receipt_allocations', 'ra-008')));
  await assertFails(getDoc(doc(uninvitedDb, 'receipt_allocations', 'ra-008')));

  // 2. Assignee CANNOT read collection_forecast_changes
  await assertFails(getDoc(doc(assigneeDb, 'collection_forecast_changes', 'cfc-001')));

  // 3. Only Root Admin can create/update reconciliation_overrides (and delete is ALWAYS denied)
  const validOverride = {
    id: 'rov-ra-008',
    sourceKind: 'receipt_allocation',
    sourceRecordId: 'ra-008',
    statementCode: 'SK-TCB-1206-09',
    entityId: 'kna-legal',
    contractId: 'ct-004',
    contractCode: 'HD-2026-004',
    originalInstallmentCode: 'DOT-99',
    targetInstallmentCode: 'DOT-1',
    reconciledAmount: 45_000_000,
    allocations: [{ targetInstallmentCode: 'DOT-1', amount: 45_000_000 }],
    sourceReceiptAmount: 45_000_000,
    sourceSyncVersion: 1,
    reason: 'Đối chiếu ủy nhiệm chi TCB xác nhận thanh toán đợt 1.',
    status: 'active',
    reconciledByUid: 'uid-root-admin',
    reconciledByEmail: 'baophamgia.work@gmail.com',
    reconciledByName: 'Phạm Gia Bảo',
    reconciledAt: '2026-12-11T10:00:00Z',
  };

  await assertFails(setDoc(doc(leadDb, 'reconciliation_overrides', 'rov-ra-008'), {
    ...validOverride,
    reconciledByUid: 'uid-lead-p04',
    reconciledByEmail: 'tung.nguyen@kna.vn',
  }));
  await assertFails(setDoc(doc(legacyDb, 'reconciliation_overrides', 'rov-ra-008'), {
    ...validOverride,
    reconciledByUid: 'uid-legacy-removed',
    reconciledByEmail: 'anhanknguyen05@gmail.com',
  }));
  await assertSucceeds(setDoc(doc(adminDb, 'reconciliation_overrides', 'rov-ra-008'), validOverride));
  await assertFails(deleteDoc(doc(adminDb, 'reconciliation_overrides', 'rov-ra-008')));

  // 4. Revert update allowed by Root Admin only
  await assertSucceeds(
    updateDoc(doc(adminDb, 'reconciliation_overrides', 'rov-ra-008'), {
      status: 'reverted',
      revertedAt: '2026-12-11T11:00:00Z',
      revertedByUid: 'uid-root-admin',
      revertedByEmail: 'baophamgia.work@gmail.com',
      revertReason: 'Kế toán đã cập nhật mã đợt đúng trên Google Sheets.',
    }),
  );

  assert.ok(true);
  console.log('ALL Firestore Security Rules Emulator tests PASSED.');
} finally {
  await testEnv.cleanup();
}
