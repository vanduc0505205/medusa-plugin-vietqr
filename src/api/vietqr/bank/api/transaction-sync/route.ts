import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  ContainerRegistrationKeys,
  MedusaError,
} from "@medusajs/framework/utils"
import { VIETQR_MODULE } from "../../../../../modules/vietqr"
import type VietqrModuleService from "../../../../../modules/vietqr/service"
import {
  timingSafeEqualText,
  verifyCallbackJwt,
} from "../../../../../modules/vietqr/utils/crypto"
import {
  extractSourceIp,
  extractWebhookPreviewFields,
  redactWebhookHeaders,
  safeCreateWebhookLog,
  safeUpdateWebhookLog,
  toJsonSafePayload,
} from "../../../../../modules/vietqr/utils/webhook-log"
import { processVietqrCallbackWorkflow } from "../../../../../workflows/vietqr/process-vietqr-callback"
import { VietqrTransactionSyncSchema } from "../../../validators"

export const AUTHENTICATE = false

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const vietqrService = req.scope.resolve<VietqrModuleService>(VIETQR_MODULE)
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER)

  const preview = extractWebhookPreviewFields(req.body)
  const sourceIp = extractSourceIp(req)
  logger.info(
    `VietQR webhook received endpoint=/vietqr/bank/api/transaction-sync ip=${sourceIp ?? "-"} ref=${preview.reference_number ?? "-"} orderId=${preview.vietqr_order_id ?? "-"} amount=${preview.amount ?? "-"}`
  )

  const logRow = await safeCreateWebhookLog(vietqrService, {
    endpoint: "/vietqr/bank/api/transaction-sync",
    http_method: "POST",
    source_ip: sourceIp,
    auth_status: "pending",
    processing_status: "received",
    reference_number: preview.reference_number,
    vietqr_order_id: preview.vietqr_order_id,
    transaction_id: preview.transaction_id,
    bank_account: preview.bank_account,
    amount: preview.amount,
    content: preview.content,
    headers: redactWebhookHeaders(req.headers),
    payload: toJsonSafePayload(req.body),
  })

  const config = await vietqrService.getResolvedConfig()

  const authHeader =
    typeof req.headers.authorization === "string"
      ? req.headers.authorization
      : ""
  if (!/^Bearer\s+/i.test(authHeader)) {
    const resp = {
      error: true,
      errorReason: "INVALID_AUTH_HEADER",
      toastMessage: "Authorization header is missing or invalid",
      object: null,
    }
    await safeUpdateWebhookLog(vietqrService, logRow?.id, {
      auth_status: "unauthorized",
      processing_status: "auth_failed",
      http_status_code: 401,
      error_message: resp.toastMessage,
      response_body: resp,
    })
    return res.status(401).json(resp)
  }

  const token = authHeader.replace(/^Bearer\s+/i, "").trim()
  const jwtResult = verifyCallbackJwt(token, config.callbackJwtSecret)
  if (
    !jwtResult.valid ||
    !config.callbackUsername ||
    !timingSafeEqualText(jwtResult.sub, config.callbackUsername)
  ) {
    const resp = {
      error: true,
      errorReason: "INVALID_TOKEN",
      toastMessage: !jwtResult.valid ? jwtResult.reason : "Invalid token subject",
      object: null,
    }
    await safeUpdateWebhookLog(vietqrService, logRow?.id, {
      auth_status: "unauthorized",
      processing_status: "auth_failed",
      http_status_code: 401,
      error_message: resp.toastMessage,
      response_body: resp,
    })
    return res.status(401).json(resp)
  }

  const parsed = VietqrTransactionSyncSchema.safeParse(req.body)
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]
    const resp = {
      error: true,
      errorReason: "INVALID_PAYLOAD",
      toastMessage: firstIssue?.message || "Invalid callback payload",
      object: null,
    }
    await safeUpdateWebhookLog(vietqrService, logRow?.id, {
      auth_status: "ok",
      processing_status: "invalid_payload",
      http_status_code: 400,
      error_message: resp.toastMessage,
      response_body: resp,
    })
    return res.status(400).json(resp)
  }

  try {
    const { result } = await processVietqrCallbackWorkflow(req.scope).run({
      input: parsed.data,
    })

    const resp = {
      error: false,
      errorReason: "",
      toastMessage: result.mismatch
        ? "Amount or account mismatch recorded for review"
        : "Success",
      object: {
        reftransactionid: result.reftransactionid,
      },
    }

    const processingStatus = result.duplicate
      ? "duplicate"
      : result.ignored
        ? "ignored"
        : result.mismatch
          ? "mismatch"
          : "accepted"

    await safeUpdateWebhookLog(vietqrService, logRow?.id, {
      auth_status: "ok",
      processing_status: processingStatus,
      http_status_code: 200,
      order_id: result.order_id ?? null,
      vietqr_transaction_id: result.vietqr_transaction_id ?? null,
      response_body: resp,
    })

    return res.status(200).json(resp)
  } catch (error) {
    const isNotFound =
      error instanceof MedusaError &&
      error.type === MedusaError.Types.NOT_FOUND
    const message = error instanceof Error ? error.message : String(error)
    logger.error(`VietQR transaction-sync failed: ${message}`)

    const statusCode = isNotFound ? 400 : 500
    const resp = {
      error: true,
      errorReason: isNotFound ? "ORDER_NOT_FOUND" : "PROCESSING_ERROR",
      toastMessage: message,
      object: null,
    }

    await safeUpdateWebhookLog(vietqrService, logRow?.id, {
      auth_status: "ok",
      processing_status: "error",
      http_status_code: statusCode,
      error_message: message,
      response_body: resp,
    })

    return res.status(statusCode).json(resp)
  }
}
