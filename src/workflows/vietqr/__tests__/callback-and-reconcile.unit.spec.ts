/// <reference types="jest" />
const mockProcessWorkflowRun = jest.fn()
const mockCancelOrderWorkflowRun = jest.fn()
const mockGenerateWorkflowRun = jest.fn()
const mockReconcileWorkflowRun = jest.fn()

jest.mock("@medusajs/medusa/core-flows", () => ({
  processPaymentWorkflow: jest.fn(() => ({
    run: mockProcessWorkflowRun,
  })),
  cancelOrderWorkflow: jest.fn(() => ({
    run: mockCancelOrderWorkflowRun,
  })),
}))

jest.mock("../generate-vietqr-for-order", () => ({
  generateVietqrForOrderWorkflow: jest.fn(() => ({
    run: mockGenerateWorkflowRun,
  })),
}))

jest.mock("../reconcile-vietqr-transaction", () => ({
  reconcileVietqrTransactionWorkflow: jest.fn(() => ({
    run: mockReconcileWorkflowRun,
  })),
}))

import {
  ContainerRegistrationKeys,
  Modules,
  PaymentActions,
} from "@medusajs/framework/utils"
import { VIETQR_EVENTS, VIETQR_MODULE } from "../../../modules/vietqr"
import { verifyPaymentProof } from "../../../modules/vietqr/utils/crypto"
import {
  sharedVietqrClient,
  VietqrApiError,
} from "../../../modules/vietqr/utils/vietqr-client"
import { handleVietqrOrderCanceled } from "../../../subscribers/vietqr-order-canceled"
import { handleVietqrOrderPlaced } from "../../../subscribers/vietqr-order-placed"
import { handleVietqrPaymentRefunded } from "../../../subscribers/vietqr-payment-refunded"
import reconcileVietqrTransactionsJob, {
  config as reconcileJobConfig,
} from "../../../jobs/reconcile-vietqr-transactions"
import { generateVietqrForOrderWorkflow } from "../generate-vietqr-for-order"
import {
  assertStoreVietqrOrderAccess,
  markVietqrPaidAndCaptureSession,
  runGenerateVietqrForOrder,
  runManualConfirmVietqrTransaction,
  runProcessVietqrCallback,
  runReconcileVietqrTransaction,
} from "../steps/vietqr-steps"

describe("VietQR callback, reconcile, and generate workflows", () => {
  const callbackJwtSecret = "test-jwt-secret"

  const buildContainer = (overrides?: {
    alreadyCaptured?: boolean
    latestTx?: Record<string, unknown> | null
    txByRef?: Record<string, unknown> | null
    txByOrderId?: Record<string, unknown> | null
    retrievedTx?: Record<string, unknown> | null
    orderRow?: Record<string, unknown> | null
    enableLocking?: boolean
    enableEventBus?: boolean
  }) => {
    const updateVietqrTransactions = jest.fn().mockImplementation((arg) =>
      Promise.resolve({
        ...(overrides?.retrievedTx ?? overrides?.latestTx ?? {}),
        ...arg,
      })
    )
    const createVietqrTransactions = jest.fn().mockImplementation((arg) =>
      Promise.resolve({
        id: "vqtx_new",
        ...arg,
      })
    )
    const updatePaymentSession = jest.fn().mockResolvedValue({})
    const findLatestTransactionForOrder = jest
      .fn()
      .mockResolvedValue(overrides?.latestTx ?? null)
    const findByReferenceNumber = jest
      .fn()
      .mockResolvedValue(overrides?.txByRef ?? null)
    const findByVietqrOrderId = jest
      .fn()
      .mockResolvedValue(overrides?.txByOrderId ?? null)
    const retrieveVietqrTransaction = jest
      .fn()
      .mockResolvedValue(overrides?.retrievedTx ?? null)

    const queryGraph = jest.fn().mockImplementation(({ entity }) => {
      if (entity === "order") {
        return Promise.resolve({
          data: overrides?.orderRow ? [overrides.orderRow] : [],
        })
      }
      return Promise.resolve({
        data: [
          {
            id: "payses_01",
            amount: 250000,
            currency_code: "vnd",
            status: "pending_authorization",
            data: { provider: "vietqr", session_id: "payses_01" },
            payment: overrides?.alreadyCaptured
              ? { id: "pay_01", captured_at: new Date().toISOString() }
              : null,
          },
        ],
      })
    })

    const logger = {
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    }
    const lockingExecute = jest.fn(
      async (_key: string, job: () => Promise<unknown>) => job()
    )
    const eventBusEmit = jest.fn().mockResolvedValue(undefined)

    const container = {
      hasRegistration: jest.fn((key: string) => {
        if (key === Modules.LOCKING) {
          return Boolean(overrides?.enableLocking)
        }
        if (key === Modules.EVENT_BUS) {
          return Boolean(overrides?.enableEventBus)
        }
        return false
      }),
      resolve: jest.fn((key: string) => {
        if (key === VIETQR_MODULE) {
          return {
            getResolvedConfig: jest.fn().mockResolvedValue({
              environment: "sandbox",
              bankCode: "MB",
              bankAccount: "0852240768",
              userBankName: "SAM NU HOANG",
              contentPrefix: "SNH",
              qrExpireMinutes: 30,
              vietqrUsername: "vqr_user",
              vietqrPassword: "vqr_password",
              callbackJwtSecret,
            }),
            updateVietqrTransactions,
            createVietqrTransactions,
            findLatestTransactionForOrder,
            findByReferenceNumber,
            findByVietqrOrderId,
            retrieveVietqrTransaction,
          }
        }
        if (key === Modules.PAYMENT) {
          return { updatePaymentSession }
        }
        if (key === ContainerRegistrationKeys.QUERY) {
          return { graph: queryGraph }
        }
        if (key === ContainerRegistrationKeys.LOGGER) {
          return logger
        }
        if (key === Modules.LOCKING) {
          return { execute: lockingExecute }
        }
        if (key === Modules.EVENT_BUS) {
          return { emit: eventBusEmit }
        }
        return null
      }),
    }

    return {
      container: container as unknown as Parameters<
        typeof markVietqrPaidAndCaptureSession
      >[0],
      updateVietqrTransactions,
      createVietqrTransactions,
      updatePaymentSession,
      lockingExecute,
      eventBusEmit,
    }
  }

  const baseTx = {
    id: "vqtx_01",
    vietqr_order_id: "SNH1025ABCD",
    order_id: "order_01",
    order_display_id: 1025,
    payment_collection_id: "pay_col_01",
    payment_session_id: "payses_01",
    bank_code: "MB",
    bank_name: "MBBank",
    bank_account: "0852240768",
    va_account: "VQRQA123",
    user_bank_name: "SAM NU HOANG",
    expected_amount: 250000,
    paid_amount: null,
    content: "TT SNH SNH1025ABCD",
    qr_code: "00020101...",
    qr_link: "https://vietqr.vn/qr",
    status: "pending",
    reference_number: null,
    expires_at: new Date(Date.now() + 10 * 60_000),
    paid_at: null,
    last_checked_at: null,
    metadata: null,
  }

  beforeEach(() => {
    mockProcessWorkflowRun.mockReset().mockResolvedValue({ result: {} })
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  describe("markVietqrPaidAndCaptureSession", () => {
    it("ignores duplicate callback and terminal statuses (cancelled/refunded)", async () => {
      const { container, updatePaymentSession } = buildContainer()

      const dup = await markVietqrPaidAndCaptureSession(container, {
        tx: { ...baseTx, status: "paid" },
        referenceNumber: "FT001",
        transactionId: "tx001",
        paidAmount: 250000,
        paidAt: new Date(),
        rawPayload: {},
      })
      expect(dup).toEqual({ captured: true, duplicate: true })

      const cancelled = await markVietqrPaidAndCaptureSession(container, {
        tx: { ...baseTx, status: "cancelled" },
        referenceNumber: "FT001B",
        transactionId: "tx001b",
        paidAmount: 250000,
        paidAt: new Date(),
        rawPayload: {},
      })
      expect(cancelled).toEqual({ captured: false })
      expect(updatePaymentSession).not.toHaveBeenCalled()
      expect(mockProcessWorkflowRun).not.toHaveBeenCalled()
    })

    it("rejects mismatched incoming bank account without capturing", async () => {
      const { container, updatePaymentSession, updateVietqrTransactions } =
        buildContainer()
      const res = await markVietqrPaidAndCaptureSession(container, {
        tx: baseTx,
        referenceNumber: "FT002",
        transactionId: "tx002",
        paidAmount: 250000,
        paidAt: new Date(),
        rawPayload: {},
        incomingBankAccount: "9999999999",
      })

      expect(res).toEqual({ captured: false, mismatch: true })
      expect(updatePaymentSession).not.toHaveBeenCalled()
      expect(updateVietqrTransactions).not.toHaveBeenCalled()
      expect(mockProcessWorkflowRun).not.toHaveBeenCalled()
    })

    it("marks amount_mismatch without capturing when customer underpays", async () => {
      const { container, updatePaymentSession, updateVietqrTransactions } =
        buildContainer()
      const res = await markVietqrPaidAndCaptureSession(container, {
        tx: baseTx,
        referenceNumber: "FT003",
        transactionId: "tx003",
        paidAmount: 200000,
        paidAt: new Date(),
        rawPayload: { amount: 200000 },
        incomingBankAccount: "VQRQA123",
      })

      expect(res).toEqual({ captured: false, mismatch: true })
      expect(updatePaymentSession).not.toHaveBeenCalled()
      expect(mockProcessWorkflowRun).not.toHaveBeenCalled()
      expect(updateVietqrTransactions).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "vqtx_01",
          status: "amount_mismatch",
          paid_amount: 200000,
        })
      )
    })

    it("signs proof, updates payment session, invokes processPaymentWorkflow, and marks paid", async () => {
      const { container, updatePaymentSession, updateVietqrTransactions } =
        buildContainer()
      const res = await markVietqrPaidAndCaptureSession(container, {
        tx: baseTx,
        referenceNumber: "FT004",
        transactionId: "tx004",
        paidAmount: 250000,
        paidAt: new Date("2026-12-09T07:00:00Z"),
        rawPayload: { referencenumber: "FT004" },
        incomingBankAccount: "VQRQA123",
      })

      expect(res).toEqual({ captured: true })
      expect(updatePaymentSession).toHaveBeenCalledTimes(1)
      const sessionUpdateArg = updatePaymentSession.mock.calls[0][0]
      expect(
        verifyPaymentProof(
          callbackJwtSecret,
          sessionUpdateArg.data.vietqr_proof,
          {
            sessionId: "payses_01",
            referenceNumber: "FT004",
            amount: 250000,
          }
        )
      ).toBe(true)

      expect(mockProcessWorkflowRun).toHaveBeenCalledWith({
        input: {
          action: PaymentActions.SUCCESSFUL,
          data: {
            session_id: "payses_01",
            amount: 250000,
          },
        },
      })

      expect(updateVietqrTransactions).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "vqtx_01",
          status: "paid",
          reference_number: "FT004",
          paid_amount: 250000,
        })
      )
    })
  })

  describe("runProcessVietqrCallback", () => {
    it("ignores non-credit transType=D callbacks without capturing", async () => {
      const { container } = buildContainer()
      const res = await runProcessVietqrCallback(
        {
          bankaccount: "0852240768",
          amount: 250000,
          transType: "D",
          content: "HOAN TIEN",
          transactionid: "tx_debit_1",
          transactiontime: 1765263600000,
          referencenumber: "FT_DEBIT",
        },
        container
      )

      expect(res).toEqual({
        accepted: true,
        ignored: true,
        reftransactionid: "tx_debit_1",
      })
      expect(mockProcessWorkflowRun).not.toHaveBeenCalled()
    })

    it("handles duplicate referencenumber idempotently without re-capturing", async () => {
      const { container } = buildContainer({
        txByRef: { ...baseTx, status: "paid", reference_number: "FT_DUP" },
      })
      const res = await runProcessVietqrCallback(
        {
          bankaccount: "0852240768",
          amount: 250000,
          transType: "C",
          content: "TT SNH SNH1025ABCD",
          transactionid: "tx_dup",
          transactiontime: 1765263600000,
          referencenumber: "FT_DUP",
          orderId: "SNH1025ABCD",
        },
        container
      )

      expect(res.duplicate).toBe(true)
      expect(mockProcessWorkflowRun).not.toHaveBeenCalled()
    })

    it("falls back to extracting orderId from content and normalizes 10-digit epoch seconds", async () => {
      const { container, updateVietqrTransactions } = buildContainer({
        txByOrderId: baseTx,
      })

      const res = await runProcessVietqrCallback(
        {
          bankaccount: "VQRQA123",
          amount: 250000,
          transType: "C",
          content: "MBVCB.123 TT SNH SNH1025ABCD",
          transactionid: "tx_sec",
          transactiontime: 1765263600,
          referencenumber: "FT_SEC",
        },
        container
      )

      expect(res.accepted).toBe(true)
      expect(mockProcessWorkflowRun).toHaveBeenCalledTimes(1)
      const updateArg = updateVietqrTransactions.mock.calls[0][0]
      expect(new Date(updateArg.paid_at).getUTCFullYear()).toBeGreaterThanOrEqual(
        2025
      )
    })
  })

  describe("runGenerateVietqrForOrder", () => {
    const orderRow = {
      id: "order_01",
      display_id: 1025,
      status: "pending",
      currency_code: "vnd",
      total: 250000,
      payment_collections: [
        {
          id: "pay_col_01",
          status: "awaiting",
          amount: 250000,
          payment_sessions: [
            {
              id: "payses_01",
              provider_id: "pp_vietqr_vietqr",
              status: "pending_authorization",
              amount: 250000,
            },
          ],
          payments: [],
        },
      ],
    }

    it("blocks ?regenerate=true over an active non-expired pending QR and amount_mismatch", async () => {
      const genSpy = jest.spyOn(sharedVietqrClient, "generateQrCode")

      const activeCtx = buildContainer({
        orderRow,
        latestTx: baseTx,
      })
      const activeRes = await runGenerateVietqrForOrder(
        { order_id: "order_01", force_regenerate: true },
        activeCtx.container
      )
      expect(activeRes.vietqr?.id).toBe("vqtx_01")
      expect(genSpy).not.toHaveBeenCalled()

      const mismatchCtx = buildContainer({
        orderRow,
        latestTx: {
          ...baseTx,
          status: "amount_mismatch",
          paid_amount: 100000,
        },
      })
      const mismatchRes = await runGenerateVietqrForOrder(
        { order_id: "order_01", force_regenerate: true },
        mismatchCtx.container
      )
      expect(mismatchRes.vietqr?.status).toBe("amount_mismatch")
      expect(genSpy).not.toHaveBeenCalled()
    })

    it("generates a new QR when existing QR is expired", async () => {
      const genSpy = jest
        .spyOn(sharedVietqrClient, "generateQrCode")
        .mockResolvedValue({
          bankCode: "MB",
          bankName: "MBBank",
          bankAccount: "0852240768",
          userBankName: "SAM NU HOANG",
          content: "TT SNH SNH1025NEW",
          qrCode: "00020101NEW",
          qrLink: "https://pro.vietqr.vn/qr-new",
          vaAccount: "VQRNEW",
        })

      const ctx = buildContainer({
        orderRow,
        latestTx: {
          ...baseTx,
          status: "expired",
          expires_at: new Date(Date.now() - 60_000),
        },
      })

      const res = await runGenerateVietqrForOrder(
        { order_id: "order_01", force_regenerate: true },
        ctx.container
      )

      expect(genSpy).toHaveBeenCalledTimes(1)
      expect(ctx.createVietqrTransactions).toHaveBeenCalledTimes(1)
      expect(res.vietqr?.qr_code).toBe("00020101NEW")
    })

    it("persists a failed transaction with last_error when generateQrCode fails, updates in-place on retry, and recovers to pending", async () => {
      jest
        .spyOn(sharedVietqrClient, "generateQrCode")
        .mockRejectedValueOnce(new VietqrApiError("Tài khoản chưa liên kết", 400, "E77"))
        .mockRejectedValueOnce(new VietqrApiError("Timeout kết nối VietQR", 504, null))
        .mockResolvedValueOnce({
          bankCode: "MB",
          bankName: "MBBank",
          bankAccount: "0852240768",
          userBankName: "SAM NU HOANG",
          content: "TT SNH SNH1025OK",
          qrCode: "00020101RECOVERED",
          qrLink: "https://pro.vietqr.vn/qr-recovered",
          vaAccount: "VQRREC1",
        })

      // 1) Initial failure creates a failed record and re-throws
      const ctx1 = buildContainer({
        orderRow,
        latestTx: null,
      })
      await expect(
        runGenerateVietqrForOrder({ order_id: "order_01" }, ctx1.container)
      ).rejects.toThrow("Tài khoản chưa liên kết")

      expect(ctx1.createVietqrTransactions).toHaveBeenCalledTimes(1)
      expect(ctx1.createVietqrTransactions).toHaveBeenCalledWith(
        expect.objectContaining({
          order_id: "order_01",
          status: "failed",
          last_error: "Tài khoản chưa liên kết",
          qr_code: "",
          metadata: expect.objectContaining({
            attempt_count: 1,
            error_code: "E77",
            http_status: 400,
          }),
        })
      )

      // 2) Repeated failure updates the existing failed record in-place (no duplicate row)
      const existingFailedTx = {
        ...baseTx,
        id: "vqtx_failed_1",
        status: "failed",
        last_error: "Tài khoản chưa liên kết",
        qr_code: "",
        metadata: { attempt_count: 1 },
      }
      const ctx2 = buildContainer({
        orderRow,
        latestTx: existingFailedTx,
      })
      await expect(
        runGenerateVietqrForOrder({ order_id: "order_01" }, ctx2.container)
      ).rejects.toThrow("Timeout kết nối VietQR")

      expect(ctx2.createVietqrTransactions).not.toHaveBeenCalled()
      expect(ctx2.updateVietqrTransactions).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "vqtx_failed_1",
          status: "failed",
          last_error: "Timeout kết nối VietQR",
          metadata: expect.objectContaining({
            attempt_count: 2,
            http_status: 504,
          }),
        })
      )

      // 3) Retry succeeds and transitions the failed record in-place to pending with cleared last_error
      const ctx3 = buildContainer({
        orderRow,
        latestTx: {
          ...existingFailedTx,
          metadata: { attempt_count: 2 },
        },
      })
      const okRes = await runGenerateVietqrForOrder(
        { order_id: "order_01" },
        ctx3.container
      )

      expect(ctx3.createVietqrTransactions).not.toHaveBeenCalled()
      expect(ctx3.updateVietqrTransactions).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "vqtx_failed_1",
          status: "pending",
          last_error: null,
          qr_code: "00020101RECOVERED",
          metadata: expect.objectContaining({
            previous_failed_attempts: 2,
          }),
        })
      )
      expect(okRes.payment_status).toBe("awaiting")
      expect(okRes.vietqr?.status).toBe("pending")
      expect(okRes.vietqr?.qr_code).toBe("00020101RECOVERED")
    })

    it("persists a failed transaction when getResolvedConfig throws and omits malformed QR DTO on canceled orders", async () => {
      const createVietqrTransactions = jest.fn().mockResolvedValue({
        id: "vqtx_cfg_fail",
      })
      const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
      const cfgErrContainer = {
        resolve: jest.fn((key: string) => {
          if (key === VIETQR_MODULE) {
            return {
              getResolvedConfig: jest
                .fn()
                .mockRejectedValue(
                  new Error("Thiếu khóa mã hóa VIETQR_CONFIG_ENCRYPTION_KEY")
                ),
              findLatestTransactionForOrder: jest.fn().mockResolvedValue(null),
              createVietqrTransactions,
              updateVietqrTransactions: jest.fn(),
            }
          }
          if (key === ContainerRegistrationKeys.QUERY) {
            return { graph: jest.fn().mockResolvedValue({ data: [orderRow] }) }
          }
          if (key === ContainerRegistrationKeys.LOGGER) {
            return logger
          }
          return null
        }),
      } as unknown as Parameters<typeof runGenerateVietqrForOrder>[1]

      await expect(
        runGenerateVietqrForOrder({ order_id: "order_01" }, cfgErrContainer)
      ).rejects.toThrow("Thiếu khóa mã hóa VIETQR_CONFIG_ENCRYPTION_KEY")

      expect(createVietqrTransactions).toHaveBeenCalledWith(
        expect.objectContaining({
          order_id: "order_01",
          status: "failed",
          last_error: expect.stringContaining(
            "VIETQR_CONFIG_ENCRYPTION_KEY"
          ),
        })
      )

      const canceledOrderCtx = buildContainer({
        orderRow: { ...orderRow, status: "canceled" },
        latestTx: {
          ...baseTx,
          status: "failed",
          bank_code: "",
          bank_account: "",
          user_bank_name: "",
          qr_code: "",
        },
      })
      const canceledRes = await runGenerateVietqrForOrder(
        { order_id: "order_01" },
        canceledOrderCtx.container
      )
      expect(canceledRes.payment_status).toBe("cancelled")
      expect(canceledRes.vietqr).toBeNull()
    })
  })

  describe("runReconcileVietqrTransaction", () => {
    it("short-circuits terminal refunded/cancelled transactions without calling VietQR", async () => {
      const checkSpy = jest.spyOn(sharedVietqrClient, "checkOrder")
      const ctx = buildContainer({
        retrievedTx: { ...baseTx, status: "refunded" },
      })

      const res = await runReconcileVietqrTransaction(
        { transaction_id: "vqtx_01" },
        ctx.container
      )

      expect(res.checked).toBe(false)
      expect(res.captured).toBe(false)
      expect(res.status).toBe("refunded")
      expect(checkSpy).not.toHaveBeenCalled()

      const failedCtx = buildContainer({
        retrievedTx: { ...baseTx, status: "failed", last_error: "E77" },
      })
      const failedRes = await runReconcileVietqrTransaction(
        { transaction_id: "vqtx_01" },
        failedCtx.container
      )
      expect(failedRes).toEqual({
        checked: false,
        captured: false,
        status: "failed",
        transaction: null,
      })
      expect(checkSpy).not.toHaveBeenCalled()
    })

    it("stamps last_checked_at before checkOrder and captures paid transaction", async () => {
      const checkSpy = jest
        .spyOn(sharedVietqrClient, "checkOrder")
        .mockResolvedValue([
          {
            referenceNumber: "FT_CHECK_1",
            orderId: "SNH1025ABCD",
            amount: 250000,
            content: "TT SNH SNH1025ABCD",
            transType: "C",
            status: 1,
            type: 0,
            timePaid: 1765263600,
          },
        ])

      const ctx = buildContainer({
        retrievedTx: baseTx,
      })

      const res = await runReconcileVietqrTransaction(
        { transaction_id: "vqtx_01" },
        ctx.container
      )

      expect(checkSpy).toHaveBeenCalledTimes(1)
      expect(res.checked).toBe(true)
      expect(res.captured).toBe(true)
      expect(mockProcessWorkflowRun).toHaveBeenCalledTimes(1)
    })

    it("returns gracefully without calling checkOrder in QuickLink-only mode", async () => {
      const checkSpy = jest.spyOn(sharedVietqrClient, "checkOrder")
      const retrieveVietqrTransaction = jest
        .fn()
        .mockResolvedValue({ ...baseTx, status: "pending" })
      const updateVietqrTransactions = jest.fn().mockImplementation((arg) =>
        Promise.resolve({ ...baseTx, ...arg })
      )

      const container = {
        resolve: jest.fn((key: string) => {
          if (key === VIETQR_MODULE) {
            return {
              getResolvedConfig: jest.fn().mockResolvedValue({
                environment: "sandbox",
                bankCode: "MB",
                bankAccount: "0852240768",
                userBankName: "SAM NU HOANG",
                contentPrefix: "SNH",
                qrExpireMinutes: 30,
                vietqrUsername: "",
                vietqrPassword: "",
                callbackJwtSecret,
              }),
              retrieveVietqrTransaction,
              updateVietqrTransactions,
            }
          }
          return null
        }),
      } as unknown as Parameters<typeof runReconcileVietqrTransaction>[1]

      const res = await runReconcileVietqrTransaction(
        { transaction_id: "vqtx_01" },
        container
      )

      expect(res.checked).toBe(false)
      expect(res.captured).toBe(false)
      expect(res.status).toBe("pending")
      expect(checkSpy).not.toHaveBeenCalled()
    })
  })

  describe("security, concurrency, QuickLink fallback, and subscribers", () => {
    it("enforces order ownership for registered customers while preserving guest checkout links", async () => {
      const makeContainerForOrder = (orderRow: Record<string, unknown> | null) =>
        ({
          resolve: jest.fn((key: string) => {
            if (key === ContainerRegistrationKeys.QUERY) {
              return {
                graph: jest.fn().mockResolvedValue({
                  data: orderRow ? [orderRow] : [],
                }),
              }
            }
            return null
          }),
        }) as unknown as Parameters<typeof assertStoreVietqrOrderAccess>[0]

      const registeredOrder = {
        id: "order_reg",
        customer_id: "cust_owner",
        customer: { has_account: true },
      }
      await expect(
        assertStoreVietqrOrderAccess(
          makeContainerForOrder(registeredOrder),
          "order_reg",
          "cust_owner"
        )
      ).resolves.toBeUndefined()
      await expect(
        assertStoreVietqrOrderAccess(
          makeContainerForOrder(registeredOrder),
          "order_reg",
          null
        )
      ).rejects.toThrow()
      await expect(
        assertStoreVietqrOrderAccess(
          makeContainerForOrder(registeredOrder),
          "order_reg",
          "cust_other"
        )
      ).rejects.toThrow()

      const guestOrder = {
        id: "order_guest",
        customer_id: "cust_guest",
        email: "guest@samnuhoang.test",
        customer: { has_account: false },
      }
      const makeGuestContainer = () =>
        ({
          resolve: jest.fn((key: string) => {
            if (key === ContainerRegistrationKeys.QUERY) {
              return {
                graph: jest.fn().mockResolvedValue({
                  data: [guestOrder],
                }),
              }
            }
            if (key === VIETQR_MODULE) {
              return {
                getResolvedConfig: jest.fn().mockResolvedValue({
                  callbackJwtSecret: "test-vietqr-secret",
                }),
              }
            }
            return null
          }),
        }) as unknown as Parameters<typeof assertStoreVietqrOrderAccess>[0]

      await expect(
        assertStoreVietqrOrderAccess(
          makeGuestContainer(),
          "order_guest",
          null
        )
      ).rejects.toThrow()
      await expect(
        assertStoreVietqrOrderAccess(
          makeGuestContainer(),
          "order_guest",
          null,
          { email: "guest@samnuhoang.test" }
        )
      ).resolves.toBeUndefined()
      await expect(
        assertStoreVietqrOrderAccess(
          makeGuestContainer(),
          "order_guest",
          "cust_other"
        )
      ).rejects.toThrow()
    })

    it("generates img.vietqr.io QuickLink QR without API credentials and deduplicates concurrent calls", async () => {
      const genSpy = jest.spyOn(sharedVietqrClient, "generateQrCode")
      let persistedTx: Record<string, unknown> | null = null

      const createVietqrTransactions = jest.fn().mockImplementation(async (arg) => {
        await new Promise((r) => setTimeout(r, 15))
        persistedTx = { id: "vqtx_ql_1", ...arg }
        return persistedTx
      })

      const orderRow = {
        id: "order_ql",
        display_id: 2048,
        status: "pending",
        currency_code: "vnd",
        total: 790000,
        payment_collections: [
          {
            id: "pay_col_ql",
            status: "awaiting",
            amount: 790000,
            payment_sessions: [
              {
                id: "payses_ql",
                provider_id: "pp_vietqr_vietqr",
                status: "pending_authorization",
                amount: 790000,
              },
            ],
            payments: [],
          },
        ],
      }

      const container = {
        resolve: jest.fn((key: string) => {
          if (key === VIETQR_MODULE) {
            return {
              getResolvedConfig: jest.fn().mockResolvedValue({
                environment: "sandbox",
                bankCode: "ICB",
                bankAccount: "113366668888",
                userBankName: "SAM NU HOANG",
                contentPrefix: "SNH",
                qrExpireMinutes: 30,
                vietqrUsername: "",
                vietqrPassword: "",
                callbackJwtSecret,
              }),
              findLatestTransactionForOrder: jest
                .fn()
                .mockImplementation(async () => persistedTx),
              createVietqrTransactions,
              updateVietqrTransactions: jest.fn(),
            }
          }
          if (key === ContainerRegistrationKeys.QUERY) {
            return {
              graph: jest.fn().mockResolvedValue({ data: [orderRow] }),
            }
          }
          return null
        }),
      } as unknown as Parameters<typeof runGenerateVietqrForOrder>[1]

      const [r1, r2] = await Promise.all([
        runGenerateVietqrForOrder({ order_id: "order_ql" }, container),
        runGenerateVietqrForOrder({ order_id: "order_ql" }, container),
      ])

      expect(genSpy).not.toHaveBeenCalled()
      expect(createVietqrTransactions).toHaveBeenCalledTimes(1)
      expect(r1.vietqr?.vietqr_order_id).toBe(r2.vietqr?.vietqr_order_id)
      expect(r1.vietqr?.qr_image_url).toContain(
        "https://img.vietqr.io/image/ICB-113366668888-compact2.svg?amount=790000"
      )
    })

    it("handles concurrent capture re-reading latest paid status and 23505 unique conflict idempotently", async () => {
      const ctxPaid = buildContainer({
        retrievedTx: { ...baseTx, status: "paid" },
      })
      const resAlreadyPaid = await markVietqrPaidAndCaptureSession(
        ctxPaid.container,
        {
          tx: { ...baseTx, status: "pending" },
          referenceNumber: "FT_CONC_1",
          transactionId: "tx_conc_1",
          paidAmount: 250000,
          paidAt: new Date(),
          rawPayload: {},
        }
      )
      expect(resAlreadyPaid).toEqual({ captured: true, duplicate: true })
      expect(mockProcessWorkflowRun).not.toHaveBeenCalled()

      const uniqueErr = Object.assign(new Error("duplicate key value violates unique constraint"), {
        code: "23505",
      })
      const ctxConflict = buildContainer({
        retrievedTx: { ...baseTx, status: "pending" },
        txByRef: { ...baseTx, status: "paid", reference_number: "FT_CONC_2" },
      })
      ctxConflict.updateVietqrTransactions.mockRejectedValueOnce(uniqueErr)

      const resConflict = await markVietqrPaidAndCaptureSession(
        ctxConflict.container,
        {
          tx: { ...baseTx, status: "pending" },
          referenceNumber: "FT_CONC_2",
          transactionId: "tx_conc_2",
          paidAmount: 250000,
          paidAt: new Date(),
          rawPayload: {},
        }
      )
      expect(resConflict).toEqual({ captured: true, duplicate: true })
    })

    it("syncs vietqr_transaction statuses on order.canceled and payment.refunded events", async () => {
      const updateVietqrTransactions = jest.fn().mockResolvedValue({})
      const listVietqrTransactions = jest
        .fn()
        .mockResolvedValueOnce([
          { ...baseTx, id: "vqtx_p", status: "pending" },
          { ...baseTx, id: "vqtx_e", status: "expired" },
          { ...baseTx, id: "vqtx_f", status: "failed" },
          { ...baseTx, id: "vqtx_paid", status: "paid" },
          { ...baseTx, id: "vqtx_m", status: "amount_mismatch" },
        ])
        .mockResolvedValueOnce([
          { ...baseTx, id: "vqtx_paid", status: "paid" },
        ])

      const container = {
        resolve: jest.fn((key: string) => {
          if (key === VIETQR_MODULE) {
            return {
              listVietqrTransactions,
              updateVietqrTransactions,
              findByReferenceNumber: jest.fn().mockResolvedValue(null),
            }
          }
          if (key === ContainerRegistrationKeys.QUERY) {
            return {
              graph: jest.fn().mockResolvedValue({
                data: [
                  {
                    id: "pay_01",
                    provider_id: "pp_vietqr_vietqr",
                    payment_session: { id: "payses_01" },
                    data: { vietqr_reference_number: "FT001" },
                  },
                ],
              }),
            }
          }
          return null
        }),
      } as unknown as Parameters<typeof handleVietqrOrderCanceled>[1]

      await handleVietqrOrderCanceled("order_01", container)
      expect(updateVietqrTransactions).toHaveBeenCalledTimes(3)
      expect(updateVietqrTransactions).toHaveBeenCalledWith({
        id: "vqtx_p",
        status: "cancelled",
      })
      expect(updateVietqrTransactions).toHaveBeenCalledWith({
        id: "vqtx_e",
        status: "cancelled",
      })
      expect(updateVietqrTransactions).toHaveBeenCalledWith({
        id: "vqtx_f",
        status: "cancelled",
      })

      updateVietqrTransactions.mockClear()
      await handleVietqrPaymentRefunded("pay_01", container)
      expect(updateVietqrTransactions).toHaveBeenCalledTimes(1)
      expect(updateVietqrTransactions).toHaveBeenCalledWith({
        id: "vqtx_paid",
        status: "refunded",
      })
    })

    it("runs generateVietqrForOrderWorkflow on order.placed without throwing on API error", async () => {
      mockGenerateWorkflowRun
        .mockReset()
        .mockResolvedValueOnce({ result: {} })
        .mockRejectedValueOnce(new Error("VietQR unreachable"))

      const { container } = buildContainer()
      const logger = container.resolve(
        ContainerRegistrationKeys.LOGGER
      ) as unknown as {
        error: jest.Mock
      }

      await expect(
        handleVietqrOrderPlaced("order_ok", container)
      ).resolves.toBeUndefined()
      expect(generateVietqrForOrderWorkflow).toHaveBeenCalledWith(container)
      expect(mockGenerateWorkflowRun).toHaveBeenCalledWith({
        input: { order_id: "order_ok", force_regenerate: false },
      })

      await expect(
        handleVietqrOrderPlaced("order_fail", container)
      ).resolves.toBeUndefined()
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining("VietQR eager generation failed for order order_fail")
      )
    })

    it("reconcileVietqrTransactionsJob reconciles overdue pending QuickLink transactions even without API credentials or >24h age", async () => {
      mockReconcileWorkflowRun.mockReset().mockResolvedValue({ result: {} })

      const listVietqrTransactions = jest
        .fn()
        .mockResolvedValue([{ id: "vqtx_ql_overdue", vietqr_order_id: "SNH99" }])

      const container = {
        resolve: jest.fn((key: string) => {
          if (key === VIETQR_MODULE) {
            return {
              getResolvedConfig: jest.fn().mockResolvedValue({
                vietqrUsername: "",
                vietqrPassword: "",
                bankAccount: "113366668888",
              }),
              listVietqrTransactions,
            }
          }
          if (key === ContainerRegistrationKeys.LOGGER) {
            return { warn: jest.fn(), error: jest.fn(), info: jest.fn() }
          }
          return null
        }),
      } as unknown as Parameters<typeof reconcileVietqrTransactionsJob>[0]

      await reconcileVietqrTransactionsJob(container)

      expect(reconcileJobConfig.schedule).toBe("* * * * *")
      expect(listVietqrTransactions).toHaveBeenCalledWith(
        { status: "pending" },
        expect.objectContaining({
          order: { expires_at: "ASC" },
          take: 50,
        })
      )
      expect(listVietqrTransactions).toHaveBeenCalledWith(
        { status: "expired" },
        expect.objectContaining({
          order: { expires_at: "DESC" },
          take: 20,
        })
      )
      expect(mockReconcileWorkflowRun).toHaveBeenCalledWith({
        input: { transaction_id: "vqtx_ql_overdue" },
      })
    })

    it("runReconcileVietqrTransaction auto-cancels pending order when local VietQR transaction expires and returns cancelled immediately", async () => {
      mockCancelOrderWorkflowRun.mockReset().mockResolvedValue({})

      let txStatus: "pending" | "expired" | "cancelled" = "pending"
      const expiredTx = {
        ...baseTx,
        id: "vqtx_expired_1",
        status: "pending",
        expires_at: new Date(Date.now() - 60_000),
      }
      const vietqrService = {
        retrieveVietqrTransaction: jest.fn().mockImplementation(async () => ({
          ...expiredTx,
          status: txStatus,
        })),
        findLatestTransactionForOrder: jest.fn().mockImplementation(async () => ({
          ...expiredTx,
          status: txStatus,
        })),
        getResolvedConfig: jest.fn().mockResolvedValue({
          vietqrUsername: "",
          vietqrPassword: "",
          environment: "sandbox",
        }),
        updateVietqrTransactions: jest
          .fn()
          .mockImplementation(async (patch: { status?: "expired" | "cancelled" }) => {
            if (patch.status) {
              txStatus = patch.status
            }
            return { ...expiredTx, status: txStatus }
          }),
        listVietqrTransactions: jest.fn().mockResolvedValue([]),
      }

      const queryGraph = jest.fn().mockResolvedValue({
        data: [
          {
            id: expiredTx.order_id,
            status: "pending",
            payment_status: "awaiting",
            fulfillment_status: "not_fulfilled",
            canceled_at: null,
          },
        ],
      })

      const container = {
        hasRegistration: jest.fn(
          (key: string) =>
            key === VIETQR_MODULE || key === ContainerRegistrationKeys.LOGGER
        ),
        resolve: jest.fn((key: string) => {
          if (key === VIETQR_MODULE) return vietqrService
          if (key === ContainerRegistrationKeys.QUERY) return { graph: queryGraph }
          if (key === ContainerRegistrationKeys.LOGGER) {
            return { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
          }
          return null
        }),
      } as unknown as Parameters<typeof runReconcileVietqrTransaction>[1]

      const res = await runReconcileVietqrTransaction(
        { transaction_id: expiredTx.id },
        container
      )

      expect(mockCancelOrderWorkflowRun).toHaveBeenCalledWith({
        input: { order_id: expiredTx.order_id },
      })
      expect(res.status).toBe("cancelled")
    })

    it("runReconcileVietqrTransaction skips auto-cancel when a newer QR transaction exists for the same order", async () => {
      mockCancelOrderWorkflowRun.mockReset().mockResolvedValue({})

      const oldExpiredTx = {
        ...baseTx,
        id: "vqtx_old_expired",
        status: "expired",
        expires_at: new Date(Date.now() - 120_000),
      }
      const vietqrService = {
        retrieveVietqrTransaction: jest.fn().mockResolvedValue(oldExpiredTx),
        findLatestTransactionForOrder: jest.fn().mockResolvedValue({
          ...baseTx,
          id: "vqtx_new_active",
          status: "pending",
          expires_at: new Date(Date.now() + 10 * 60_000),
        }),
        getResolvedConfig: jest.fn().mockResolvedValue({
          vietqrUsername: "",
          vietqrPassword: "",
          environment: "sandbox",
        }),
        updateVietqrTransactions: jest.fn(),
        listVietqrTransactions: jest.fn().mockResolvedValue([]),
      }

      const container = {
        hasRegistration: jest.fn(
          (key: string) =>
            key === VIETQR_MODULE || key === ContainerRegistrationKeys.LOGGER
        ),
        resolve: jest.fn((key: string) => {
          if (key === VIETQR_MODULE) return vietqrService
          if (key === ContainerRegistrationKeys.LOGGER) {
            return { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
          }
          return null
        }),
      } as unknown as Parameters<typeof runReconcileVietqrTransaction>[1]

      const res = await runReconcileVietqrTransaction(
        { transaction_id: oldExpiredTx.id },
        container
      )

      expect(mockCancelOrderWorkflowRun).not.toHaveBeenCalled()
      expect(res.status).toBe("expired")
    })
  })

  describe("runManualConfirmVietqrTransaction", () => {
    it.each(["pending", "expired", "amount_mismatch", "failed"] as const)(
      "manually confirms %s transaction, acquires order lock once, verifies proof, and writes audit log",
      async (initialStatus) => {
        const {
          container,
          updateVietqrTransactions,
          updatePaymentSession,
          lockingExecute,
          eventBusEmit,
        } = buildContainer({
          retrievedTx: {
            ...baseTx,
            status: initialStatus,
            reference_number:
              initialStatus === "amount_mismatch" ? "FT_PARTIAL_1" : null,
            last_error:
              initialStatus === "failed" ? "VietQR gateway timeout" : null,
          },
          orderRow: { id: baseTx.order_id, status: "pending" },
          enableLocking: true,
          enableEventBus: true,
        })

        const paidAtIso = "2026-12-14T10:30:00.000Z"
        const res = await runManualConfirmVietqrTransaction(
          {
            transaction_id: baseTx.id,
            reference_number: "  FT2634812345  ",
            paid_amount: 260000,
            reason: "Khách chuyển sai nội dung, đã đối chiếu sao kê MB",
            paid_at: paidAtIso,
            actor_user_id: "usr_acc_1",
            actor_email: "ketoan@samnuhoang.vn",
          },
          container
        )

        expect(res.captured).toBe(true)
        expect(res.status).toBe("paid")
        expect(lockingExecute).toHaveBeenCalledTimes(1)
        expect(lockingExecute).toHaveBeenCalledWith(
          `order:payment:${baseTx.order_id}`,
          expect.any(Function),
          { timeout: 15 }
        )

        const sessionData = updatePaymentSession.mock.calls[0][0].data
        expect(sessionData.vietqr_verified).toBe(true)
        expect(sessionData.vietqr_manual_confirmed).toBe(true)
        expect(sessionData.vietqr_reference_number).toBe("FT2634812345")
        expect(
          verifyPaymentProof(callbackJwtSecret, sessionData.vietqr_proof, {
            sessionId: baseTx.payment_session_id,
            referenceNumber: "FT2634812345",
            amount: 250000,
          })
        ).toBe(true)

        expect(mockProcessWorkflowRun).toHaveBeenCalledWith({
          input: {
            action: PaymentActions.SUCCESSFUL,
            data: {
              session_id: baseTx.payment_session_id,
              amount: 250000,
            },
          },
        })

        expect(updateVietqrTransactions).toHaveBeenCalledWith(
          expect.objectContaining({
            id: baseTx.id,
            status: "paid",
            last_error: null,
            reference_number: "FT2634812345",
            transaction_id: "FT2634812345",
            paid_amount: 260000,
            metadata: expect.objectContaining({
              manual_confirmed: true,
              manual_confirmed_by: "usr_acc_1",
              manual_confirmed_by_email: "ketoan@samnuhoang.vn",
              manual_confirm_reason:
                "Khách chuyển sai nội dung, đã đối chiếu sao kê MB",
              overpaid_amount: 10000,
              ...(initialStatus === "amount_mismatch"
                ? { previous_reference_number: "FT_PARTIAL_1" }
                : {}),
            }),
          })
        )

        expect(eventBusEmit).toHaveBeenCalledWith({
          name: VIETQR_EVENTS.TRANSACTION_MANUAL_CONFIRMED,
          data: expect.objectContaining({
            actor_id: "usr_acc_1",
            actor_email: "ketoan@samnuhoang.vn",
            transaction_id: baseTx.id,
            order_id: baseTx.order_id,
            reference_number: "FT2634812345",
            paid_amount: 260000,
          }),
        })
      }
    )

    it("rejects manual confirmation when transaction is already paid", async () => {
      const { container, updatePaymentSession } = buildContainer({
        retrievedTx: { ...baseTx, status: "paid" },
        orderRow: { id: baseTx.order_id, status: "pending" },
      })

      await expect(
        runManualConfirmVietqrTransaction(
          {
            transaction_id: baseTx.id,
            reference_number: "FT_DUP_PAID",
            paid_amount: 250000,
            reason: "Kiểm tra lại sao kê",
            actor_user_id: "usr_1",
          },
          container
        )
      ).rejects.toThrow("đã được xác nhận thanh toán trước đó")

      expect(updatePaymentSession).not.toHaveBeenCalled()
      expect(mockProcessWorkflowRun).not.toHaveBeenCalled()
    })

    it.each(["cancelled", "refunded"] as const)(
      "rejects manual confirmation when transaction status is %s",
      async (terminalStatus) => {
        const { container } = buildContainer({
          retrievedTx: { ...baseTx, status: terminalStatus },
          orderRow: { id: baseTx.order_id, status: "pending" },
        })

        await expect(
          runManualConfirmVietqrTransaction(
            {
              transaction_id: baseTx.id,
              reference_number: "FT_TERM_1",
              paid_amount: 250000,
              reason: "Thử xác nhận giao dịch terminal",
              actor_user_id: "usr_1",
            },
            container
          )
        ).rejects.toThrow("đã hủy hoặc đã hoàn tiền")

        expect(mockProcessWorkflowRun).not.toHaveBeenCalled()
      }
    )

    it("rejects manual confirmation and syncs cancelled status when order is canceled", async () => {
      const { container, updateVietqrTransactions } = buildContainer({
        retrievedTx: { ...baseTx, status: "pending" },
        orderRow: { id: baseTx.order_id, status: "canceled" },
      })

      await expect(
        runManualConfirmVietqrTransaction(
          {
            transaction_id: baseTx.id,
            reference_number: "FT_CANCELED_ORDER",
            paid_amount: 250000,
            reason: "Khách chuyển tiền sau khi đơn hủy",
            actor_user_id: "usr_1",
          },
          container
        )
      ).rejects.toThrow("Đơn hàng đã bị hủy")

      expect(updateVietqrTransactions).toHaveBeenCalledWith({
        id: baseTx.id,
        status: "cancelled",
      })
      expect(mockProcessWorkflowRun).not.toHaveBeenCalled()
    })

    it("rejects paid_amount smaller than expected_amount without mutating transaction", async () => {
      const { container, updateVietqrTransactions } = buildContainer({
        retrievedTx: { ...baseTx, status: "pending" },
        orderRow: { id: baseTx.order_id, status: "pending" },
      })

      await expect(
        runManualConfirmVietqrTransaction(
          {
            transaction_id: baseTx.id,
            reference_number: "FT_UNDERPAID",
            paid_amount: 200000,
            reason: "Nhập thiếu số tiền thực nhận",
            actor_user_id: "usr_1",
          },
          container
        )
      ).rejects.toThrow("Số tiền thực nhận")

      expect(updateVietqrTransactions).not.toHaveBeenCalled()
      expect(mockProcessWorkflowRun).not.toHaveBeenCalled()
    })

    it("rejects duplicate bank reference_number BEFORE capturing Medusa payment", async () => {
      const { container, updatePaymentSession, updateVietqrTransactions } =
        buildContainer({
          retrievedTx: { ...baseTx, status: "pending" },
          orderRow: { id: baseTx.order_id, status: "pending" },
          txByRef: {
            id: "vqtx_other_99",
            vietqr_order_id: "SNH9999OTHER",
            reference_number: "FT_REUSED_123",
          },
        })

      await expect(
        runManualConfirmVietqrTransaction(
          {
            transaction_id: baseTx.id,
            reference_number: "FT_REUSED_123",
            paid_amount: 250000,
            reason: "Dùng nhầm mã tham chiếu của đơn khác",
            actor_user_id: "usr_1",
          },
          container
        )
      ).rejects.toThrow("đã được sử dụng cho một giao dịch VietQR khác")

      expect(updatePaymentSession).not.toHaveBeenCalled()
      expect(mockProcessWorkflowRun).not.toHaveBeenCalled()
      expect(updateVietqrTransactions).not.toHaveBeenCalled()
    })

    it("keeps automatic callback guard rejecting failed transactions", async () => {
      const { container } = buildContainer({
        retrievedTx: { ...baseTx, status: "failed" },
        orderRow: { id: baseTx.order_id, status: "pending" },
      })

      const res = await markVietqrPaidAndCaptureSession(container, {
        tx: { ...baseTx, status: "failed" },
        referenceNumber: "FT_AUTO_FAIL",
        transactionId: "FT_AUTO_FAIL",
        paidAmount: 250000,
        paidAt: new Date(),
        rawPayload: {},
      })

      expect(res.captured).toBe(false)
      expect(mockProcessWorkflowRun).not.toHaveBeenCalled()
    })
  })
})
