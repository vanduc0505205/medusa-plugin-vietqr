import {
  createWorkflow,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"
import {
  type ManualConfirmVietqrInput,
  manualConfirmVietqrTransactionStep,
} from "./steps/vietqr-steps"

export const manualConfirmVietqrTransactionWorkflow = createWorkflow(
  "manual-confirm-vietqr-transaction",
  function (input: ManualConfirmVietqrInput) {
    const result = manualConfirmVietqrTransactionStep(input)
    return new WorkflowResponse(result)
  }
)
