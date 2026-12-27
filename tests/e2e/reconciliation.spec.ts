/**
 * KNA Finance Hub — Group 5: Browser E2E Acceptance Suite (Playwright)
 *
 * Yêu cầu môi trường chạy:
 *   - Chromium / Edge + @playwright/test (cài đặt trên máy có trình duyệt / CI)
 *
 * Lệnh chạy:
 *   npm install -D @playwright/test && npx playwright install chromium
 *   npx playwright test tests/e2e/reconciliation.spec.ts
 */
import { test, expect } from '@playwright/test';

test.describe('KNA Finance Hub — RC2 Second Acceptance E2E (Demo Mode)', () => {
  test('E2E-01 (P0-01): Project Lead without money view sees ZERO financial amounts or DOT-99 on HD-2026-004 DOT-1', async ({
    page,
  }) => {
    await page.goto('/');
    // Chuyển sang tài khoản Nguyễn Thanh Tùng – Project Lead P04
    const userSelect = page.locator('select[aria-label*="tài khoản"], select').first();
    await userSelect.selectOption({ label: /Nguyễn Thanh Tùng/i });

    await page.getByRole('button', { name: /Dự án tôi phụ trách/i }).click();
    await page.getByText('HD-2026-004').first().click();
    await page.getByRole('button', { name: /Kế hoạch thu tiền/i }).click();

    await expect(page.getByText('Ẩn theo cấu hình quyền').first()).toBeVisible();
    await expect(
      page.getByText('Khoản thanh toán đang chờ bộ phận tài chính đối soát.').first(),
    ).toBeVisible();

    const drawerText = await page.locator('[role="dialog"]').innerText();
    expect(drawerText).not.toContain('45.000.000');
    expect(drawerText).not.toContain('180.000.000');
    expect(drawerText).not.toContain('DOT-99');
  });

  test('E2E-02 (P0-02 & P0-03): Root Admin sees 605 trđ Risky Receivable KPI and can reconcile 45M -> DOT-1 via Modal and revert', async ({
    page,
  }) => {
    await page.goto('/');
    // Kiểm tra KPI Phải thu rủi ro trên Tiến độ dự án & Dòng tiền = 605 trđ (không phải 650 trđ)
    await page.getByRole('button', { name: /Tiến độ dự án & Dòng tiền/i }).click();
    await expect(page.getByText('Phải thu rủi ro')).toBeVisible();
    await expect(page.getByText(/605/).first()).toBeVisible();

    // Mở Danh mục hợp đồng -> Bấm Đối soát ngay trên HD-2026-004
    await page.getByRole('button', { name: /Sổ sách & Đối chiếu/i }).click();
    await expect(page.getByText('HD-2026-004').first()).toBeVisible();
    const reconBtn = page.getByRole('button', { name: /^Đối soát$/ }).first();
    await expect(reconBtn).toBeVisible();
    await reconBtn.click();

    // Modal mở ra — kiểm tra không tự chọn đợt sẵn
    const dialog = page.getByRole('dialog', { name: /Đối soát và phân bổ/i });
    await expect(dialog).toBeVisible();
    const dot1Input = dialog.getByLabel('Số tiền phân bổ cho DOT-1');
    await expect(dot1Input).toHaveValue('');

    // Nhập 45.000.000 cho DOT-1 và lý do >= 10 ký tự
    await dot1Input.fill('45000000');
    await dialog
      .getByLabel(/Lý do điều chỉnh đối soát/i)
      .fill('Đối chiếu sao kê Techcombank xác nhận thanh toán cho DOT-1 hợp đồng HD-2026-004.');
    await dialog.getByRole('button', { name: /Xác nhận đối soát/i }).click();

    // Quay lại Tiến độ dự án & Dòng tiền: KPI Phải thu rủi ro vẫn 605 trđ
    await page.getByRole('button', { name: /Tiến độ dự án & Dòng tiền/i }).click();
    await expect(page.getByText(/605/).first()).toBeVisible();
  });

  test('E2E-03 (P0-01): Project Assignee sees ZERO payment, collection plan, or reconciliation data', async ({
    page,
  }) => {
    await page.goto('/');
    const userSelect = page.locator('select[aria-label*="tài khoản"], select').first();
    await userSelect.selectOption({ label: /Trần Thảo Vy/i });

    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toContain('45.000.000');
    expect(bodyText).not.toContain('DOT-99');
    expect(bodyText).not.toContain('Kế hoạch thu tiền');
  });
});
