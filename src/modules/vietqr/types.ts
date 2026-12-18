import type {
  VietqrEnvironment,
  VietqrTransactionStatus,
} from "./constants"

export type ResolvedVietqrConfig = {
  environment: VietqrEnvironment
  customBaseUrl: string | null
  bankCode: string
  bankAccount: string
  userBankName: string
  contentPrefix: string
  qrExpireMinutes: number
  terminalCode: string | null
  subTerminalCode: string | null
  serviceCode: string | null
  vietqrUsername: string
  vietqrPassword: string
  callbackUsername: string
  callbackPassword: string
  callbackJwtSecret: string
  enableAutoRefund: boolean
  refundSecretKey: string | null
  hasDbConfig: boolean
}

export type MaskedVietqrConfigDto = {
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
  updated_at: string | Date | null
  env_fallback_active: {
    vietqr_credentials: boolean
    callback_credentials: boolean
    bank_account: boolean
    refund_secret_key: boolean
  }
}

export type UpdateVietqrConfigInput = {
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
  updated_by?: string | null
}

export type VietqrTokenResponse = {
  access_token: string
  token_type: string
  expires_in: number
}

export type VietqrGenerateQrRequest = {
  bankCode: string
  bankAccount: string
  userBankName: string
  content: string
  qrType: 0 | 1 | 3
  amount?: string | number
  orderId?: string
  transType?: "C" | "D"
  terminalCode?: string
  subTerminalCode?: string
  serviceCode?: string
  urlLink?: string
  note?: string
  sign?: string
  additionalData?: Array<Record<string, unknown>>
}

export type VietqrGenerateQrResponse = {
  bankCode: string
  bankName?: string
  bankAccount: string
  userBankName: string
  amount?: string | number
  content: string
  qrCode: string
  imgId?: string
  existing?: number
  transactionId?: string
  transactionRefId?: string
  qrLink?: string
  terminalCode?: string | null
  subTerminalCode?: string | null
  serviceCode?: string | null
  orderId?: string
  vaAccount?: string | null
}

export type VietqrCheckOrderItem = {
  referenceNumber: string
  orderId: string
  amount: number
  content: string
  transType: string
  status: 0 | 1 | 2
  type: number
  timeCreated?: number
  timePaid?: number
  terminalCode?: string | null
  note?: string | null
  refundCount?: number
  amountRefunded?: number
}

export type VietqrTransactionSyncPayload = {
  bankaccount: string
  amount: number
  transType: "C" | "D" | string
  content: string
  transactionid: string
  transactiontime: number
  referencenumber: string
  orderId?: string
  terminalCode?: string | null
  subTerminalCode?: string | null
  serviceCode?: string | null
  urlLink?: string | null
  sign?: string | null
}

export type PublicVietqrTransactionDto = {
  id: string
  vietqr_order_id: string
  bank_code: string
  bank_name: string | null
  bank_account: string
  va_account: string | null
  user_bank_name: string
  amount: number
  paid_amount: number | null
  currency_code: string
  content: string
  qr_code: string
  qr_link: string | null
  qr_image_url: string
  qr_download_url: string
  status: VietqrTransactionStatus
  reference_number: string | null
  expires_at: string | Date
  paid_at: string | Date | null
  last_checked_at: string | Date | null
}
