import { model } from "@medusajs/framework/utils"
import {
  VIETQR_DEFAULT_CONTENT_PREFIX,
  VIETQR_DEFAULT_QR_EXPIRE_MINUTES,
  VIETQR_ENVIRONMENTS,
} from "../constants"

const VietqrConfig = model.define("vietqr_config", {
  id: model.id({ prefix: "vqcfg" }).primaryKey(),
  config_key: model.text().unique(),
  environment: model.enum([...VIETQR_ENVIRONMENTS]).default("sandbox"),
  custom_base_url: model.text().nullable(),
  bank_code: model.text().nullable(),
  bank_account: model.text().nullable(),
  user_bank_name: model.text().nullable(),
  content_prefix: model.text().default(VIETQR_DEFAULT_CONTENT_PREFIX),
  qr_expire_minutes: model.number().default(VIETQR_DEFAULT_QR_EXPIRE_MINUTES),
  terminal_code: model.text().nullable(),
  sub_terminal_code: model.text().nullable(),
  service_code: model.text().nullable(),
  vietqr_username: model.text().nullable(),
  vietqr_password_enc: model.text().nullable(),
  callback_username: model.text().nullable(),
  callback_password_enc: model.text().nullable(),
  enable_auto_refund: model.boolean().default(false),
  refund_secret_key_enc: model.text().nullable(),
  updated_by: model.text().nullable(),
})

export default VietqrConfig
