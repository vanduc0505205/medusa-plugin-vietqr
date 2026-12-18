import crypto from "node:crypto"
import type { MedusaContainer } from "@medusajs/framework/types"
import {
  ContainerRegistrationKeys,
  MedusaError,
  Modules,
  PaymentActions,
} from "@medusajs/framework/utils"
import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"
import {
  cancelOrderWorkflow,
  processPaymentWorkflow,
} from "@medusajs/medusa/core-flows"
import { VIETQR_EVENTS, VIETQR_MODULE } from "../../../modules/vietqr"
import { handleVietqrOrderCanceled } from "../../../subscribers/vietqr-order-canceled"
import type VietqrModuleService from "../../../modules/vietqr/service"
import {
  getDefaultVietqrContentPrefix,
  shouldAutoCancelExpiredVietqrOrders,
} from "../../../modules/vietqr/utils/plugin-options"
import type {
  MaskedVietqrConfigDto,
  PublicVietqrTransactionDto,
  ResolvedVietqrConfig,
  UpdateVietqrConfigInput,
  VietqrTransactionSyncPayload,
} from "../../../modules/vietqr/types"
import {
  findVietqrBank,
  getVietqrBanks,
} from "../../../modules/vietqr/utils/banks"
import {
  signGuestOrderAccessToken,
  signPaymentProof,
  verifyGuestOrderAccessToken,
} from "../../../modules/vietqr/utils/crypto"
import {
  buildVietqrContent,
  buildVietqrOrderId,
  buildVietqrQuickLinkUrl,
  extractVietqrOrderIdFromContent,
  sanitizeUserBankName,
  toPublicVietqrTransactionDto,
} from "../../../modules/vietqr/utils/formatter"
import { withVietqrKeyLock } from "../../../modules/vietqr/utils/lock"
import { emitVietqrOrderEvent } from "../../../modules/vietqr/utils/order-events"
import {
  sharedVietqrClient,
  VietqrApiError,
} from "../../../modules/vietqr/utils/vietqr-client"

const MAX_ERROR_MESSAGE_LENGTH = 1000

function formatErrorMessage(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : String(error)
  const trimmed = raw.trim() || "Lỗi không xác định khi khởi tạo giao dịch VietQR."
  return trimmed.slice(0, MAX_ERROR_MESSAGE_LENGTH)
}

export type GenerateVietqrForOrderInput = {
  order_id: string
  force_regenerate?: boolean
}

export type GenerateVietqrForOrderOutput = {
  order_id: string
  order_display_id: number | null
  payment_status: string
  currency_code: string
  amount: number
  vietqr: PublicVietqrTransactionDto | null
}

export type ProcessVietqrCallbackOutput = {
  accepted: boolean
  duplicate?: boolean
  ignored?: boolean
  mismatch?: boolean
  reftransactionid: string
  order_id?: string
  vietqr_transaction_id?: string
}

export type ReconcileVietqrInput = {
  transaction_id?: string
  order_id?: string
}

export type ReconcileVietqrOutput = {
  checked: boolean
  captured: boolean
  status: string
  transaction: PublicVietqrTransactionDto | null
}

type OrderPaymentSessionGraphRow = {
  id: string
  provider_id: string
  status: string
  amount: number | string
  data?: Record<string, unknown> | null
}

type OrderPaymentGraphRow = {
  id: string
  provider_id: string
  captured_at?: string | Date | null
}

type OrderPaymentCollectionGraphRow = {
  id: string
  status: string
  amount: number | string
  payment_sessions?: OrderPaymentSessionGraphRow[]
  payments?: OrderPaymentGraphRow[]
}

type OrderGraphRow = {
  id: string
  display_id?: number | null
  status?: string
  currency_code: string
  total: number | string
  payment_status?: string
  payment_collections?: OrderPaymentCollectionGraphRow[]
}

function isVietqrProviderId(providerId?: string | null): boolean {
  return Boolean(providerId && providerId.startsWith("pp_vietqr_"))
}

function canExposePublicVietqrDto(
  tx?: {
    status?: string
    bank_code?: string | null
    bank_account?: string | null
  } | null
): boolean {
  return Boolean(
    tx &&
      tx.status !== "failed" &&
      tx.bank_code?.trim() &&
      tx.bank_account?.trim()
  )
}

function normalizeBankAccount(value?: string | null): string {
  return (value ?? "").replace(/\s+/g, "").toUpperCase()
}

function normalizeEpochMs(ts?: number | null): Date {
  if (typeof ts !== "number" || !Number.isFinite(ts) || ts <= 0) {
    return new Date()
  }
  const ms = ts < 1_000_000_000_000 ? ts * 1000 : ts
  return new Date(ms)
}

function isUniqueConstraintViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false
  }
  const errObj = error as { code?: unknown; message?: unknown }
  if (errObj.code === "23505") {
    return true
  }
  const msg = typeof errObj.message === "string" ? errObj.message.toLowerCase() : ""
  return (
    msg.includes("duplicate key") ||
    msg.includes("unique constraint") ||
    msg.includes("unique violation")
  )
}

export type StoreVietqrGuestAuth = {
  token?: string | null
  email?: string | null
}

export function extractStoreVietqrGuestAuth(req: {
  headers?: Record<string, string | string[] | undefined>
  query?: Record<string, unknown>
}): StoreVietqrGuestAuth {
  const headerToken = req.headers?.["x-vietqr-guest-token"]
  const queryToken = req.query?.guest_token
  const token =
    typeof headerToken === "string"
      ? headerToken
      : typeof queryToken === "string"
        ? queryToken
        : null
  const headerEmail = req.headers?.["x-vietqr-order-email"]
  const email = typeof headerEmail === "string" ? headerEmail : null
  return { token, email }
}

export async function resolveStoreVietqrOrderAccess(
  container: MedusaContainer,
  orderId: string,
  actorId?: string | null,
  guestAuth?: StoreVietqrGuestAuth
): Promise<{
  is_guest: boolean
  guest_access_token: string | null
  order_status: string | null
}> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data: orders } = await query.graph({
    entity: "order",
    fields: ["id", "status", "customer_id", "email", "customer.has_account"],
    filters: { id: orderId },
  })

  const order = orders[0] as
    | {
        id: string
        status?: string | null
        customer_id?: string | null
        email?: string | null
        customer?: { has_account?: boolean | null } | null
      }
    | undefined

  if (!order) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      `Không tìm thấy đơn hàng ${orderId}.`
    )
  }

  const orderStatus = order.status ?? null

  if (order.customer_id && order.customer?.has_account === true) {
    if (!actorId || actorId !== order.customer_id) {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        "Bạn không có quyền truy cập thông tin thanh toán của đơn hàng này."
      )
    }
    return {
      is_guest: false,
      guest_access_token: null,
      order_status: orderStatus,
    }
  }

  if (actorId && order.customer_id && actorId !== order.customer_id) {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "Bạn không có quyền truy cập thông tin thanh toán của đơn hàng này."
    )
  }

  if (actorId && order.customer_id && actorId === order.customer_id) {
    return {
      is_guest: false,
      guest_access_token: null,
      order_status: orderStatus,
    }
  }

  const vietqrService = container.resolve<VietqrModuleService>(VIETQR_MODULE)
  const resolvedConfig = await vietqrService.getResolvedConfig()
  const orderEmail = order.email?.trim() ?? ""

  const tokenOk = verifyGuestOrderAccessToken(
    resolvedConfig.callbackJwtSecret,
    guestAuth?.token,
    order.id,
    orderEmail
  )
  const emailOk = Boolean(
    orderEmail &&
      guestAuth?.email?.trim() &&
      guestAuth.email.trim().toLowerCase() === orderEmail.toLowerCase()
  )

  if (!tokenOk && !emailOk) {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "Vui lòng xác thực quyền truy cập đơn hàng để xem thanh toán VietQR."
    )
  }

  return {
    is_guest: true,
    guest_access_token: orderEmail
      ? signGuestOrderAccessToken(
          resolvedConfig.callbackJwtSecret,
          order.id,
          orderEmail
        )
      : null,
    order_status: orderStatus,
  }
}

export async function assertStoreVietqrOrderAccess(
  container: MedusaContainer,
  orderId: string,
  actorId?: string | null,
  guestAuth?: StoreVietqrGuestAuth
): Promise<void> {
  await resolveStoreVietqrOrderAccess(container, orderId, actorId, guestAuth)
}

async function withOrderPaymentLock<T>(
  container: MedusaContainer,
  orderId: string | undefined,
  txId: string,
  job: () => Promise<T>
): Promise<T> {
  const runWithLocalLock = () => withVietqrKeyLock(`capture:${txId}`, job)
  const hasLocking =
    typeof (container as { hasRegistration?: unknown }).hasRegistration ===
      "function" && container.hasRegistration(Modules.LOCKING)

  if (hasLocking && orderId) {
    const lockingService = container.resolve(Modules.LOCKING) as {
      execute<R>(
        key: string,
        fn: () => Promise<R>,
        args?: { timeout?: number }
      ): Promise<R>
    }
    return lockingService.execute(`order:payment:${orderId}`, runWithLocalLock, {
      timeout: 15,
    })
  }

  return runWithLocalLock()
}

async function captureVietqrSessionUnlocked(
  container: MedusaContainer,
  params: {
    tx: {
      id: string
      payment_session_id: string
      bank_code: string
      bank_account: string
    }
    referenceNumber: string
    expectedAmount: number
    extraSessionData?: Record<string, unknown>
  }
): Promise<void> {
  const vietqrService = container.resolve<VietqrModuleService>(VIETQR_MODULE)
  const paymentModuleService = container.resolve(Modules.PAYMENT)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)

  const resolvedConfig = await vietqrService.getResolvedConfig()
  const proof = signPaymentProof(resolvedConfig.callbackJwtSecret, {
    sessionId: params.tx.payment_session_id,
    referenceNumber: params.referenceNumber,
    amount: params.expectedAmount,
  })

  const { data: sessionRows } = await query.graph({
    entity: "payment_session",
    fields: [
      "id",
      "amount",
      "currency_code",
      "status",
      "data",
      "payment.id",
      "payment.captured_at",
    ],
    filters: { id: params.tx.payment_session_id },
  })

  const sessionRow = sessionRows[0] as
    | {
        id: string
        amount: number | string
        currency_code: string
        status: string
        data?: Record<string, unknown> | null
        payment?: { id: string; captured_at?: string | Date | null } | null
      }
    | undefined

  if (!sessionRow) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      `Không tìm thấy payment session ${params.tx.payment_session_id} cho giao dịch VietQR ${params.tx.id}.`
    )
  }

  const alreadyCaptured = Boolean(sessionRow.payment?.captured_at)

  if (!alreadyCaptured) {
    await paymentModuleService.updatePaymentSession({
      id: sessionRow.id,
      currency_code: sessionRow.currency_code,
      amount: Number(sessionRow.amount),
      data: {
        ...(sessionRow.data ?? {}),
        provider: "vietqr",
        session_id: sessionRow.id,
        vietqr_verified: true,
        vietqr_proof: proof,
        vietqr_session_id: sessionRow.id,
        vietqr_reference_number: params.referenceNumber,
        vietqr_paid_amount: params.expectedAmount,
        vietqr_bank_code: params.tx.bank_code,
        vietqr_bank_account: params.tx.bank_account,
        ...(params.extraSessionData ?? {}),
      },
    })

    await processPaymentWorkflow(container).run({
      input: {
        action: PaymentActions.SUCCESSFUL,
        data: {
          session_id: sessionRow.id,
          amount: params.expectedAmount,
        },
      },
    })
  }
}

export async function markVietqrPaidAndCaptureSession(
  container: MedusaContainer,
  params: {
    tx: {
      id: string
      order_id: string
      payment_session_id: string
      bank_code: string
      bank_account: string
      va_account?: string | null
      expected_amount: number | string
      status: string
      metadata?: Record<string, unknown> | null
    }
    referenceNumber: string
    transactionId: string
    paidAmount: number
    paidAt: Date
    rawPayload: Record<string, unknown>
    incomingBankAccount?: string
  }
): Promise<{
  captured: boolean
  duplicate?: boolean
  mismatch?: boolean
}> {
  return withOrderPaymentLock(
    container,
    params.tx.order_id,
    params.tx.id,
    async () => {
      const vietqrService = container.resolve<VietqrModuleService>(VIETQR_MODULE)
      const query = container.resolve(ContainerRegistrationKeys.QUERY)
      const logger = container.resolve(ContainerRegistrationKeys.LOGGER)

      const latest = await vietqrService
        .retrieveVietqrTransaction(params.tx.id)
        .catch(() => null)
      const tx = latest ?? params.tx

      if (tx.status === "paid") {
        return { captured: true, duplicate: true }
      }

      if (
        tx.status === "cancelled" ||
        tx.status === "refunded" ||
        tx.status === "failed"
      ) {
        logger.warn(
          `VietQR callback ignored for terminal/failed transaction ${tx.id} (status=${tx.status})`
        )
        return { captured: false }
      }

      const { data: orderRows } = await query.graph({
        entity: "order",
        fields: ["id", "status"],
        filters: { id: tx.order_id },
      })
      const orderStatus = (orderRows?.[0] as { status?: string } | undefined)
        ?.status
      if (orderStatus === "canceled") {
        if (
          tx.status !== "cancelled" &&
          tx.status !== "refunded" &&
          tx.status !== "amount_mismatch"
        ) {
          await vietqrService.updateVietqrTransactions({
            id: tx.id,
            status: "cancelled",
          })
        }
        logger.warn(
          `VietQR callback ignored for canceled order ${tx.order_id} (tx=${tx.id})`
        )
        return { captured: false }
      }

      if (params.incomingBankAccount) {
        const incoming = normalizeBankAccount(params.incomingBankAccount)
        const expectedMain = normalizeBankAccount(tx.bank_account)
        const expectedVa = normalizeBankAccount(tx.va_account)
        if (incoming && incoming !== expectedMain && incoming !== expectedVa) {
          logger.warn(
            `VietQR callback bankaccount mismatch for ${tx.id}: got ${params.incomingBankAccount}`
          )
          return { captured: false, mismatch: true }
        }
      }

      const expectedAmount = Math.round(Number(tx.expected_amount))
      const paidAmount = Math.round(Number(params.paidAmount))

      if (!Number.isFinite(paidAmount) || paidAmount < expectedAmount) {
        await vietqrService.updateVietqrTransactions({
          id: tx.id,
          status: "amount_mismatch",
          reference_number: params.referenceNumber,
          transaction_id: params.transactionId,
          paid_amount: paidAmount,
          raw_callback: params.rawPayload,
          metadata: {
            ...(tx.metadata ?? {}),
            mismatch_reason: `Expected ${expectedAmount}, received ${paidAmount}`,
          },
        })
        emitVietqrOrderEvent(tx.order_id, {
          status: "amount_mismatch",
          payment_status: "awaiting",
        })
        return { captured: false, mismatch: true }
      }

      await captureVietqrSessionUnlocked(container, {
        tx,
        referenceNumber: params.referenceNumber,
        expectedAmount,
      })

      const overpaidNote =
        paidAmount > expectedAmount
          ? { overpaid_amount: paidAmount - expectedAmount }
          : {}

      try {
        await vietqrService.updateVietqrTransactions({
          id: tx.id,
          status: "paid",
          reference_number: params.referenceNumber,
          transaction_id: params.transactionId,
          paid_amount: paidAmount,
          paid_at: params.paidAt,
          raw_callback: params.rawPayload,
          metadata: {
            ...(tx.metadata ?? {}),
            ...overpaidNote,
          },
        })
        emitVietqrOrderEvent(tx.order_id, {
          status: "paid",
          payment_status: "captured",
        })
      } catch (error) {
        if (isUniqueConstraintViolation(error)) {
          const existingRef = await vietqrService.findByReferenceNumber(
            params.referenceNumber
          )
          if (existingRef) {
            return { captured: true, duplicate: true }
          }
        }
        throw error
      }

      return { captured: true }
    }
  )
}

export async function runGenerateVietqrForOrder(
  input: GenerateVietqrForOrderInput,
  container: MedusaContainer
): Promise<GenerateVietqrForOrderOutput> {
  return withVietqrKeyLock(`generate:${input.order_id}`, async () => {
    const query = container.resolve(ContainerRegistrationKeys.QUERY)
    const vietqrService = container.resolve<VietqrModuleService>(VIETQR_MODULE)
    const logger = container.resolve(ContainerRegistrationKeys.LOGGER) as
      | { error?: (msg: string) => void }
      | null
      | undefined

    const { data: orders } = await query.graph({
      entity: "order",
      fields: [
        "id",
        "display_id",
        "status",
        "currency_code",
        "total",
        "payment_collections.id",
        "payment_collections.status",
        "payment_collections.amount",
        "payment_collections.payment_sessions.id",
        "payment_collections.payment_sessions.provider_id",
        "payment_collections.payment_sessions.status",
        "payment_collections.payment_sessions.amount",
        "payment_collections.payment_sessions.data",
        "payment_collections.payments.id",
        "payment_collections.payments.provider_id",
        "payment_collections.payments.captured_at",
      ],
      filters: { id: input.order_id },
    })

    const order = orders[0] as OrderGraphRow | undefined
    if (!order) {
      throw new MedusaError(
        MedusaError.Types.NOT_FOUND,
        `Không tìm thấy đơn hàng ${input.order_id}.`
      )
    }

    const collections = order.payment_collections ?? []
    let vietqrSession: OrderPaymentSessionGraphRow | null = null
    let vietqrCollection: OrderPaymentCollectionGraphRow | null = null
    let hasCapturedPayment = false

    for (const col of collections) {
      const capturedPayment = (col.payments ?? []).find(
        (p) => Boolean(p.captured_at) && isVietqrProviderId(p.provider_id)
      )
      if (capturedPayment) {
        hasCapturedPayment = true
      }
      const matchedSession = (col.payment_sessions ?? []).find((s) =>
        isVietqrProviderId(s.provider_id)
      )
      if (matchedSession) {
        vietqrSession = matchedSession
        vietqrCollection = col
      }
    }

    if (!vietqrSession || !vietqrCollection) {
      return {
        order_id: order.id,
        order_display_id: order.display_id ?? null,
        payment_status: hasCapturedPayment ? "captured" : "not_vietqr",
        currency_code: order.currency_code,
        amount: Math.round(Number(order.total)),
        vietqr: null,
      }
    }

    const latestTx = await vietqrService.findLatestTransactionForOrder(order.id)

    if (hasCapturedPayment || latestTx?.status === "paid") {
      return {
        order_id: order.id,
        order_display_id: order.display_id ?? null,
        payment_status: "captured",
        currency_code: order.currency_code,
        amount: Math.round(Number(vietqrSession.amount ?? order.total)),
        vietqr: latestTx
          ? toPublicVietqrTransactionDto(latestTx, order.currency_code)
          : null,
      }
    }

    if (
      order.status === "canceled" ||
      latestTx?.status === "cancelled" ||
      latestTx?.status === "refunded"
    ) {
      return {
        order_id: order.id,
        order_display_id: order.display_id ?? null,
        payment_status:
          order.status === "canceled"
            ? "cancelled"
            : (latestTx?.status ?? "cancelled"),
        currency_code: order.currency_code,
        amount: Math.round(Number(vietqrSession.amount ?? order.total)),
        vietqr:
          latestTx && canExposePublicVietqrDto(latestTx)
            ? toPublicVietqrTransactionDto(latestTx, order.currency_code)
            : null,
      }
    }

    const expectedAmount = Math.round(
      Number(vietqrSession.amount ?? order.total)
    )
    const now = new Date()

    // Never regenerate over an active non-expired pending QR or an amount_mismatch record
    if (
      latestTx &&
      (latestTx.status === "amount_mismatch" ||
        (latestTx.status === "pending" &&
          new Date(latestTx.expires_at).getTime() > now.getTime() &&
          Math.round(Number(latestTx.expected_amount)) === expectedAmount))
    ) {
      return {
        order_id: order.id,
        order_display_id: order.display_id ?? null,
        payment_status: "awaiting",
        currency_code: order.currency_code,
        amount: expectedAmount,
        vietqr: toPublicVietqrTransactionDto(latestTx, order.currency_code),
      }
    }

    const persistFailedVietqrTransaction = async (
      error: unknown,
      configOverride: ResolvedVietqrConfig | null
    ) => {
      const errorMessage = formatErrorMessage(error)
      const prevAttempts =
        latestTx?.status === "failed"
          ? Number(latestTx.metadata?.attempt_count ?? 1)
          : 0
      const effectivePrefix =
        configOverride?.contentPrefix || getDefaultVietqrContentPrefix()
      const effectiveBankCode = configOverride?.bankCode || ""
      const effectiveBankAccount = configOverride?.bankAccount || ""
      const effectiveUserBankName = configOverride?.userBankName
        ? sanitizeUserBankName(configOverride.userBankName)
        : ""
      const fallbackOrderId = buildVietqrOrderId(
        effectivePrefix,
        order.display_id ?? order.id.slice(-6),
        crypto.randomBytes(2).toString("hex")
      )
      const fallbackContent = buildVietqrContent(
        effectivePrefix,
        fallbackOrderId
      )

      const failureMeta: Record<string, unknown> = {
        ...(latestTx?.status === "failed" ? (latestTx.metadata ?? {}) : {}),
        environment: configOverride?.environment ?? "unknown",
        failed_at: now.toISOString(),
        attempt_count: prevAttempts + 1,
        error_code: error instanceof VietqrApiError ? error.errorCode : null,
        http_status: error instanceof VietqrApiError ? error.statusCode : null,
      }

      try {
        if (latestTx && latestTx.status === "failed") {
          await vietqrService.updateVietqrTransactions({
            id: latestTx.id,
            status: "failed",
            last_error: errorMessage,
            bank_code: effectiveBankCode || latestTx.bank_code || "",
            bank_account: effectiveBankAccount || latestTx.bank_account || "",
            user_bank_name:
              effectiveUserBankName || latestTx.user_bank_name || "",
            expected_amount: expectedAmount,
            expires_at: now,
            metadata: failureMeta,
          })
        } else {
          await vietqrService.createVietqrTransactions({
            vietqr_order_id: fallbackOrderId,
            order_id: order.id,
            order_display_id: order.display_id ?? null,
            payment_collection_id: vietqrCollection.id,
            payment_session_id: vietqrSession.id,
            bank_code: effectiveBankCode,
            bank_name: null,
            bank_account: effectiveBankAccount,
            va_account: null,
            user_bank_name: effectiveUserBankName,
            expected_amount: expectedAmount,
            content: fallbackContent || "",
            qr_code: "",
            qr_link: null,
            img_id: null,
            transaction_ref_id: null,
            transaction_id: null,
            status: "failed",
            last_error: errorMessage,
            expires_at: now,
            metadata: failureMeta,
          })
        }
      } catch (persistErr) {
        const persistMsg =
          persistErr instanceof Error ? persistErr.message : String(persistErr)
        logger?.error?.(
          `Failed to persist failed VietQR transaction for order ${order.id}: ${persistMsg}`
        )
      }

      emitVietqrOrderEvent(order.id, {
        status: "failed",
        payment_status: "failed",
      })
    }

    let resolvedConfig: ResolvedVietqrConfig
    try {
      resolvedConfig = await vietqrService.getResolvedConfig()
    } catch (error) {
      await persistFailedVietqrTransaction(error, null)
      throw error
    }

    const vietqrOrderId = buildVietqrOrderId(
      resolvedConfig.contentPrefix,
      order.display_id ?? order.id.slice(-6),
      crypto.randomBytes(2).toString("hex")
    )
    const content = buildVietqrContent(
      resolvedConfig.contentPrefix,
      vietqrOrderId
    )
    const sanitizedUserBankName = sanitizeUserBankName(
      resolvedConfig.userBankName || ""
    )

    if (
      !resolvedConfig.bankCode ||
      !resolvedConfig.bankAccount ||
      !resolvedConfig.userBankName
    ) {
      const configError = new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Cổng thanh toán VietQR chưa được cấu hình đầy đủ thông tin tài khoản ngân hàng thụ hưởng."
      )
      await persistFailedVietqrTransaction(configError, resolvedConfig)
      throw configError
    }

    const hasApiCredentials = Boolean(
      resolvedConfig.vietqrUsername && resolvedConfig.vietqrPassword
    )

    const expiresAt = new Date(
      now.getTime() + resolvedConfig.qrExpireMinutes * 60_000
    )

    type CreateVietqrTxPayload = {
      vietqr_order_id: string
      order_id: string
      order_display_id: number | null
      payment_collection_id: string
      payment_session_id: string
      bank_code: string
      bank_name: string | null
      bank_account: string
      va_account: string | null
      user_bank_name: string
      expected_amount: number
      content: string
      qr_code: string
      qr_link: string | null
      img_id: string | null
      transaction_ref_id: string | null
      transaction_id: string | null
      status: "pending"
      last_error: null
      expires_at: Date
      metadata?: Record<string, unknown> | null
    }

    let createdInput: CreateVietqrTxPayload

    if (hasApiCredentials) {
      let qrRes: Awaited<ReturnType<typeof sharedVietqrClient.generateQrCode>>
      try {
        qrRes = await sharedVietqrClient.generateQrCode(
          {
            environment: resolvedConfig.environment,
            customBaseUrl: resolvedConfig.customBaseUrl,
            vietqrUsername: resolvedConfig.vietqrUsername,
            vietqrPassword: resolvedConfig.vietqrPassword,
          },
          {
            bankCode: resolvedConfig.bankCode,
            bankAccount: resolvedConfig.bankAccount,
            userBankName: sanitizedUserBankName,
            content,
            qrType: 0,
            amount: String(expectedAmount),
            orderId: vietqrOrderId,
            transType: "C",
            ...(resolvedConfig.terminalCode
              ? { terminalCode: resolvedConfig.terminalCode }
              : {}),
            ...(resolvedConfig.subTerminalCode
              ? { subTerminalCode: resolvedConfig.subTerminalCode }
              : {}),
            ...(resolvedConfig.serviceCode
              ? { serviceCode: resolvedConfig.serviceCode }
              : {}),
          }
        )
      } catch (error) {
        await persistFailedVietqrTransaction(error, resolvedConfig)
        throw error
      }

      createdInput = {
        vietqr_order_id: vietqrOrderId,
        order_id: order.id,
        order_display_id: order.display_id ?? null,
        payment_collection_id: vietqrCollection.id,
        payment_session_id: vietqrSession.id,
        bank_code: qrRes.bankCode || resolvedConfig.bankCode,
        bank_name: qrRes.bankName ?? null,
        bank_account: qrRes.bankAccount || resolvedConfig.bankAccount,
        va_account: qrRes.vaAccount ?? null,
        user_bank_name: qrRes.userBankName || sanitizedUserBankName,
        expected_amount: expectedAmount,
        content: qrRes.content || content,
        qr_code: qrRes.qrCode,
        qr_link: qrRes.qrLink ?? null,
        img_id: qrRes.imgId ?? null,
        transaction_ref_id: qrRes.transactionRefId ?? null,
        transaction_id: qrRes.transactionId ?? null,
        status: "pending",
        last_error: null,
        expires_at: expiresAt,
      }
    } else {
      const quickLinkUrl = buildVietqrQuickLinkUrl({
        bankCode: resolvedConfig.bankCode,
        bankAccount: resolvedConfig.bankAccount,
        amount: expectedAmount,
        content,
        accountName: sanitizedUserBankName,
        template: "compact2",
        format: "svg",
      })
      const banks = await getVietqrBanks()
      const bankMeta = findVietqrBank(resolvedConfig.bankCode, banks)
      const resolvedBankName = bankMeta
        ? bankMeta.shortName && bankMeta.shortName !== bankMeta.name
          ? `${bankMeta.shortName} — ${bankMeta.name}`
          : bankMeta.name
        : null

      createdInput = {
        vietqr_order_id: vietqrOrderId,
        order_id: order.id,
        order_display_id: order.display_id ?? null,
        payment_collection_id: vietqrCollection.id,
        payment_session_id: vietqrSession.id,
        bank_code: resolvedConfig.bankCode,
        bank_name: resolvedBankName,
        bank_account: resolvedConfig.bankAccount,
        va_account: null,
        user_bank_name: sanitizedUserBankName,
        expected_amount: expectedAmount,
        content,
        qr_code: quickLinkUrl,
        qr_link: quickLinkUrl,
        img_id: null,
        transaction_ref_id: null,
        transaction_id: null,
        status: "pending",
        last_error: null,
        expires_at: expiresAt,
        metadata: { mode: "quicklink" },
      }
    }

    let persistedTx
    if (latestTx && latestTx.status === "failed") {
      persistedTx = await vietqrService.updateVietqrTransactions({
        id: latestTx.id,
        ...createdInput,
        last_error: null,
        metadata: {
          ...(createdInput.metadata ?? {}),
          recovered_from_failed_at: now.toISOString(),
          previous_failed_attempts: Number(latestTx.metadata?.attempt_count ?? 1),
        },
      })
    } else {
      if (latestTx && latestTx.status === "pending") {
        await vietqrService.updateVietqrTransactions({
          id: latestTx.id,
          status: "expired",
        })
      }

      persistedTx = await vietqrService.createVietqrTransactions(createdInput)
    }

    emitVietqrOrderEvent(order.id, {
      status: "pending",
      payment_status: "awaiting",
    })

    return {
      order_id: order.id,
      order_display_id: order.display_id ?? null,
      payment_status: "awaiting",
      currency_code: order.currency_code,
      amount: expectedAmount,
      vietqr: toPublicVietqrTransactionDto(persistedTx, order.currency_code),
    }
  })
}

export const generateVietqrForOrderStep = createStep(
  "generate-vietqr-for-order",
  async (input: GenerateVietqrForOrderInput, { container }) => {
    const output = await runGenerateVietqrForOrder(input, container)
    return new StepResponse<GenerateVietqrForOrderOutput>(output)
  }
)

export async function runProcessVietqrCallback(
  payload: VietqrTransactionSyncPayload,
  container: MedusaContainer
): Promise<ProcessVietqrCallbackOutput> {
  const vietqrService = container.resolve<VietqrModuleService>(VIETQR_MODULE)
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)

  if (payload.transType !== "C") {
    logger.info(
      `VietQR callback ignored non-credit transaction (${payload.transType}) ref=${payload.referencenumber}`
    )
    return {
      accepted: true,
      ignored: true,
      reftransactionid: payload.transactionid,
    }
  }

  const existingByRef = await vietqrService.findByReferenceNumber(
    payload.referencenumber
  )
  if (existingByRef) {
    return {
      accepted: true,
      duplicate: true,
      reftransactionid: payload.transactionid,
      order_id: existingByRef.order_id,
      vietqr_transaction_id: existingByRef.id,
    }
  }

  const resolvedConfig = await vietqrService.getResolvedConfig()
  const candidateOrderId =
    payload.orderId?.trim() ||
    extractVietqrOrderIdFromContent(
      payload.content,
      resolvedConfig.contentPrefix
    )

  if (!candidateOrderId) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      `Không xác định được orderId từ callback VietQR (${payload.referencenumber}).`
    )
  }

  const tx = await vietqrService.findByVietqrOrderId(candidateOrderId)
  if (!tx) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      `Không tìm thấy giao dịch VietQR tương ứng với orderId=${candidateOrderId}.`
    )
  }

  const paidAt = normalizeEpochMs(payload.transactiontime)

  const outcome = await markVietqrPaidAndCaptureSession(container, {
    tx,
    referenceNumber: payload.referencenumber,
    transactionId: payload.transactionid,
    paidAmount: Number(payload.amount),
    paidAt,
    rawPayload: payload as unknown as Record<string, unknown>,
    incomingBankAccount: payload.bankaccount,
  })

  return {
    accepted: true,
    duplicate: outcome.duplicate,
    mismatch: outcome.mismatch,
    reftransactionid: payload.transactionid,
    order_id: tx.order_id,
    vietqr_transaction_id: tx.id,
  }
}

export const processVietqrCallbackStep = createStep(
  "process-vietqr-callback",
  async (payload: VietqrTransactionSyncPayload, { container }) => {
    const output = await runProcessVietqrCallback(payload, container)
    return new StepResponse<ProcessVietqrCallbackOutput>(output)
  }
)

// Phát sự kiện qua Event Bus của Medusa một cách an toàn (không làm gián đoạn luồng nếu bus chưa đăng ký)
async function emitBusEventSafely(
  container: MedusaContainer,
  name: string,
  data: Record<string, unknown>
): Promise<void> {
  try {
    const hasEventBus =
      typeof (container as { hasRegistration?: unknown }).hasRegistration ===
        "function" && container.hasRegistration(Modules.EVENT_BUS)
    if (!hasEventBus) {
      return
    }
    const eventBus = container.resolve<{
      emit?: (event: { name: string; data: Record<string, unknown> }) => Promise<void>
    }>(Modules.EVENT_BUS)
    if (typeof eventBus?.emit === "function") {
      await eventBus.emit({ name, data })
    }
  } catch {
    // Bỏ qua lỗi event bus để không ảnh hưởng giao dịch thanh toán chính
  }
}

async function autoCancelExpiredVietqrOrder(
  container: MedusaContainer,
  orderId: string,
  txId: string
): Promise<boolean> {
  if (!orderId) {
    return false
  }
  const hasLogger =
    typeof (container as { hasRegistration?: unknown }).hasRegistration ===
      "function" &&
    container.hasRegistration(ContainerRegistrationKeys.LOGGER)
  const logger = hasLogger
    ? container.resolve(ContainerRegistrationKeys.LOGGER)
    : null

  const vietqrService = container.resolve<VietqrModuleService>(VIETQR_MODULE)

  // Never cancel if a newer transaction exists for this order (e.g. regenerated QR #2)
  if (typeof vietqrService.findLatestTransactionForOrder === "function") {
    const latestForOrder =
      await vietqrService.findLatestTransactionForOrder(orderId)
    if (latestForOrder && latestForOrder.id !== txId) {
      logger?.info?.(
        `[vietqr] Skipped auto-cancel for superseded tx=${txId} (latest=${latestForOrder.id}, order=${orderId})`
      )
      return false
    }
  }

  // Luôn phát sự kiện giao dịch quá hạn để dự án host có thể lắng nghe xử lý tùy biến
  await emitBusEventSafely(container, VIETQR_EVENTS.TRANSACTION_EXPIRED, {
    order_id: orderId,
    transaction_id: txId,
    reason: `Tự động hủy do quá hạn thanh toán VietQR (tx=${txId})`,
  })

  if (!shouldAutoCancelExpiredVietqrOrders()) {
    logger?.info?.(
      `[vietqr] Skipped core auto-cancel for expired order ${orderId} (tx=${txId}) because autoCancelExpiredOrders=false`
    )
    return false
  }

  try {
    await cancelOrderWorkflow(container).run({
      input: {
        order_id: orderId,
      },
    })
    // Đánh dấu giao dịch hủy cục bộ & bắn SSE ngay không cần chờ event bus
    await handleVietqrOrderCanceled(orderId, container).catch(() => undefined)
    return true
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    logger?.warn?.(
      `[vietqr] Skipped auto-cancel for expired order ${orderId} (tx=${txId}): ${msg}`
    )
    return false
  }
}

async function markExpiredIfStillPending(
  vietqrService: VietqrModuleService,
  tx: Awaited<ReturnType<VietqrModuleService["retrieveVietqrTransaction"]>>
): Promise<Awaited<ReturnType<VietqrModuleService["retrieveVietqrTransaction"]>>> {
  const latest = await vietqrService
    .retrieveVietqrTransaction(tx.id)
    .catch(() => tx)
  if (latest.status !== "pending") {
    return latest
  }
  return vietqrService.updateVietqrTransactions({
    id: tx.id,
    status: "expired",
  })
}

export async function runReconcileVietqrTransaction(
  input: ReconcileVietqrInput,
  container: MedusaContainer
): Promise<ReconcileVietqrOutput> {
  const vietqrService = container.resolve<VietqrModuleService>(VIETQR_MODULE)

  let tx: Awaited<
    ReturnType<VietqrModuleService["retrieveVietqrTransaction"]>
  > | null = null
  if (input.transaction_id) {
    tx = await vietqrService.retrieveVietqrTransaction(input.transaction_id)
  } else if (input.order_id) {
    tx = await vietqrService.findLatestTransactionForOrder(input.order_id)
  }

  if (!tx) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      "Không tìm thấy giao dịch VietQR cần tra soát."
    )
  }

  if (
    tx.status === "paid" ||
    tx.status === "refunded" ||
    tx.status === "cancelled" ||
    tx.status === "failed"
  ) {
    return {
      checked: false,
      captured: tx.status === "paid",
      status: tx.status,
      transaction:
        tx.status === "failed" ? null : toPublicVietqrTransactionDto(tx),
    }
  }

  const resolvedConfig = await vietqrService.getResolvedConfig()
  const now = new Date()

  if (!resolvedConfig.vietqrUsername || !resolvedConfig.vietqrPassword) {
    const expiredLocally = new Date(tx.expires_at).getTime() <= now.getTime()
    const updated =
      tx.status === "pending" && expiredLocally
        ? await markExpiredIfStillPending(vietqrService, tx)
        : tx

    if (updated.status === "expired") {
      const canceled = await autoCancelExpiredVietqrOrder(
        container,
        updated.order_id,
        updated.id
      )
      if (canceled) {
        const cancelledTx = { ...updated, status: "cancelled" as const }
        return {
          checked: false,
          captured: false,
          status: "cancelled",
          transaction: toPublicVietqrTransactionDto(cancelledTx),
        }
      }
    }

    return {
      checked: false,
      captured: false,
      status: updated.status,
      transaction: toPublicVietqrTransactionDto(updated),
    }
  }

  // Stamp last_checked_at prior to outbound call to close concurrent cooldown TOCTOU
  await vietqrService.updateVietqrTransactions({
    id: tx.id,
    last_checked_at: now,
  })

  const items = await sharedVietqrClient.checkOrder(
    {
      environment: resolvedConfig.environment,
      customBaseUrl: resolvedConfig.customBaseUrl,
      vietqrUsername: resolvedConfig.vietqrUsername,
      vietqrPassword: resolvedConfig.vietqrPassword,
    },
    {
      bankAccount: tx.bank_account,
      type: "0",
      value: tx.vietqr_order_id,
    }
  )

  const paidItem = items.find(
    (item) =>
      item.status === 1 &&
      item.transType === "C" &&
      (!item.orderId || item.orderId === tx.vietqr_order_id)
  )

  if (paidItem && paidItem.referenceNumber) {
    const paidAt = normalizeEpochMs(paidItem.timePaid)

    const outcome = await markVietqrPaidAndCaptureSession(container, {
      tx,
      referenceNumber: paidItem.referenceNumber,
      transactionId: paidItem.referenceNumber,
      paidAmount: Number(paidItem.amount),
      paidAt,
      rawPayload: paidItem as unknown as Record<string, unknown>,
    })

    const updated = await vietqrService.retrieveVietqrTransaction(tx.id)
    return {
      checked: true,
      captured: outcome.captured,
      status: updated.status,
      transaction: toPublicVietqrTransactionDto(updated),
    }
  }

  const expiredByVietqr = items.some((item) => item.status === 2)
  const expiredLocally = new Date(tx.expires_at).getTime() <= now.getTime()
  const updated =
    tx.status === "pending" && (expiredByVietqr || expiredLocally)
      ? await markExpiredIfStillPending(vietqrService, tx)
      : await vietqrService.retrieveVietqrTransaction(tx.id).catch(() => tx)

  if (updated.status === "expired") {
    const canceled = await autoCancelExpiredVietqrOrder(
      container,
      updated.order_id,
      updated.id
    )
    if (canceled) {
      const cancelledTx = { ...updated, status: "cancelled" as const }
      return {
        checked: true,
        captured: false,
        status: "cancelled",
        transaction: toPublicVietqrTransactionDto(cancelledTx),
      }
    }
  }

  return {
    checked: true,
    captured: false,
    status: updated.status,
    transaction: toPublicVietqrTransactionDto(updated),
  }
}

export const reconcileVietqrTransactionStep = createStep(
  "reconcile-vietqr-transaction",
  async (input: ReconcileVietqrInput, { container }) => {
    const output = await runReconcileVietqrTransaction(input, container)
    return new StepResponse<ReconcileVietqrOutput>(output)
  }
)

export type ManualConfirmVietqrInput = {
  transaction_id: string
  reference_number: string
  paid_amount: number
  reason: string
  paid_at?: string | null
  actor_user_id: string
  actor_email?: string | null
}

export type ManualConfirmVietqrOutput = {
  captured: boolean
  status: string
  transaction: PublicVietqrTransactionDto
}

export async function runManualConfirmVietqrTransaction(
  input: ManualConfirmVietqrInput,
  container: MedusaContainer
): Promise<ManualConfirmVietqrOutput> {
  const vietqrService = container.resolve<VietqrModuleService>(VIETQR_MODULE)
  const initialTx = await vietqrService
    .retrieveVietqrTransaction(input.transaction_id)
    .catch(() => null)

  if (!initialTx) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      `Không tìm thấy giao dịch VietQR ${input.transaction_id}.`
    )
  }

  return withOrderPaymentLock(
    container,
    initialTx.order_id,
    initialTx.id,
    async () => {
      const query = container.resolve(ContainerRegistrationKeys.QUERY)
      const latestTx = await vietqrService
        .retrieveVietqrTransaction(initialTx.id)
        .catch(() => null)

      if (!latestTx) {
        throw new MedusaError(
          MedusaError.Types.NOT_FOUND,
          `Không tìm thấy giao dịch VietQR ${input.transaction_id}.`
        )
      }

      if (latestTx.status === "paid") {
        throw new MedusaError(
          MedusaError.Types.CONFLICT,
          "Giao dịch VietQR này đã được xác nhận thanh toán trước đó."
        )
      }

      if (latestTx.status === "cancelled" || latestTx.status === "refunded") {
        throw new MedusaError(
          MedusaError.Types.NOT_ALLOWED,
          "Không thể xác nhận thủ công giao dịch đã hủy hoặc đã hoàn tiền."
        )
      }

      const { data: orderRows } = await query.graph({
        entity: "order",
        fields: ["id", "status"],
        filters: { id: latestTx.order_id },
      })
      const orderRow = orderRows[0] as
        | { id: string; status?: string | null }
        | undefined

      if (!orderRow) {
        throw new MedusaError(
          MedusaError.Types.NOT_FOUND,
          `Không tìm thấy đơn hàng ${latestTx.order_id}.`
        )
      }

      if (orderRow.status === "canceled") {
        await vietqrService.updateVietqrTransactions({
          id: latestTx.id,
          status: "cancelled",
        })
        throw new MedusaError(
          MedusaError.Types.NOT_ALLOWED,
          "Đơn hàng đã bị hủy, không thể xác nhận thanh toán thủ công."
        )
      }

      const expectedAmount = Math.round(Number(latestTx.expected_amount))
      const paidAmount = Math.round(Number(input.paid_amount))
      if (!Number.isFinite(paidAmount) || paidAmount <= 0 || paidAmount < expectedAmount) {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          `Số tiền thực nhận (${Number.isFinite(paidAmount) ? paidAmount.toLocaleString("vi-VN") : 0}đ) phải lớn hơn hoặc bằng số tiền cần thu (${expectedAmount.toLocaleString("vi-VN")}đ).`
        )
      }

      const normalizedRef = input.reference_number.trim()
      if (normalizedRef.length < 3) {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "Mã tham chiếu ngân hàng phải có ít nhất 3 ký tự."
        )
      }

      const existingByRef =
        await vietqrService.findByReferenceNumber(normalizedRef)
      if (existingByRef && existingByRef.id !== latestTx.id) {
        throw new MedusaError(
          MedusaError.Types.CONFLICT,
          `Mã tham chiếu ngân hàng "${normalizedRef}" đã được sử dụng cho một giao dịch VietQR khác (${existingByRef.vietqr_order_id}).`
        )
      }

      const normalizedReason = input.reason.trim()
      if (normalizedReason.length < 5) {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "Vui lòng nhập lý do đối soát thủ công (tối thiểu 5 ký tự)."
        )
      }

      const paidAt = input.paid_at ? new Date(input.paid_at) : new Date()
      if (Number.isNaN(paidAt.getTime())) {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "Thời điểm nhận tiền không hợp lệ."
        )
      }

      await captureVietqrSessionUnlocked(container, {
        tx: latestTx,
        referenceNumber: normalizedRef,
        expectedAmount,
        extraSessionData: {
          vietqr_manual_confirmed: true,
        },
      })

      const nowIso = new Date().toISOString()
      const prevMeta = (latestTx.metadata ?? {}) as Record<string, unknown>
      const overpaidNote =
        paidAmount > expectedAmount
          ? { overpaid_amount: paidAmount - expectedAmount }
          : {}
      const previousRefNote =
        latestTx.reference_number &&
        latestTx.reference_number !== normalizedRef
          ? { previous_reference_number: latestTx.reference_number }
          : {}

      let updated: Awaited<
        ReturnType<VietqrModuleService["retrieveVietqrTransaction"]>
      >
      try {
        updated = await vietqrService.updateVietqrTransactions({
          id: latestTx.id,
          status: "paid",
          last_error: null,
          reference_number: normalizedRef,
          transaction_id: normalizedRef,
          paid_amount: paidAmount,
          paid_at: paidAt,
          metadata: {
            ...prevMeta,
            ...overpaidNote,
            ...previousRefNote,
            manual_confirmed: true,
            manual_confirmed_by: input.actor_user_id,
            manual_confirmed_by_email: input.actor_email ?? null,
            manual_confirm_reason: normalizedReason,
            manual_confirmed_at: nowIso,
          },
        })
      } catch (error) {
        if (isUniqueConstraintViolation(error)) {
          throw new MedusaError(
            MedusaError.Types.CONFLICT,
            `Mã tham chiếu ngân hàng "${normalizedRef}" đã được sử dụng cho một giao dịch VietQR khác.`
          )
        }
        throw error
      }

      emitVietqrOrderEvent(latestTx.order_id, {
        status: "paid",
        payment_status: "captured",
      })

      await emitBusEventSafely(
        container,
        VIETQR_EVENTS.TRANSACTION_MANUAL_CONFIRMED,
        {
          actor_id: input.actor_user_id,
          actor_email: input.actor_email ?? null,
          transaction_id: latestTx.id,
          order_id: latestTx.order_id,
          reference_number: normalizedRef,
          paid_amount: paidAmount,
          reason: normalizedReason,
        }
      )

      return {
        captured: true,
        status: updated.status,
        transaction: toPublicVietqrTransactionDto(updated),
      }
    }
  )
}

export const manualConfirmVietqrTransactionStep = createStep(
  "manual-confirm-vietqr-transaction",
  async (input: ManualConfirmVietqrInput, { container }) => {
    const output = await runManualConfirmVietqrTransaction(input, container)
    return new StepResponse<ManualConfirmVietqrOutput>(output)
  }
)

export const updateVietqrConfigStep = createStep(
  "update-vietqr-config",
  async (input: UpdateVietqrConfigInput, { container }) => {
    const vietqrService = container.resolve<VietqrModuleService>(VIETQR_MODULE)
    const config = await vietqrService.saveConfig(input)
    return new StepResponse<MaskedVietqrConfigDto>(config)
  }
)
