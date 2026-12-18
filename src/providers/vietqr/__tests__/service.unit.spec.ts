/// <reference types="jest" />
import {
  PaymentActions,
  PaymentSessionStatus,
} from "@medusajs/framework/utils"
import { signPaymentProof } from "../../../modules/vietqr/utils/crypto"
import {
  clearVietqrConfigResolver,
  registerVietqrConfigResolver,
} from "../../../modules/vietqr/utils/runtime-config-bridge"
import { sharedVietqrClient } from "../../../modules/vietqr/utils/vietqr-client"
import VietqrPaymentProviderService from "../service"

describe("VietqrPaymentProviderService", () => {
  const proofSecret = "unit-test-vietqr-proof-secret"

  const createService = (overrides: Record<string, unknown> = {}) =>
    new VietqrPaymentProviderService(
      {},
      {
        proofSecret,
        environment: "sandbox",
        vietqrUsername: "vqr_user",
        vietqrPassword: "vqr_password",
        bankCode: "MB",
        bankAccount: "0852240768",
        enableAutoRefund: false,
        ...overrides,
      }
    )

  afterEach(() => {
    clearVietqrConfigResolver()
    jest.restoreAllMocks()
  })

  it("validates required proofSecret option", () => {
    expect(() =>
      VietqrPaymentProviderService.validateOptions({})
    ).toThrow()
    expect(() =>
      VietqrPaymentProviderService.validateOptions({ proofSecret: "   " })
    ).toThrow()
    expect(() =>
      VietqrPaymentProviderService.validateOptions({ proofSecret })
    ).not.toThrow()
  })

  it("initiates VND session and rejects non-VND currency", async () => {
    const service = createService()

    const initiated = await service.initiatePayment({
      amount: 250000,
      currency_code: "vnd",
      data: { session_id: "payses_01" },
    })

    expect(initiated.id).toBe("payses_01")
    expect(initiated.data).toMatchObject({
      provider: "vietqr",
      session_id: "payses_01",
      amount: 250000,
      currency_code: "vnd",
      vietqr_verified: false,
    })

    await expect(
      service.initiatePayment({
        amount: 100,
        currency_code: "usd",
        data: {},
      })
    ).rejects.toThrow()
  })

  it("returns pending_authorization for unverified or forged sessions and authorized only with valid HMAC proof", async () => {
    const service = createService()

    const unverified = await service.authorizePayment({
      data: { session_id: "payses_01", amount: 250000 },
      context: { idempotency_key: "payses_01" },
    })
    expect(unverified.status).toBe(PaymentSessionStatus.PENDING_AUTHORIZATION)

    // Attempt to forge vietqr_verified from client input
    const forged = await service.authorizePayment({
      data: {
        session_id: "payses_01",
        vietqr_verified: true,
        vietqr_reference_number: "FT999",
        vietqr_paid_amount: 250000,
        vietqr_proof: "forged-signature",
      },
      context: { idempotency_key: "payses_01" },
    })
    expect(forged.status).toBe(PaymentSessionStatus.PENDING_AUTHORIZATION)
    expect(forged.data?.vietqr_verified).toBe(false)
    expect(forged.data?.vietqr_proof).toBeNull()

    // Valid server-signed proof
    const validProof = signPaymentProof(proofSecret, {
      sessionId: "payses_01",
      referenceNumber: "FT123456",
      amount: 250000,
    })
    const verified = await service.authorizePayment({
      data: {
        session_id: "payses_01",
        vietqr_verified: true,
        vietqr_session_id: "payses_01",
        vietqr_reference_number: "FT123456",
        vietqr_paid_amount: 250000,
        vietqr_proof: validProof,
      },
      context: { idempotency_key: "payses_01" },
    })
    expect(verified.status).toBe(PaymentSessionStatus.AUTHORIZED)
  })

  it("requires valid proof on capturePayment and scrubs forged flags on updatePayment", async () => {
    const service = createService()

    await expect(
      service.capturePayment({
        data: { session_id: "payses_01", vietqr_verified: true },
      })
    ).rejects.toThrow()

    const scrubbed = await service.updatePayment({
      amount: 300000,
      currency_code: "vnd",
      data: {
        session_id: "payses_01",
        vietqr_verified: true,
        vietqr_proof: "fake",
        client: { hacked: true },
      },
    })
    expect(scrubbed.data?.vietqr_verified).toBe(false)
    expect(scrubbed.data?.client).toBeUndefined()

    const validProof = signPaymentProof(proofSecret, {
      sessionId: "payses_01",
      referenceNumber: "FT123456",
      amount: 300000,
    })
    const captured = await service.capturePayment({
      data: {
        session_id: "payses_01",
        vietqr_verified: true,
        vietqr_session_id: "payses_01",
        vietqr_reference_number: "FT123456",
        vietqr_paid_amount: 300000,
        vietqr_proof: validProof,
      },
    })
    expect(typeof captured.data?.captured_at).toBe("string")
  })

  it("handles manual refunds by default and API refunds when enableAutoRefund is true", async () => {
    const manualService = createService({ enableAutoRefund: false })
    const manualRes = await manualService.refundPayment({
      amount: 50000,
      data: { vietqr_reference_number: "FT1" },
    })
    expect(manualRes.data?.last_refund_mode).toBe("manual")

    const autoService = createService({
      enableAutoRefund: true,
      refundSecretKey: "refund-secret",
    })

    const checkSpy = jest
      .spyOn(sharedVietqrClient, "checkOrder")
      .mockResolvedValueOnce([
        {
          referenceNumber: "FT1",
          orderId: "SNH101",
          amount: 100000,
          content: "TT SNH101",
          transType: "C",
          status: 1,
          type: 0,
          amountRefunded: 20000,
        },
      ])
    const refundSpy = jest
      .spyOn(sharedVietqrClient, "refundTransaction")
      .mockResolvedValueOnce({ status: "SUCCESS", message: "REF123" })

    const apiRes = await autoService.refundPayment({
      amount: 50000,
      data: { vietqr_reference_number: "FT1" },
    })

    expect(checkSpy).toHaveBeenCalledTimes(1)
    expect(refundSpy).toHaveBeenCalledTimes(1)
    expect(apiRes.data?.last_refund_mode).toBe("api")
    expect(apiRes.data?.last_refund_reference).toBe("REF123")
  })

  it("reads live admin DB config for refundPayment when resolver is registered", async () => {
    const serviceWithBootManual = createService({ enableAutoRefund: false })

    registerVietqrConfigResolver(async () => ({
      environment: "production",
      customBaseUrl: null,
      bankCode: "MB",
      bankAccount: "0852240768",
      userBankName: "SAM NU HOANG",
      contentPrefix: "SNH",
      qrExpireMinutes: 30,
      terminalCode: null,
      subTerminalCode: null,
      serviceCode: null,
      vietqrUsername: "live_user",
      vietqrPassword: "live_password",
      callbackUsername: "cb_u",
      callbackPassword: "cb_p",
      callbackJwtSecret: proofSecret,
      enableAutoRefund: true,
      refundSecretKey: "live-refund-secret",
      hasDbConfig: true,
    }))

    jest.spyOn(sharedVietqrClient, "checkOrder").mockResolvedValueOnce([
      {
        referenceNumber: "FT_LIVE",
        orderId: "SNH2001",
        amount: 200000,
        content: "TT SNH2001",
        transType: "C",
        status: 1,
        type: 0,
        amountRefunded: 0,
      },
    ])
    const refundSpy = jest
      .spyOn(sharedVietqrClient, "refundTransaction")
      .mockResolvedValueOnce({ status: "SUCCESS", message: "REF_LIVE" })

    const res = await serviceWithBootManual.refundPayment({
      amount: 100000,
      data: { vietqr_reference_number: "FT_LIVE" },
    })

    expect(refundSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        environment: "production",
        vietqrUsername: "live_user",
      }),
      expect.objectContaining({
        secretKey: "live-refund-secret",
        referenceNumber: "FT_LIVE",
      })
    )
    expect(res.data?.last_refund_mode).toBe("api")
    expect(res.data?.last_refund_reference).toBe("REF_LIVE")
  })

  it("maps verified webhook payloads in getWebhookActionAndData", async () => {
    const service = createService()
    const proof = signPaymentProof(proofSecret, {
      sessionId: "payses_01",
      referenceNumber: "FT123",
      amount: 150000,
    })

    const ok = await service.getWebhookActionAndData({
      data: {
        session_id: "payses_01",
        amount: 150000,
        vietqr_verified: true,
        vietqr_session_id: "payses_01",
        vietqr_reference_number: "FT123",
        vietqr_paid_amount: 150000,
        vietqr_proof: proof,
      },
      rawData: "",
      headers: {},
    })
    expect(ok.action).toBe(PaymentActions.SUCCESSFUL)

    const unsupported = await service.getWebhookActionAndData({
      data: { session_id: "payses_01", amount: 150000 },
      rawData: "",
      headers: {},
    })
    expect(unsupported.action).toBe(PaymentActions.NOT_SUPPORTED)
  })

  it("handles Medusa BigNumberRawValue inputs in refundPayment/initiatePayment/updatePayment and scrubs underpaid proofs", async () => {
    const service = createService({ enableAutoRefund: false })

    const initiated = await service.initiatePayment({
      amount: { value: "250000", precision: 20 } as never,
      currency_code: "vnd",
      data: { session_id: "payses_bn_1" },
    })
    expect(initiated.data?.amount).toBe(250000)

    const proof = signPaymentProof(proofSecret, {
      sessionId: "payses_bn_1",
      referenceNumber: "FT_BN_1",
      amount: 250000,
    })

    // Increasing session amount above paid amount must scrub verification fields
    const updatedHigher = await service.updatePayment({
      amount: { value: "300000", precision: 20 } as never,
      currency_code: "vnd",
      data: {
        session_id: "payses_bn_1",
        vietqr_verified: true,
        vietqr_session_id: "payses_bn_1",
        vietqr_reference_number: "FT_BN_1",
        vietqr_paid_amount: 250000,
        vietqr_proof: proof,
      },
    })
    expect(updatedHigher.data?.amount).toBe(300000)
    expect(updatedHigher.data?.vietqr_verified).toBe(false)
    expect(updatedHigher.data?.vietqr_proof).toBeNull()

    // Direct capture/authorize with paid < data.amount must reject/pend
    await expect(
      service.capturePayment({
        data: {
          session_id: "payses_bn_1",
          amount: 300000,
          vietqr_verified: true,
          vietqr_session_id: "payses_bn_1",
          vietqr_reference_number: "FT_BN_1",
          vietqr_paid_amount: 250000,
          vietqr_proof: proof,
        },
      })
    ).rejects.toThrow()

    const refundRes = await service.refundPayment({
      amount: { value: "100000", precision: 20 } as never,
      data: { vietqr_reference_number: "FT_BN_1" },
    })
    expect(refundRes.data?.last_refund_mode).toBe("manual")
    expect(refundRes.data?.last_refund_amount).toBe(100000)
  })
})
