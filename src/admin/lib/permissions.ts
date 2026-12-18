import { sdk } from "./sdk"

export type AdminPermissionEntry =
  | string
  | {
      resource?: string
      action?: string
      key?: string
    }

export type AdminRbacMeResponse = {
  is_super_admin: boolean
  permissions: AdminPermissionEntry[]
}

// Lấy thông tin phân quyền RBAC nếu dự án host có cài đặt endpoint /admin/rbac/me.
// Với dự án Medusa mặc định không dùng RBAC (404), mặc định cấp đủ quyền cho tài khoản admin đã đăng nhập.
export async function fetchMyRbac(): Promise<AdminRbacMeResponse> {
  try {
    const res = await sdk.client.fetch<Partial<AdminRbacMeResponse>>(
      "/admin/rbac/me",
      { method: "GET" }
    )
    if (res && typeof res.is_super_admin === "boolean") {
      return {
        is_super_admin: res.is_super_admin,
        permissions: Array.isArray(res.permissions) ? res.permissions : [],
      }
    }
    return { is_super_admin: true, permissions: ["*:*"] }
  } catch (error) {
    const status =
      typeof error === "object" && error !== null && "status" in error
        ? Number((error as { status?: unknown }).status)
        : 0
    // Nếu bị từ chối quyền thực sự (401/403) thì không cấp quyền
    if (status === 401 || status === 403) {
      return { is_super_admin: false, permissions: [] }
    }
    // 404 hoặc dự án không có RBAC -> cho phép admin mặc định
    return { is_super_admin: true, permissions: ["*:*"] }
  }
}

// Kiểm tra quyền client theo định dạng "resource:action" hoặc object { resource, action }
export function hasClientPermission(
  permissions: AdminPermissionEntry[],
  resource: string,
  action: string
): boolean {
  const target = `${resource}:${action}`.toLowerCase()
  const resourceWildcard = `${resource}:*`.toLowerCase()
  for (const entry of permissions) {
    if (typeof entry === "string") {
      const normalized = entry.trim().toLowerCase()
      if (
        normalized === "*" ||
        normalized === "*:*" ||
        normalized === target ||
        normalized === resourceWildcard
      ) {
        return true
      }
      continue
    }
    if (entry && typeof entry === "object") {
      if (typeof entry.key === "string") {
        const normalized = entry.key.trim().toLowerCase()
        if (
          normalized === "*" ||
          normalized === "*:*" ||
          normalized === target ||
          normalized === resourceWildcard
        ) {
          return true
        }
      }
      const resName = entry.resource?.trim().toLowerCase()
      const actName = entry.action?.trim().toLowerCase()
      if (
        (resName === "*" || resName === resource.toLowerCase()) &&
        (actName === "*" || actName === action.toLowerCase())
      ) {
        return true
      }
    }
  }
  return false
}

// Định dạng thời gian theo chuẩn tiếng Việt cho bảng Admin UI
export function formatRbacDateTimeVi(
  value?: string | Date | null
): string {
  if (!value) {
    return "—"
  }
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) {
    return "—"
  }
  try {
    return new Intl.DateTimeFormat("vi-VN", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(date)
  } catch {
    return date.toISOString()
  }
}
