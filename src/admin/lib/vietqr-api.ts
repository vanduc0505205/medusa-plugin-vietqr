import { formatCurrencyAmount } from "./format-vi"
import { sdk } from "./sdk"

export type VietqrEnvironment = "sandbox" | "production" | "custom"

export type VietqrBankOption = {
  code: string
  bin?: string
  shortName?: string
  name: string
  logo?: string | null
  transferSupported?: boolean
  recommendedForVa?: boolean
}

export type MaskedVietqrConfig = {
  environment: VietqrEnvironment
  custom_base_url: string | null
  bank_code: string
  bank_account: string
  user_bank_name: string
  content_prefix: string
  qr_expire_minutes: number
  terminal_code: string | null
  sub_terminal_code: string | null
  service_code: string | null
  vietqr_username: string
  has_vietqr_password: boolean
  vietqr_password_masked: string | null
  callback_username: string
  has_callback_password: boolean
  callback_password_masked: string | null
  enable_auto_refund: boolean
  has_refund_secret_key: boolean
  refund_secret_key_masked: string | null
  updated_by: string | null
  updated_at: string | null
  env_fallback_active: {
    vietqr_credentials: boolean
    callback_credentials: boolean
    bank_account: boolean
    refund_secret_key: boolean
  }
}

export type VietqrConfigResponse = {
  config: MaskedVietqrConfig
  banks: VietqrBankOption[]
  callback_endpoints: {
    token_generate: string
    transaction_sync: string
  }
}

export type VietqrConfigUpdatePayload = {
  environment?: VietqrEnvironment
  custom_base_url?: string | null
  bank_code?: string | null
  bank_account?: string | null
  user_bank_name?: string | null
  content_prefix?: string | null
  qr_expire_minutes?: number
  terminal_code?: string | null
  sub_terminal_code?: string | null
  service_code?: string | null
  vietqr_username?: string | null
  vietqr_password?: string | null
  callback_username?: string | null
  callback_password?: string | null
  enable_auto_refund?: boolean
  refund_secret_key?: string | null
}

export type VietqrTransactionStatus =
  | "pending"
  | "paid"
  | "amount_mismatch"
  | "expired"
  | "refunded"
  | "cancelled"
  | "failed"

export type AdminVietqrTransaction = {
  id: string
  vietqr_order_id: string
  order_id: string
  order_display_id: number | null
  payment_session_id: string
  reference_number: string | null
  transaction_id: string | null
  bank_code: string
  bank_name: string | null
  bank_account: string
  va_account: string | null
  expected_amount: number
  paid_amount: number | null
  content: string
  status: VietqrTransactionStatus
  last_error: string | null
  expires_at: string
  paid_at: string | null
  last_checked_at: string | null
  metadata: Record<string, unknown> | null
  created_at: string
}

export async function fetchVietqrConfig() {
  return sdk.client.fetch<VietqrConfigResponse>("/admin/vietqr/config", {
    method: "GET",
  })
}

export async function updateVietqrConfig(payload: VietqrConfigUpdatePayload) {
  return sdk.client.fetch<{ config: MaskedVietqrConfig }>(
    "/admin/vietqr/config",
    {
      method: "POST",
      body: payload,
    }
  )
}

export async function testVietqrConnection() {
  return sdk.client.fetch<{
    ok: boolean
    environment: VietqrEnvironment
    message: string
  }>("/admin/vietqr/test-connection", {
    method: "POST",
  })
}

export async function triggerVietqrTestCallback(transactionId: string) {
  return sdk.client.fetch<{
    ok: boolean
    response: { status: string; message: string }
  }>("/admin/vietqr/test-callback", {
    method: "POST",
    body: { transaction_id: transactionId },
  })
}

export async function listAdminVietqrTransactions(params: {
  q?: string
  order_id?: string
  status?: string
  limit?: number
  offset?: number
}) {
  return sdk.client.fetch<{
    transactions: AdminVietqrTransaction[]
    count: number
    limit: number
    offset: number
    order_uses_vietqr?: boolean
    order_status?: string | null
  }>("/admin/vietqr/transactions", {
    method: "GET",
    query: params,
  })
}

export async function generateAdminOrderVietqr(orderId: string) {
  return sdk.client.fetch<{
    order_id: string
    order_display_id: number | null
    payment_status: string
    vietqr: Record<string, unknown> | null
  }>(`/admin/vietqr/orders/${orderId}/generate`, {
    method: "POST",
  })
}

export type AdminVietqrWebhookLog = {
  id: string
  endpoint: string
  http_method: string
  source_ip: string | null
  auth_status: string
  processing_status: string
  http_status_code: number | null
  reference_number: string | null
  vietqr_order_id: string | null
  transaction_id: string | null
  bank_account: string | null
  amount: number | null
  content: string | null
  order_id: string | null
  vietqr_transaction_id: string | null
  error_message: string | null
  headers: Record<string, unknown> | null
  payload: Record<string, unknown> | null
  response_body: Record<string, unknown> | null
  created_at: string
}

export async function listAdminVietqrWebhookLogs(params: {
  q?: string
  endpoint?: string
  processing_status?: string
  vietqr_transaction_id?: string
  order_id?: string
  limit?: number
  offset?: number
}) {
  return sdk.client.fetch<{
    webhook_logs: AdminVietqrWebhookLog[]
    count: number
    limit: number
    offset: number
  }>("/admin/vietqr/webhook-logs", {
    method: "GET",
    query: params,
  })
}

export async function checkAdminVietqrTransaction(id: string) {
  return sdk.client.fetch<{
    checked: boolean
    captured: boolean
    status: VietqrTransactionStatus
  }>(`/admin/vietqr/transactions/${id}/check`, {
    method: "POST",
  })
}

export type ManualConfirmVietqrPayload = {
  reference_number: string
  paid_amount: number
  reason: string
  paid_at?: string | null
}

export async function manualConfirmAdminVietqrTransaction(
  id: string,
  payload: ManualConfirmVietqrPayload
) {
  return sdk.client.fetch<{
    captured: boolean
    status: VietqrTransactionStatus
    transaction: Record<string, unknown>
  }>(`/admin/vietqr/transactions/${id}/manual-confirm`, {
    method: "POST",
    body: payload,
  })
}

export function formatVnd(
  amount: number | null | undefined,
  currencyCode?: string | null
): string {
  return formatCurrencyAmount(amount, currencyCode)
}
