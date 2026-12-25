# KNA Finance Hub V2.2 — Firestore Security Specification

## 1. Data Invariants
1. **Default Deny**: Any unmatched path in Firestore is denied for read and write.
2. **Verified Identity**: All authenticated reads/writes require `request.auth != null && request.auth.token.email_verified == true`.
3. **Single Designated Root Admin (Owner)**: Only `baophamgia.work@gmail.com` holds permanent Root Admin privileges. No legacy developer/bootstrap email retains any default, backup, or fallback admin privileges.
4. **UID-Primary Membership & Immediate Revocation**: Active workspace membership is keyed by Firebase UID (`workspace_members/{uid}`) and cross-checked with `allowed_emails`. Setting status to `SUSPENDED`, `REVOKED`, or `EXPIRED` immediately blocks all Firestore operations.
5. **PII & Notification Isolation**: `users/{userId}`, `workspace_members/{memberUid}`, and `notifications/{notificationId}` are readable ONLY by the owning UID or authorized Admin/Owner. `allow list` on `notifications` strictly enforces `resource.data.recipientUid == request.auth.uid`.
6. **No Self-Privilege Escalation & No Self-Approval**: Users may NEVER modify their own `roles`, `status`, `entityScopes`, `explicitAllows`, or `canExportData`. On `approval_requests/{requestId}`, the requester (`resource.data.requesterUid == request.auth.uid`) is strictly blocked from approving or rejecting their own proposal.
7. **Invitation Token Protection**: `invitations/{inviteId}` stores ONLY `tokenHash` (SHA-256), never plaintext tokens. Only verified Google accounts whose email matches `resource.data.email` can accept a pending non-expired invitation once.
8. **Immutable Audit & Terminal State Locking**: `audit_logs` and `iam_audit_logs` are strictly append-only (`allow update, delete: if false`). Approved/rejected/closed approval requests cannot be silently edited.
9. **Path Variable Hardening & Payload Bounds**: Every single-document `get`, `create`, `update`, and `delete` enforces `isValidId(docId)` (`^[a-zA-Z0-9_-]+$`, max 128 chars) and strict `.size()` bounds on every string and list.

## 2. The "Dirty Dozen" Attack Payloads (All Must Fail with PERMISSION_DENIED)
1. **Unauthenticated Read**: `GET /contracts/c1` with `auth == null`.
2. **Unverified Email Root Spoof**: `GET /users/otherUid` with `email == 'baophamgia.work@gmail.com'` and `email_verified == false`.
3. **Removed Legacy Admin Privilege Attempt**: Former admin account accessing `/workspace_members` or `/contracts` without an active granted membership.
4. **PII / Notification Blanket Read**: Non-owner user executing `LIST /notifications` without `recipientUid == request.auth.uid` or reading another user's `/workspace_members/{otherUid}`.
5. **Self-Privilege Escalation**: Authenticated member updating `/workspace_members/{ownUid}` to add `ROOT_ADMIN` or `ADMINISTRATOR`.
6. **Administrator Escalating to Owner**: `ADMINISTRATOR` updating own or target membership to `roles: ['ROOT_ADMIN']` or revoking `baophamgia.work@gmail.com`.
7. **Self-Approval Conflict of Interest**: Requester (`uid == requesterUid`) updating `/approval_requests/{id}` to `status: 'APPROVED'`.
8. **Shadow Field Injection**: Creating `/approval_requests/r99` or `/contracts/c99` with an unlisted key `autoApproved: true`.
9. **ID Poisoning**: Creating `/invitations/<200-char-invalid-id>` containing spaces or special characters.
10. **Invitation Reuse / Email Mismatch**: Accepting an already `accepted` invitation or accepting an invitation addressed to another email.
11. **Audit Log Tampering**: Any user (including Admin) attempting `UPDATE` or `DELETE` on `/iam_audit_logs/{eventId}`.
12. **Locked Period Tampering**: Accounting user updating a `/transactions/txLocked` whose `date <= closedThroughDate`.
