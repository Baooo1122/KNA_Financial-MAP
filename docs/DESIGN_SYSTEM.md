# KNA Finance Hub — Design System & Visual Consistency (V2.4)

Tài liệu quy chuẩn thiết kế chính thức cho nền tảng quản trị tài chính nội bộ **K Capital · KNA Group — Finance Hub** (`https://k-capital.vn`).

---

## 1. Triết lý & Nguyên tắc Thiết kế

Hệ thống được thiết kế cho **CEO, CFO, Kế toán và Chuyên viên tài chính** theo chuẩn phần mềm tài chính doanh nghiệp:

1. **Data-first & Executive-first**: Con số tài chính, sai lệch, rủi ro và hành động ưu tiên là tâm điểm; mọi thành phần không phục vụ quyết định phải được tinh giản hoặc đưa vào `<InfoTooltip>`.
2. **Bảo toàn nhận diện KNA Group & K Capital**: Giữ nguyên bộ màu thương hiệu gốc (Navy `#232B78`, Sky `#1D95D1`, Amber `#DF8B42`) và cặp chữ đặc trưng (`Lora` + `Plus Jakarta Sans` + `JetBrains Mono`).
3. **Kỷ luật phân bổ màu 60–30–10**:
   - **60% nền trung tính sạch**: `#F7F9FC` (canvas) và `#FFFFFF` (bề mặt thẻ).
   - **30% cấu trúc**: Viền mảnh 1px `#DCE2F2`, đường phân cách `#E6EBF7`, bề mặt phụ `#F8FAFC` / `#EEF1F9`, chữ trung tính `#111827` / `#475569`.
   - **10% màu nhấn có chủ đích**: Navy cho CTA chính/tab đang chọn, Sky cho liên kết/tiền vào, Amber cho cảnh báo/điểm đáy/chế độ dữ liệu mẫu.
4. **Single-Elevation Depth**: Tối đa 1 tầng bề mặt thẻ (`1px border`), hạn chế tối đa lồng thẻ trong thẻ; tách nhóm thông tin bằng khoảng trắng và đường phân cách mảnh.
5. **Chống nhiễu thị giác (Anti-Slop)**: Không dùng thanh viền trái dày (`border-l-4`), không gắn chấm tròn nhấp nháy trang trí (`animate-pulse` chỉ dành cho Skeleton đang tải), không dùng pill-badge bọc metadata tĩnh, không gắn nhãn `AI`/`Sparkles`/`Power BI` mang tính phô diễn.

---

## 2. Kiến trúc Design Token (`Single Source of Truth`)

Toàn bộ token được định nghĩa tập trung tại 3 lớp đồng bộ:

| Lớp | Tệp nguồn | Vai trò |
| --- | --- | --- |
| CSS Custom Properties | `src/styles/tokens.css` | Biến CSS gốc (`:root`) cho màu, bề mặt, chữ, khoảng cách, bo góc, bóng đổ, chuyển động, z-index |
| Tailwind v4 `@theme` & Utilities | `src/index.css` | Ánh xạ token sang Tailwind CSS v4, chuẩn hóa `.kna-num`, `.kna-card`, `.kna-divider`, `:focus-visible`, `@media print` |
| TypeScript Token & Chart Registry | `src/design-system/tokens.ts`, `src/design-system/chartTheme.ts` | Hằng số có kiểu TypeScript cho component React và thư viện biểu đồ Recharts |

### 2.1. Hệ màu Thương hiệu & Trung tính

| Nhóm | Token CSS | Giá trị Hex | Mục đích sử dụng |
| --- | --- | --- | --- |
| Brand Navy | `--kna-navy-800` / `900` / `700` | `#232B78` / `#1A2060` / `#2D3791` | CTA chính, tiêu đề chính, tab đang kích hoạt, đường số dư chính |
| Brand Sky | `--kna-sky-500` / `600` / `700` | `#1D95D1` / `#1577AA` / `#0F5E88` | Liên kết hành động, biểu đồ Thực thu, focus ring |
| Brand Amber | `--kna-amber-500` / `600` / `700` | `#DF8B42` / `#C6722B` / `#9A4A10` | Cảnh báo vận hành, điểm đáy dòng tiền, badge Dữ liệu mẫu |
| Canvas & Surface | `--surface-canvas` / `--surface-card` / `--surface-subtle` | `#F7F9FC` / `#FFFFFF` / `#F8FAFC` | Nền trang, thẻ dữ liệu, hàng tiêu đề bảng |
| Borders | `--border-default` / `--border-subtle` / `--border-strong` | `#DCE2F2` / `#E6EBF7` / `#C5CFE8` | Viền thẻ, đường chia hàng, viền input hover |
| Ink | `--ink-primary` / `--ink-secondary` / `--ink-muted` | `#111827` / `#475569` / `#64748B` | Chữ nội dung chính, nhãn phụ, metadata (đạt WCAG AA ≥ 4.5:1) |

### 2.2. Màu Trạng thái Ngữ nghĩa (Bắt buộc đi kèm nhãn chữ hoặc biểu tượng)

| Trạng thái | Text | Icon | Background | Border |
| --- | --- | --- | --- | --- |
| `success` (Khớp / Đã duyệt / Dương) | `#15803D` | `#16A34A` | `#F0FDF4` | `rgba(22, 163, 74, 0.28)` |
| `warning` (Cần rà soát / Chờ bổ sung) | `#9A4A10` | `#C6722B` | `#FEF6EE` | `rgba(223, 139, 66, 0.42)` |
| `danger` (Quá hạn / Lỗi / Âm tiền) | `#991B1B` | `#DC2626` | `#FEF2F2` | `rgba(220, 38, 38, 0.30)` |
| `info` (Thông tin / Đang đồng bộ) | `#0F5E88` | `#1577AA` | `#EDF7FD` | `rgba(29, 149, 209, 0.32)` |
| `neutral` (Nháp / Đóng) | `#475569` | `#64748B` | `#F1F5F9` | `#DCE2F2` |

### 2.3. Hệ thống Chữ viết (Quy tắc 2+1) & Kỷ luật Số liệu

- **Display (`--font-display`)**: `Lora` — chỉ dùng cho tiêu đề trang `H1`, tiêu đề hộp thoại/ngăn kéo và nhận diện K Capital; luôn bật `text-wrap: balance`.
- **UI & Body (`--font-sans`)**: `Plus Jakarta Sans` — toàn bộ giao diện, nhãn, biểu mẫu, tiêu đề thẻ `H2/H3`.
- **Financial Figures (`--font-mono`)**: `JetBrains Mono` + `font-variant-numeric: tabular-nums` (class `.kna-num` hoặc component `<NumericValue>`) — **bắt buộc** cho mọi số tiền VND, phần trăm, ngày tháng, mã hợp đồng/giao dịch, bộ đếm; cột số trong bảng luôn căn phải (`text-right`).

### 2.4. Lưới Khoảng cách, Bo góc, Bóng đổ & Chuyển động

- **Spacing**: Hệ bội số `4px` (`4 / 8 / 12 / 16 / 20 / 24 / 32px`). Khoảng đệm ngoài của container luôn `>=` khoảng cách giữa các phần tử con.
- **Border Radius**:
  - `6px` (`--radius-sm`): Badge trạng thái, nút `xs`, tab bên trong segmented control.
  - `8px` (`--radius-md`): Nút `sm/md/lg`, input, select, popover tooltip.
  - `12px` (`--radius-lg`): Thẻ `Card`, `KpiCard`, khung bảng `DataTableContainer`, `ModalDialog`.
- **Elevation**: Thẻ mặc định không dùng bóng đổ nặng (`1px border`); chỉ popover/dropdown (`--shadow-popover`) và modal/drawer (`--shadow-modal`) dùng bóng đổ có kiểm soát.
- **Motion**: Phản hồi tương tác chuẩn `120ms–180ms` (`cubic-bezier(0.16, 1, 0.3, 1)`), tôn trọng `prefers-reduced-motion: reduce`.

---

## 3. Thư viện Component Dùng chung (`src/design-system/`)

Import thống nhất từ `../design-system/index.ts`:

| Component | Tệp | Mục đích & Chuẩn sử dụng |
| --- | --- | --- |
| `Button` | `Button.tsx` | 6 biến thể (`primary`, `secondary`, `accent`, `ghost`, `danger`, `subtle`), 4 kích cỡ (`xs/sm/md/lg`), hỗ trợ `loading`, `leftIcon`, `rightIcon`, luôn 1 dòng (`whitespace-nowrap`). |
| `StatusBadge` | `StatusBadge.tsx` | Nhãn trạng thái ngữ nghĩa bo góc nhẹ `6px`, 6 sắc thái (`neutral/info/success/warning/danger/brand`), luôn kết hợp văn bản rõ nghĩa. |
| `Card` & `SectionHeader` | `Card.tsx` | Bề mặt thẻ đơn cấp (`default/subtle/interactive/warning/danger`) + tiêu đề phân khu chuẩn có `<InfoTooltip>` và vùng hành động. |
| `NumericValue` | `Card.tsx` | Hiển thị số liệu tài chính với `font-mono tabular-nums`, hỗ trợ căn phải và màu ngữ nghĩa (`brand/positive/negative/warning`). |
| `KpiCard` | `KpiCard.tsx` | Thẻ chỉ số điều hành thống nhất (Nhãn + Tooltip → Giá trị nổi bật → Biến động/Ghi chú → Tương tác drilldown khi có `onClick`). |
| `PageHeader` | `PageHeader.tsx` | Đầu trang chuẩn cho mọi phân hệ (H1 `Lora` + Tooltip tùy chọn + metadata phẳng nối bằng `·` + nhóm nút bên phải). |
| `SegmentedTabs` | `SegmentedTabs.tsx` | Bộ chuyển tab chuẩn với 2 kiểu: `segmented` (góc nhìn/bộ lọc ngắn) và `underline` (phân khu chính), đủ `role="tablist"` & `aria-selected`. |
| `FormField`, `TextInput`, `SelectInput`, `TextareaInput` | `FormControls.tsx` | Điều khiển nhập liệu chiều cao chuẩn `36px`, viền focus `#1577AA`, hỗ trợ `numeric`, thông báo lỗi `role="alert"`. |
| `DataTableContainer`, `TableHeadCell`, `TableCell`, `TableRow`, `TableEmptyRow` | `DataTable.tsx` | Bảng tài chính mật độ cao, header nền `#F8FAFC`, chữ căn trái, số căn phải `tabular-nums`, cuộn ngang an toàn. |
| `AlertBanner` | `AlertBanner.tsx` | Dải cảnh báo ngoại lệ (chỉ hiện khi có lỗi/rủi ro thực tế), viền mảnh 1px đều 4 cạnh, không dùng `border-l-4`. |
| `ModalDialog`, `SlideOverDrawer` | `Overlay.tsx` | Hộp thoại & ngăn kéo chuẩn ARIA (`role="dialog"`, `aria-modal="true"`), hỗ trợ phím `Escape` và đóng khi bấm nền ngoài. |

---

## 4. Chuẩn Trực quan hóa Dữ liệu & Biểu đồ (`src/design-system/chartTheme.ts`)

Mọi biểu đồ Recharts dùng chung bộ hằng số từ `chartTheme.ts`:

- **Ngữ nghĩa màu nhất quán trên toàn hệ thống**:
  - Thực thu / Tiền vào: `KNA_CHART_COLORS.inflow` (`#1D95D1`) hoặc `inflowDeep` (`#1577AA`)
  - Thực chi / Tiền ra: `KNA_CHART_COLORS.outflow` (`#DC2626`) hoặc `accent` (`#DF8B42` khi phân tách với ròng âm)
  - Số dư tiền / Đường chủ đạo: `KNA_CHART_COLORS.balance` (`#232B78`)
  - Điểm đáy / Cảnh báo / Nhấn: `KNA_CHART_COLORS.accent` (`#DF8B42`)
  - Đường cơ sở đối chiếu: `KNA_CHART_COLORS.baseline` (`#94A3B8`, nét đứt `4 4`)
- **Bảng màu phân loại (`KNA_CHART_SERIES_PALETTE`)**: Tối đa 6 chuỗi (`#232B78`, `#1D95D1`, `#DF8B42`, `#0F766E`, `#4F46E5`, `#64748B`), dùng đồng nhất giữa biểu đồ cơ cấu nguồn thu (`FinancialOverview`), tỷ trọng tài sản (`DashboardView`) và danh mục đầu tư (`InvestmentsView`).
- **Lưới, Trục & Tooltip**: Dùng `KNA_CHART_GRID_PROPS` (chỉ kẻ ngang mảnh `#E6EBF7`), `KNA_CHART_XAXIS_TICK`, `KNA_CHART_YAXIS_TICK`, và `KNA_CHART_TOOLTIP_CLASS` / `KNA_CHART_TOOLTIP_CONTENT_STYLE`.

---

## 5. Chuẩn Truy cập (Accessibility), Responsive & In ấn

- **Tương phản WCAG AA**: Chữ chính `#111827` / `#232B78` trên nền trắng đạt > 10:1; chữ phụ `#475569` đạt > 7:1; chữ metadata `#64748B` đạt ≥ 4.6:1.
- **Điều hướng bàn phím**: Có `.skip-link`, `:focus-visible` viền `2px solid #1577AA`, mọi modal/drawer/tooltip đóng được bằng `Escape`.
- **Responsive**:
  - Desktop chuẩn `1440px` (`max-w-[1440px]`) với sidebar cố định `240px` và header 1 hàng duy nhất.
  - Mobile giữ vùng chạm tối thiểu `36px–44px`, bảng cuộn ngang độc lập, không tràn khung.
- **In ấn / Xuất PDF (`@media print`)**: Tự động ẩn sidebar/header/thanh điều khiển (`print:hidden`), khổ A4 dọc, giữ màu nền biểu đồ (`print-color-adjust: exact`), tránh ngắt trang giữa dòng bảng và khối `.print-avoid-break`.

---

## 6. Quy tắc Quản trị Giao diện (Do / Don't)

- **Nên (Do)**:
  - Luôn dùng `<PageHeader>`, `<Button>`, `<SegmentedTabs>`, `<Card>`, `<KpiCard>`, `<AlertBanner>`, `<ModalDialog>` khi thêm mới hoặc chỉnh sửa màn hình.
  - Mọi giá trị tiền tệ, ngày, tỷ lệ phải đi qua `font-mono tabular-nums` và có đơn vị rõ ràng.
  - Đưa giải thích công thức hoặc quy tắc kế toán vào `<InfoTooltip>` thay vì chèn câu giải thích dài dưới tiêu đề.
- **Không nên (Don't)**:
  - Không lặp lại Pháp nhân, Ngày chốt hoặc Trạng thái đồng bộ ở thanh phụ bên trong từng trang con.
  - Không sử dụng màu hex tự phát ngoài `src/styles/tokens.css` và `src/design-system/chartTheme.ts` (tránh lỗi lệch mã như `#1D95D2` hay `#E08642`).
  - Không thêm thẻ hướng dẫn thường trực, không che giấu dữ liệu thiếu thành số `0`, không ẩn cảnh báo rủi ro vận hành thật.
