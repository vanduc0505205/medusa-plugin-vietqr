import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import type { MedusaContainer } from "@medusajs/framework/types"
import {
  ContainerRegistrationKeys,
  PaymentEvents,
} from "@medusajs/framework/utils"
import { VIETQR_MODULE } from "../modules/vietqr"
import type VietqrModuleService from "../modules/vietqr/service"
import { emitVietqrOrderEvent } from "../modules/vietqr/utils/order-events"

export async function handleVietqrPaymentRefunded(
  paymentId: string,
  container: MedusaContainer
): Promise<void> {
  if (!paymentId) {
    return
  }

  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const vietqrService = container.resolve<VietqrModuleService>(VIETQR_MODULE)

  const { data: payments } = await query.graph({
    entity: "payment",
    fields: ["id", "provider_id", "data", "payment_session.id"],
    filters: { id: paymentId },
  })

  const payment = payments[0] as
    | {
        id: string
        provider_id?: string | null
        data?: Record<string, unknown> | null
        payment_session?: { id?: string | null } | null
      }
    | undefined

  if (!payment?.provider_id?.startsWith("pp_vietqr_")) {
    return
  }

  const sessionId =
    payment.payment_session?.id ||
    (typeof payment.data?.vietqr_session_id === "string"
      ? payment.data.vietqr_session_id
      : undefined) ||
    (typeof payment.data?.session_id === "string"
      ? payment.data.session_id
      : undefined)

  let matched = sessionId
    ? await vietqrService.listVietqrTransactions({
        payment_session_id: sessionId,
      })
    : []

  if (matched.length === 0) {
    const refNumber =
      typeof payment.data?.vietqr_reference_number === "string"
        ? payment.data.vietqr_reference_number
        : undefined
    if (refNumber) {
      const byRef = await vietqrService.findByReferenceNumber(refNumber)
      if (byRef) {
        matched = [byRef]
      }
    }
  }

  for (const tx of matched) {
    if (tx.status === "paid") {
      await vietqrService.updateVietqrTransactions({
        id: tx.id,
        status: "refunded",
      })
      emitVietqrOrderEvent(tx.order_id, {
        status: "refunded",
        payment_status: "refunded",
      })
    }
  }
}

export default async function vietqrPaymentRefundedHandler({
  event: { data },
  container,
}: SubscriberArgs<{ id: string }>) {
  await handleVietqrPaymentRefunded(data?.id, container)
}

export const config: SubscriberConfig = {
  event: PaymentEvents.REFUNDED,
}
