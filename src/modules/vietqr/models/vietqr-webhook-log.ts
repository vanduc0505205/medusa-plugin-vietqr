import { model } from "@medusajs/framework/utils"

const VietqrWebhookLog = model
  .define("vietqr_webhook_log", {
    id: model.id({ prefix: "vqwh" }).primaryKey(),
    endpoint: model.text(),
    http_method: model.text().default("POST"),
    source_ip: model.text().nullable(),
    auth_status: model.text().default("pending"),
    processing_status: model.text().default("received"),
    http_status_code: model.number().nullable(),
    reference_number: model.text().nullable(),
    vietqr_order_id: model.text().nullable(),
    transaction_id: model.text().nullable(),
    bank_account: model.text().nullable(),
    amount: model.bigNumber().nullable(),
    content: model.text().nullable(),
    order_id: model.text().nullable(),
    vietqr_transaction_id: model.text().nullable(),
    error_message: model.text().nullable(),
    headers: model.json().nullable(),
    payload: model.json().nullable(),
    response_body: model.json().nullable(),
  })
  .indexes([
    {
      name: "IDX_vietqr_wh_endpoint",
      on: ["endpoint"],
    },
    {
      name: "IDX_vietqr_wh_processing_status",
      on: ["processing_status"],
    },
    {
      name: "IDX_vietqr_wh_reference_number",
      on: ["reference_number"],
    },
    {
      name: "IDX_vietqr_wh_vietqr_order_id",
      on: ["vietqr_order_id"],
    },
    {
      name: "IDX_vietqr_wh_vietqr_transaction_id",
      on: ["vietqr_transaction_id"],
    },
    {
      name: "IDX_vietqr_wh_order_id",
      on: ["order_id"],
    },
  ])

export default VietqrWebhookLog
