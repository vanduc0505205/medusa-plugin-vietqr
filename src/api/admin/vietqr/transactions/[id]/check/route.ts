import type { MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { reconcileVietqrTransactionWorkflow } from "../../../../../../workflows/vietqr/reconcile-vietqr-transaction"
import type { VietqrAdminRequest } from "../../../types"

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

  const { result } = await reconcileVietqrTransactionWorkflow(req.scope).run({
    input: { transaction_id: id },
  })

  return res.status(200).json(result)
}
