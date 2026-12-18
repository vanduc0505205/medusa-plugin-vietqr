import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { updateRegionsWorkflow } from "@medusajs/medusa/core-flows"

export default async function enableVietqrRegionProvider({
  container,
}: {
  container: MedusaContainer
}) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)

  const { data: regions } = await query.graph({
    entity: "region",
    fields: ["id", "name", "currency_code", "payment_providers.id"],
  })

  for (const region of regions as Array<{
    id: string
    name: string
    currency_code?: string
    payment_providers?: Array<{ id: string }>
  }>) {
    if (region.currency_code?.toLowerCase() !== "vnd") {
      continue
    }

    const existingIds = (region.payment_providers ?? []).map((p) => p.id)
    if (existingIds.includes("pp_vietqr_vietqr")) {
      continue
    }

    await updateRegionsWorkflow(container).run({
      input: {
        selector: { id: region.id },
        update: {
          payment_providers: [...existingIds, "pp_vietqr_vietqr"],
        },
      },
    })
    logger.info(`Enabled pp_vietqr_vietqr on region "${region.name}"`)
  }
}
