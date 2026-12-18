import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import {
  VIETQR_MANUAL_CHECK_COOLDOWN_MS,
  VIETQR_MODULE,
} from "../../../../../../modules/vietqr"
import type VietqrModuleService from "../../../../../../modules/vietqr/service"
import { generateVietqrForOrderWorkflow } from "../../../../../../workflows/vietqr/generate-vietqr-for-order"
import { reconcileVietqrTransactionWorkflow } from "../../../../../../workflows/vietqr/reconcile-vietqr-transaction"
import {
  extractStoreVietqrGuestAuth,
  resolveStoreVietqrOrderAccess,
} from "../../../../../../workflows/vietqr/steps/vietqr-steps"

export async function POST(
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

  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate")

  const vietqrService = req.scope.resolve<VietqrModuleService>(VIETQR_MODULE)
  const latestTx = await vietqrService.findLatestTransactionForOrder(id)
  const isReconcilable =
    access.order_status !== "canceled" &&
    Boolean(
      latestTx &&
        (latestTx.status === "pending" ||
          latestTx.status === "expired" ||
          latestTx.status === "amount_mismatch")
    )

  if (
    isReconcilable &&
    latestTx &&
    latestTx.last_checked_at &&
    Date.now() - new Date(latestTx.last_checked_at).getTime() <
      VIETQR_MANUAL_CHECK_COOLDOWN_MS
  ) {
    const { result } = await generateVietqrForOrderWorkflow(req.scope).run({
      input: { order_id: id, force_regenerate: false },
    })
    return res.status(200).json({
      ...result,
      throttled: true,
      ...(access.guest_access_token
        ? { guest_access_token: access.guest_access_token }
        : {}),
    })
  }

  if (isReconcilable) {
    await reconcileVietqrTransactionWorkflow(req.scope).run({
      input: { transaction_id: latestTx.id },
    })
  }

  const { result } = await generateVietqrForOrderWorkflow(req.scope).run({
    input: { order_id: id, force_regenerate: false },
  })

  return res.status(200).json({
    ...result,
    throttled: false,
    ...(access.guest_access_token
      ? { guest_access_token: access.guest_access_token }
      : {}),
  })
}
