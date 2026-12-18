import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import {
  VIETQR_CALLBACK_TOKEN_TTL_SECONDS,
  VIETQR_MODULE,
} from "../../../../modules/vietqr"
import type VietqrModuleService from "../../../../modules/vietqr/service"
import {
  signCallbackJwt,
  verifyBasicAuth,
} from "../../../../modules/vietqr/utils/crypto"
import {
  extractSourceIp,
  redactWebhookHeaders,
  safeCreateWebhookLog,
  safeUpdateWebhookLog,
  toJsonSafePayload,
} from "../../../../modules/vietqr/utils/webhook-log"

export const AUTHENTICATE = false

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const vietqrService = req.scope.resolve<VietqrModuleService>(VIETQR_MODULE)
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER)
  const sourceIp = extractSourceIp(req)

  logger.info(
    `VietQR webhook received endpoint=/vietqr/api/token_generate ip=${sourceIp ?? "-"}`
  )

  const logRow = await safeCreateWebhookLog(vietqrService, {
    endpoint: "/vietqr/api/token_generate",
    http_method: "POST",
    source_ip: sourceIp,
    auth_status: "pending",
    processing_status: "received",
    headers: redactWebhookHeaders(req.headers),
    payload: toJsonSafePayload(req.body),
  })

  const config = await vietqrService.getResolvedConfig()

  if (!config.callbackUsername || !config.callbackPassword) {
    const resp = {
      status: "FAILED",
      message: "CALLBACK_CREDENTIALS_NOT_CONFIGURED",
    }
    await safeUpdateWebhookLog(vietqrService, logRow?.id, {
      auth_status: "unconfigured",
      processing_status: "error",
      http_status_code: 503,
      error_message: resp.message,
      response_body: resp,
    })
    return res.status(503).json(resp)
  }

  const authHeader = req.headers.authorization
  const isValid = verifyBasicAuth(
    typeof authHeader === "string" ? authHeader : undefined,
    config.callbackUsername,
    config.callbackPassword
  )

  if (!isValid) {
    const resp = {
      status: "FAILED",
      message: "INVALID_CREDENTIALS",
    }
    await safeUpdateWebhookLog(vietqrService, logRow?.id, {
      auth_status: "unauthorized",
      processing_status: "auth_failed",
      http_status_code: 401,
      error_message: resp.message,
      response_body: resp,
    })
    return res.status(401).json(resp)
  }

  if (!config.callbackJwtSecret) {
    const resp = {
      status: "FAILED",
      message: "JWT_SECRET_NOT_CONFIGURED",
    }
    await safeUpdateWebhookLog(vietqrService, logRow?.id, {
      auth_status: "ok",
      processing_status: "error",
      http_status_code: 500,
      error_message: resp.message,
      response_body: resp,
    })
    return res.status(500).json(resp)
  }

  const accessToken = signCallbackJwt(
    { sub: config.callbackUsername },
    config.callbackJwtSecret,
    VIETQR_CALLBACK_TOKEN_TTL_SECONDS
  )

  await safeUpdateWebhookLog(vietqrService, logRow?.id, {
    auth_status: "ok",
    processing_status: "accepted",
    http_status_code: 200,
    response_body: {
      access_token: "***",
      token_type: "Bearer",
      expires_in: VIETQR_CALLBACK_TOKEN_TTL_SECONDS,
    },
  })

  return res.status(200).json({
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: VIETQR_CALLBACK_TOKEN_TTL_SECONDS,
  })
}
