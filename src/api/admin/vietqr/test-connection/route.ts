import type { MedusaResponse } from "@medusajs/framework/http"
import { VIETQR_MODULE } from "../../../../modules/vietqr"
import type VietqrModuleService from "../../../../modules/vietqr/service"
import { sharedVietqrClient } from "../../../../modules/vietqr/utils/vietqr-client"
import type { VietqrAdminRequest } from "../types"

export async function POST(
  req: VietqrAdminRequest,
  res: MedusaResponse
) {
  const vietqrService = req.scope.resolve<VietqrModuleService>(VIETQR_MODULE)
  const config = await vietqrService.getResolvedConfig()

  await sharedVietqrClient.getAccessToken(
    {
      environment: config.environment,
      customBaseUrl: config.customBaseUrl,
      vietqrUsername: config.vietqrUsername,
      vietqrPassword: config.vietqrPassword,
    },
    true
  )

  return res.status(200).json({
    ok: true,
    environment: config.environment,
    message: `Kết nối thành công tới VietQR (${config.environment}).`,
  })
}
