import { model } from "@medusajs/framework/utils"
import { VIETQR_TRANSACTION_STATUSES } from "../constants"

const VietqrTransaction = model
  .define("vietqr_transaction", {
    id: model.id({ prefix: "vqtx" }).primaryKey(),
    vietqr_order_id: model.text().unique(),
    order_id: model.text(),
    order_display_id: model.number().nullable(),
    payment_collection_id: model.text(),
    payment_session_id: model.text(),
    reference_number: model.text().unique().nullable(),
    transaction_id: model.text().nullable(),
    transaction_ref_id: model.text().nullable(),
    bank_code: model.text(),
    bank_name: model.text().nullable(),
    bank_account: model.text(),
    va_account: model.text().nullable(),
    user_bank_name: model.text(),
    expected_amount: model.bigNumber(),
    paid_amount: model.bigNumber().nullable(),
    content: model.text(),
    qr_code: model.text(),
    qr_link: model.text().nullable(),
    img_id: model.text().nullable(),
    status: model.enum([...VIETQR_TRANSACTION_STATUSES]).default("pending"),
    last_error: model.text().nullable(),
    expires_at: model.dateTime(),
    paid_at: model.dateTime().nullable(),
    last_checked_at: model.dateTime().nullable(),
    raw_callback: model.json().nullable(),
    metadata: model.json().nullable(),
  })
  .indexes([
    {
      name: "IDX_vietqr_tx_order_id",
      on: ["order_id"],
    },
    {
      name: "IDX_vietqr_tx_payment_session_id",
      on: ["payment_session_id"],
    },
    {
      name: "IDX_vietqr_tx_status_expires",
      on: ["status", "expires_at"],
    },
  ])

export default VietqrTransaction
