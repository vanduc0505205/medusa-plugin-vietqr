import {
  createWorkflow,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"
import {
  type ReconcileVietqrInput,
  reconcileVietqrTransactionStep,
} from "./steps/vietqr-steps"

export const reconcileVietqrTransactionWorkflow = createWorkflow(
  "reconcile-vietqr-transaction",
  function (input: ReconcileVietqrInput) {
    const result = reconcileVietqrTransactionStep(input)
    return new WorkflowResponse(result)
  }
)
