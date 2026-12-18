import {
  createWorkflow,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"
import type { VietqrTransactionSyncPayload } from "../../modules/vietqr/types"
import { processVietqrCallbackStep } from "./steps/vietqr-steps"

export const processVietqrCallbackWorkflow = createWorkflow(
  "process-vietqr-callback",
  function (input: VietqrTransactionSyncPayload) {
    const result = processVietqrCallbackStep(input)
    return new WorkflowResponse(result)
  }
)
