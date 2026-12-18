// Các tùy chọn cấu hình plugin VietQR truyền từ medusa-config.ts
export type VietqrPluginOptions = {
  // Tự động hủy đơn hàng bằng cancelOrderWorkflow mặc định của Medusa khi QR quá hạn (mặc định: true)
  autoCancelExpiredOrders?: boolean
  // Tiền tố mặc định cho nội dung chuyển khoản khi chưa cấu hình trong DB/env (mặc định: "DH")
  defaultContentPrefix?: string
}
