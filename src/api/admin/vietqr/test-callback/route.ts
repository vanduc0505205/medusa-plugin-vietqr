import type { MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { VIETQR_MODULE } from "../../../../modules/vietqr"
import type VietqrModuleService from "../../../../modules/vietqr/service"
import { sharedVietqrClient } from "../../../../modules/vietqr/utils/vietqr-client"
import type { VietqrAdminRequest } from "../types"
import type { TestVietqrCallbackSchema } from "../validators"

export async function POST(
  req: VietqrAdminRequest,
  res: MedusaResponse
) {
  const { transaction_id } = req.validatedBody as TestVietqrCallbackSchema
  const vietqrService = req.scope.resolve<VietqrModuleService>(VIETQR_MODULE)
  const config = await vietqrService.getResolvedConfig()

  const nodeEnv = (process.env.NODE_ENV || "").trim().toLowerCase()
  const allowTestCallbackInProd =
    (process.env.VIETQR_ALLOW_TEST_CALLBACK || "").trim().toLowerCase() ===
    "true"

  if (config.environment === "production") {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "Giả lập callback chỉ hoạt động ở môi trường Sandbox hoặc Custom (không chạy trên VietQR Production)."
    )
  }

  if (nodeEnv === "production" && !allowTestCallbackInProd) {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "Giả lập callback bị tắt khi NODE_ENV=production. Nếu đây là môi trường staging, hãy bật VIETQR_ALLOW_TEST_CALLBACK=true."
    )
  }

  const tx = await vietqrService.retrieveVietqrTransaction(transaction_id)
  if (!tx) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      `Không tìm thấy giao dịch VietQR ${transaction_id}.`
    )
  }

  const response = await sharedVietqrClient.testCallback(
    {
      environment: config.environment,
      customBaseUrl: config.customBaseUrl,
      vietqrUsername: config.vietqrUsername,
      vietqrPassword: config.vietqrPassword,
    },
    {
      bankAccount: tx.bank_account,
      bankCode: tx.bank_code,
      content: tx.content,
      amount: Math.round(Number(tx.expected_amount)),
      transType: "C",
    }
  )

  return res.status(200).json({
    ok: response.status === "SUCCESS",
    response,
  })
}
