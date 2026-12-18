import crypto from "node:crypto"
import { VIETQR_DEFAULT_CONTENT_PREFIX } from "../constants"
import { normalizeVietqrBankCode } from "./banks"

const MAX_VIETQR_ORDER_ID_LENGTH = 13
const MAX_VIETQR_CONTENT_LENGTH = 23
const MAX_PREFIX_LENGTH = 6

export function buildVietqrQuickLinkUrl(params: {
  bankCode: string
  bankAccount: string
  amount?: number | string | null
  content?: string | null
  accountName?: string | null
  template?: "compact" | "compact2" | "qr_only" | "print"
  format?: "svg" | "png"
}): string {
  const bank = normalizeVietqrBankCode(params.bankCode)
  const account = params.bankAccount.trim()
  const template = params.template ?? "compact2"
  const format = params.format ?? "svg"

  const url = new URL(
    `https://img.vietqr.io/image/${encodeURIComponent(bank)}-${encodeURIComponent(account)}-${template}.${format}`
  )

  const numericAmount =
    params.amount !== null && params.amount !== undefined && params.amount !== ""
      ? Number(params.amount)
      : Number.NaN
  if (Number.isFinite(numericAmount) && numericAmount > 0) {
    url.searchParams.set("amount", String(Math.round(numericAmount)))
  }

  const trimmedContent = params.content?.trim()
  if (trimmedContent) {
    url.searchParams.set("addInfo", trimmedContent)
  }

  const trimmedAccountName = params.accountName?.trim()
  if (trimmedAccountName) {
    url.searchParams.set("accountName", trimmedAccountName)
  }

  return url.toString()
}

export function stripVietnameseDiacritics(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
}

export function sanitizeAlnumUpper(input: string): string {
  return stripVietnameseDiacritics(input)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
}

export function sanitizeUserBankName(input: string): string {
  return stripVietnameseDiacritics(input)
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

export function sanitizeContentPrefix(prefix?: string | null): string {
  const cleaned = sanitizeAlnumUpper(prefix || VIETQR_DEFAULT_CONTENT_PREFIX)
  if (!cleaned) {
    return VIETQR_DEFAULT_CONTENT_PREFIX
  }
  return cleaned.slice(0, MAX_PREFIX_LENGTH)
}

/**
 * Generates a VietQR-compliant orderId strictly <= 13 uppercase ASCII [A-Z0-9] chars
 * to satisfy VietQR E34 validation rules.
 */
export function buildVietqrOrderId(
  prefix: string | null | undefined,
  displayId: number | string | null | undefined,
  nonce?: string
): string {
  const cleanPrefix = sanitizeContentPrefix(prefix).slice(0, 4)
  const cleanDisplay =
    displayId !== null && displayId !== undefined
      ? sanitizeAlnumUpper(String(displayId))
      : ""
  const randomNonce =
    sanitizeAlnumUpper(
      nonce ?? crypto.randomBytes(3).toString("hex")
    ).slice(0, 4) || "0001"

  const maxDisplayLen = Math.max(
    1,
    MAX_VIETQR_ORDER_ID_LENGTH - cleanPrefix.length - randomNonce.length
  )
  const truncatedDisplay = cleanDisplay.slice(-maxDisplayLen)

  const combined = `${cleanPrefix}${truncatedDisplay}${randomNonce}`
  return combined.slice(0, MAX_VIETQR_ORDER_ID_LENGTH)
}

/**
 * Generates a VietQR-compliant transfer memo strictly <= 23 ASCII [A-Z0-9 ] chars
 * without diacritics or special characters (VietQR E34 rule).
 */
export function buildVietqrContent(
  prefix: string | null | undefined,
  vietqrOrderId: string
): string {
  const cleanOrderId = sanitizeAlnumUpper(vietqrOrderId).slice(
    0,
    MAX_VIETQR_ORDER_ID_LENGTH
  )
  const cleanPrefix = sanitizeContentPrefix(prefix)

  const candidateWithPrefix = `TT ${cleanPrefix} ${cleanOrderId}`
  if (candidateWithPrefix.length <= MAX_VIETQR_CONTENT_LENGTH) {
    return candidateWithPrefix
  }

  const candidateCompact = `TT ${cleanOrderId}`
  if (candidateCompact.length <= MAX_VIETQR_CONTENT_LENGTH) {
    return candidateCompact
  }

  return cleanOrderId.slice(0, MAX_VIETQR_CONTENT_LENGTH)
}

/**
 * Fallback extractor when a bank forwards the transfer memo (`content`)
 * without populating `orderId` in transaction-sync.
 */
export function extractVietqrOrderIdFromContent(
  content: string,
  prefix?: string | null
): string | null {
  const normalized = stripVietnameseDiacritics(content).toUpperCase()
  const cleanPrefix = sanitizeContentPrefix(prefix).slice(0, 4)
  if (cleanPrefix) {
    const prefixedRegex = new RegExp(`\\b(${cleanPrefix}[A-Z0-9]{3,9})\\b`)
    const match = normalized.match(prefixedRegex)
    if (match?.[1]) {
      return match[1]
    }
  }
  const tokens = normalized.match(/\b[A-Z0-9]{6,13}\b/g)
  if (!tokens || tokens.length === 0) {
    return null
  }
  return tokens[tokens.length - 1]
}

export function toPublicVietqrTransactionDto(
  tx: {
    id: string
    vietqr_order_id: string
    bank_code: string
    bank_name?: string | null
    bank_account: string
    va_account?: string | null
    user_bank_name: string
    expected_amount: number | string
    paid_amount?: number | string | null
    content: string
    qr_code: string
    qr_link?: string | null
    status: string
    reference_number?: string | null
    expires_at: string | Date
    paid_at?: string | Date | null
    last_checked_at?: string | Date | null
  },
  currencyCode = "vnd"
) {
  const accountForQr = tx.va_account || tx.bank_account
  return {
    id: tx.id,
    vietqr_order_id: tx.vietqr_order_id,
    bank_code: tx.bank_code,
    bank_name: tx.bank_name ?? null,
    bank_account: tx.bank_account,
    va_account: tx.va_account ?? null,
    user_bank_name: tx.user_bank_name,
    amount: Number(tx.expected_amount),
    paid_amount:
      tx.paid_amount !== null && tx.paid_amount !== undefined
        ? Number(tx.paid_amount)
        : null,
    currency_code: currencyCode.toLowerCase(),
    content: tx.content,
    qr_code: tx.qr_code,
    qr_link: tx.qr_link ?? null,
    qr_image_url: buildVietqrQuickLinkUrl({
      bankCode: tx.bank_code,
      bankAccount: accountForQr,
      amount: tx.expected_amount,
      content: tx.content,
      accountName: tx.user_bank_name,
      template: "compact2",
      format: "svg",
    }),
    qr_download_url: buildVietqrQuickLinkUrl({
      bankCode: tx.bank_code,
      bankAccount: accountForQr,
      amount: tx.expected_amount,
      content: tx.content,
      accountName: tx.user_bank_name,
      template: "compact2",
      format: "png",
    }),
    status: tx.status as import("../constants").VietqrTransactionStatus,
    reference_number: tx.reference_number ?? null,
    expires_at: tx.expires_at,
    paid_at: tx.paid_at ?? null,
    last_checked_at: tx.last_checked_at ?? null,
  }
}
