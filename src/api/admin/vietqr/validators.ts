import {
  MiddlewareRoute,
  validateAndTransformBody,
  validateAndTransformQuery,
} from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import {
  VIETQR_ENVIRONMENTS,
  VIETQR_TRANSACTION_STATUSES,
} from "../../../modules/vietqr/constants"

const optionalLimit = z.preprocess((val) => {
  if (typeof val === "string" && val.trim() !== "") {
    const parsed = Number.parseInt(val, 10)
    return Number.isNaN(parsed) ? val : parsed
  }
  return val
}, z.number().int().min(1).max(200).optional())

const optionalOffset = z.preprocess((val) => {
  if (typeof val === "string" && val.trim() !== "") {
    const parsed = Number.parseInt(val, 10)
    return Number.isNaN(parsed) ? val : parsed
  }
  return val
}, z.number().int().min(0).optional())

export const UpdateVietqrConfigSchema = z.object({
  environment: z.enum(VIETQR_ENVIRONMENTS).optional(),
  custom_base_url: z.string().trim().max(500).nullable().optional(),
  bank_code: z.string().trim().max(20).nullable().optional(),
  bank_account: z.string().trim().max(64).nullable().optional(),
  user_bank_name: z.string().trim().max(120).nullable().optional(),
  content_prefix: z.string().trim().max(10).nullable().optional(),
  qr_expire_minutes: z.coerce.number().int().min(5).max(1440).optional(),
  terminal_code: z.string().trim().max(64).nullable().optional(),
  sub_terminal_code: z.string().trim().max(64).nullable().optional(),
  service_code: z.string().trim().max(64).nullable().optional(),
  vietqr_username: z.string().trim().max(120).nullable().optional(),
  vietqr_password: z.string().trim().max(255).nullable().optional(),
  callback_username: z.string().trim().max(120).nullable().optional(),
  callback_password: z.string().trim().max(255).nullable().optional(),
  enable_auto_refund: z.boolean().optional(),
  refund_secret_key: z.string().trim().max(255).nullable().optional(),
})

export type UpdateVietqrConfigSchema = z.infer<typeof UpdateVietqrConfigSchema>

export const ListVietqrTransactionsQuerySchema = z.object({
  q: z.string().trim().optional(),
  order_id: z.string().trim().optional(),
  status: z.enum(VIETQR_TRANSACTION_STATUSES).optional(),
  limit: optionalLimit,
  offset: optionalOffset,
})

export type ListVietqrTransactionsQuerySchema = z.infer<
  typeof ListVietqrTransactionsQuerySchema
>

export const ListVietqrWebhookLogsQuerySchema = z.object({
  q: z.string().trim().optional(),
  endpoint: z.string().trim().optional(),
  processing_status: z.string().trim().optional(),
  vietqr_transaction_id: z.string().trim().optional(),
  order_id: z.string().trim().optional(),
  limit: optionalLimit,
  offset: optionalOffset,
})

export type ListVietqrWebhookLogsQuerySchema = z.infer<
  typeof ListVietqrWebhookLogsQuerySchema
>

export const TestVietqrCallbackSchema = z.object({
  transaction_id: z.string().trim().min(1, "Thiếu transaction_id."),
})

export type TestVietqrCallbackSchema = z.infer<typeof TestVietqrCallbackSchema>

export const ManualConfirmVietqrTransactionSchema = z.object({
  reference_number: z
    .string()
    .trim()
    .min(3, "Mã tham chiếu ngân hàng phải có ít nhất 3 ký tự.")
    .max(120, "Mã tham chiếu ngân hàng tối đa 120 ký tự."),
  paid_amount: z.coerce
    .number()
    .finite("Số tiền thực nhận không hợp lệ.")
    .positive("Số tiền thực nhận phải lớn hơn 0."),
  reason: z
    .string()
    .trim()
    .min(5, "Vui lòng nhập lý do đối soát thủ công (tối thiểu 5 ký tự).")
    .max(500, "Lý do tối đa 500 ký tự."),
  paid_at: z.string().datetime({ offset: true }).optional().nullable(),
})

export type ManualConfirmVietqrTransactionSchema = z.infer<
  typeof ManualConfirmVietqrTransactionSchema
>

export const adminVietqrMiddlewares: MiddlewareRoute[] = [
  {
    matcher: "/admin/vietqr/config",
    methods: ["POST"],
    middlewares: [validateAndTransformBody(UpdateVietqrConfigSchema)],
  },
  {
    matcher: "/admin/vietqr/transactions",
    methods: ["GET"],
    middlewares: [
      validateAndTransformQuery(ListVietqrTransactionsQuerySchema, {}),
    ],
  },
  {
    matcher: "/admin/vietqr/webhook-logs",
    methods: ["GET"],
    middlewares: [
      validateAndTransformQuery(ListVietqrWebhookLogsQuerySchema, {}),
    ],
  },
  {
    matcher: "/admin/vietqr/test-callback",
    methods: ["POST"],
    middlewares: [validateAndTransformBody(TestVietqrCallbackSchema)],
  },
  {
    matcher: "/admin/vietqr/transactions/:id/manual-confirm",
    methods: ["POST"],
    middlewares: [
      validateAndTransformBody(ManualConfirmVietqrTransactionSchema),
    ],
  },
]
