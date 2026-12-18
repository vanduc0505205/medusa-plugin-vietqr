import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import type { MedusaContainer } from "@medusajs/framework/types"
import { OrderWorkflowEvents } from "@medusajs/framework/utils"
import { VIETQR_MODULE } from "../modules/vietqr"
import type VietqrModuleService from "../modules/vietqr/service"
import { emitVietqrOrderEvent } from "../modules/vietqr/utils/order-events"

export async function handleVietqrOrderCanceled(
  orderId: string,
  container: MedusaContainer
): Promise<void> {
  if (!orderId) {
    return
  }

  const vietqrService = container.resolve<VietqrModuleService>(VIETQR_MODULE)
  const transactions = await vietqrService.listVietqrTransactions({
    order_id: orderId,
  })

  for (const tx of transactions) {
    if (
      tx.status === "pending" ||
      tx.status === "expired" ||
      tx.status === "failed"
    ) {
      await vietqrService.updateVietqrTransactions({
        id: tx.id,
        status: "cancelled",
      })
    }
  }

  emitVietqrOrderEvent(orderId, {
    status: "cancelled",
    payment_status: "canceled",
  })
}

export default async function vietqrOrderCanceledHandler({
  event: { data },
  container,
}: SubscriberArgs<{ id: string }>) {
  await handleVietqrOrderCanceled(data?.id, container)
}

export const config: SubscriberConfig = {
  event: OrderWorkflowEvents.CANCELED,
}
