import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import type { MedusaContainer } from "@medusajs/framework/types"
import {
  ContainerRegistrationKeys,
  OrderWorkflowEvents,
} from "@medusajs/framework/utils"
import { generateVietqrForOrderWorkflow } from "../workflows/vietqr/generate-vietqr-for-order"

export async function handleVietqrOrderPlaced(
  orderId: string | undefined,
  container: MedusaContainer
): Promise<void> {
  if (!orderId) {
    return
  }

  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)

  try {
    await generateVietqrForOrderWorkflow(container).run({
      input: {
        order_id: orderId,
        force_regenerate: false,
      },
    })
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    logger.error(`VietQR eager generation failed for order ${orderId}: ${msg}`)
  }
}

export default async function vietqrOrderPlacedHandler({
  event: { data },
  container,
}: SubscriberArgs<{ id: string }>) {
  await handleVietqrOrderPlaced(data?.id, container)
}

export const config: SubscriberConfig = {
  event: OrderWorkflowEvents.PLACED,
}
