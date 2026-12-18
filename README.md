# @sphoton/medusa-plugin-vietqr

Plugin thanh toán chuyển khoản ngân hàng **VietQR** cho **Medusa v2**, bao gồm trọn bộ:

- **Custom Module (`vietqr`)**: Lưu cấu hình động trong DB (mã hóa AES-256-GCM), lịch sử giao dịch (`vietqr_transaction`) và log webhook (`vietqr_webhook_log`).
- **Payment Module Provider (`vietqr` → `pp_vietqr_vietqr`)**: Tích hợp trực tiếp vào Payment Module của Medusa v2.
- **API Routes & Middlewares**:
  - Admin: `/admin/vietqr/*` (cấu hình, kiểm tra kết nối, test callback, quản lý giao dịch, đối soát thủ công, xem webhook logs).
  - Store: `/store/vietqr/banks`, `/store/vietqr/orders/:id`, `/store/vietqr/orders/:id/check`, `/store/vietqr/orders/:id/stream` (SSE realtime).
  - Public Callback cho cổng VietQR: `/vietqr/api/token_generate`, `/vietqr/bank/api/transaction-sync`.
- **Workflows, Subscribers & Scheduled Job**: Tự động tạo mã QR khi đặt đơn, nhận callback/đối soát tự động, xử lý hủy đơn / hoàn tiền và cronjob quét đơn quá hạn.
- **Admin UI (Tiếng Việt)**: Trang cài đặt `/app/settings/vietqr` và widget chi tiết giao dịch VietQR trên trang Order.

---

## 1. Cài đặt

### Cách A: Cài từ Package Registry (npm / GitHub Packages / GitLab Registry)

```bash
npm install @sphoton/medusa-plugin-vietqr
```

### Cách B: Cài trực tiếp từ Git Repository (theo tag release)

```bash
npm install git+ssh://git@github.com:<org>/medusa-plugin-vietqr.git#v1.0.0
```

### Cách C: Test local giữa 2 repo bằng `yalc`

```bash
# Trong repo medusa-plugin-vietqr
npm run build
npx yalc publish

# Trong apps/backend của dự án Medusa
npx yalc add @sphoton/medusa-plugin-vietqr
npm install
```

---

## 2. Cấu hình `medusa-config.ts`

```ts
import { defineConfig } from "@medusajs/framework/utils"
import { resolveVietqrProofSecret } from "@sphoton/medusa-plugin-vietqr/utils"

module.exports = defineConfig({
  // ... projectConfig
  plugins: [
    {
      resolve: "@sphoton/medusa-plugin-vietqr",
      options: {
        // Mặc định: true (tự gọi cancelOrderWorkflow chuẩn của Medusa khi QR quá hạn).
        // Đặt false nếu dự án muốn tự hủy đơn theo logic riêng qua event "vietqr.transaction.expired".
        autoCancelExpiredOrders: true,
        // Tiền tố nội dung chuyển khoản mặc định khi chưa cấu hình trong DB/env (mặc định: "DH")
        defaultContentPrefix: "DH",
      },
    },
  ],
  modules: [
    {
      resolve: "@medusajs/medusa/payment",
      options: {
        providers: [
          {
            resolve: "@sphoton/medusa-plugin-vietqr/providers/vietqr",
            id: "vietqr",
            options: {
              proofSecret: resolveVietqrProofSecret(),
              environment:
                process.env.VIETQR_ENV?.trim().toLowerCase() === "production"
                  ? "production"
                  : process.env.VIETQR_ENV?.trim().toLowerCase() === "custom"
                    ? "custom"
                    : "sandbox",
              customBaseUrl: process.env.VIETQR_CUSTOM_BASE_URL?.trim() || null,
              vietqrUsername: process.env.VIETQR_USERNAME?.trim() || "",
              vietqrPassword: process.env.VIETQR_PASSWORD?.trim() || "",
              bankCode: process.env.VIETQR_BANK_CODE?.trim() || "",
              bankAccount: process.env.VIETQR_BANK_ACCOUNT?.trim() || "",
              enableAutoRefund:
                process.env.VIETQR_ENABLE_AUTO_REFUND?.trim().toLowerCase() ===
                "true",
              refundSecretKey: process.env.VIETQR_REFUND_SECRET_KEY?.trim() || "",
            },
          },
        ],
      },
    },
  ],
})
```

---

## 3. Biến môi trường (`.env`)

```env
# Bắt buộc (dùng để mã hóa mật khẩu VietQR trong DB và ký proof/token)
# Nếu không đặt VIETQR_CONFIG_ENCRYPTION_KEY, plugin sẽ dùng JWT_SECRET làm fallback.
VIETQR_CONFIG_ENCRYPTION_KEY=YOUR_ENCRYPTION_SECRET
VIETQR_PROOF_SECRET=YOUR_PROOF_SECRET

# Cấu hình mặc định (có thể ghi đè trực tiếp trong Admin -> Settings -> VietQR)
VIETQR_ENV=sandbox # sandbox | production | custom
VIETQR_CUSTOM_BASE_URL=
VIETQR_BANK_CODE=MB
VIETQR_BANK_ACCOUNT=YOUR_BANK_ACCOUNT
VIETQR_USER_BANK_NAME=TEN CHU TAI KHOAN
VIETQR_CONTENT_PREFIX=DH
VIETQR_QR_EXPIRE_MINUTES=15

# Tài khoản API gọi ra VietQR
VIETQR_USERNAME=YOUR_VIETQR_USERNAME
VIETQR_PASSWORD=YOUR_VIETQR_PASSWORD

# Tài khoản Basic Auth để VietQR gọi vào callback của hệ thống
VIETQR_CALLBACK_USERNAME=YOUR_CALLBACK_USERNAME
VIETQR_CALLBACK_PASSWORD=YOUR_CALLBACK_PASSWORD

# Tự động hoàn tiền (tùy chọn)
VIETQR_ENABLE_AUTO_REFUND=false
VIETQR_REFUND_SECRET_KEY=
```

---

## 4. Migration & Bật Payment Provider cho Region

Sau khi cài đặt và cấu hình xong, chạy migration để tạo 3 bảng `vietqr_config`, `vietqr_transaction`, `vietqr_webhook_log`:

```bash
npx medusa db:migrate
```

Sau đó vào **Medusa Admin → Settings → Regions**, chọn Region (VD: Vietnam) và bật Payment Provider **`vietqr` (`pp_vietqr_vietqr`)**.

---

## 5. Events mở rộng cho dự án Host

Plugin bắn ra các sự kiện qua Medusa Event Bus để dự án host dễ dàng tích hợp audit log hoặc nghiệp vụ riêng mà không cần sửa code plugin:

| Event Name | Thời điểm | Payload |
| :--- | :--- | :--- |
| `vietqr.transaction.expired` | Giao dịch VietQR hết hạn QR | `{ order_id, transaction_id, reason }` |
| `vietqr.transaction.manual_confirmed` | Admin đối soát xác nhận thủ công | `{ actor_id, actor_email, transaction_id, order_id, reference_number, paid_amount, reason }` |

---

## 6. Public Exports

```ts
import { VIETQR_MODULE, VIETQR_EVENTS } from "@sphoton/medusa-plugin-vietqr"
import { getVietqrBanks, resolveVietqrProofSecret } from "@sphoton/medusa-plugin-vietqr/utils"
import {
  generateVietqrForOrderWorkflow,
  resolveStoreVietqrOrderAccess,
  extractStoreVietqrGuestAuth,
} from "@sphoton/medusa-plugin-vietqr/workflows"
```

---

## 7. Phát triển & Đóng gói

```bash
npm install
npm run test:unit
npm run typecheck
npm run build
```
