import {
  createWorkflow,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"
import {
  type GenerateVietqrForOrderInput,
  generateVietqrForOrderStep,
} from "./steps/vietqr-steps"

export const generateVietqrForOrderWorkflow = createWorkflow(
  "generate-vietqr-for-order",
  function (input: GenerateVietqrForOrderInput) {
    const result = generateVietqrForOrderStep(input)
    return new WorkflowResponse(result)
  }
)
