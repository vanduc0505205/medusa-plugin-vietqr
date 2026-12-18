import { z } from "@medusajs/framework/zod"

export const VietqrTransactionSyncSchema = z.object({
  bankaccount: z.string().trim().min(1, "bankaccount is required"),
  amount: z.coerce.number().finite().positive("amount must be positive"),
  transType: z.string().trim().min(1, "transType is required"),
  content: z.string().trim().default(""),
  transactionid: z.string().trim().min(1, "transactionid is required"),
  transactiontime: z.coerce.number().int().nonnegative().default(0),
  referencenumber: z.string().trim().min(1, "referencenumber is required"),
  orderId: z.string().trim().optional(),
  terminalCode: z.string().trim().nullable().optional(),
  subTerminalCode: z.string().trim().nullable().optional(),
  serviceCode: z.string().trim().nullable().optional(),
  urlLink: z.string().trim().nullable().optional(),
  sign: z.string().trim().nullable().optional(),
})

export type VietqrTransactionSyncSchema = z.infer<
  typeof VietqrTransactionSyncSchema
>
