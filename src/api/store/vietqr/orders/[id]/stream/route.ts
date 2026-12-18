import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import type { MedusaContainer } from "@medusajs/framework/types"
import {
  ContainerRegistrationKeys,
  MedusaError,
} from "@medusajs/framework/utils"
import { VIETQR_MODULE } from "../../../../../../modules/vietqr"
import type VietqrModuleService from "../../../../../../modules/vietqr/service"
import { toPublicVietqrTransactionDto } from "../../../../../../modules/vietqr/utils/formatter"
import { subscribeVietqrOrderEvent } from "../../../../../../modules/vietqr/utils/order-events"
import {
  assertStoreVietqrOrderAccess,
  extractStoreVietqrGuestAuth,
} from "../../../../../../workflows/vietqr/steps/vietqr-steps"

const SAFETY_POLL_INTERVAL_MS = 5_000
const HEARTBEAT_INTERVAL_MS = 15_000
const MAX_STREAM_DURATION_MS = 30 * 60 * 1000

function isVietqrProviderId(providerId?: string | null): boolean {
  return Boolean(providerId && providerId.startsWith("pp_vietqr_"))
}

async function readOrderVietqrSnapshot(
  container: MedusaContainer,
  orderId: string
) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const vietqrService = container.resolve<VietqrModuleService>(VIETQR_MODULE)

  const { data: orders } = await query.graph({
    entity: "order",
    fields: [
      "id",
      "display_id",
      "status",
      "currency_code",
      "total",
      "payment_collections.id",
      "payment_collections.payment_sessions.id",
      "payment_collections.payment_sessions.provider_id",
      "payment_collections.payment_sessions.amount",
      "payment_collections.payments.id",
      "payment_collections.payments.provider_id",
      "payment_collections.payments.captured_at",
    ],
    filters: { id: orderId },
  })

  const order = orders[0] as
    | {
        id: string
        display_id?: number | null
        status?: string
        currency_code: string
        total: number | string
        payment_collections?: Array<{
          id: string
          payment_sessions?: Array<{
            id: string
            provider_id: string
            amount: number | string
          }>
          payments?: Array<{
            id: string
            provider_id: string
            captured_at?: string | Date | null
          }>
        }>
      }
    | undefined

  if (!order) {
    return null
  }

  let hasCapturedPayment = false
  let vietqrSessionAmount: number | string | null = null
  for (const col of order.payment_collections ?? []) {
    if (
      (col.payments ?? []).some(
        (p) => Boolean(p.captured_at) && isVietqrProviderId(p.provider_id)
      )
    ) {
      hasCapturedPayment = true
    }
    const matchedSession = (col.payment_sessions ?? []).find((s) =>
      isVietqrProviderId(s.provider_id)
    )
    if (matchedSession) {
      vietqrSessionAmount = matchedSession.amount
    }
  }

  const latestTx = await vietqrService.findLatestTransactionForOrder(order.id)
  const amount = Math.round(Number(vietqrSessionAmount ?? order.total))

  let paymentStatus = "not_vietqr"
  if (order.status === "canceled" || latestTx?.status === "cancelled") {
    paymentStatus = "cancelled"
  } else if (latestTx?.status === "refunded") {
    paymentStatus = "refunded"
  } else if (hasCapturedPayment || latestTx?.status === "paid") {
    paymentStatus = "captured"
  } else if (latestTx?.status === "failed") {
    paymentStatus = "failed"
  } else if (vietqrSessionAmount !== null) {
    paymentStatus = "awaiting"
  }

  const publicVietqr =
    latestTx &&
    latestTx.status !== "failed" &&
    Boolean(latestTx.bank_code?.trim() && latestTx.bank_account?.trim())
      ? toPublicVietqrTransactionDto(latestTx, order.currency_code)
      : null

  return {
    order_id: order.id,
    order_display_id: order.display_id ?? null,
    payment_status: paymentStatus,
    currency_code: order.currency_code,
    amount,
    vietqr: publicVietqr,
  }
}

export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse
) {
  const { id } = req.params
  if (!id) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "Thiếu mã đơn hàng.")
  }

  await assertStoreVietqrOrderAccess(
    req.scope,
    id,
    req.auth_context?.actor_id,
    extractStoreVietqrGuestAuth(req)
  )

  res.setHeader("Content-Type", "text/event-stream; charset=utf-8")
  res.setHeader("Cache-Control", "no-cache, no-transform")
  res.setHeader("Connection", "keep-alive")
  res.setHeader("X-Accel-Buffering", "no")
  res.flushHeaders?.()

  let closed = false
  let lastSignature = ""
  let safetyTimer: ReturnType<typeof setInterval> | null = null
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null
  let maxLifeTimer: ReturnType<typeof setTimeout> | null = null
  let unsubscribe: () => void = () => {}

  const cleanup = () => {
    if (closed) {
      return
    }
    closed = true
    unsubscribe()
    if (safetyTimer) {
      clearInterval(safetyTimer)
      safetyTimer = null
    }
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer)
      heartbeatTimer = null
    }
    if (maxLifeTimer) {
      clearTimeout(maxLifeTimer)
      maxLifeTimer = null
    }
    if (!res.writableEnded) {
      res.end()
    }
  }

  const pushSnapshot = async () => {
    if (closed || res.writableEnded) {
      return
    }
    try {
      const snapshot = await readOrderVietqrSnapshot(req.scope, id)
      if (!snapshot || closed || res.writableEnded) {
        return
      }

      const sig = `${snapshot.payment_status}:${snapshot.vietqr?.id ?? ""}:${snapshot.vietqr?.status ?? ""}:${snapshot.vietqr?.paid_amount ?? ""}:${snapshot.vietqr?.reference_number ?? ""}`
      if (sig !== lastSignature) {
        lastSignature = sig
        res.write(`event: status\ndata: ${JSON.stringify(snapshot)}\n\n`)
      }

      const txStatus = snapshot.vietqr?.status
      if (
        snapshot.payment_status === "captured" ||
        snapshot.payment_status === "cancelled" ||
        snapshot.payment_status === "refunded" ||
        txStatus === "paid" ||
        txStatus === "cancelled" ||
        txStatus === "refunded"
      ) {
        cleanup()
      }
    } catch {
      // Transient query errors will retry on next event or safety tick
    }
  }

  unsubscribe = subscribeVietqrOrderEvent(id, () => {
    void pushSnapshot()
  })

  req.on("close", cleanup)
  res.on("close", cleanup)

  await pushSnapshot()
  if (closed) {
    return
  }

  safetyTimer = setInterval(() => {
    void pushSnapshot()
  }, SAFETY_POLL_INTERVAL_MS)

  heartbeatTimer = setInterval(() => {
    if (!closed && !res.writableEnded) {
      res.write(": keepalive\n\n")
    }
  }, HEARTBEAT_INTERVAL_MS)

  maxLifeTimer = setTimeout(cleanup, MAX_STREAM_DURATION_MS)
}
