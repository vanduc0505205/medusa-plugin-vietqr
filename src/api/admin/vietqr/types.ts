import type { AuthenticatedMedusaRequest } from "@medusajs/framework/http"

// Request chuẩn cho Admin routes của VietQR, tương thích tùy chọn với middleware RBAC của dự án host
export type VietqrAdminRequest<
  TBody = unknown,
  TQuery = Record<string, unknown>,
> = AuthenticatedMedusaRequest<TBody, TQuery> & {
  app_rbac_context?: {
    userId?: string | null
    userEmail?: string | null
  }
}
