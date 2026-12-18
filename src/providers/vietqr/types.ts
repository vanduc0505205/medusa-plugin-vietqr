import type { VietqrEnvironment } from "../../modules/vietqr/constants"

export type VietqrPaymentProviderOptions = {
  proofSecret: string
  environment?: VietqrEnvironment
  customBaseUrl?: string | null
  vietqrUsername?: string
  vietqrPassword?: string
  bankCode?: string
  bankAccount?: string
  enableAutoRefund?: boolean
  refundSecretKey?: string
}
