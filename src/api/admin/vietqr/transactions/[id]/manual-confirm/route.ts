import type { MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { manualConfirmVietqrTransactionWorkflow } from "../../../../../../workflows/vietqr/manual-confirm-vietqr-transaction"
import type { VietqrAdminRequest } from "../../../types"
import type { ManualConfirmVietqrTransactionSchema } from "../../../validators"

export async function POST(
  req: VietqrAdminRequest,
  res: MedusaResponse
) {
  const { id } = req.params
  if (!id) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Thiếu ID giao dịch VietQR."
    )
  }

  const validated = req.validatedBody as ManualConfirmVietqrTransactionSchema
  const actorUserId =
    req.app_rbac_context?.userId || req.auth_context?.actor_id || "admin"
  const actorEmail = req.app_rbac_context?.userEmail ?? null

  const { result } = await manualConfirmVietqrTransactionWorkflow(
    req.scope
  ).run({
    input: {
      transaction_id: id,
      reference_number: validated.reference_number,
      paid_amount: validated.paid_amount,
      reason: validated.reason,
      paid_at: validated.paid_at ?? null,
      actor_user_id: actorUserId,
      actor_email: actorEmail,
    },
  })

  return res.status(200).json(result)
}
