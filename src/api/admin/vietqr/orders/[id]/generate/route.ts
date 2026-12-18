import type { MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { generateVietqrForOrderWorkflow } from "../../../../../../workflows/vietqr/generate-vietqr-for-order"
import type { VietqrAdminRequest } from "../../../types"

export async function POST(
  req: VietqrAdminRequest,
  res: MedusaResponse
) {
  const { id } = req.params
  if (!id) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "Thiếu mã đơn hàng.")
  }

  const { result } = await generateVietqrForOrderWorkflow(req.scope).run({
    input: {
      order_id: id,
      force_regenerate: false,
    },
  })

  if (result.payment_status === "not_vietqr") {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Đơn hàng này không sử dụng phương thức thanh toán VietQR."
    )
  }

  return res.status(200).json(result)
}
