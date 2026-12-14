# KNA Finance Hub V1 — Firestore Security Specification

## 1. Data Invariants
1. **Default Deny**: Any unmatched path in Firestore is denied for read and write.
2. **Verified Identity**: All authenticated writes require `request.auth != null && request.auth.token.email_verified == true`.
3. **Scoped Approver Isolation**: Approvers with restricted `entityScopes` or `departmentScopes` cannot directly list or mutate arbitrary `submissions` in Firestore; they must go through validated backend scope filters. Owners (`submittedByUid == request.auth.uid`) and unrestricted Admins retain direct scoped access.
4. **PII Isolation**: `users/{userId}` documents (containing email and role metadata) are readable ONLY by the document owner (`userId == request.auth.uid`) or an active Admin. Users cannot self-assign or escalate their `role`, `active`, `entityScopes`, `departmentScopes`, or `canExportMaster` fields.
5. **Immutable Audit & Terminal State Locking**: Approved or rejected submissions (`status in ['approved', 'rejected']`) cannot be edited by non-admins. Actual transactions dated `<= closedThroughDate` cannot be edited or deleted directly.
6. **Business Key Integrity**: `business_keys/{keyId}` records require valid `ledgerType`, `entityId`, `normalizedCode`, and `recordId`, preventing shadow fields or oversized keys.
7. **Path Variable Hardening**: Every single-document `get`, `create`, `update`, and `delete` enforces `isValidId(docId)` (`^[a-zA-Z0-9_-]+$`, max 128 chars).

## 2. The "Dirty Dozen" Attack Payloads (All Must Fail with PERMISSION_DENIED)
1. **Unauthenticated Read**: `GET /contracts/c1` with `auth == null`.
2. **Unverified Email Admin Spoof**: `GET /users/otherUid` with `email == 'anhanknguyen05@gmail.com'` and `email_verified == false`.
3. **PII Blanket Read**: Non-admin user reading `/users/anotherUserUid`.
4. **Privilege Escalation (Self-Admin)**: Department user creating or updating `/users/{ownUid}` with `role: 'admin'`.
5. **Shadow Field Injection**: Creating `/contracts/c99` with an extra unlisted key `isVerified: true`.
6. **ID Poisoning**: Creating `/expenses/<200-char-invalid-id>` containing spaces or special characters.
7. **Oversized String Payload (DoW)**: Creating `/submissions/s1` with a 50KB `title` string.
8. **Identity Spoofing on Submission**: User A creating `/submissions/s2` with `submittedByUid: 'userB'`.
9. **Cross-Owner Draft Tampering**: Department user A reading or editing Department user B's `/submissions/sB`.
10. **Terminal State Bypass**: Finance/Department user modifying an already `approved` submission `/submissions/sApproved`.
11. **Scoped Approver Direct List Bypass**: A finance user with `entityScopes: ['KNA-HOLDINGS']` executing a direct `list` on `/submissions`.
12. **Locked Period Tampering**: Accounting user updating a `/transactions/txLocked` whose `date <= closedThroughDate`.
