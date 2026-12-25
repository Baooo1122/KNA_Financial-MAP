#!/usr/bin/env node
/**
 * KNA Finance Hub V2.2 — Safe Root Admin Cutover Script (7-Step Protocol)
 *
 * Mục đích:
 * Hỗ trợ Chủ sở hữu (baophamgia.work@gmail.com) thực hiện và xác minh 7 bước chuyển đổi
 * Root Admin an toàn từ anhanknguyen05@gmail.com sang baophamgia.work@gmail.com.
 *
 * QUAN TRỌNG:
 * - Mặc định chạy ở chế độ `--dry-run` (chỉ kiểm tra, KHÔNG ghi sửa Production).
 * - Chỉ thực thi thu hồi (Bước 5–6) khi truyền cờ `--execute --confirm-new-owner-verified=<UID>`
 *   và đã có thông tin xác thực quản trị dự án Firebase (Google Cloud IAM roles/firebaseauth.admin
 *   + roles/datastore.user trên project đã nâng cấp từ Starter Tier).
 * - KHÔNG tự ý sửa Google Cloud IAM, Firebase Project Owner, GitHub, AI Studio hay Google Sheets.
 * - KHÔNG xóa lịch sử giao dịch, chứng từ hay Audit Log do tài khoản cũ tạo trước đây.
 */

import fs from 'node:fs';
import path from 'node:path';

const NEW_ROOT_EMAIL = 'baophamgia.work@gmail.com';
const OLD_ADMIN_EMAIL = 'anhanknguyen05@gmail.com';

const args = process.argv.slice(2);
const executeMode = args.includes('--execute');
const verifiedUidArg = args.find((a) => a.startsWith('--confirm-new-owner-verified='));
const verifiedNewOwnerUid = verifiedUidArg ? verifiedUidArg.split('=')[1]?.trim() : '';

const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const rulesPath = path.resolve(process.cwd(), 'firestore.rules');

function runStaticCodebaseAudit() {
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const rules = fs.readFileSync(rulesPath, 'utf8');

  const hasNewRootInRules = rules.includes(`'${NEW_ROOT_EMAIL}'`);
  const hasOldAdminInRules = rules.toLowerCase().includes(OLD_ADMIN_EMAIL);

  return {
    projectId: config.projectId,
    firestoreDatabaseId: config.firestoreDatabaseId,
    hasNewRootInRules,
    hasOldAdminInRules,
  };
}

function main() {
  const audit = runStaticCodebaseAudit();
  console.log('=== KNA FINANCE HUB V2.2 — ROOT ADMIN CUTOVER CHECK ===');
  console.log(`Bước 1 · Firebase Project     : ${audit.projectId}`);
  console.log(`Bước 1 · Firestore Database   : ${audit.firestoreDatabaseId}`);
  console.log(`Bước 1 · Root Admin mới       : ${NEW_ROOT_EMAIL}`);
  console.log(`Bước 1 · Tài khoản cũ thu hồi : ${OLD_ADMIN_EMAIL}`);
  console.log(`Kiểm tra firestore.rules:`);
  console.log(`  - Có chỉ định ${NEW_ROOT_EMAIL}: ${audit.hasNewRootInRules ? 'OK' : 'MISSING'}`);
  console.log(`  - Còn đặc quyền ${OLD_ADMIN_EMAIL}: ${audit.hasOldAdminInRules ? 'FAIL (CÒN TỒN TẠI!)' : 'CLEAN (ĐÃ LOẠI BỎ)'}`);

  if (audit.hasOldAdminInRules || !audit.hasNewRootInRules) {
    console.error('\n[LỖI] firestore.rules chưa sạch đặc quyền cũ hoặc thiếu Root Admin mới.');
    process.exit(1);
  }

  if (!executeMode) {
    console.log('\n[DRY-RUN] Chưa thực thi thay đổi dữ liệu Production.');
    console.log('Trình tự 7 bước an toàn cần thực hiện khi chạy trên Production:');
    console.log('  Bước 1: Xác minh project & email baophamgia.work@gmail.com đã verified.');
    console.log('  Bước 2: Lấy Firebase UID của baophamgia.work@gmail.com sau lần đăng nhập đầu tiên.');
    console.log('  Bước 3: Lưu bản sao rollback membership & allowed_emails hiện tại.');
    console.log('  Bước 4: Đăng nhập baophamgia.work@gmail.com trên k-capital.vn, xác nhận quyền Root Admin ở FE/BE/Firestore.');
    console.log('  Bước 5: Vô hiệu hóa / chuyển status=REVOKED cho membership & allowed_emails của anhanknguyen05@gmail.com (giữ nguyên toàn bộ audit log và lịch sử giao dịch).');
    console.log('  Bước 6: Thu hồi refresh token & xóa Custom Claims của anhanknguyen05@gmail.com bằng Firebase Auth Admin (nếu project đã nâng cấp IAM).');
    console.log('  Bước 7: Kiểm tra đăng nhập lại bằng anhanknguyen05@gmail.com -> nhận màn hình Chưa được cấp quyền truy cập.');
    return;
  }

  if (!verifiedNewOwnerUid) {
    console.error(
      '\n[CHẶN AN TOÀN] Phải cung cấp --confirm-new-owner-verified=<FIREBASE_UID_CUA_BAOPHAMGIA> sau khi đã xác minh đăng nhập thực tế (Bước 4).',
    );
    process.exit(2);
  }

  console.log(
    `\n[THÔNG BÁO] Môi trường AI Studio Starter Tier không cấp quyền IAM Firebase Admin SDK trực tiếp cho script cục bộ. ` +
      `Hãy chạy bước thu hồi Custom Claims & refresh token (Bước 6) trong môi trường Cloud Shell / máy chủ có IAM roles/firebaseauth.admin ` +
      `và thu hồi bản ghi thành viên cũ ngay trên giao diện Quản trị hệ thống -> Quản lý thành viên bằng tài khoản ${NEW_ROOT_EMAIL} (UID: ${verifiedNewOwnerUid}).`,
  );
}

main();
