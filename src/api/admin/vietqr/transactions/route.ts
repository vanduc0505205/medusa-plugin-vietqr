import type { MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { VIETQR_MODULE } from "../../../../modules/vietqr"
import type VietqrModuleService from "../../../../modules/vietqr/service"
import type { VietqrAdminRequest } from "../types"
import type { ListVietqrTransactionsQuerySchema } from "../validators"

function isVietqrProviderId(providerId?: string | null): boolean {
  return Boolean(providerId && providerId.startsWith("pp_vietqr_"))
}

export async function GET(
  req: VietqrAdminRequest,
  res: MedusaResponse
) {
  const vietqrService = req.scope.resolve<VietqrModuleService>(VIETQR_MODULE)
  const validated = (req.validatedQuery ?? {}) as ListVietqrTransactionsQuerySchema

  const limit = validated.limit ?? 30
  const offset = validated.offset ?? 0

  const filters: Record<string, unknown> = {}
  if (validated.order_id) {
    filters.order_id = validated.order_id
  }
  if (validated.status) {
    filters.status = validated.status
  }
  if (validated.q && validated.q.length > 0) {
    const pattern = `%${validated.q}%`
    filters.$or = [
      { vietqr_order_id: { $ilike: pattern } },
      { order_id: { $ilike: pattern } },
      { reference_number: { $ilike: pattern } },
      { content: { $ilike: pattern } },
    ]
  }

  const [transactions, count] =
    await vietqrService.listAndCountVietqrTransactions(filters, {
      skip: offset,
      take: limit,
      order: { created_at: "DESC" },
    })

  let orderUsesVietqr: boolean | undefined
  let orderStatus: string | null | undefined

  if (validated.order_id) {
    const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
    const { data: orders } = await query.graph({
      entity: "order",
      fields: [
        "id",
        "status",
        "payment_collections.payments.provider_id",
        "payment_collections.payment_sessions.provider_id",
      ],
      filters: { id: validated.order_id },
    })

    const order = orders[0] as
      | {
          id: string
          status?: string | null
          payment_collections?: Array<{
            payments?: Array<{ provider_id?: string | null }>
            payment_sessions?: Array<{ provider_id?: string | null }>
          }>
        }
      | undefined

    orderStatus = order?.status ?? null
    orderUsesVietqr = Boolean(
      order?.payment_collections?.some(
        (col) =>
          (col.payments ?? []).some((p) => isVietqrProviderId(p.provider_id)) ||
          (col.payment_sessions ?? []).some((s) =>
            isVietqrProviderId(s.provider_id)
          )
      )
    )
  }

  return res.status(200).json({
    transactions: transactions.map((tx) => ({
      id: tx.id,
      vietqr_order_id: tx.vietqr_order_id,
      order_id: tx.order_id,
      order_display_id: tx.order_display_id,
      payment_session_id: tx.payment_session_id,
      reference_number: tx.reference_number,
      transaction_id: tx.transaction_id,
      bank_code: tx.bank_code,
      bank_name: tx.bank_name,
      bank_account: tx.bank_account,
      va_account: tx.va_account,
      expected_amount: Number(tx.expected_amount),
      paid_amount:
        tx.paid_amount !== null && tx.paid_amount !== undefined
          ? Number(tx.paid_amount)
          : null,
      content: tx.content,
      status: tx.status,
      last_error: tx.last_error ?? null,
      expires_at: tx.expires_at,
      paid_at: tx.paid_at,
      last_checked_at: tx.last_checked_at,
      metadata: tx.metadata,
      created_at: tx.created_at,
    })),
    count,
    limit,
    offset,
    ...(validated.order_id
      ? {
          order_uses_vietqr: orderUsesVietqr ?? false,
          order_status: orderStatus ?? null,
        }
      : {}),
  })
}
