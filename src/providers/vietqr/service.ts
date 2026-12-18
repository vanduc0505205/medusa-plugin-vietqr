import crypto from "node:crypto"
import type {
  AuthorizePaymentInput,
  AuthorizePaymentOutput,
  BigNumberInput,
  CancelPaymentInput,
  CancelPaymentOutput,
  CapturePaymentInput,
  CapturePaymentOutput,
  DeletePaymentInput,
  DeletePaymentOutput,
  GetPaymentStatusInput,
  GetPaymentStatusOutput,
  InitiatePaymentInput,
  InitiatePaymentOutput,
  Logger,
  ProviderWebhookPayload,
  RefundPaymentInput,
  RefundPaymentOutput,
  RetrievePaymentInput,
  RetrievePaymentOutput,
  UpdatePaymentInput,
  UpdatePaymentOutput,
  WebhookActionResult,
} from "@medusajs/framework/types"
import {
  AbstractPaymentProvider,
  BigNumber,
  MedusaError,
  PaymentActions,
  PaymentSessionStatus,
} from "@medusajs/framework/utils"
import { verifyPaymentProof } from "../../modules/vietqr/utils/crypto"
import { resolveLiveVietqrConfig } from "../../modules/vietqr/utils/runtime-config-bridge"
import { sharedVietqrClient } from "../../modules/vietqr/utils/vietqr-client"
import type { VietqrPaymentProviderOptions } from "./types"

type InjectedDependencies = {
  logger?: Logger
}

class VietqrPaymentProviderService extends AbstractPaymentProvider<VietqrPaymentProviderOptions> {
  static identifier = "vietqr"

  protected logger_?: Logger
  protected options_: VietqrPaymentProviderOptions

  constructor(
    container: InjectedDependencies,
    options: VietqrPaymentProviderOptions
  ) {
    super(container, options)
    this.logger_ = container.logger
    this.options_ = options
  }

  static validateOptions(options: Record<string, unknown>): void | never {
    if (
      typeof options?.proofSecret !== "string" ||
      options.proofSecret.trim().length === 0
    ) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "VietQR payment provider requires a non-empty proofSecret option."
      )
    }
  }

  private extractNumericAmount(raw: unknown): number {
    if (raw === null || raw === undefined || raw === "") {
      return Number.NaN
    }
    try {
      if (
        typeof raw === "number" ||
        typeof raw === "string" ||
        typeof raw === "object"
      ) {
        return new BigNumber(raw as BigNumberInput).numeric
      }
    } catch {
      // Fall through to standard Number coercion
    }
    return Number(raw)
  }

  private hasValidProof(
    data: Record<string, unknown> | undefined,
    fallbackSessionId?: string,
    requiredAmount?: number
  ): boolean {
    if (!data || data.vietqr_verified !== true) {
      return false
    }
    const sessionId =
      fallbackSessionId ||
      (typeof data.vietqr_session_id === "string"
        ? data.vietqr_session_id
        : undefined) ||
      (typeof data.session_id === "string" ? data.session_id : undefined)

    const proofOk = verifyPaymentProof(this.options_.proofSecret, data.vietqr_proof, {
      sessionId,
      referenceNumber: data.vietqr_reference_number,
      amount: data.vietqr_paid_amount,
    })
    if (!proofOk) {
      return false
    }

    if (
      typeof requiredAmount === "number" &&
      Number.isFinite(requiredAmount) &&
      requiredAmount > 0
    ) {
      const paidAmount = this.extractNumericAmount(data.vietqr_paid_amount)
      if (
        !Number.isFinite(paidAmount) ||
        Math.round(paidAmount) < Math.round(requiredAmount)
      ) {
        return false
      }
    }

    return true
  }

  private scrubVerificationFields(
    data: Record<string, unknown>
  ): Record<string, unknown> {
    const rest = { ...data }
    delete rest.client
    return {
      ...rest,
      provider: "vietqr",
      vietqr_verified: false,
      vietqr_proof: null,
      vietqr_session_id: null,
      vietqr_reference_number: null,
      vietqr_paid_amount: null,
    }
  }

  async initiatePayment(
    input: InitiatePaymentInput
  ): Promise<InitiatePaymentOutput> {
    const currency = input.currency_code?.toLowerCase()
    if (currency !== "vnd") {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Thanh toán VietQR chỉ hỗ trợ đơn vị tiền tệ VND."
      )
    }

    const sessionId =
      typeof input.data?.session_id === "string"
        ? input.data.session_id
        : undefined

    const externalId =
      sessionId ||
      `vq_sess_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`

    return {
      id: externalId,
      data: this.scrubVerificationFields({
        session_id: sessionId ?? null,
        amount: this.extractNumericAmount(input.amount),
        currency_code: currency,
      }),
    }
  }

  async authorizePayment(
    input: AuthorizePaymentInput
  ): Promise<AuthorizePaymentOutput> {
    const data = { ...(input.data ?? {}) }
    const expectedSessionId =
      input.context?.idempotency_key ||
      (typeof data.session_id === "string" ? data.session_id : undefined)
    const expectedAmount = this.extractNumericAmount(data.amount)

    if (
      this.hasValidProof(
        data,
        expectedSessionId,
        Number.isFinite(expectedAmount) ? expectedAmount : undefined
      )
    ) {
      return {
        status: PaymentSessionStatus.AUTHORIZED,
        data: {
          ...data,
          authorized_at:
            typeof data.authorized_at === "string"
              ? data.authorized_at
              : new Date().toISOString(),
        },
      }
    }

    // Order is placed first with "awaiting" payment status; VietQR callback
    // or Check Transaction will authorize & capture asynchronously.
    return {
      status: PaymentSessionStatus.PENDING_AUTHORIZATION,
      data: this.scrubVerificationFields(data),
    }
  }

  async capturePayment(
    input: CapturePaymentInput
  ): Promise<CapturePaymentOutput> {
    const data = { ...(input.data ?? {}) }
    const expectedSessionId =
      (typeof data.vietqr_session_id === "string"
        ? data.vietqr_session_id
        : undefined) ||
      (typeof data.session_id === "string" ? data.session_id : undefined)
    const expectedAmount = this.extractNumericAmount(data.amount)

    if (
      !this.hasValidProof(
        data,
        expectedSessionId,
        Number.isFinite(expectedAmount) ? expectedAmount : undefined
      )
    ) {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        "Không thể xác nhận thu tiền VietQR khi chưa có bằng chứng giao dịch hợp lệ."
      )
    }

    return {
      data: {
        ...data,
        captured_at: new Date().toISOString(),
      },
    }
  }

  async updatePayment(input: UpdatePaymentInput): Promise<UpdatePaymentOutput> {
    const data = { ...(input.data ?? {}) }
    const sessionId =
      (typeof data.vietqr_session_id === "string"
        ? data.vietqr_session_id
        : undefined) ||
      (typeof data.session_id === "string" ? data.session_id : undefined)
    const nextAmount = this.extractNumericAmount(input.amount)

    const baseData = this.hasValidProof(
      data,
      sessionId,
      Number.isFinite(nextAmount) ? nextAmount : undefined
    )
      ? data
      : this.scrubVerificationFields(data)

    return {
      data: {
        ...baseData,
        amount: nextAmount,
        currency_code: input.currency_code?.toLowerCase() ?? "vnd",
      },
    }
  }

  async cancelPayment(input: CancelPaymentInput): Promise<CancelPaymentOutput> {
    return {
      data: {
        ...(input.data ?? {}),
        cancelled_at: new Date().toISOString(),
      },
    }
  }

  async deletePayment(input: DeletePaymentInput): Promise<DeletePaymentOutput> {
    return {
      data: {
        ...(input.data ?? {}),
        deleted_at: new Date().toISOString(),
      },
    }
  }

  async retrievePayment(
    input: RetrievePaymentInput
  ): Promise<RetrievePaymentOutput> {
    return {
      data: input.data ?? {},
    }
  }

  async getPaymentStatus(
    input: GetPaymentStatusInput
  ): Promise<GetPaymentStatusOutput> {
    const data = input.data ?? {}

    if (typeof data.captured_at === "string" && data.captured_at) {
      return { status: PaymentSessionStatus.CAPTURED, data }
    }
    if (typeof data.cancelled_at === "string" && data.cancelled_at) {
      return { status: PaymentSessionStatus.CANCELED, data }
    }
    if (this.hasValidProof(data)) {
      return { status: PaymentSessionStatus.AUTHORIZED, data }
    }

    return { status: PaymentSessionStatus.PENDING, data }
  }

  async refundPayment(input: RefundPaymentInput): Promise<RefundPaymentOutput> {
    const data = { ...(input.data ?? {}) }
    const rawAmount = this.extractNumericAmount(input.amount)
    const refundAmount = Math.round(rawAmount)

    if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Số tiền hoàn phải lớn hơn 0."
      )
    }

    const liveConfig = await resolveLiveVietqrConfig().catch(() => null)
    const enableAutoRefund = liveConfig
      ? liveConfig.enableAutoRefund
      : Boolean(this.options_.enableAutoRefund)

    if (!enableAutoRefund) {
      return {
        data: {
          ...data,
          last_refund_mode: "manual",
          last_refund_amount: refundAmount,
          last_refund_at: new Date().toISOString(),
        },
      }
    }

    const environment =
      liveConfig?.environment ?? this.options_.environment ?? "sandbox"
    const customBaseUrl =
      liveConfig?.customBaseUrl ?? this.options_.customBaseUrl ?? null
    const vietqrUsername =
      liveConfig?.vietqrUsername || this.options_.vietqrUsername
    const vietqrPassword =
      liveConfig?.vietqrPassword || this.options_.vietqrPassword
    const refundSecretKey =
      liveConfig?.refundSecretKey ?? this.options_.refundSecretKey

    const referenceNumber =
      typeof data.vietqr_reference_number === "string"
        ? data.vietqr_reference_number
        : ""
    const bankCode =
      (typeof data.vietqr_bank_code === "string"
        ? data.vietqr_bank_code
        : undefined) ||
      liveConfig?.bankCode ||
      this.options_.bankCode
    const bankAccount =
      (typeof data.vietqr_bank_account === "string"
        ? data.vietqr_bank_account
        : undefined) ||
      liveConfig?.bankAccount ||
      this.options_.bankAccount

    if (
      !refundSecretKey ||
      !vietqrUsername ||
      !vietqrPassword ||
      !bankCode ||
      !bankAccount ||
      !referenceNumber
    ) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Thiếu thông tin cấu hình hoàn tiền tự động VietQR (refundSecretKey, credentials, bankCode, bankAccount hoặc referenceNumber)."
      )
    }

    const auth = {
      environment,
      customBaseUrl,
      vietqrUsername,
      vietqrPassword,
    }

    const orders = await sharedVietqrClient.checkOrder(auth, {
      bankAccount,
      type: "1",
      value: referenceNumber,
    })
    const matched = orders.find(
      (item) => item.referenceNumber === referenceNumber
    )
    if (!matched || matched.status !== 1) {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        `Giao dịch ${referenceNumber} chưa ở trạng thái đã thanh toán trên VietQR nên không thể hoàn tiền.`
      )
    }

    const alreadyRefunded = Number(matched.amountRefunded ?? 0)
    const matchedTotal = Number(matched.amount)
    if (
      Number.isFinite(matchedTotal) &&
      matchedTotal > 0 &&
      alreadyRefunded + refundAmount > matchedTotal
    ) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Tổng số tiền hoàn vượt quá giá trị giao dịch đã thanh toán trên VietQR."
      )
    }

    const refundRes = await sharedVietqrClient.refundTransaction(auth, {
      secretKey: refundSecretKey,
      bankCode,
      bankAccount,
      referenceNumber,
      amount: String(refundAmount),
      content: `HOAN TIEN ${referenceNumber}`.slice(0, 23),
      multiTimes: true,
    })

    return {
      data: {
        ...data,
        last_refund_mode: "api",
        last_refund_amount: refundAmount,
        last_refund_reference: refundRes.message,
        last_refund_at: new Date().toISOString(),
      },
    }
  }

  async getWebhookActionAndData(
    payload: ProviderWebhookPayload["payload"]
  ): Promise<WebhookActionResult> {
    const data = payload.data ?? {}
    const sessionId =
      typeof data.session_id === "string" ? data.session_id : ""
    const amount = this.extractNumericAmount(data.amount ?? 0)

    if (!sessionId || !Number.isFinite(amount) || amount <= 0) {
      return {
        action: PaymentActions.NOT_SUPPORTED,
        data: {
          session_id: "",
          amount: new BigNumber(0),
        },
      }
    }

    if (this.hasValidProof(data, sessionId, amount)) {
      return {
        action: PaymentActions.SUCCESSFUL,
        data: {
          session_id: sessionId,
          amount: new BigNumber(amount),
        },
      }
    }

    return {
      action: PaymentActions.NOT_SUPPORTED,
      data: {
        session_id: sessionId,
        amount: new BigNumber(amount),
      },
    }
  }
}

export default VietqrPaymentProviderService
