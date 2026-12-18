import net from "node:net"
import { MedusaError } from "@medusajs/framework/utils"
import {
  VIETQR_BASE_URLS,
  VIETQR_OUTBOUND_TOKEN_CACHE_TTL_MS,
  type VietqrEnvironment,
} from "../constants"
import type {
  VietqrCheckOrderItem,
  VietqrGenerateQrRequest,
  VietqrGenerateQrResponse,
  VietqrTokenResponse,
} from "../types"
import { md5Hex } from "./crypto"

export type VietqrClientAuthConfig = {
  environment: VietqrEnvironment
  customBaseUrl?: string | null
  vietqrUsername: string
  vietqrPassword: string
}

const ALWAYS_BLOCKED_HOSTS = new Set([
  "metadata.google.internal",
  "metadata.goog",
  "169.254.169.254",
  "100.100.100.200",
  "postgres",
  "valkey",
  "redis",
  "meilisearch",
  "backend",
  "storefront",
])

function isLinkLocalOrMetadataIpv4(ip: string): boolean {
  const parts = ip.split(".").map((part) => Number.parseInt(part, 10))
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false
  }
  // 169.254.0.0/16 link-local & cloud metadata, 0.0.0.0/8 unspecified
  return (parts[0] === 169 && parts[1] === 254) || parts[0] === 0
}

function isPrivateOrLoopbackIpv4(ip: string): boolean {
  const parts = ip.split(".").map((part) => Number.parseInt(part, 10))
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false
  }
  const [a, b] = parts
  if (a === 127 || a === 10 || a === 0) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 169 && b === 254) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}

function normalizeHostnameForIpCheck(hostname: string): string {
  let lower = hostname.trim().toLowerCase()
  if (lower.startsWith("[") && lower.endsWith("]")) {
    lower = lower.slice(1, -1)
  }
  while (lower.endsWith(".")) {
    lower = lower.slice(0, -1)
  }
  return lower
}

function extractEmbeddedIpv4FromIpv6(ip: string): string | null {
  const lower = ip.toLowerCase()
  const hexMatch = lower.match(
    /^(?:::ffff:|::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i
  )
  if (hexMatch) {
    const hi = Number.parseInt(hexMatch[1], 16)
    const lo = Number.parseInt(hexMatch[2], 16)
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`
  }
  const dottedMatch = lower.match(/^(?:::ffff:|::)(\d+\.\d+\.\d+\.\d+)$/i)
  return dottedMatch ? dottedMatch[1] : null
}

function isLinkLocalIpv6(ip: string): boolean {
  const lower = ip.toLowerCase()
  if (lower === "::" || /^fe[89ab][0-9a-f]:/i.test(lower)) {
    return true
  }
  const embeddedIpv4 = extractEmbeddedIpv4FromIpv6(lower)
  return embeddedIpv4 ? isLinkLocalOrMetadataIpv4(embeddedIpv4) : false
}

function isPrivateOrLoopbackIpv6(ip: string): boolean {
  const lower = ip.toLowerCase()
  if (lower === "::1" || lower === "::" || /^fe[89ab][0-9a-f]:/i.test(lower)) {
    return true
  }
  if (lower.startsWith("fc") || lower.startsWith("fd")) {
    return true
  }
  const embeddedIpv4 = extractEmbeddedIpv4FromIpv6(lower)
  if (embeddedIpv4) {
    return isPrivateOrLoopbackIpv4(embeddedIpv4)
  }
  return false
}

export function normalizeCustomVietqrBaseUrl(
  raw?: string | null,
  options?: { allowPrivate?: boolean }
): string | null {
  if (!raw) {
    return null
  }
  const trimmed = raw.trim()
  if (!trimmed) {
    return null
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "URL máy chủ VietQR Custom không hợp lệ (ví dụ: http://localhost:4000)."
    )
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "URL máy chủ VietQR Custom chỉ hỗ trợ giao thức http:// hoặc https://."
    )
  }

  if (parsed.username || parsed.password) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "URL máy chủ VietQR Custom không được chứa username/password nhúng trực tiếp."
    )
  }

  if (parsed.search || parsed.hash) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "URL máy chủ VietQR Custom không được chứa query string hoặc hash fragment."
    )
  }

  const host = normalizeHostnameForIpCheck(parsed.hostname)
  if (ALWAYS_BLOCKED_HOSTS.has(host) || host.endsWith(".internal")) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "URL máy chủ VietQR Custom không được trỏ tới địa chỉ nội bộ hoặc metadata."
    )
  }

  const ipVersion = net.isIP(host)
  if (
    (ipVersion === 4 && isLinkLocalOrMetadataIpv4(host)) ||
    (ipVersion === 6 && isLinkLocalIpv6(host))
  ) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "URL máy chủ VietQR Custom không được trỏ tới dải IP link-local/metadata."
    )
  }

  const env = (process.env.NODE_ENV || "development").trim().toLowerCase()
  const allowPrivate =
    options?.allowPrivate ??
    (env === "development" ||
      env === "test" ||
      process.env.VIETQR_ALLOW_PRIVATE_CUSTOM_URL === "true")

  if (!allowPrivate) {
    const isPrivateHost =
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      (ipVersion === 4 && isPrivateOrLoopbackIpv4(host)) ||
      (ipVersion === 6 && isPrivateOrLoopbackIpv6(host))

    if (isPrivateHost) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "URL máy chủ VietQR Custom ở production không cho phép localhost hoặc IP nội bộ (bật VIETQR_ALLOW_PRIVATE_CUSTOM_URL=true nếu thực sự cần)."
      )
    }
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, "")
  return `${parsed.origin}${cleanPath}`
}

type CachedTokenEntry = {
  token: string
  expiresAtMs: number
}

const REQUEST_TIMEOUT_MS = 15_000

const VIETQR_ERROR_MESSAGES: Record<string, string> = {
  E24: "Không tìm thấy ngân hàng với mã bankCode đã cấu hình.",
  E34: "Nội dung chuyển khoản hoặc mã đơn hàng vượt quá giới hạn ký tự của VietQR.",
  E39: "Chữ ký checkSum gửi sang VietQR không hợp lệ.",
  E42: "Tài khoản đối tác chưa được VietQR cấp quyền API hoàn tiền.",
  E44: "Không tìm thấy mã tham chiếu giao dịch để hoàn tiền.",
  E45: "Số tiền hoàn vượt quá số tiền đã thanh toán.",
  E46: "Dữ liệu gửi lên VietQR không hợp lệ.",
  E51: "Mã ngân hàng (bankCode) không chính xác.",
  E74: "Token truy cập VietQR không hợp lệ hoặc đã hết hạn.",
  E75: "API Test Callback không khả dụng cho tài khoản này.",
  E76: "Tài khoản VietQR chưa đăng ký dịch vụ hoặc đang bị khóa.",
  E77: "Tài khoản ngân hàng chưa được đối tác liên kết trên VietQR.",
  E96: "Không tìm thấy giao dịch trên hệ thống VietQR.",
}

export class VietqrApiError extends MedusaError {
  public readonly statusCode: number
  public readonly errorCode: string | null

  constructor(
    message: string,
    statusCode = 502,
    errorCode: string | null = null
  ) {
    const errorType =
      statusCode >= 400 && statusCode < 500
        ? MedusaError.Types.INVALID_DATA
        : MedusaError.Types.UNEXPECTED_STATE
    super(errorType, message, errorCode ?? undefined)
    this.name = "VietqrApiError"
    this.statusCode = statusCode
    this.errorCode = errorCode
  }
}

export class VietqrClient {
  private readonly tokenCache = new Map<string, CachedTokenEntry>()
  private readonly inFlightTokens = new Map<string, Promise<string>>()

  private getCacheKey(auth: VietqrClientAuthConfig): string {
    return `${auth.environment}:${auth.customBaseUrl ?? ""}:${auth.vietqrUsername}:${auth.vietqrPassword}`
  }

  public clearTokenCache(): void {
    this.tokenCache.clear()
    this.inFlightTokens.clear()
  }

  public getBaseUrl(
    environment: VietqrEnvironment,
    customBaseUrl?: string | null
  ): string {
    if (environment === "custom") {
      const normalized = normalizeCustomVietqrBaseUrl(customBaseUrl)
      if (!normalized) {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "Chưa cấu hình URL máy chủ VietQR Custom (custom_base_url)."
        )
      }
      return normalized
    }
    return VIETQR_BASE_URLS[environment] ?? VIETQR_BASE_URLS.sandbox
  }

  private assertAuthConfig(auth: VietqrClientAuthConfig): void {
    if (!auth.vietqrUsername || !auth.vietqrPassword) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Chưa cấu hình tài khoản kết nối VietQR (vietqrUsername / vietqrPassword)."
      )
    }
  }

  private async fetchJson<T>(
    url: string,
    init: RequestInit
  ): Promise<{ status: number; body: T }> {
    let response: Response
    try {
      response = await fetch(url, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      throw new VietqrApiError(
        `Không thể kết nối tới VietQR (${url}): ${msg}`,
        504
      )
    }

    const rawText = await response.text()
    let parsed: unknown = null
    if (rawText) {
      try {
        parsed = JSON.parse(rawText)
      } catch {
        if (!response.ok) {
          throw new VietqrApiError(
            `VietQR trả về lỗi HTTP ${response.status}: ${rawText.slice(0, 200)}`,
            response.status
          )
        }
        throw new VietqrApiError(
          "Phản hồi từ VietQR không đúng định dạng JSON.",
          502
        )
      }
    }

    if (!response.ok) {
      const errObj =
        parsed && typeof parsed === "object"
          ? (parsed as { message?: unknown; status?: unknown })
          : undefined
      const code =
        typeof errObj?.message === "string" ? errObj.message.trim() : null
      const friendly =
        (code && VIETQR_ERROR_MESSAGES[code]) ||
        (code ? `Lỗi VietQR (${code})` : `VietQR trả về HTTP ${response.status}`)
      throw new VietqrApiError(friendly, response.status, code)
    }

    return { status: response.status, body: parsed as T }
  }

  public async getAccessToken(
    auth: VietqrClientAuthConfig,
    forceRefresh = false
  ): Promise<string> {
    this.assertAuthConfig(auth)
    const key = this.getCacheKey(auth)

    if (!forceRefresh) {
      const cached = this.tokenCache.get(key)
      if (cached && cached.expiresAtMs > Date.now()) {
        return cached.token
      }
    } else {
      this.tokenCache.delete(key)
    }

    const existingPromise = this.inFlightTokens.get(key)
    if (existingPromise) {
      return existingPromise
    }

    const promise = (async () => {
      const basicToken = Buffer.from(
        `${auth.vietqrUsername}:${auth.vietqrPassword}`,
        "utf8"
      ).toString("base64")
      const url = `${this.getBaseUrl(auth.environment, auth.customBaseUrl)}/vqr/api/token_generate`
      const { body } = await this.fetchJson<VietqrTokenResponse>(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Basic ${basicToken}`,
        },
      })

      if (!body?.access_token) {
        throw new VietqrApiError(
          "VietQR không trả về access_token hợp lệ.",
          502
        )
      }

      const expiresInMs =
        typeof body.expires_in === "number" && body.expires_in > 30
          ? (body.expires_in - 30) * 1000
          : VIETQR_OUTBOUND_TOKEN_CACHE_TTL_MS

      this.tokenCache.set(key, {
        token: body.access_token,
        expiresAtMs: Date.now() + expiresInMs,
      })

      return body.access_token
    })().finally(() => {
      this.inFlightTokens.delete(key)
    })

    this.inFlightTokens.set(key, promise)
    return promise
  }

  private async requestWithToken<T>(
    auth: VietqrClientAuthConfig,
    path: string,
    payload: Record<string, unknown>
  ): Promise<T> {
    const url = `${this.getBaseUrl(auth.environment, auth.customBaseUrl)}${path}`
    const token = await this.getAccessToken(auth)

    try {
      const { body } = await this.fetchJson<T>(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      })
      return body
    } catch (error) {
      const isTokenExpired =
        error instanceof VietqrApiError &&
        (error.statusCode === 401 || error.errorCode === "E74")
      if (!isTokenExpired) {
        throw error
      }

      const refreshedToken = await this.getAccessToken(auth, true)
      const { body } = await this.fetchJson<T>(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${refreshedToken}`,
        },
        body: JSON.stringify(payload),
      })
      return body
    }
  }

  public async generateQrCode(
    auth: VietqrClientAuthConfig,
    input: VietqrGenerateQrRequest
  ): Promise<VietqrGenerateQrResponse> {
    const body = await this.requestWithToken<VietqrGenerateQrResponse>(
      auth,
      "/vqr/api/qr/generate-customer",
      input as unknown as Record<string, unknown>
    )

    if (!body?.qrCode) {
      throw new VietqrApiError("VietQR không trả về chuỗi qrCode.", 502)
    }

    return body
  }

  public async checkOrder(
    auth: VietqrClientAuthConfig,
    params: {
      bankAccount: string
      type: "0" | "1"
      value: string
    }
  ): Promise<VietqrCheckOrderItem[]> {
    this.assertAuthConfig(auth)
    const checkSum = md5Hex(`${params.bankAccount}${auth.vietqrUsername}`)

    const body = await this.requestWithToken<
      VietqrCheckOrderItem[] | { status?: string; message?: string }
    >(auth, "/vqr/api/transactions/check-order", {
      bankAccount: params.bankAccount,
      type: params.type,
      value: params.value,
      checkSum,
    })

    if (Array.isArray(body)) {
      return body
    }

    if (body && typeof body === "object" && body.status === "FAILED") {
      if (body.message === "E96") {
        return []
      }
      throw new VietqrApiError(
        (body.message && VIETQR_ERROR_MESSAGES[body.message]) ||
          `Tra soát VietQR thất bại (${body.message || "UNKNOWN"})`,
        400,
        body.message ?? null
      )
    }

    return []
  }

  public async testCallback(
    auth: VietqrClientAuthConfig,
    params: {
      bankAccount: string
      bankCode: string
      content: string
      amount: number
      transType?: "C" | "D"
    }
  ): Promise<{ status: string; message: string }> {
    if (auth.environment === "production") {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        "API Test Callback không được phép gọi trên môi trường Production."
      )
    }

    return this.requestWithToken<{ status: string; message: string }>(
      auth,
      "/vqr/bank/api/test/transaction-callback",
      {
        bankAccount: params.bankAccount,
        bankCode: params.bankCode,
        content: params.content,
        amount: Math.round(params.amount),
        transType: params.transType ?? "C",
      }
    )
  }

  public async refundTransaction(
    auth: VietqrClientAuthConfig,
    params: {
      secretKey: string
      bankCode: string
      bankAccount: string
      referenceNumber: string
      amount: string
      content: string
      multiTimes?: boolean
      terminalCode?: string
      subTerminalCode?: string
    }
  ): Promise<{ status: string; message: string }> {
    const checkSum = md5Hex(
      `${params.secretKey}${params.referenceNumber}${params.amount}${params.bankAccount}`
    )

    const payload: Record<string, unknown> = {
      bankCode: params.bankCode,
      bankAccount: params.bankAccount,
      referenceNumber: params.referenceNumber,
      amount: params.amount,
      content: params.content,
      checkSum,
    }
    if (params.multiTimes !== undefined) {
      payload.multiTimes = params.multiTimes
    }
    if (params.terminalCode) {
      payload.terminalCode = params.terminalCode
    }
    if (params.subTerminalCode) {
      payload.subTerminalCode = params.subTerminalCode
    }

    const body = await this.requestWithToken<{
      status: string
      message: string
    }>(auth, "/vqr/api/transaction/refund", payload)

    if (body?.status !== "SUCCESS") {
      const code = body?.message || null
      throw new VietqrApiError(
        (code && VIETQR_ERROR_MESSAGES[code]) ||
          `Hoàn tiền VietQR thất bại (${code || "UNKNOWN"})`,
        400,
        code
      )
    }

    return body
  }
}

export const sharedVietqrClient = new VietqrClient()
