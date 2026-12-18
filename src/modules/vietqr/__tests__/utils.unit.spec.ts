/// <reference types="jest" />
import crypto from "node:crypto"
import { MedusaError } from "@medusajs/framework/utils"
import { VIETQR_SUPPORTED_BANKS } from "../constants"
import {
  clearVietqrBanksCache,
  findVietqrBank,
  getVietqrBanks,
  normalizeVietqrBankCode,
} from "../utils/banks"
import {
  emitVietqrOrderEvent,
  subscribeVietqrOrderEvent,
} from "../utils/order-events"
import {
  extractWebhookPreviewFields,
  redactWebhookHeaders,
} from "../utils/webhook-log"
import {
  decryptSecret,
  encryptSecret,
  maskSecret,
  md5Hex,
  resolveVietqrProofSecret,
  signCallbackJwt,
  signGuestOrderAccessToken,
  signPaymentProof,
  verifyBasicAuth,
  verifyCallbackJwt,
  verifyGuestOrderAccessToken,
  verifyPaymentProof,
} from "../utils/crypto"
import {
  buildVietqrContent,
  buildVietqrOrderId,
  buildVietqrQuickLinkUrl,
  extractVietqrOrderIdFromContent,
  sanitizeUserBankName,
  stripVietnameseDiacritics,
  toPublicVietqrTransactionDto,
} from "../utils/formatter"
import {
  normalizeCustomVietqrBaseUrl,
  VietqrApiError,
  VietqrClient,
} from "../utils/vietqr-client"

describe("VietQR utils", () => {
  describe("crypto helpers", () => {
    it("encrypts and decrypts secrets with AES-256-GCM and rejects tampering", () => {
      const masterKey = "test-master-encryption-key-32bytes"
      const secret = "super-secret-vietqr-password-123"
      const encrypted = encryptSecret(secret, masterKey)

      expect(encrypted.startsWith("v1:")).toBe(true)
      expect(encrypted).not.toContain(secret)
      expect(decryptSecret(encrypted, masterKey)).toBe(secret)

      expect(() => decryptSecret(encrypted, "wrong-key")).toThrow()
      const tampered = `${encrypted.slice(0, -2)}AA`
      expect(() => decryptSecret(tampered, masterKey)).toThrow()
    })

    it("masks secrets without leaking full values", () => {
      expect(maskSecret(null)).toBeNull()
      expect(maskSecret("")).toBeNull()
      expect(maskSecret("abc")).toBe("••••")
      expect(maskSecret("my-secret-password")).toBe("••••••word")
    })

    it("verifies Basic Auth headers safely", () => {
      const validHeader = `Basic ${Buffer.from("vqr_user:vqr_pass_123").toString("base64")}`
      expect(verifyBasicAuth(validHeader, "vqr_user", "vqr_pass_123")).toBe(
        true
      )
      expect(verifyBasicAuth(validHeader, "vqr_user", "wrong")).toBe(false)
      expect(verifyBasicAuth("Bearer token", "vqr_user", "vqr_pass_123")).toBe(
        false
      )
      expect(verifyBasicAuth(undefined, "vqr_user", "vqr_pass_123")).toBe(
        false
      )
    })

    it("signs and verifies HS256 callback JWTs with expiration", () => {
      const secret = "callback-jwt-secret"
      const token = signCallbackJwt({ sub: "vietqr_cb" }, secret, 300, 1000)

      expect(verifyCallbackJwt(token, secret, 1100)).toEqual({
        valid: true,
        sub: "vietqr_cb",
        exp: 1300,
      })

      expect(verifyCallbackJwt(token, secret, 1300)).toEqual({
        valid: false,
        reason: "JWT expired",
      })
      expect(verifyCallbackJwt(token, "wrong-secret", 1100)).toEqual({
        valid: false,
        reason: "Invalid JWT signature",
      })

      // Generic HS256 token signed directly with the raw secret (no domain separation or claims) must fail
      const header = Buffer.from(
        JSON.stringify({ alg: "HS256", typ: "JWT" })
      ).toString("base64url")
      const payload = Buffer.from(
        JSON.stringify({ sub: "vietqr_cb", exp: 1300 })
      ).toString("base64url")
      const rawSig = crypto
        .createHmac("sha256", secret)
        .update(`${header}.${payload}`, "utf8")
        .digest("base64url")
      expect(
        verifyCallbackJwt(`${header}.${payload}.${rawSig}`, secret, 1100).valid
      ).toBe(false)
    })

    it("fails closed in resolveVietqrProofSecret outside development/test when env secrets are unset", () => {
      const prevEnv = process.env.NODE_ENV
      const prevJwt = process.env.JWT_SECRET
      const prevVqrJwt = process.env.VIETQR_CALLBACK_JWT_SECRET
      try {
        delete process.env.JWT_SECRET
        delete process.env.VIETQR_CALLBACK_JWT_SECRET
        process.env.NODE_ENV = "production"
        expect(resolveVietqrProofSecret()).toBe("")
        process.env.JWT_SECRET = "change_me_jwt_secret"
        expect(resolveVietqrProofSecret()).toBe("")
        process.env.JWT_SECRET = "supersecret"
        expect(resolveVietqrProofSecret()).toBe("")
        process.env.VIETQR_CALLBACK_JWT_SECRET =
          "prod_strong_vietqr_jwt_secret_key"
        expect(resolveVietqrProofSecret()).toBe(
          "prod_strong_vietqr_jwt_secret_key"
        )
        delete process.env.VIETQR_CALLBACK_JWT_SECRET
        delete process.env.JWT_SECRET
        process.env.NODE_ENV = "staging"
        expect(resolveVietqrProofSecret()).toBe("")
        process.env.NODE_ENV = "test"
        expect(resolveVietqrProofSecret()).toBe("supersecret")
      } finally {
        process.env.NODE_ENV = prevEnv
        if (prevJwt !== undefined) {
          process.env.JWT_SECRET = prevJwt
        } else {
          delete process.env.JWT_SECRET
        }
        if (prevVqrJwt !== undefined) {
          process.env.VIETQR_CALLBACK_JWT_SECRET = prevVqrJwt
        } else {
          delete process.env.VIETQR_CALLBACK_JWT_SECRET
        }
      }
    })

    it("signs and verifies HMAC payment authorization proofs bound to session, ref, and amount", () => {
      const secret = "proof-secret"
      const proof = signPaymentProof(secret, {
        sessionId: "payses_01",
        referenceNumber: "FT260001",
        amount: 250000,
      })

      expect(
        verifyPaymentProof(secret, proof, {
          sessionId: "payses_01",
          referenceNumber: "FT260001",
          amount: 250000,
        })
      ).toBe(true)

      expect(
        verifyPaymentProof(secret, proof, {
          sessionId: "payses_02",
          referenceNumber: "FT260001",
          amount: 250000,
        })
      ).toBe(false)

      expect(
        verifyPaymentProof(secret, proof, {
          sessionId: "payses_01",
          referenceNumber: "FT260001",
          amount: 1000,
        })
      ).toBe(false)
    })
  })

  describe("formatter helpers (VietQR E34 compliance)", () => {
    it("strips Vietnamese diacritics and sanitizes bank holder names", () => {
      expect(stripVietnameseDiacritics("Nguyễn Văn Đạt")).toBe("Nguyen Van Dat")
      expect(sanitizeUserBankName("Công ty Sâm Nữ Hoàng!")).toBe(
        "CONG TY SAM NU HOANG"
      )
    })

    it("builds orderId <= 13 uppercase alphanumeric chars and content <= 23 chars", () => {
      const cases = [
        { prefix: "SNH", displayId: 1025, nonce: "AB12" },
        { prefix: "SAMNUHOANGVN", displayId: 999999999999, nonce: "Z9X8" },
        { prefix: "Sâm@VN!", displayId: "ORD-12345", nonce: "ff00" },
      ]

      for (const c of cases) {
        const orderId = buildVietqrOrderId(c.prefix, c.displayId, c.nonce)
        const content = buildVietqrContent(c.prefix, orderId)

        expect(orderId.length).toBeLessThanOrEqual(13)
        expect(orderId).toMatch(/^[A-Z0-9]+$/)
        expect(content.length).toBeLessThanOrEqual(23)
        expect(content).toMatch(/^[A-Z0-9 ]+$/)
        expect(extractVietqrOrderIdFromContent(content, c.prefix)).toBe(
          orderId
        )
      }
    })

    it("builds img.vietqr.io QuickLink URLs with bank code mapping and prefers va_account", () => {
      const icbUrl = buildVietqrQuickLinkUrl({
        bankCode: "ICB",
        bankAccount: "113366668888",
        amount: 790000,
        content: "dong qop quy vac xin",
        accountName: "Quy Vac Xin Covid",
      })
      expect(icbUrl).toBe(
        "https://img.vietqr.io/image/ICB-113366668888-compact2.svg?amount=790000&addInfo=dong+qop+quy+vac+xin&accountName=Quy+Vac+Xin+Covid"
      )

      const agrPng = buildVietqrQuickLinkUrl({
        bankCode: "AGR",
        bankAccount: "123456",
        format: "png",
      })
      expect(agrPng).toBe("https://img.vietqr.io/image/VBA-123456-compact2.png")

      const sabSvg = buildVietqrQuickLinkUrl({
        bankCode: "SAB",
        bankAccount: "987654",
      })
      expect(sabSvg).toBe(
        "https://img.vietqr.io/image/SEAB-987654-compact2.svg"
      )

      const dto = toPublicVietqrTransactionDto({
        id: "vqtx_1",
        vietqr_order_id: "SNH1001AB12",
        bank_code: "MB",
        bank_name: "MBBank",
        bank_account: "0852240768",
        va_account: "VQRQA999",
        user_bank_name: "SAM NU HOANG",
        expected_amount: 250000,
        content: "TT SNH SNH1001AB12",
        qr_code: "000201",
        qr_link: null,
        status: "pending",
        expires_at: new Date("2026-12-09T12:00:00Z"),
      })
      expect(dto.qr_image_url).toContain(
        "https://img.vietqr.io/image/MB-VQRQA999-compact2.svg"
      )
      expect(dto.qr_download_url).toContain(
        "https://img.vietqr.io/image/MB-VQRQA999-compact2.png"
      )
    })
  })

  describe("VietQR v3 banks helpers", () => {
    const originalFetch = global.fetch

    afterEach(() => {
      clearVietqrBanksCache()
      global.fetch = originalFetch
      jest.restoreAllMocks()
    })

    it("normalizes bank codes, BINs, legacy aliases, and mixed-case official codes", () => {
      expect(normalizeVietqrBankCode("AGR")).toBe("VBA")
      expect(normalizeVietqrBankCode("SAB")).toBe("SEAB")
      expect(normalizeVietqrBankCode("icb")).toBe("ICB")
      expect(normalizeVietqrBankCode("MOMO")).toBe("momo")
      expect(normalizeVietqrBankCode("kbank")).toBe("KBank")
      expect(normalizeVietqrBankCode("ubank")).toBe("Ubank")
      expect(normalizeVietqrBankCode("970415")).toBe("ICB")
      expect(findVietqrBank("970422")?.code).toBe("MB")
      expect(findVietqrBank("Vietcombank")?.code).toBe("VCB")
      expect(findVietqrBank("Ngân hàng TMCP Kỹ thương Việt Nam")?.code).toBe("TCB")
      expect(findVietqrBank("Techcombank — Ngân hàng TMCP Kỹ thương Việt Nam")?.code).toBe("TCB")
    })

    it("fetches and caches transferSupported banks from api.vietqr.io/v3/banks and falls back on errors", async () => {
      const fetchMock = jest.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: "00",
            data: [
              {
                bin: "970415",
                code: "ICB",
                shortName: "VietinBank",
                name: "Ngân hàng TMCP Công thương Việt Nam",
                transferSupported: true,
                logos: {
                  rectangle: { svg: "https://cdn.vietqr.io/img/ICB.svg" },
                },
              },
              {
                bin: "458761",
                code: "HSBC",
                shortName: "HSBC",
                name: "HSBC",
                transferSupported: false,
              },
            ],
          }),
          { status: 200 }
        )
      )
      global.fetch = fetchMock as unknown as typeof fetch

      const fetched = await getVietqrBanks(true)
      expect(fetched).toHaveLength(1)
      expect(fetched[0].code).toBe("ICB")

      const cached = await getVietqrBanks(false)
      expect(cached).toHaveLength(1)
      expect(fetchMock).toHaveBeenCalledTimes(1)

      clearVietqrBanksCache()
      global.fetch = jest
        .fn()
        .mockRejectedValueOnce(new Error("Network down")) as unknown as typeof fetch

      const fallback = await getVietqrBanks(true)
      expect(fallback.length).toBe(VIETQR_SUPPORTED_BANKS.length)
      expect(fallback.some((b) => b.code === "VBA")).toBe(true)
    })
  })

  describe("VietqrClient", () => {
    const originalFetch = global.fetch

    afterEach(() => {
      global.fetch = originalFetch
      jest.restoreAllMocks()
    })

    it("caches access token and retries once on E74 invalid token", async () => {
      const client = new VietqrClient()
      const auth = {
        environment: "sandbox" as const,
        vietqrUsername: "u1",
        vietqrPassword: "p1",
      }

      const fetchMock = jest
        .fn()
        // 1st token call
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              access_token: "tok-1",
              token_type: "Bearer",
              expires_in: 300,
            }),
            { status: 200 }
          )
        )
        // 1st generate-customer returns 401 E74
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ status: "FAILED", message: "E74" }), {
            status: 401,
          })
        )
        // Refreshed token call
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              access_token: "tok-2",
              token_type: "Bearer",
              expires_in: 300,
            }),
            { status: 200 }
          )
        )
        // Retry generate-customer succeeds
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              bankCode: "MB",
              bankAccount: "0123456789",
              userBankName: "SAM NU HOANG",
              content: "TT SNH SNH101A",
              qrCode: "000201010212...",
              orderId: "SNH101A",
            }),
            { status: 200 }
          )
        )

      global.fetch = fetchMock as unknown as typeof fetch

      const res = await client.generateQrCode(auth, {
        bankCode: "MB",
        bankAccount: "0123456789",
        userBankName: "SAM NU HOANG",
        content: "TT SNH SNH101A",
        qrType: 0,
        amount: "100000",
        orderId: "SNH101A",
        transType: "C",
      })

      expect(res.qrCode).toBe("000201010212...")
      expect(fetchMock).toHaveBeenCalledTimes(4)
    })

    it("computes MD5 checkSum for checkOrder and treats E96 as empty list", async () => {
      const client = new VietqrClient()
      const auth = {
        environment: "production" as const,
        vietqrUsername: "merchant_user",
        vietqrPassword: "secret",
      }

      const fetchMock = jest
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              access_token: "tok-prod",
              token_type: "Bearer",
              expires_in: 300,
            }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ status: "FAILED", message: "E96" }), {
            status: 200,
          })
        )

      global.fetch = fetchMock as unknown as typeof fetch

      const items = await client.checkOrder(auth, {
        bankAccount: "0852240768",
        type: "0",
        value: "SNH1001",
      })

      expect(items).toEqual([])
      const secondCallBody = JSON.parse(
        String(fetchMock.mock.calls[1][1]?.body ?? "{}")
      )
      expect(secondCallBody.checkSum).toBe(md5Hex("0852240768merchant_user"))
    })

    it("blocks testCallback in production environment", async () => {
      const client = new VietqrClient()
      await expect(
        client.testCallback(
          {
            environment: "production",
            vietqrUsername: "u",
            vietqrPassword: "p",
          },
          {
            bankAccount: "0852240768",
            bankCode: "MB",
            content: "TEST",
            amount: 10000,
          }
        )
      ).rejects.toThrow()
    })

    it("throws VietqrApiError on network failures and maps MedusaError types safely", async () => {
      const client = new VietqrClient()
      global.fetch = jest
        .fn()
        .mockRejectedValueOnce(new Error("ECONNREFUSED")) as unknown as typeof fetch

      await expect(
        client.getAccessToken({
          environment: "sandbox",
          vietqrUsername: "u",
          vietqrPassword: "p",
        })
      ).rejects.toBeInstanceOf(VietqrApiError)

      const authErr = new VietqrApiError("Invalid credentials", 401, "E74")
      expect(authErr).toBeInstanceOf(MedusaError)
      expect(authErr.type).toBe(MedusaError.Types.INVALID_DATA)
      expect(authErr.type).not.toBe(MedusaError.Types.UNAUTHORIZED)

      const badReqErr = new VietqrApiError("Unlinked account", 400, "E77")
      expect(badReqErr.type).toBe(MedusaError.Types.INVALID_DATA)

      const gatewayErr = new VietqrApiError("Gateway timeout", 504, null)
      expect(gatewayErr).toBeInstanceOf(MedusaError)
      expect(gatewayErr.type).toBe(MedusaError.Types.UNEXPECTED_STATE)
    })

    it("normalizes custom base URLs and routes custom environment requests + testCallback", async () => {
      expect(normalizeCustomVietqrBaseUrl("  http://localhost:4000///  ")).toBe(
        "http://localhost:4000"
      )
      expect(
        normalizeCustomVietqrBaseUrl("https://mock.local/vietqr/")
      ).toBe("https://mock.local/vietqr")
      expect(normalizeCustomVietqrBaseUrl("   ")).toBeNull()
      expect(() =>
        normalizeCustomVietqrBaseUrl("ftp://localhost:4000")
      ).toThrow()
      expect(() =>
        normalizeCustomVietqrBaseUrl("http://user:pass@localhost:4000")
      ).toThrow()
      expect(() =>
        normalizeCustomVietqrBaseUrl("http://localhost:4000?foo=bar")
      ).toThrow()

      const client = new VietqrClient()
      const fetchMock = jest
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              access_token: "tok-custom",
              token_type: "Bearer",
              expires_in: 300,
            }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ status: "SUCCESS", message: "MOCK_OK" }),
            { status: 200 }
          )
        )
      global.fetch = fetchMock as unknown as typeof fetch

      const res = await client.testCallback(
        {
          environment: "custom",
          customBaseUrl: "http://localhost:4000/",
          vietqrUsername: "u",
          vietqrPassword: "p",
        },
        {
          bankAccount: "0852240768",
          bankCode: "MB",
          content: "TT SNH SNH1001",
          amount: 100000,
        }
      )

      expect(res.status).toBe("SUCCESS")
      expect(fetchMock.mock.calls[0][0]).toBe(
        "http://localhost:4000/vqr/api/token_generate"
      )
      expect(fetchMock.mock.calls[0][1]).toEqual(
        expect.objectContaining({ redirect: "error" })
      )
      expect(fetchMock.mock.calls[1][0]).toBe(
        "http://localhost:4000/vqr/bank/api/test/transaction-callback"
      )
    })

    it("blocks SSRF cloud metadata, internal container hosts, IPv4-mapped IPv6, trailing-dot FQDNs, and production private IPs unless opted in", () => {
      const prevEnv = process.env.NODE_ENV
      const prevAllow = process.env.VIETQR_ALLOW_PRIVATE_CUSTOM_URL

      try {
        process.env.NODE_ENV = "production"
        delete process.env.VIETQR_ALLOW_PRIVATE_CUSTOM_URL

        expect(() =>
          normalizeCustomVietqrBaseUrl("http://169.254.169.254/latest/meta-data")
        ).toThrow()
        expect(() =>
          normalizeCustomVietqrBaseUrl("http://[::ffff:169.254.169.254]/latest")
        ).toThrow()
        expect(() =>
          normalizeCustomVietqrBaseUrl("http://[0:0:0:0:0:ffff:169.254.169.254]/")
        ).toThrow()
        expect(() =>
          normalizeCustomVietqrBaseUrl("http://[::169.254.169.254]/")
        ).toThrow()
        expect(() =>
          normalizeCustomVietqrBaseUrl("http://[fe90::1]/")
        ).toThrow()
        expect(() =>
          normalizeCustomVietqrBaseUrl("http://metadata.google.internal")
        ).toThrow()
        expect(() =>
          normalizeCustomVietqrBaseUrl("http://metadata.google.internal.")
        ).toThrow()
        expect(() =>
          normalizeCustomVietqrBaseUrl("http://postgres:5432")
        ).toThrow()
        expect(() =>
          normalizeCustomVietqrBaseUrl("http://postgres.:5432")
        ).toThrow()
        expect(() =>
          normalizeCustomVietqrBaseUrl("http://valkey:6379")
        ).toThrow()
        expect(() =>
          normalizeCustomVietqrBaseUrl("http://127.0.0.1:9000")
        ).toThrow()
        expect(() =>
          normalizeCustomVietqrBaseUrl("http://[::ffff:127.0.0.1]:9000")
        ).toThrow()
        expect(() =>
          normalizeCustomVietqrBaseUrl("http://localhost:4000")
        ).toThrow()
        expect(() =>
          normalizeCustomVietqrBaseUrl("http://localhost.:4000")
        ).toThrow()
        expect(() =>
          normalizeCustomVietqrBaseUrl("http://[::1]:4000")
        ).toThrow()
        expect(() =>
          normalizeCustomVietqrBaseUrl("http://10.0.0.5:8080")
        ).toThrow()
        expect(() =>
          normalizeCustomVietqrBaseUrl("http://[::ffff:10.0.0.1]:8080")
        ).toThrow()
        expect(() =>
          normalizeCustomVietqrBaseUrl("http://172.16.0.5:8080")
        ).toThrow()
        expect(() =>
          normalizeCustomVietqrBaseUrl("http://192.168.1.10:8080")
        ).toThrow()

        expect(
          normalizeCustomVietqrBaseUrl("https://vietqr-mock.demopark.click/api")
        ).toBe("https://vietqr-mock.demopark.click/api")

        process.env.VIETQR_ALLOW_PRIVATE_CUSTOM_URL = "true"
        expect(normalizeCustomVietqrBaseUrl("http://127.0.0.1:4000/")).toBe(
          "http://127.0.0.1:4000"
        )
        // Cloud metadata (including IPv4-mapped IPv6) & internal DB/cache hosts remain blocked even with VIETQR_ALLOW_PRIVATE_CUSTOM_URL=true
        expect(() =>
          normalizeCustomVietqrBaseUrl("http://169.254.169.254")
        ).toThrow()
        expect(() =>
          normalizeCustomVietqrBaseUrl("http://[::ffff:169.254.169.254]")
        ).toThrow()
        expect(() =>
          normalizeCustomVietqrBaseUrl("http://postgres.:5432")
        ).toThrow()
      } finally {
        process.env.NODE_ENV = prevEnv
        if (prevAllow !== undefined) {
          process.env.VIETQR_ALLOW_PRIVATE_CUSTOM_URL = prevAllow
        } else {
          delete process.env.VIETQR_ALLOW_PRIVATE_CUSTOM_URL
        }
      }
    })
  })

  describe("webhook logging and SSE order event bus", () => {
    it("redacts sensitive headers while keeping diagnostic metadata", () => {
      const redacted = redactWebhookHeaders({
        Authorization: "Bearer super-secret-jwt",
        Cookie: "sid=123",
        "X-Forwarded-For": "1.2.3.4",
        "Content-Type": "application/json",
        "X-Api-Key": "secret-key",
      })

      expect(redacted.authorization).toBe("Bearer ***")
      expect(redacted.cookie).toBeUndefined()
      expect(redacted["x-api-key"]).toBeUndefined()
      expect(redacted["x-forwarded-for"]).toBe("1.2.3.4")
      expect(redacted["content-type"]).toBe("application/json")
    })

    it("extracts webhook preview fields safely even on malformed payloads", () => {
      expect(
        extractWebhookPreviewFields({
          referencenumber: "FT999",
          orderId: "SNH101A",
          transactionid: "TX9",
          bankaccount: "0852240768",
          amount: "250000",
          content: "TT SNH SNH101A",
        })
      ).toEqual({
        reference_number: "FT999",
        vietqr_order_id: "SNH101A",
        transaction_id: "TX9",
        bank_account: "0852240768",
        amount: 250000,
        content: "TT SNH SNH101A",
      })

      expect(extractWebhookPreviewFields(null)).toEqual({
        reference_number: null,
        vietqr_order_id: null,
        transaction_id: null,
        bank_account: null,
        amount: null,
        content: null,
      })
    })

    it("emits order events to subscribers and stops delivery after unsubscribe", () => {
      const received: string[] = []
      const unsub = subscribeVietqrOrderEvent("ord_sse_1", (ev) => {
        received.push(`${ev.order_id}:${ev.status}`)
      })

      emitVietqrOrderEvent("ord_sse_1", {
        status: "paid",
        payment_status: "captured",
      })
      emitVietqrOrderEvent("ord_other", { status: "cancelled" })
      unsub()
      emitVietqrOrderEvent("ord_sse_1", { status: "refunded" })

      expect(received).toEqual(["ord_sse_1:paid"])
    })

    it("signs and verifies HMAC guest order access tokens without matching wrong order or email", () => {
      const secret = "guest-access-secret"
      const token = signGuestOrderAccessToken(
        secret,
        "order_01TEST",
        "Guest@Example.COM"
      )

      expect(
        verifyGuestOrderAccessToken(
          secret,
          token,
          "order_01TEST",
          "guest@example.com"
        )
      ).toBe(true)
      expect(
        verifyGuestOrderAccessToken(
          secret,
          token,
          "order_01OTHER",
          "guest@example.com"
        )
      ).toBe(false)
      expect(
        verifyGuestOrderAccessToken(
          secret,
          token,
          "order_01TEST",
          "other@example.com"
        )
      ).toBe(false)
      expect(
        verifyGuestOrderAccessToken(
          secret,
          "",
          "order_01TEST",
          "guest@example.com"
        )
      ).toBe(false)
    })
  })
})
