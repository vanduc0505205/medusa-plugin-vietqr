import type { ResolvedVietqrConfig } from "../types"

type ConfigResolver = () => Promise<ResolvedVietqrConfig>

const CONFIG_RESOLVER_SYMBOL = Symbol.for(
  "@sphoton/medusa-plugin-vietqr:config-resolver"
)

type GlobalWithVietqrConfigResolver = typeof globalThis & {
  [CONFIG_RESOLVER_SYMBOL]?: ConfigResolver | null
}

// Đăng ký hàm đọc cấu hình VietQR động từ DB cho Payment Provider dùng chung
export function registerVietqrConfigResolver(resolver: ConfigResolver): void {
  const g = globalThis as GlobalWithVietqrConfigResolver
  g[CONFIG_RESOLVER_SYMBOL] = resolver
}

// Xóa resolver đã đăng ký (dùng trong unit test hoặc teardown)
export function clearVietqrConfigResolver(): void {
  const g = globalThis as GlobalWithVietqrConfigResolver
  g[CONFIG_RESOLVER_SYMBOL] = null
}

// Đọc cấu hình VietQR động mới nhất nếu module vietqr đã khởi tạo
export async function resolveLiveVietqrConfig(): Promise<ResolvedVietqrConfig | null> {
  const g = globalThis as GlobalWithVietqrConfigResolver
  const activeResolver = g[CONFIG_RESOLVER_SYMBOL]
  if (!activeResolver) {
    return null
  }
  return activeResolver()
}
