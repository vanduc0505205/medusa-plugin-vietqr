import crypto from "node:crypto"
import { MedusaError } from "@medusajs/framework/utils"

const AES_PREFIX = "v1"
const IV_BYTES = 12
const AUTH_TAG_BYTES = 16

const WEAK_SECRET_PATTERN = /^(supersecret|change_me_.*|your_.*)$/i

export function resolveVietqrProofSecret(): string {
  const env = (process.env.NODE_ENV || "development").trim().toLowerCase()
  const isDevOrTest = env === "development" || env === "test"

  const candidates = [
    process.env.VIETQR_CALLBACK_JWT_SECRET?.trim(),
    process.env.JWT_SECRET?.trim(),
  ].filter((v): v is string => Boolean(v))

  for (const candidate of candidates) {
    if (!isDevOrTest && WEAK_SECRET_PATTERN.test(candidate)) {
      continue
    }
    return candidate
  }

  if (isDevOrTest) {
    return "supersecret"
  }
  return ""
}

function deriveDomainKey(secret: string, domain: string): Buffer {
  return crypto.createHmac("sha256", secret).update(domain, "utf8").digest()
}

function deriveAesKey(masterKey: string): Buffer {
  if (!masterKey || masterKey.trim().length === 0) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "VietQR master encryption key is not configured."
    )
  }
  return crypto.createHash("sha256").update(masterKey, "utf8").digest()
}

export function encryptSecret(plaintext: string, masterKey: string): string {
  const key = deriveAesKey(masterKey)
  const iv = crypto.randomBytes(IV_BYTES)
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv)
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ])
  const tag = cipher.getAuthTag()
  return [
    AES_PREFIX,
    iv.toString("base64"),
    tag.toString("base64"),
    ciphertext.toString("base64"),
  ].join(":")
}

export function decryptSecret(encoded: string, masterKey: string): string {
  const parts = encoded.split(":")
  if (parts.length !== 4 || parts[0] !== AES_PREFIX) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Invalid encrypted VietQR secret format."
    )
  }

  const [, ivB64, tagB64, ctB64] = parts
  const iv = Buffer.from(ivB64, "base64")
  const tag = Buffer.from(tagB64, "base64")
  const ciphertext = Buffer.from(ctB64, "base64")

  if (iv.length !== IV_BYTES || tag.length !== AUTH_TAG_BYTES) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Invalid encrypted VietQR secret metadata."
    )
  }

  const key = deriveAesKey(masterKey)
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv)
  decipher.setAuthTag(tag)
  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ])
  return decrypted.toString("utf8")
}

export function maskSecret(value: string | null | undefined): string | null {
  if (!value || value.length === 0) {
    return null
  }
  if (value.length <= 4) {
    return "••••"
  }
  return `••••••${value.slice(-4)}`
}

export function timingSafeEqualText(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a, "utf8").digest()
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest()
  return crypto.timingSafeEqual(hashA, hashB)
}

export function verifyBasicAuth(
  authHeader: string | undefined,
  expectedUsername: string,
  expectedPassword: string
): boolean {
  if (
    !authHeader ||
    !expectedUsername ||
    !expectedPassword ||
    !/^Basic\s+/i.test(authHeader)
  ) {
    return false
  }
  const token = authHeader.replace(/^Basic\s+/i, "").trim()
  if (!token) {
    return false
  }
  let decoded: string
  try {
    decoded = Buffer.from(token, "base64").toString("utf8")
  } catch {
    return false
  }
  const separatorIndex = decoded.indexOf(":")
  if (separatorIndex <= 0) {
    return false
  }
  const username = decoded.slice(0, separatorIndex)
  const password = decoded.slice(separatorIndex + 1)
  const userOk = timingSafeEqualText(username, expectedUsername)
  const passOk = timingSafeEqualText(password, expectedPassword)
  return userOk && passOk
}

function toBase64Url(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "")
}

function fromBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/")
  const padding = (4 - (normalized.length % 4)) % 4
  return Buffer.from(normalized + "=".repeat(padding), "base64")
}

const CALLBACK_JWT_ISSUER = "vietqr-callback"
const CALLBACK_JWT_PURPOSE = "transaction-sync"

export function signCallbackJwt(
  payload: { sub: string },
  secret: string,
  expiresInSeconds = 300,
  nowSeconds = Math.floor(Date.now() / 1000)
): string {
  if (!secret) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "VietQR callback JWT secret is not configured."
    )
  }
  const headerSegment = toBase64Url(
    JSON.stringify({ alg: "HS256", typ: "JWT" })
  )
  const payloadSegment = toBase64Url(
    JSON.stringify({
      iss: CALLBACK_JWT_ISSUER,
      purpose: CALLBACK_JWT_PURPOSE,
      sub: payload.sub,
      iat: nowSeconds,
      exp: nowSeconds + expiresInSeconds,
    })
  )
  const signingInput = `${headerSegment}.${payloadSegment}`
  const signingKey = deriveDomainKey(secret, "vietqr:callback-jwt:v1")
  const signature = crypto
    .createHmac("sha256", signingKey)
    .update(signingInput, "utf8")
    .digest()
  return `${signingInput}.${toBase64Url(signature)}`
}

export function verifyCallbackJwt(
  token: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): { valid: true; sub: string; exp: number } | { valid: false; reason: string } {
  if (!token || !secret) {
    return { valid: false, reason: "Missing token or secret" }
  }
  const parts = token.split(".")
  if (parts.length !== 3) {
    return { valid: false, reason: "Malformed JWT" }
  }
  const [headerSeg, payloadSeg, sigSeg] = parts
  if (!headerSeg || !payloadSeg || !sigSeg) {
    return { valid: false, reason: "Malformed JWT segments" }
  }

  let header: { alg?: unknown; typ?: unknown }
  let payload: { iss?: unknown; purpose?: unknown; sub?: unknown; exp?: unknown }
  try {
    header = JSON.parse(fromBase64Url(headerSeg).toString("utf8"))
    payload = JSON.parse(fromBase64Url(payloadSeg).toString("utf8"))
  } catch {
    return { valid: false, reason: "Invalid JWT encoding" }
  }

  if (header.alg !== "HS256") {
    return { valid: false, reason: "Unsupported JWT algorithm" }
  }

  const signingKey = deriveDomainKey(secret, "vietqr:callback-jwt:v1")
  const expectedSig = crypto
    .createHmac("sha256", signingKey)
    .update(`${headerSeg}.${payloadSeg}`, "utf8")
    .digest()
  const actualSig = fromBase64Url(sigSeg)

  if (
    actualSig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(actualSig, expectedSig)
  ) {
    return { valid: false, reason: "Invalid JWT signature" }
  }

  if (
    payload.iss !== CALLBACK_JWT_ISSUER ||
    payload.purpose !== CALLBACK_JWT_PURPOSE
  ) {
    return { valid: false, reason: "Invalid JWT claims" }
  }

  if (typeof payload.exp !== "number" || payload.exp <= nowSeconds) {
    return { valid: false, reason: "JWT expired" }
  }
  if (typeof payload.sub !== "string" || !payload.sub) {
    return { valid: false, reason: "Missing JWT subject" }
  }

  return { valid: true, sub: payload.sub, exp: payload.exp }
}

export function md5Hex(input: string): string {
  return crypto.createHash("md5").update(input, "utf8").digest("hex")
}

export type VietqrPaymentProofInput = {
  sessionId: string
  referenceNumber: string
  amount: number
}

export function signPaymentProof(
  secret: string,
  input: VietqrPaymentProofInput
): string {
  if (!secret) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "VietQR proof secret is not configured."
    )
  }
  const canonical = `${input.sessionId}:${input.referenceNumber}:${Math.round(input.amount)}`
  const proofKey = deriveDomainKey(secret, "vietqr:payment-proof:v1")
  return crypto
    .createHmac("sha256", proofKey)
    .update(canonical, "utf8")
    .digest("hex")
}

export function verifyPaymentProof(
  secret: string,
  proof: unknown,
  input: {
    sessionId: unknown
    referenceNumber: unknown
    amount: unknown
  }
): boolean {
  if (
    !secret ||
    typeof proof !== "string" ||
    typeof input.sessionId !== "string" ||
    typeof input.referenceNumber !== "string" ||
    !input.sessionId ||
    !input.referenceNumber
  ) {
    return false
  }

  const numericAmount =
    typeof input.amount === "number"
      ? input.amount
      : typeof input.amount === "string"
        ? Number(input.amount)
        : Number.NaN

  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    return false
  }

  const expected = signPaymentProof(secret, {
    sessionId: input.sessionId,
    referenceNumber: input.referenceNumber,
    amount: numericAmount,
  })
  return timingSafeEqualText(proof, expected)
}

export function signGuestOrderAccessToken(
  secret: string,
  orderId: string,
  email: string
): string {
  if (!secret || !orderId) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "VietQR guest access secret and order id are required."
    )
  }
  const normalizedEmail = email.trim().toLowerCase()
  const canonical = `${orderId}:${normalizedEmail}`
  const key = deriveDomainKey(secret, "vietqr:guest-order-access:v1")
  return crypto
    .createHmac("sha256", key)
    .update(canonical, "utf8")
    .digest("hex")
}

export function verifyGuestOrderAccessToken(
  secret: string,
  token: unknown,
  orderId: string,
  email: string | null | undefined
): boolean {
  if (
    !secret ||
    typeof token !== "string" ||
    !token.trim() ||
    !orderId ||
    typeof email !== "string" ||
    !email.trim()
  ) {
    return false
  }
  const expected = signGuestOrderAccessToken(secret, orderId, email)
  return timingSafeEqualText(token.trim(), expected)
}
