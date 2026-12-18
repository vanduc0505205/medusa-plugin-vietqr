import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { generateVietqrForOrderWorkflow } from "../../../../../workflows/vietqr/generate-vietqr-for-order"
import {
  extractStoreVietqrGuestAuth,
  resolveStoreVietqrOrderAccess,
} from "../../../../../workflows/vietqr/steps/vietqr-steps"

export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse
) {
  const { id } = req.params
  if (!id) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "Thiếu mã đơn hàng.")
  }

  const access = await resolveStoreVietqrOrderAccess(
    req.scope,
    id,
    req.auth_context?.actor_id,
    extractStoreVietqrGuestAuth(req)
  )

  const forceRegenerate = req.query?.regenerate === "true"

  const { result } = await generateVietqrForOrderWorkflow(req.scope).run({
    input: {
      order_id: id,
      force_regenerate: forceRegenerate,
    },
  })

  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate")
  return res.status(200).json({
    ...result,
    ...(access.guest_access_token
      ? { guest_access_token: access.guest_access_token }
      : {}),
  })
}
