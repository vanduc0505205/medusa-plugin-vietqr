import { MedusaError } from "@medusajs/framework/utils"
import { sharedVietqrClient } from "../../../../../modules/vietqr/utils/vietqr-client"
import { POST } from "../route"

describe("POST /admin/vietqr/test-callback", () => {
  const prevNodeEnv = process.env.NODE_ENV
  const prevAllow = process.env.VIETQR_ALLOW_TEST_CALLBACK

  let testCallbackSpy: jest.SpyInstance

  beforeEach(() => {
    testCallbackSpy = jest
      .spyOn(sharedVietqrClient, "testCallback")
      .mockResolvedValue({ status: "SUCCESS", message: "OK" })
  })

  afterEach(() => {
    testCallbackSpy.mockRestore()
    if (prevNodeEnv !== undefined) {
      process.env.NODE_ENV = prevNodeEnv
    } else {
      delete process.env.NODE_ENV
    }
    if (prevAllow !== undefined) {
      process.env.VIETQR_ALLOW_TEST_CALLBACK = prevAllow
    } else {
      delete process.env.VIETQR_ALLOW_TEST_CALLBACK
    }
  })

  function buildReqRes(environment: "sandbox" | "custom" | "production") {
    const vietqrService = {
      getResolvedConfig: jest.fn().mockResolvedValue({
        environment,
        customBaseUrl:
          environment === "custom" ? "https://mock.vietqr.local" : null,
        vietqrUsername: "user",
        vietqrPassword: "secret",
      }),
      retrieveVietqrTransaction: jest.fn().mockResolvedValue({
        id: "vqtx_1",
        bank_account: "0123456789",
        bank_code: "MB",
        content: "SNH1001",
        expected_amount: 250000,
      }),
    }

    const req = {
      validatedBody: { transaction_id: "vqtx_1" },
      scope: {
        resolve: jest.fn().mockReturnValue(vietqrService),
      },
    } as unknown as Parameters<typeof POST>[0]

    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    } as unknown as Parameters<typeof POST>[1]

    return { req, res, vietqrService }
  }

  it("blocks test callback when NODE_ENV=production and VIETQR_ALLOW_TEST_CALLBACK is unset", async () => {
    process.env.NODE_ENV = "production"
    delete process.env.VIETQR_ALLOW_TEST_CALLBACK
    const { req, res } = buildReqRes("sandbox")

    await expect(POST(req, res)).rejects.toThrow(MedusaError)
    await expect(POST(req, res)).rejects.toThrow("VIETQR_ALLOW_TEST_CALLBACK=true")
    expect(testCallbackSpy).not.toHaveBeenCalled()
  })

  it("allows test callback on staging when NODE_ENV=production, VIETQR_ALLOW_TEST_CALLBACK=true, and config is sandbox/custom", async () => {
    process.env.NODE_ENV = "production"
    process.env.VIETQR_ALLOW_TEST_CALLBACK = "true"
    const { req, res } = buildReqRes("sandbox")

    await POST(req, res)

    expect(testCallbackSpy).toHaveBeenCalledTimes(1)
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json).toHaveBeenCalledWith({
      ok: true,
      response: { status: "SUCCESS", message: "OK" },
    })
  })

  it("always blocks test callback when VietQR config environment is production, even if VIETQR_ALLOW_TEST_CALLBACK=true", async () => {
    process.env.NODE_ENV = "development"
    process.env.VIETQR_ALLOW_TEST_CALLBACK = "true"
    const { req, res } = buildReqRes("production")

    await expect(POST(req, res)).rejects.toThrow(MedusaError)
    expect(testCallbackSpy).not.toHaveBeenCalled()
  })

  it("allows test callback in local development without VIETQR_ALLOW_TEST_CALLBACK", async () => {
    process.env.NODE_ENV = "development"
    delete process.env.VIETQR_ALLOW_TEST_CALLBACK
    const { req, res } = buildReqRes("custom")

    await POST(req, res)

    expect(testCallbackSpy).toHaveBeenCalledTimes(1)
    expect(res.status).toHaveBeenCalledWith(200)
  })
})
