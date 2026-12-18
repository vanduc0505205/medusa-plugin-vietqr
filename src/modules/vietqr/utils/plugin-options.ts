import type { VietqrPluginOptions } from "../../../types/options"
import { VIETQR_DEFAULT_CONTENT_PREFIX } from "../constants"

const PLUGIN_OPTIONS_SYMBOL = Symbol.for(
  "@sphoton/medusa-plugin-vietqr:plugin-options"
)

type GlobalWithVietqrOptions = typeof globalThis & {
  [PLUGIN_OPTIONS_SYMBOL]?: VietqrPluginOptions
}

// Lưu tùy chọn plugin vào globalThis để dùng chung giữa module, workflows và jobs
export function setVietqrPluginOptions(options?: VietqrPluginOptions): void {
  const g = globalThis as GlobalWithVietqrOptions
  g[PLUGIN_OPTIONS_SYMBOL] = {
    ...(g[PLUGIN_OPTIONS_SYMBOL] ?? {}),
    ...(options ?? {}),
  }
}

// Đọc tùy chọn plugin hiện tại
export function getVietqrPluginOptions(): VietqrPluginOptions {
  const g = globalThis as GlobalWithVietqrOptions
  return g[PLUGIN_OPTIONS_SYMBOL] ?? {}
}

// Kiểm tra xem plugin có tự động hủy đơn hàng quá hạn QR bằng core workflow hay không
export function shouldAutoCancelExpiredVietqrOrders(): boolean {
  const opt = getVietqrPluginOptions().autoCancelExpiredOrders
  return opt !== false
}

// Lấy tiền tố nội dung chuyển khoản mặc định (ưu tiên plugin option -> env -> hằng số mặc định)
export function getDefaultVietqrContentPrefix(): string {
  const fromOption = getVietqrPluginOptions().defaultContentPrefix?.trim()
  if (fromOption) {
    return fromOption
  }
  const fromEnv = process.env.VIETQR_CONTENT_PREFIX?.trim()
  if (fromEnv) {
    return fromEnv
  }
  return VIETQR_DEFAULT_CONTENT_PREFIX
}
