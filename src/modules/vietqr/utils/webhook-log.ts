import type VietqrModuleService from "../service"

const MAX_HEADER_VALUE_LEN = 300

const ALLOWED_HEADER_KEYS = new Set([
  "host",
  "content-type",
  "content-length",
  "user-agent",
  "x-forwarded-for",
  "x-real-ip",
  "cf-connecting-ip",
  "x-request-id",
  "accept",
])

export function redactWebhookHeaders(
  headers: Record<string, unknown> | undefined | null
): Record<string, string> {
  if (!headers || typeof headers !== "object") {
    return {}
  }

  const out: Record<string, string> = {}
  for (const [rawKey, rawVal] of Object.entries(headers)) {
    const key = rawKey.toLowerCase()
    const valStr = Array.isArray(rawVal)
      ? rawVal.map(String).join(", ")
      : typeof rawVal === "string"
        ? rawVal
        : rawVal !== undefined && rawVal !== null
          ? String(rawVal)
          : ""

    if (!valStr) {
      continue
    }

    if (key === "authorization") {
      if (/^Bearer\s+/i.test(valStr)) {
        out[key] = "Bearer ***"
      } else if (/^Basic\s+/i.test(valStr)) {
        out[key] = "Basic ***"
      } else {
        out[key] = "***"
      }
      continue
    }

    if (
      key === "cookie" ||
      key === "set-cookie" ||
      key === "x-api-key" ||
      key.includes("secret") ||
      key.includes("token") ||
      key.includes("password")
    ) {
      continue
    }

    if (ALLOWED_HEADER_KEYS.has(key)) {
      out[key] = valStr.slice(0, MAX_HEADER_VALUE_LEN)
    }
  }

  return out
}

export function extractSourceIp(req: {
  headers?: Record<string, unknown>
  ip?: string
  socket?: { remoteAddress?: string }
}): string | null {
  const cfIp = req.headers?.["cf-connecting-ip"]
  if (typeof cfIp === "string" && cfIp.trim()) {
    return cfIp.trim()
  }

  const forwarded = req.headers?.["x-forwarded-for"]
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0]?.trim() || null
  }
  if (Array.isArray(forwarded) && typeof forwarded[0] === "string") {
    return forwarded[0].split(",")[0]?.trim() || null
  }

  const realIp = req.headers?.["x-real-ip"]
  if (typeof realIp === "string" && realIp.trim()) {
    return realIp.trim()
  }

  return req.ip || req.socket?.remoteAddress || null
}

function readOptionalText(
  obj: Record<string, unknown>,
  keys: string[],
  maxLen = 255
): string | null {
  for (const k of keys) {
    const val = obj[k]
    if (typeof val === "string" && val.trim()) {
      return val.trim().slice(0, maxLen)
    }
  }
  return null
}

export function extractWebhookPreviewFields(body: unknown): {
  reference_number: string | null
  vietqr_order_id: string | null
  transaction_id: string | null
  bank_account: string | null
  amount: number | null
  content: string | null
} {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {
      reference_number: null,
      vietqr_order_id: null,
      transaction_id: null,
      bank_account: null,
      amount: null,
      content: null,
    }
  }

  const obj = body as Record<string, unknown>
  const rawAmount = obj.amount
  const parsedAmount =
    typeof rawAmount === "number"
      ? rawAmount
      : typeof rawAmount === "string" && rawAmount.trim() !== ""
        ? Number(rawAmount)
        : Number.NaN

  return {
    reference_number: readOptionalText(obj, [
      "referencenumber",
      "referenceNumber",
      "reference_number",
    ]),
    vietqr_order_id: readOptionalText(obj, ["orderId", "order_id"]),
    transaction_id: readOptionalText(obj, [
      "transactionid",
      "transactionId",
      "transaction_id",
    ]),
    bank_account: readOptionalText(obj, [
      "bankaccount",
      "bankAccount",
      "bank_account",
    ]),
    amount:
      Number.isFinite(parsedAmount) && parsedAmount >= 0
        ? Math.round(parsedAmount)
        : null,
    content: readOptionalText(obj, ["content"], 500),
  }
}

export function toJsonSafePayload(body: unknown): Record<string, unknown> | null {
  if (body === undefined || body === null) {
    return null
  }
  if (typeof body === "object" && !Array.isArray(body)) {
    return body as Record<string, unknown>
  }
  return { raw: body }
}

export async function safeCreateWebhookLog(
  vietqrService: VietqrModuleService,
  data: {
    endpoint: string
    http_method?: string
    source_ip?: string | null
    auth_status?: string
    processing_status?: string
    http_status_code?: number | null
    reference_number?: string | null
    vietqr_order_id?: string | null
    transaction_id?: string | null
    bank_account?: string | null
    amount?: number | null
    content?: string | null
    headers?: Record<string, unknown> | null
    payload?: Record<string, unknown> | null
  }
): Promise<{ id: string } | null> {
  try {
    return await vietqrService.createVietqrWebhookLogs(data)
  } catch {
    return null
  }
}

export async function safeUpdateWebhookLog(
  vietqrService: VietqrModuleService,
  id: string | undefined | null,
  data: {
    auth_status?: string
    processing_status?: string
    http_status_code?: number | null
    order_id?: string | null
    vietqr_transaction_id?: string | null
    error_message?: string | null
    response_body?: Record<string, unknown> | null
  }
): Promise<void> {
  if (!id) {
    return
  }
  try {
    await vietqrService.updateVietqrWebhookLogs({
      id,
      ...data,
    })
  } catch {
    // Non-fatal: webhook logging failures must never break payment webhook responses
  }
}
