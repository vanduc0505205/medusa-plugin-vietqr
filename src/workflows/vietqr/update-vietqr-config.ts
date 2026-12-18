import {
  createWorkflow,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"
import type { UpdateVietqrConfigInput } from "../../modules/vietqr/types"
import { updateVietqrConfigStep } from "./steps/vietqr-steps"

export const updateVietqrConfigWorkflow = createWorkflow(
  "update-vietqr-config",
  function (input: UpdateVietqrConfigInput) {
    const result = updateVietqrConfigStep(input)
    return new WorkflowResponse(result)
  }
)
