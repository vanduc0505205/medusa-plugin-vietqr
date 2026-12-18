import { MedusaError, MedusaService } from "@medusajs/framework/utils"
import {
  VIETQR_DEFAULT_CONFIG_KEY,
  VIETQR_DEFAULT_CONTENT_PREFIX,
  VIETQR_DEFAULT_QR_EXPIRE_MINUTES,
  VIETQR_ENVIRONMENTS,
  type VietqrEnvironment,
} from "./constants"
import VietqrConfig from "./models/vietqr-config"
import VietqrTransaction from "./models/vietqr-transaction"
import VietqrWebhookLog from "./models/vietqr-webhook-log"
import type {
  MaskedVietqrConfigDto,
  ResolvedVietqrConfig,
  UpdateVietqrConfigInput,
} from "./types"
import { normalizeVietqrBankCode } from "./utils/banks"
import {
  decryptSecret,
  encryptSecret,
  maskSecret,
  resolveVietqrProofSecret,
} from "./utils/crypto"
import {
  sanitizeContentPrefix,
  sanitizeUserBankName,
} from "./utils/formatter"
import {
  normalizeCustomVietqrBaseUrl,
  sharedVietqrClient,
} from "./utils/vietqr-client"
import type { VietqrPluginOptions } from "../../types/options"
import {
  getDefaultVietqrContentPrefix,
  setVietqrPluginOptions,
} from "./utils/plugin-options"
import { registerVietqrConfigResolver } from "./utils/runtime-config-bridge"

function parseEnvEnvironment(raw?: string): VietqrEnvironment {
  const normalized = raw?.trim().toLowerCase()
  if (normalized === "production") {
    return "production"
  }
  if (normalized === "custom") {
    return "custom"
  }
  return "sandbox"
}

function parseEnvPositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) {
    return fallback
  }
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback
  }
  return parsed
}

function parseEnvBool(raw?: string): boolean {
  return raw?.trim().toLowerCase() === "true"
}

function readOptionalEnv(name: string): string {
  return process.env[name]?.trim() || ""
}

class VietqrModuleService extends MedusaService({
  VietqrConfig,
  VietqrTransaction,
  VietqrWebhookLog,
}) {
  constructor(...args: unknown[]) {
    super(...args)
    const pluginOptions = args[1] as VietqrPluginOptions | undefined
    if (pluginOptions && typeof pluginOptions === "object") {
      setVietqrPluginOptions(pluginOptions)
    }
    registerVietqrConfigResolver(() => this.getResolvedConfig())
  }

  private getMasterKey(): string {
    const key =
      readOptionalEnv("VIETQR_CONFIG_ENCRYPTION_KEY") ||
      readOptionalEnv("JWT_SECRET")
    if (!key) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Thiếu khóa mã hóa VIETQR_CONFIG_ENCRYPTION_KEY hoặc JWT_SECRET."
      )
    }
    return key
  }

  private safeDecrypt(encoded?: string | null): string {
    if (!encoded) {
      return ""
    }
    return decryptSecret(encoded, this.getMasterKey())
  }

  async getConfigRow() {
    const rows = await this.listVietqrConfigs(
      { config_key: VIETQR_DEFAULT_CONFIG_KEY },
      { take: 1 }
    )
    return rows[0] ?? null
  }

  async getResolvedConfig(): Promise<ResolvedVietqrConfig> {
    const row = await this.getConfigRow()

    const envEnvironment = parseEnvEnvironment(readOptionalEnv("VIETQR_ENV"))
    const envCustomBaseUrl = normalizeCustomVietqrBaseUrl(
      readOptionalEnv("VIETQR_CUSTOM_BASE_URL")
    )
    const envBankCode = normalizeVietqrBankCode(readOptionalEnv("VIETQR_BANK_CODE"))
    const envBankAccount = readOptionalEnv("VIETQR_BANK_ACCOUNT")
    const envUserBankName = sanitizeUserBankName(
      readOptionalEnv("VIETQR_USER_BANK_NAME")
    )
    const envPrefix = sanitizeContentPrefix(
      readOptionalEnv("VIETQR_CONTENT_PREFIX") || getDefaultVietqrContentPrefix()
    )
    const envExpireMinutes = parseEnvPositiveInt(
      readOptionalEnv("VIETQR_QR_EXPIRE_MINUTES"),
      VIETQR_DEFAULT_QR_EXPIRE_MINUTES
    )
    const envTerminalCode = readOptionalEnv("VIETQR_TERMINAL_CODE") || null
    const envSubTerminalCode =
      readOptionalEnv("VIETQR_SUB_TERMINAL_CODE") || null
    const envServiceCode = readOptionalEnv("VIETQR_SERVICE_CODE") || null
    const envVietqrUser = readOptionalEnv("VIETQR_USERNAME")
    const envVietqrPass = readOptionalEnv("VIETQR_PASSWORD")
    const envCallbackUser = readOptionalEnv("VIETQR_CALLBACK_USERNAME")
    const envCallbackPass = readOptionalEnv("VIETQR_CALLBACK_PASSWORD")
    const envAutoRefund = parseEnvBool(
      readOptionalEnv("VIETQR_ENABLE_AUTO_REFUND")
    )
    const envRefundSecret = readOptionalEnv("VIETQR_REFUND_SECRET_KEY")

    const callbackJwtSecret = resolveVietqrProofSecret()

    const dbVietqrPass = this.safeDecrypt(row?.vietqr_password_enc)
    const dbCallbackPass = this.safeDecrypt(row?.callback_password_enc)
    const dbRefundSecret = this.safeDecrypt(row?.refund_secret_key_enc)

    const environment =
      row?.environment &&
      VIETQR_ENVIRONMENTS.includes(row.environment as VietqrEnvironment)
        ? (row.environment as VietqrEnvironment)
        : envEnvironment

    return {
      environment,
      customBaseUrl:
        normalizeCustomVietqrBaseUrl(row?.custom_base_url) ?? envCustomBaseUrl,
      bankCode: normalizeVietqrBankCode(row?.bank_code?.trim() || envBankCode),
      bankAccount: row?.bank_account?.trim() || envBankAccount,
      userBankName: sanitizeUserBankName(
        row?.user_bank_name?.trim() || envUserBankName
      ),
      contentPrefix: sanitizeContentPrefix(
        row?.content_prefix?.trim() || envPrefix
      ),
      qrExpireMinutes:
        typeof row?.qr_expire_minutes === "number" &&
        row.qr_expire_minutes >= 5
          ? row.qr_expire_minutes
          : envExpireMinutes,
      terminalCode: row?.terminal_code?.trim() || envTerminalCode,
      subTerminalCode: row?.sub_terminal_code?.trim() || envSubTerminalCode,
      serviceCode: row?.service_code?.trim() || envServiceCode,
      vietqrUsername: row?.vietqr_username?.trim() || envVietqrUser,
      vietqrPassword: dbVietqrPass || envVietqrPass,
      callbackUsername: row?.callback_username?.trim() || envCallbackUser,
      callbackPassword: dbCallbackPass || envCallbackPass,
      callbackJwtSecret,
      enableAutoRefund:
        typeof row?.enable_auto_refund === "boolean"
          ? row.enable_auto_refund
          : envAutoRefund,
      refundSecretKey: dbRefundSecret || envRefundSecret || null,
      hasDbConfig: Boolean(row),
    }
  }

  async getMaskedConfig(): Promise<MaskedVietqrConfigDto> {
    const row = await this.getConfigRow()
    const resolved = await this.getResolvedConfig()

    const dbVietqrPass = this.safeDecrypt(row?.vietqr_password_enc)
    const dbCallbackPass = this.safeDecrypt(row?.callback_password_enc)
    const dbRefundSecret = this.safeDecrypt(row?.refund_secret_key_enc)

    return {
      environment: resolved.environment,
      custom_base_url: resolved.customBaseUrl,
      bank_code: resolved.bankCode,
      bank_account: resolved.bankAccount,
      user_bank_name: resolved.userBankName,
      content_prefix: resolved.contentPrefix,
      qr_expire_minutes: resolved.qrExpireMinutes,
      terminal_code: resolved.terminalCode,
      sub_terminal_code: resolved.subTerminalCode,
      service_code: resolved.serviceCode,
      vietqr_username: resolved.vietqrUsername,
      has_vietqr_password: Boolean(resolved.vietqrPassword),
      vietqr_password_masked: maskSecret(resolved.vietqrPassword),
      callback_username: resolved.callbackUsername,
      has_callback_password: Boolean(resolved.callbackPassword),
      callback_password_masked: maskSecret(resolved.callbackPassword),
      enable_auto_refund: resolved.enableAutoRefund,
      has_refund_secret_key: Boolean(resolved.refundSecretKey),
      refund_secret_key_masked: maskSecret(resolved.refundSecretKey),
      updated_by: row?.updated_by ?? null,
      updated_at: row?.updated_at ?? null,
      env_fallback_active: {
        vietqr_credentials: Boolean(
          (!row?.vietqr_username && readOptionalEnv("VIETQR_USERNAME")) ||
            (!dbVietqrPass && readOptionalEnv("VIETQR_PASSWORD"))
        ),
        callback_credentials: Boolean(
          (!row?.callback_username &&
            readOptionalEnv("VIETQR_CALLBACK_USERNAME")) ||
            (!dbCallbackPass && readOptionalEnv("VIETQR_CALLBACK_PASSWORD"))
        ),
        bank_account: Boolean(
          (!row?.bank_account && readOptionalEnv("VIETQR_BANK_ACCOUNT")) ||
            (!row?.bank_code && readOptionalEnv("VIETQR_BANK_CODE"))
        ),
        refund_secret_key: Boolean(
          !dbRefundSecret && readOptionalEnv("VIETQR_REFUND_SECRET_KEY")
        ),
      },
    }
  }

  async saveConfig(
    input: UpdateVietqrConfigInput
  ): Promise<MaskedVietqrConfigDto> {
    const existing = await this.getConfigRow()

    const encryptIfProvided = (
      raw: string | null | undefined,
      currentEnc: string | null | undefined
    ): string | null => {
      if (raw === undefined) {
        return currentEnc ?? null
      }
      if (raw === null) {
        return null
      }
      const trimmed = raw.trim()
      if (!trimmed) {
        return currentEnc ?? null
      }
      return encryptSecret(trimmed, this.getMasterKey())
    }

    const nextEnvironment =
      input.environment ??
      (existing?.environment as VietqrEnvironment | undefined) ??
      parseEnvEnvironment(readOptionalEnv("VIETQR_ENV"))

    const envCustomBaseUrl = normalizeCustomVietqrBaseUrl(
      readOptionalEnv("VIETQR_CUSTOM_BASE_URL")
    )
    const nextCustomBaseUrl =
      input.custom_base_url !== undefined
        ? normalizeCustomVietqrBaseUrl(input.custom_base_url)
        : normalizeCustomVietqrBaseUrl(existing?.custom_base_url) ??
          envCustomBaseUrl

    if (nextEnvironment === "custom" && !nextCustomBaseUrl) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Vui lòng nhập URL máy chủ VietQR Custom hợp lệ (http:// hoặc https://)."
      )
    }

    const nextBankCode =
      input.bank_code !== undefined
        ? normalizeVietqrBankCode(input.bank_code) || null
        : (existing?.bank_code ?? null)

    const nextBankAccount =
      input.bank_account !== undefined
        ? input.bank_account?.trim() || null
        : (existing?.bank_account ?? null)

    const nextUserBankName =
      input.user_bank_name !== undefined
        ? input.user_bank_name
          ? sanitizeUserBankName(input.user_bank_name)
          : null
        : (existing?.user_bank_name ?? null)

    const nextPrefix =
      input.content_prefix !== undefined
        ? sanitizeContentPrefix(input.content_prefix)
        : (existing?.content_prefix ?? VIETQR_DEFAULT_CONTENT_PREFIX)

    const nextExpire =
      input.qr_expire_minutes !== undefined
        ? Math.min(1440, Math.max(5, Math.round(input.qr_expire_minutes)))
        : (existing?.qr_expire_minutes ?? VIETQR_DEFAULT_QR_EXPIRE_MINUTES)

    const payload = {
      config_key: VIETQR_DEFAULT_CONFIG_KEY,
      environment: nextEnvironment,
      custom_base_url: nextCustomBaseUrl,
      bank_code: nextBankCode,
      bank_account: nextBankAccount,
      user_bank_name: nextUserBankName,
      content_prefix: nextPrefix,
      qr_expire_minutes: nextExpire,
      terminal_code:
        input.terminal_code !== undefined
          ? input.terminal_code?.trim() || null
          : (existing?.terminal_code ?? null),
      sub_terminal_code:
        input.sub_terminal_code !== undefined
          ? input.sub_terminal_code?.trim() || null
          : (existing?.sub_terminal_code ?? null),
      service_code:
        input.service_code !== undefined
          ? input.service_code?.trim() || null
          : (existing?.service_code ?? null),
      vietqr_username:
        input.vietqr_username !== undefined
          ? input.vietqr_username?.trim() || null
          : (existing?.vietqr_username ?? null),
      vietqr_password_enc: encryptIfProvided(
        input.vietqr_password,
        existing?.vietqr_password_enc
      ),
      callback_username:
        input.callback_username !== undefined
          ? input.callback_username?.trim() || null
          : (existing?.callback_username ?? null),
      callback_password_enc: encryptIfProvided(
        input.callback_password,
        existing?.callback_password_enc
      ),
      enable_auto_refund:
        input.enable_auto_refund !== undefined
          ? input.enable_auto_refund
          : (existing?.enable_auto_refund ?? false),
      refund_secret_key_enc: encryptIfProvided(
        input.refund_secret_key,
        existing?.refund_secret_key_enc
      ),
      updated_by: input.updated_by ?? existing?.updated_by ?? null,
    }

    if (existing) {
      await this.updateVietqrConfigs({
        id: existing.id,
        ...payload,
      })
    } else {
      await this.createVietqrConfigs(payload)
    }

    sharedVietqrClient.clearTokenCache()
    return this.getMaskedConfig()
  }

  async findLatestTransactionForOrder(orderId: string) {
    const txs = await this.listVietqrTransactions(
      { order_id: orderId },
      { order: { created_at: "DESC" }, take: 1 }
    )
    return txs[0] ?? null
  }

  async findByReferenceNumber(referenceNumber: string) {
    const txs = await this.listVietqrTransactions(
      { reference_number: referenceNumber },
      { take: 1 }
    )
    return txs[0] ?? null
  }

  async findByVietqrOrderId(vietqrOrderId: string) {
    const txs = await this.listVietqrTransactions(
      { vietqr_order_id: vietqrOrderId },
      { take: 1 }
    )
    return txs[0] ?? null
  }
}

export default VietqrModuleService
