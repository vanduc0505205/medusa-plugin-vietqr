import type { MedusaResponse } from "@medusajs/framework/http"
import { VIETQR_MODULE } from "../../../../modules/vietqr"
import type VietqrModuleService from "../../../../modules/vietqr/service"
import { getVietqrBanks } from "../../../../modules/vietqr/utils/banks"
import { updateVietqrConfigWorkflow } from "../../../../workflows/vietqr/update-vietqr-config"
import type { VietqrAdminRequest } from "../types"
import type { UpdateVietqrConfigSchema } from "../validators"

export async function GET(
  req: VietqrAdminRequest,
  res: MedusaResponse
) {
  const vietqrService = req.scope.resolve<VietqrModuleService>(VIETQR_MODULE)
  const [config, banks] = await Promise.all([
    vietqrService.getMaskedConfig(),
    getVietqrBanks(),
  ])

  return res.status(200).json({
    config,
    banks,
    callback_endpoints: {
      token_generate: "/vietqr/api/token_generate",
      transaction_sync: "/vietqr/bank/api/transaction-sync",
    },
  })
}

export async function POST(
  req: VietqrAdminRequest,
  res: MedusaResponse
) {
  const validated = req.validatedBody as UpdateVietqrConfigSchema
  const updatedBy =
    req.app_rbac_context?.userEmail ||
    req.app_rbac_context?.userId ||
    req.auth_context?.actor_id ||
    null

  const { result } = await updateVietqrConfigWorkflow(req.scope).run({
    input: {
      ...validated,
      updated_by: updatedBy,
    },
  })

  return res.status(200).json({
    config: result,
  })
}
