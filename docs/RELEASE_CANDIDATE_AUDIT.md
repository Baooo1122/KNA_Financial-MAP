# KNA Finance Hub — Release Candidate Package (RC2)
# Second Acceptance Test, Security Hardening & Reconciliation Audit

> **Trạng thái triển khai**: **STAGING / RELEASE CANDIDATE — CHƯA DEPLOY PRODUCTION.**  
> **Repository mục tiêu**: `Baooo1122/KNA_Financial-MAP`  
> **Nhánh đề xuất**: `release/rc-reconciliation-audit`  
> **Nguyên tắc dữ liệu**: Không chỉnh sửa Google Sheets nguồn, không sửa dữ liệu Demo để che lỗi, không commit bí mật (secrets) vào mã nguồn.

---

## 1. Changelog so với Release Candidate trước (RC1 → RC2)

| Hạng mục | Vấn đề trên RC1 | Thay đổi triệt để trên RC2 |
|---|---|---|
| **P0-01** | `ProjectWorkspaceDrawer` hiển thị thẳng `reconciliationNote` chứa `45.000.000 VNĐ` và `DOT-99` dưới dòng `"Ẩn theo cấu hình quyền"` cho Lead `Nguyễn Thanh Tùng`. | Cấu trúc hóa `InstallmentReconciliationContext` trên engine; `reconciliationNote` mặc định trung tính (0 số tiền); định dạng theo đối tượng người xem qua `formatReconciliationNoticeForAudience` & `computeProjectOperationalAlerts({ viewer, memberships })`; lọc `v22Notifications` qua `projectSafeNotificationsForMember`, lọc Activity tab qua `projectSafeProgressHistoryForMember` + `PROJECT_HISTORY_EVENT_LABELS`; cắt stream tài chính ngay khi thu hồi quyền. |
| **P0-02** | KPI **Phải thu rủi ro** nhảy `605.000.000 → 650.000.000 VNĐ` do cộng thô số dư các đợt chưa khớp (`450M + 200M`) bỏ qua `45M` đã thực nhận hợp lệ trên HĐ `HD-2026-004`. | Chuẩn hóa 6 chỉ số tách bạch trên `computeAdminProjectControlSummary`; giới hạn phải thu rủi ro từng dự án bằng `Math.min(projectRiskyInstallmentGross, contractSummary.totalRemaining)` ⇒ **605.000.000 VNĐ** đồng nhất cả TRƯỚC và SAU đối soát `45M → DOT-1`; loại bỏ gán mù vào đợt đầu theo index (chỉ gắn theo 3 cơ sở nghiệp vụ rõ ràng). |
| **P0-03** | Root Admin không tìm thấy nút **Đối soát** / **Hoàn tác** tại `Danh mục hợp đồng`, tab `Project`, `Tiền thực nhận`, `Project Workspace`. | Xây dựng `ReceiptReconciliationModal` tập trung (không tự chọn đợt mục tiêu thay Admin, hỗ trợ tách 1 chứng từ ra nhiều đợt, tính số dư trước/sau từng đợt, chặn vượt mức, khóa chống bấm trùng double-submit, kiểm soát xung đột khi kế toán sửa Google Sheets — tuyệt đối không ghi nhận trùng 2 lần, hỗ trợ Hoàn tác có lý do ≥10 ký tự + Audit Log). Gắn nút mở trực tiếp tại cả 4 điểm vào: `Tiền thực nhận`, `Danh mục hợp đồng` (`Tất cả` & `Project`), `Project Workspace > Kế hoạch thu tiền`, và các `Cảnh báo cần xử lý` (`DashboardView`, `ProjectControlCenterView`, `ForecastView`). |
| **P1-01** | Báo cáo RC1 trích nhầm ngày `01/12/2026` / `10/12/2026` / `9 ngày` từ test fixture thay vì dữ liệu Demo thực (`04/12/2026` / `11/12/2026` / `7 ngày`). | Đối chiếu 100% khớp `demoData.ts` (`dueDate = 2026-12-04`, `DEMO_REFERENCE_DATE = 2026-12-11` ⇒ **7 ngày quá hạn**) & `projectDemoData.ts` (`leadExpectedCollectionDate = 2026-12-06`); kiểm thử đầy đủ **9 mốc tuổi nợ** (`<0`, `0`, `1`, `30`, `31`, `60`, `61`, `90`, `>90` ngày). |
| **P1-02** | Thiếu tách bạch kiểm thử component render thực tế, ma trận 12 vai trò API, script Emulator Rules và script E2E trình duyệt. | Bổ sung 5 nhóm test rõ ràng: Domain (`secondAcceptanceAudit.test.ts`), Component Render (`reconciliationUi.test.tsx`), API 12 vai trò (`authMiddleware.test.ts`), Firestore Emulator Rules (`tests/firestore-rules/reconciliationRules.test.mjs`), Browser E2E Playwright (`tests/e2e/reconciliation.spec.ts`). |

---

## 2. Cấu trúc gói Release Candidate & File cấu hình mẫu (không chứa secrets)

- `firestore.rules` — Quy tắc bảo mật Firestore (bổ sung trường `allocations`, `sourceReceiptAmount`, `sourceSyncVersion` cho `reconciliation_overrides`, giữ nguyên nguyên tắc Root Admin duy nhất `baophamgia.work@gmail.com`, loại bỏ tuyệt đối `anhanknguyen05@gmail.com`, chặn delete override).
- `firestore.indexes.json` — Định nghĩa composite indexes cho Firestore.
- `firebase.json` — Cấu hình trỏ tới `firestore.rules`, `firestore.indexes.json` và cổng Emulator (`auth: 9099`, `firestore: 8080`, `ui: 4000`).
- `firebase-applet-config.example.json` — Mẫu cấu hình Firebase Web SDK (chỉ chứa placeholder, KHÔNG chứa API key thật).
- `.env.example` — Danh sách đầy đủ biến môi trường cần thiết trên Staging / Production.

---

## 3. Danh sách biến môi trường cần cấu hình (`.env` trên Staging / Production)

Không commit file `.env` thật vào GitHub. Thiết lập trên môi trường máy chủ:

- `PORT=3000`
- `NODE_ENV=production`
- `FIREBASE_PROJECT_ID` (hoặc cấu hình trong `firebase-applet-config.json` của dự án Staging)
- `GOOGLE_SHEETS_SPREADSHEET_ID` (chỉ đọc; trên Staging nên trỏ vào bản sao Staging Sheet)
- `GOOGLE_SERVICE_ACCOUNT_JSON` (hoặc ADC / OAuth client chỉ đọc Sheets)
- `APP_URL` (domain Staging hoặc `https://k-capital.vn` khi lên Production)

---

## 4. Hướng dẫn chạy 5 nhóm kiểm thử

### Nhóm 1, 2, 3 — Domain, Component Render & API Authorization (chạy được ngay không cần Java/Browser)
```bash
npm ci
npm test
node --test scripts/check-financial-overview.mjs
npm run lint
npm run build
```

### Nhóm 4 — Firestore Security Rules với Firebase Emulator (chạy trên máy có Java 17+ & Firebase CLI)
```bash
npm install -D @firebase/rules-unit-testing firebase-tools
npx firebase emulators:exec --only firestore "node tests/firestore-rules/reconciliationRules.test.mjs"
```

### Nhóm 5 — Browser E2E Acceptance với Playwright (chạy trên máy có Chromium / Edge)
```bash
npm install -D @playwright/test
npx playwright install chromium
# Terminal 1: khởi chạy ứng dụng tại http://127.0.0.1:3000
npm run dev
# Terminal 2: chạy kịch bản E2E đa vai trò
npx playwright test tests/e2e/reconciliation.spec.ts
```

---

## 5. Quy trình triển khai Staging & Đồng bộ GitHub (`Baooo1122/KNA_Financial-MAP`)

1. Tạo nhánh sạch từ `main`:
   ```bash
   git checkout -b release/rc-reconciliation-audit
   ```
2. Sao chép các tệp cập nhật vào repo, kiểm tra `git status` đảm bảo **không có** `.env`, `firebase-applet-config.json` thật hoặc service account key.
3. Chạy đủ 5 nhóm kiểm thử trên máy có Java + Chromium (Domain + Component + API + Firestore Emulator + Playwright E2E).
4. Chỉ sau khi cả 5 nhóm PASS trên máy CI/Staging, đẩy nhánh lên GitHub và mở Pull Request vào `main` (chưa merge/deploy Production cho đến khi hoàn tất nghiệm thu Staging):
   ```bash
   git push -u origin release/rc-reconciliation-audit
   ```
5. Triển khai lên **Staging Firebase Project** riêng (KHÔNG dùng Production Project):
   ```bash
   firebase use staging
   firebase deploy --only firestore:rules,firestore:indexes
   ```

---

## 6. Quy trình Rollback (Khôi phục nếu phát sinh sự cố trên Staging)

1. **Rollback mã nguồn ứng dụng**:
   ```bash
   git revert <merge-commit-sha>
   npm run build
   ```
2. **Rollback Firestore Security Rules**:
   - Vào Firebase Console (dự án Staging) → **Firestore Database → Rules → Releases** → chọn phiên bản Rules liền trước → nhấn **Restore**.
3. **Rollback bản ghi đối soát nội bộ**:
   - Không xóa cứng document trên `reconciliation_overrides` (Rules chặn `delete`).
   - Root Admin mở **Đối soát nội bộ → Hoàn tác** kèm lý do ≥10 ký tự; hệ thống tự chuyển `status: 'reverted'` và ghi đầy đủ Audit Log bất biến. Dữ liệu Google Sheets nguồn chưa bao giờ bị thay đổi.
