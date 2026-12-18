import type { MedusaResponse } from "@medusajs/framework/http"
import { VIETQR_MODULE } from "../../../../modules/vietqr"
import type VietqrModuleService from "../../../../modules/vietqr/service"
import type { VietqrAdminRequest } from "../types"
import type { ListVietqrWebhookLogsQuerySchema } from "../validators"

export async function GET(
  req: VietqrAdminRequest,
  res: MedusaResponse
) {
  const vietqrService = req.scope.resolve<VietqrModuleService>(VIETQR_MODULE)
  const validated = (req.validatedQuery ?? {}) as ListVietqrWebhookLogsQuerySchema

  const limit = validated.limit ?? 30
  const offset = validated.offset ?? 0

  const filters: Record<string, unknown> = {}
  if (validated.endpoint) {
    filters.endpoint = validated.endpoint
  }
  if (validated.processing_status) {
    filters.processing_status = validated.processing_status
  }
  if (validated.vietqr_transaction_id) {
    filters.vietqr_transaction_id = validated.vietqr_transaction_id
  }
  if (validated.order_id) {
    filters.order_id = validated.order_id
  }
  if (validated.q && validated.q.length > 0) {
    const pattern = `%${validated.q}%`
    filters.$or = [
      { reference_number: { $ilike: pattern } },
      { vietqr_order_id: { $ilike: pattern } },
      { order_id: { $ilike: pattern } },
      { transaction_id: { $ilike: pattern } },
      { content: { $ilike: pattern } },
      { source_ip: { $ilike: pattern } },
    ]
  }

  const [logs, count] = await vietqrService.listAndCountVietqrWebhookLogs(
    filters,
    {
      skip: offset,
      take: limit,
      order: { created_at: "DESC" },
    }
  )

  return res.status(200).json({
    webhook_logs: logs.map((log) => ({
      id: log.id,
      endpoint: log.endpoint,
      http_method: log.http_method,
      source_ip: log.source_ip,
      auth_status: log.auth_status,
      processing_status: log.processing_status,
      http_status_code: log.http_status_code,
      reference_number: log.reference_number,
      vietqr_order_id: log.vietqr_order_id,
      transaction_id: log.transaction_id,
      bank_account: log.bank_account,
      amount:
        log.amount !== null && log.amount !== undefined
          ? Number(log.amount)
          : null,
      content: log.content,
      order_id: log.order_id,
      vietqr_transaction_id: log.vietqr_transaction_id,
      error_message: log.error_message,
      headers: log.headers,
      payload: log.payload,
      response_body: log.response_body,
      created_at: log.created_at,
    })),
    count,
    limit,
    offset,
  })
}
