import { defineRouteConfig } from "@medusajs/admin-sdk"
import { ArrowPath, CheckCircleSolid, Link as LinkIcon } from "@medusajs/icons"
import {
  Badge,
  Button,
  Code,
  Container,
  Heading,
  Input,
  Label,
  Select,
  Switch,
  Table,
  Tabs,
  Text,
  toast,
} from "@medusajs/ui"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import { useSearchParams } from "react-router-dom"
import {
  MANUAL_CONFIRM_ALLOWED_STATUSES,
  ManualConfirmVietqrDrawer,
} from "../../../components/vietqr/manual-confirm-drawer"
import { useStoreDefaultCurrency } from "../../../lib/format-vi"
import { ADMIN_TABLE_CLASS } from "../../../lib/table-styles"
import {
  fetchMyRbac,
  formatRbacDateTimeVi,
  hasClientPermission,
} from "../../../lib/permissions"
import {
  type AdminVietqrTransaction,
  type AdminVietqrWebhookLog,
  checkAdminVietqrTransaction,
  fetchVietqrConfig,
  formatVnd,
  generateAdminOrderVietqr,
  listAdminVietqrTransactions,
  listAdminVietqrWebhookLogs,
  testVietqrConnection,
  triggerVietqrTestCallback,
  updateVietqrConfig,
  type VietqrEnvironment,
  type VietqrTransactionStatus,
} from "../../../lib/vietqr-api"

const ALL_STATUS = "__all__"
const TX_PAGE_SIZE = 20

const WEBHOOK_STATUS_LABELS: Record<string, string> = {
  received: "Đã nhận",
  accepted: "Xử lý OK",
  duplicate: "Trùng lặp",
  ignored: "Bỏ qua",
  mismatch: "Lệch tiền/TK",
  invalid_payload: "Sai payload",
  auth_failed: "Sai xác thực",
  error: "Lỗi xử lý",
}

const WEBHOOK_STATUS_COLORS: Record<
  string,
  "green" | "orange" | "red" | "grey" | "blue"
> = {
  received: "blue",
  accepted: "green",
  duplicate: "grey",
  ignored: "grey",
  mismatch: "red",
  invalid_payload: "orange",
  auth_failed: "red",
  error: "red",
}

const STATUS_LABELS: Record<VietqrTransactionStatus, string> = {
  pending: "Chờ thanh toán",
  paid: "Đã thanh toán",
  amount_mismatch: "Lệch số tiền",
  expired: "Hết hạn",
  refunded: "Đã hoàn tiền",
  cancelled: "Đã hủy",
  failed: "Lỗi khởi tạo",
}

const STATUS_COLORS: Record<
  VietqrTransactionStatus,
  "green" | "orange" | "red" | "grey" | "blue"
> = {
  pending: "orange",
  paid: "green",
  amount_mismatch: "red",
  expired: "grey",
  refunded: "blue",
  cancelled: "grey",
  failed: "red",
}

const VietqrSettingsPage = () => {
  const storeCurrency = useStoreDefaultCurrency()
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const rawTab = searchParams.get("tab")
  const activeTab = rawTab === "transactions" ? "transactions" : "config"

  const meQuery = useQuery({
    queryKey: ["admin-rbac-me"],
    queryFn: fetchMyRbac,
  })

  const myPermissions = meQuery.data?.permissions ?? []
  const canReadSettings =
    meQuery.data?.is_super_admin ||
    hasClientPermission(myPermissions, "settings", "read")
  const canUpdateSettings =
    meQuery.data?.is_super_admin ||
    hasClientPermission(myPermissions, "settings", "update")
  const canReadPayments =
    meQuery.data?.is_super_admin ||
    hasClientPermission(myPermissions, "order_payments", "read")
  const canUpdatePayments =
    meQuery.data?.is_super_admin ||
    hasClientPermission(myPermissions, "order_payments", "update")

  const defaultTab = (() => {
    if (rawTab === "config" && canReadSettings) {
      return "config"
    }
    if (rawTab === "webhook-logs" && canReadPayments) {
      return "webhook-logs"
    }
    if (rawTab === "transactions" && canReadPayments) {
      return "transactions"
    }
    if (canReadPayments) {
      return "transactions"
    }
    if (canReadSettings) {
      return "config"
    }
    return activeTab === "transactions" ? "transactions" : "config"
  })()

  const configQuery = useQuery({
    queryKey: ["admin-vietqr-config"],
    queryFn: fetchVietqrConfig,
    enabled: Boolean(canReadSettings),
  })

  const [environment, setEnvironment] = useState<VietqrEnvironment>("sandbox")
  const [customBaseUrl, setCustomBaseUrl] = useState("")
  const [bankCode, setBankCode] = useState("MB")
  const [bankAccount, setBankAccount] = useState("")
  const [userBankName, setUserBankName] = useState("")
  const [contentPrefix, setContentPrefix] = useState("DH")
  const [qrExpireMinutes, setQrExpireMinutes] = useState("15")
  const [terminalCode, setTerminalCode] = useState("")
  const [subTerminalCode, setSubTerminalCode] = useState("")
  const [serviceCode, setServiceCode] = useState("")
  const [vietqrUsername, setVietqrUsername] = useState("")
  const [vietqrPassword, setVietqrPassword] = useState("")
  const [callbackUsername, setCallbackUsername] = useState("")
  const [callbackPassword, setCallbackPassword] = useState("")
  const [enableAutoRefund, setEnableAutoRefund] = useState(false)
  const [refundSecretKey, setRefundSecretKey] = useState("")

  useEffect(() => {
    const cfg = configQuery.data?.config
    if (!cfg) {
      return
    }
    setEnvironment(cfg.environment)
    setCustomBaseUrl(cfg.custom_base_url || "")
    setBankCode(cfg.bank_code || "MB")
    setBankAccount(cfg.bank_account || "")
    setUserBankName(cfg.user_bank_name || "")
    setContentPrefix(cfg.content_prefix || "DH")
    setQrExpireMinutes(String(cfg.qr_expire_minutes || 15))
    setTerminalCode(cfg.terminal_code || "")
    setSubTerminalCode(cfg.sub_terminal_code || "")
    setServiceCode(cfg.service_code || "")
    setVietqrUsername(cfg.vietqr_username || "")
    setCallbackUsername(cfg.callback_username || "")
    setEnableAutoRefund(Boolean(cfg.enable_auto_refund))
  }, [configQuery.data])

  const [txSearchInput, setTxSearchInput] = useState("")
  const [txSearch, setTxSearch] = useState("")
  const [txStatusFilter, setTxStatusFilter] = useState<string>(ALL_STATUS)
  const [txOffset, setTxOffset] = useState(0)
  const [checkingTxId, setCheckingTxId] = useState<string | null>(null)
  const [generatingOrderId, setGeneratingOrderId] = useState<string | null>(null)
  const [testingCallbackTxId, setTestingCallbackTxId] = useState<string | null>(
    null
  )
  const [manualConfirmTx, setManualConfirmTx] =
    useState<AdminVietqrTransaction | null>(null)
  const [whSearchInput, setWhSearchInput] = useState("")
  const [whSearch, setWhSearch] = useState("")
  const [whStatusFilter, setWhStatusFilter] = useState<string>(ALL_STATUS)
  const [whOffset, setWhOffset] = useState(0)
  const [expandedWebhookId, setExpandedWebhookId] = useState<string | null>(
    null
  )

  const txQuery = useQuery({
    queryKey: ["admin-vietqr-transactions", txSearch, txStatusFilter, txOffset],
    queryFn: () =>
      listAdminVietqrTransactions({
        q: txSearch || undefined,
        status: txStatusFilter !== ALL_STATUS ? txStatusFilter : undefined,
        limit: TX_PAGE_SIZE,
        offset: txOffset,
      }),
    enabled: Boolean(canReadPayments),
  })

  const webhookLogsQuery = useQuery({
    queryKey: ["admin-vietqr-webhook-logs", whSearch, whStatusFilter, whOffset],
    queryFn: () =>
      listAdminVietqrWebhookLogs({
        q: whSearch || undefined,
        processing_status:
          whStatusFilter !== ALL_STATUS ? whStatusFilter : undefined,
        limit: TX_PAGE_SIZE,
        offset: whOffset,
      }),
    enabled: Boolean(canReadPayments),
  })

  const saveConfigMutation = useMutation({
    mutationFn: () =>
      updateVietqrConfig({
        environment,
        custom_base_url: customBaseUrl.trim() || null,
        bank_code: bankCode,
        bank_account: bankAccount,
        user_bank_name: userBankName,
        content_prefix: contentPrefix,
        qr_expire_minutes: Number.parseInt(qrExpireMinutes, 10) || 15,
        terminal_code: terminalCode || null,
        sub_terminal_code: subTerminalCode || null,
        service_code: serviceCode || null,
        vietqr_username: vietqrUsername,
        ...(vietqrPassword.trim() ? { vietqr_password: vietqrPassword } : {}),
        callback_username: callbackUsername,
        ...(callbackPassword.trim()
          ? { callback_password: callbackPassword }
          : {}),
        enable_auto_refund: enableAutoRefund,
        ...(refundSecretKey.trim()
          ? { refund_secret_key: refundSecretKey }
          : {}),
      }),
    onSuccess: () => {
      toast.success("Đã lưu cấu hình VietQR thành công.")
      setVietqrPassword("")
      setCallbackPassword("")
      setRefundSecretKey("")
      queryClient.invalidateQueries({ queryKey: ["admin-vietqr-config"] })
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Không thể lưu cấu hình.")
    },
  })

  const testConnectionMutation = useMutation({
    mutationFn: testVietqrConnection,
    onSuccess: (res) => {
      toast.success(res.message)
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Kiểm tra kết nối thất bại."
      )
    },
  })

  const checkTxMutation = useMutation({
    mutationFn: (id: string) => checkAdminVietqrTransaction(id),
    onMutate: (id) => {
      setCheckingTxId(id)
    },
    onSuccess: (res) => {
      if (res.captured) {
        toast.success("Giao dịch đã được thanh toán và xác nhận đơn hàng.")
      } else {
        toast.info(`Trạng thái giao dịch hiện tại: ${STATUS_LABELS[res.status] ?? res.status}`)
      }
      queryClient.invalidateQueries({ queryKey: ["admin-vietqr-transactions"] })
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Tra soát thất bại.")
    },
    onSettled: () => {
      setCheckingTxId(null)
    },
  })

  const generateOrderMutation = useMutation({
    mutationFn: (orderId: string) => generateAdminOrderVietqr(orderId),
    onMutate: (orderId) => {
      setGeneratingOrderId(orderId)
    },
    onSuccess: (res) => {
      if (res.payment_status === "captured") {
        toast.info("Đơn hàng này đã được thanh toán.")
      } else if (
        res.payment_status === "cancelled" ||
        res.payment_status === "canceled"
      ) {
        toast.info("Đơn hàng đã bị hủy, không tạo mã VietQR.")
      } else if (res.payment_status === "refunded") {
        toast.info("Đơn hàng đã hoàn tiền, không tạo mã VietQR.")
      } else {
        toast.success("Đã tạo lại mã giao dịch VietQR cho đơn hàng.")
      }
      queryClient.invalidateQueries({ queryKey: ["admin-vietqr-transactions"] })
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Không thể tạo lại mã VietQR."
      )
      queryClient.invalidateQueries({ queryKey: ["admin-vietqr-transactions"] })
    },
    onSettled: () => {
      setGeneratingOrderId(null)
    },
  })

  const testCallbackMutation = useMutation({
    mutationFn: (id: string) => triggerVietqrTestCallback(id),
    onMutate: (id) => {
      setTestingCallbackTxId(id)
    },
    onSuccess: () => {
      toast.success(
        "Đã gửi lệnh Test Callback tới VietQR Sandbox. Vui lòng đợi vài giây rồi tải lại."
      )
      setTimeout(() => {
        queryClient.invalidateQueries({
          queryKey: ["admin-vietqr-transactions"],
        })
      }, 2000)
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Không thể giả lập callback."
      )
    },
    onSettled: () => {
      setTestingCallbackTxId(null)
    },
  })

  const origin = typeof window !== "undefined" ? window.location.origin : ""
  const tokenGenerateUrl = `${origin}${configQuery.data?.callback_endpoints.token_generate ?? "/vietqr/api/token_generate"}`
  const transactionSyncUrl = `${origin}${configQuery.data?.callback_endpoints.transaction_sync ?? "/vietqr/bank/api/transaction-sync"}`

  const handleCopy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value)
      toast.success(`Đã sao chép ${label}`)
    } catch {
      toast.error("Không thể sao chép tự động.")
    }
  }

  const transactions = txQuery.data?.transactions ?? []
  const totalTx = txQuery.data?.count ?? 0
  const webhookLogs = webhookLogsQuery.data?.webhook_logs ?? []
  const totalWebhookLogs = webhookLogsQuery.data?.count ?? 0

  return (
    <div className="flex flex-col gap-y-4">
      <Container className="p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <Heading level="h1">Thanh toán VietQR</Heading>
            <Text size="small" className="text-ui-fg-subtle mt-1">
              Quản lý tài khoản thụ hưởng VietQR, thông số kết nối Callback 2 chiều
              và đối soát giao dịch chuyển khoản.
            </Text>
          </div>
          {configQuery.data?.config && (
            <Badge
              color={
                configQuery.data.config.environment === "production"
                  ? "green"
                  : configQuery.data.config.environment === "custom"
                    ? "blue"
                    : "orange"
              }
            >
              Môi trường:{" "}
              {configQuery.data.config.environment === "production"
                ? "Production"
                : configQuery.data.config.environment === "custom"
                  ? "Custom"
                  : "Sandbox"}
            </Badge>
          )}
        </div>
      </Container>

      <Tabs
        value={defaultTab}
        onValueChange={(value) => setSearchParams({ tab: value })}
      >
        <Tabs.List>
          {canReadPayments && (
            <Tabs.Trigger value="transactions">
              Giao dịch & Đối soát
            </Tabs.Trigger>
          )}
          {canReadPayments && (
            <Tabs.Trigger value="webhook-logs">Nhật ký Webhook</Tabs.Trigger>
          )}
          {canReadSettings && (
            <Tabs.Trigger value="config">Cấu hình kết nối</Tabs.Trigger>
          )}
        </Tabs.List>

        {canReadSettings && (
          <Tabs.Content value="config" className="mt-4 space-y-4">
            <Container className="p-6 space-y-4">
              <Heading level="h2">1. Endpoint khai báo trên cổng VietQR</Heading>
              <Text size="small" className="text-ui-fg-subtle">
                Khai báo 2 đường dẫn dưới đây cùng Basic Auth (Callback Username /
                Password) lên{" "}
                <Code>https://vietqr.vn/merchant/request</Code>.
              </Text>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="border rounded-lg p-3 space-y-1.5">
                  <Label className="text-xs text-ui-fg-subtle">
                    API Get Token (POST)
                  </Label>
                  <div className="flex items-center justify-between gap-2">
                    <Code className="truncate">{tokenGenerateUrl}</Code>
                    <Button
                      type="button"
                      size="small"
                      variant="secondary"
                      onClick={() =>
                        handleCopy(tokenGenerateUrl, "URL Get Token")
                      }
                    >
                      <LinkIcon />
                      Copy
                    </Button>
                  </div>
                </div>
                <div className="border rounded-lg p-3 space-y-1.5">
                  <Label className="text-xs text-ui-fg-subtle">
                    API Transaction Sync (POST)
                  </Label>
                  <div className="flex items-center justify-between gap-2">
                    <Code className="truncate">{transactionSyncUrl}</Code>
                    <Button
                      type="button"
                      size="small"
                      variant="secondary"
                      onClick={() =>
                        handleCopy(transactionSyncUrl, "URL Transaction Sync")
                      }
                    >
                      <LinkIcon />
                      Copy
                    </Button>
                  </div>
                </div>
              </div>
            </Container>

            <Container className="p-6">
              <form
                className="space-y-6"
                onSubmit={(e) => {
                  e.preventDefault()
                  saveConfigMutation.mutate()
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Heading level="h2">2. Tài khoản ngân hàng & API VietQR</Heading>
                  <Button
                    type="button"
                    size="small"
                    variant="secondary"
                    isLoading={testConnectionMutation.isPending}
                    disabled={!canUpdateSettings}
                    onClick={() => testConnectionMutation.mutate()}
                  >
                    <CheckCircleSolid />
                    Kiểm tra kết nối (Get Token)
                  </Button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="vq-env">Môi trường</Label>
                    <Select
                      value={environment}
                      onValueChange={(v) =>
                        setEnvironment(v as VietqrEnvironment)
                      }
                      disabled={!canUpdateSettings}
                    >
                      <Select.Trigger id="vq-env">
                        <Select.Value />
                      </Select.Trigger>
                      <Select.Content>
                        <Select.Item value="sandbox">
                          Sandbox (dev.vietqr.org)
                        </Select.Item>
                        <Select.Item value="production">
                          Production (api.vietqr.org)
                        </Select.Item>
                        <Select.Item value="custom">
                          Custom (Máy chủ tự cấu hình / local mock)
                        </Select.Item>
                      </Select.Content>
                    </Select>
                  </div>

                  {environment === "custom" && (
                    <div className="space-y-1.5 md:col-span-2">
                      <Label htmlFor="vq-custom-url">
                        URL máy chủ VietQR Custom
                      </Label>
                      <Input
                        id="vq-custom-url"
                        value={customBaseUrl}
                        onChange={(e) => setCustomBaseUrl(e.target.value)}
                        placeholder="VD: http://localhost:4000 (không kèm /vqr/...)"
                        disabled={!canUpdateSettings}
                      />
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <Label htmlFor="vq-bank">Ngân hàng thụ hưởng</Label>
                    <Select
                      value={bankCode}
                      onValueChange={setBankCode}
                      disabled={!canUpdateSettings}
                    >
                      <Select.Trigger id="vq-bank">
                        <Select.Value />
                      </Select.Trigger>
                      <Select.Content>
                        {(configQuery.data?.banks ?? []).map((bank) => (
                          <Select.Item key={bank.code} value={bank.code}>
                            {bank.code} —{" "}
                            {bank.shortName && bank.shortName !== bank.name
                              ? `${bank.shortName} (${bank.name})`
                              : bank.name}
                            {bank.recommendedForVa ? " (Hỗ trợ VA)" : ""}
                          </Select.Item>
                        ))}
                      </Select.Content>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="vq-account">Số tài khoản nhận tiền</Label>
                    <Input
                      id="vq-account"
                      value={bankAccount}
                      onChange={(e) => setBankAccount(e.target.value)}
                      placeholder="VD: 0852240768"
                      disabled={!canUpdateSettings}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="vq-holder">
                      Tên chủ tài khoản (Không dấu)
                    </Label>
                    <Input
                      id="vq-holder"
                      value={userBankName}
                      onChange={(e) => setUserBankName(e.target.value)}
                      placeholder="VD: CONG TY SAM NU HOANG"
                      disabled={!canUpdateSettings}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="vq-prefix">
                      Tiền tố nội dung CK (tối đa 6 ký tự)
                    </Label>
                    <Input
                      id="vq-prefix"
                      value={contentPrefix}
                      onChange={(e) => setContentPrefix(e.target.value)}
                      maxLength={8}
                      placeholder="DH"
                      disabled={!canUpdateSettings}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="vq-expire">
                      Thời hạn mã QR (phút, 5–1440)
                    </Label>
                    <Input
                      id="vq-expire"
                      type="number"
                      min={5}
                      max={1440}
                      value={qrExpireMinutes}
                      onChange={(e) => setQrExpireMinutes(e.target.value)}
                      disabled={!canUpdateSettings}
                    />
                  </div>
                </div>

                <div className="border-t pt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="vq-user">
                      VietQR Username (do VietQR cấp)
                    </Label>
                    <Input
                      id="vq-user"
                      value={vietqrUsername}
                      onChange={(e) => setVietqrUsername(e.target.value)}
                      disabled={!canUpdateSettings}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="vq-pass">
                      VietQR Password{" "}
                      {configQuery.data?.config.vietqr_password_masked && (
                        <span className="text-ui-fg-subtle">
                          (hiện tại:{" "}
                          {configQuery.data.config.vietqr_password_masked})
                        </span>
                      )}
                    </Label>
                    <Input
                      id="vq-pass"
                      type="password"
                      value={vietqrPassword}
                      onChange={(e) => setVietqrPassword(e.target.value)}
                      placeholder="Để trống nếu giữ nguyên mật khẩu hiện tại"
                      disabled={!canUpdateSettings}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="vq-cb-user">
                      Callback Username (cấp cho VietQR gọi vào)
                    </Label>
                    <Input
                      id="vq-cb-user"
                      value={callbackUsername}
                      onChange={(e) => setCallbackUsername(e.target.value)}
                      disabled={!canUpdateSettings}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="vq-cb-pass">
                      Callback Password{" "}
                      {configQuery.data?.config.callback_password_masked && (
                        <span className="text-ui-fg-subtle">
                          (hiện tại:{" "}
                          {configQuery.data.config.callback_password_masked})
                        </span>
                      )}
                    </Label>
                    <Input
                      id="vq-cb-pass"
                      type="password"
                      value={callbackPassword}
                      onChange={(e) => setCallbackPassword(e.target.value)}
                      placeholder="Để trống nếu giữ nguyên mật khẩu hiện tại"
                      disabled={!canUpdateSettings}
                    />
                  </div>
                </div>

                <div className="border-t pt-4 grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="vq-terminal">Terminal Code (tùy chọn)</Label>
                    <Input
                      id="vq-terminal"
                      value={terminalCode}
                      onChange={(e) => setTerminalCode(e.target.value)}
                      disabled={!canUpdateSettings}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="vq-sub-terminal">
                      Sub-Terminal Code (tùy chọn)
                    </Label>
                    <Input
                      id="vq-sub-terminal"
                      value={subTerminalCode}
                      onChange={(e) => setSubTerminalCode(e.target.value)}
                      disabled={!canUpdateSettings}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="vq-service">Service Code (tùy chọn)</Label>
                    <Input
                      id="vq-service"
                      value={serviceCode}
                      onChange={(e) => setServiceCode(e.target.value)}
                      disabled={!canUpdateSettings}
                    />
                  </div>
                </div>

                <div className="border-t pt-4 space-y-3">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <Label htmlFor="vq-auto-refund">
                        Bật hoàn tiền tự động qua VietQR Refund API
                      </Label>
                      <Text size="small" className="text-ui-fg-subtle">
                        Mặc định tắt ở V1 (hoàn tiền thủ công). Chỉ bật khi đã
                        được VietQR mở quyền Refund và cấp Secret Key.
                      </Text>
                    </div>
                    <Switch
                      id="vq-auto-refund"
                      checked={enableAutoRefund}
                      onCheckedChange={setEnableAutoRefund}
                      disabled={!canUpdateSettings}
                    />
                  </div>

                  {enableAutoRefund && (
                    <div className="space-y-1.5 max-w-md">
                      <Label htmlFor="vq-refund-secret">
                        Refund Secret Key{" "}
                        {configQuery.data?.config.refund_secret_key_masked && (
                          <span className="text-ui-fg-subtle">
                            (hiện tại:{" "}
                            {configQuery.data.config.refund_secret_key_masked})
                          </span>
                        )}
                      </Label>
                      <Input
                        id="vq-refund-secret"
                        type="password"
                        value={refundSecretKey}
                        onChange={(e) => setRefundSecretKey(e.target.value)}
                        placeholder="Nhập Secret Key mới (để trống nếu giữ nguyên)"
                        disabled={!canUpdateSettings}
                      />
                    </div>
                  )}
                </div>

                {canUpdateSettings && (
                  <div className="flex justify-end">
                    <Button
                      type="submit"
                      isLoading={saveConfigMutation.isPending}
                    >
                      Lưu cấu hình VietQR
                    </Button>
                  </div>
                )}
              </form>
            </Container>
          </Tabs.Content>
        )}

        {canReadPayments && (
          <Tabs.Content value="transactions" className="mt-4 space-y-4">
            <Container className="p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <form
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault()
                    setTxOffset(0)
                    setTxSearch(txSearchInput.trim())
                  }}
                >
                  <Input
                    value={txSearchInput}
                    onChange={(e) => setTxSearchInput(e.target.value)}
                    placeholder="Tìm mã đơn, mã VietQR, ref..."
                    className="w-64"
                  />
                  <Button type="submit" size="small" variant="secondary">
                    Tìm kiếm
                  </Button>
                </form>

                <div className="flex items-center gap-2">
                  <Select
                    value={txStatusFilter}
                    onValueChange={(value) => {
                      setTxOffset(0)
                      setTxStatusFilter(value)
                    }}
                  >
                    <Select.Trigger className="w-48">
                      <Select.Value />
                    </Select.Trigger>
                    <Select.Content>
                      <Select.Item value={ALL_STATUS}>
                        Tất cả trạng thái
                      </Select.Item>
                      {(
                        Object.keys(STATUS_LABELS) as VietqrTransactionStatus[]
                      ).map((status) => (
                        <Select.Item key={status} value={status}>
                          {STATUS_LABELS[status]}
                        </Select.Item>
                      ))}
                    </Select.Content>
                  </Select>

                  <Button
                    type="button"
                    size="small"
                    variant="secondary"
                    onClick={() => txQuery.refetch()}
                  >
                    <ArrowPath />
                    Làm mới
                  </Button>
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-ui-border-base">
                <Table className={ADMIN_TABLE_CLASS}>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>Đơn hàng</Table.HeaderCell>
                    <Table.HeaderCell>Mã VietQR / Nội dung</Table.HeaderCell>
                    <Table.HeaderCell>Số tiền</Table.HeaderCell>
                    <Table.HeaderCell>Mã tham chiếu NH</Table.HeaderCell>
                    <Table.HeaderCell>Trạng thái</Table.HeaderCell>
                    <Table.HeaderCell>Thời gian</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">
                      Thao tác
                    </Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {transactions.length === 0 ? (
                    <Table.Row>
                      <td colSpan={7} className="px-6 py-8 text-center">
                        <Text className="text-ui-fg-subtle">
                          Chưa có giao dịch VietQR nào.
                        </Text>
                      </td>
                    </Table.Row>
                  ) : (
                    transactions.map((tx: AdminVietqrTransaction) => (
                      <Table.Row key={tx.id}>
                        <Table.Cell>
                          <div className="font-medium">
                            {tx.order_display_id
                              ? `#${tx.order_display_id}`
                              : tx.order_id}
                          </div>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {tx.order_id}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          <Code>{tx.vietqr_order_id}</Code>
                          <Text size="xsmall" className="text-ui-fg-subtle mt-0.5">
                            {tx.content || "—"}
                          </Text>
                          {tx.metadata?.mode === "quicklink" && (
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              QuickLink (không qua API)
                            </Text>
                          )}
                        </Table.Cell>
                        <Table.Cell>
                          <div>{formatVnd(tx.expected_amount)}</div>
                          {tx.paid_amount !== null && (
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              Đã nhận: {formatVnd(tx.paid_amount)}
                            </Text>
                          )}
                        </Table.Cell>
                        <Table.Cell>
                          {tx.reference_number ? (
                            <Code>{tx.reference_number}</Code>
                          ) : (
                            "—"
                          )}
                        </Table.Cell>
                        <Table.Cell>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge color={STATUS_COLORS[tx.status] ?? "grey"}>
                              {STATUS_LABELS[tx.status] ?? tx.status}
                            </Badge>
                            {Boolean(tx.metadata?.manual_confirmed) && (
                              <Badge color="blue" size="2xsmall">
                                Thủ công
                              </Badge>
                            )}
                          </div>
                          {tx.status === "failed" && tx.last_error && (
                            <Text
                              size="xsmall"
                              className="text-ui-fg-error mt-1 max-w-xs truncate"
                              title={tx.last_error}
                            >
                              {tx.last_error}
                            </Text>
                          )}
                        </Table.Cell>
                        <Table.Cell>
                          <Text size="xsmall">
                            Tạo: {formatRbacDateTimeVi(tx.created_at)}
                          </Text>
                          {tx.paid_at && (
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              Thanh toán: {formatRbacDateTimeVi(tx.paid_at)}
                            </Text>
                          )}
                        </Table.Cell>
                        <Table.Cell className="text-right">
                          <div className="flex items-center justify-end gap-2">
                            <Button
                              type="button"
                              size="small"
                              variant="secondary"
                              onClick={() => {
                                setWhSearchInput(tx.vietqr_order_id)
                                setWhSearch(tx.vietqr_order_id)
                                setWhStatusFilter(ALL_STATUS)
                                setWhOffset(0)
                                setSearchParams({ tab: "webhook-logs" })
                              }}
                            >
                              Log webhook
                            </Button>
                            {canUpdatePayments && tx.status === "failed" && (
                              <Button
                                type="button"
                                size="small"
                                variant="secondary"
                                isLoading={
                                  generateOrderMutation.isPending &&
                                  generatingOrderId === tx.order_id
                                }
                                onClick={() =>
                                  generateOrderMutation.mutate(tx.order_id)
                                }
                              >
                                Tạo lại QR
                              </Button>
                            )}
                            {canUpdatePayments &&
                              tx.status !== "paid" &&
                              tx.status !== "failed" && (
                              <Button
                                type="button"
                                size="small"
                                variant="secondary"
                                isLoading={
                                  checkTxMutation.isPending &&
                                  checkingTxId === tx.id
                                }
                                onClick={() => checkTxMutation.mutate(tx.id)}
                              >
                                Tra soát
                              </Button>
                            )}
                            {canUpdatePayments &&
                              MANUAL_CONFIRM_ALLOWED_STATUSES.includes(
                                tx.status
                              ) && (
                                <Button
                                  type="button"
                                  size="small"
                                  variant="primary"
                                  onClick={() => setManualConfirmTx(tx)}
                                >
                                  Xác nhận thủ công
                                </Button>
                              )}
                            {canUpdateSettings &&
                              (configQuery.data?.config.environment ===
                                "sandbox" ||
                                configQuery.data?.config.environment ===
                                  "custom") &&
                              tx.status === "pending" && (
                                <Button
                                  type="button"
                                  size="small"
                                  variant="secondary"
                                  isLoading={
                                    testCallbackMutation.isPending &&
                                    testingCallbackTxId === tx.id
                                  }
                                  onClick={() =>
                                    testCallbackMutation.mutate(tx.id)
                                  }
                                >
                                  Test Callback
                                </Button>
                              )}
                          </div>
                        </Table.Cell>
                      </Table.Row>
                    ))
                  )}
                </Table.Body>
              </Table>
              </div>

              {totalTx > TX_PAGE_SIZE && (
                <div className="flex items-center justify-between pt-2">
                  <Text size="small" className="text-ui-fg-subtle">
                    Hiển thị {txOffset + 1}–
                    {Math.min(txOffset + TX_PAGE_SIZE, totalTx)} / {totalTx}
                  </Text>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="small"
                      variant="secondary"
                      disabled={txOffset === 0}
                      onClick={() =>
                        setTxOffset(Math.max(0, txOffset - TX_PAGE_SIZE))
                      }
                    >
                      Trang trước
                    </Button>
                    <Button
                      type="button"
                      size="small"
                      variant="secondary"
                      disabled={txOffset + TX_PAGE_SIZE >= totalTx}
                      onClick={() => setTxOffset(txOffset + TX_PAGE_SIZE)}
                    >
                      Trang sau
                    </Button>
                  </div>
                </div>
              )}
            </Container>
          </Tabs.Content>
        )}

        {canReadPayments && (
          <Tabs.Content value="webhook-logs" className="mt-4 space-y-4">
            <Container className="p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <form
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault()
                    setWhOffset(0)
                    setWhSearch(whSearchInput.trim())
                  }}
                >
                  <Input
                    value={whSearchInput}
                    onChange={(e) => setWhSearchInput(e.target.value)}
                    placeholder="Tìm ref, orderId, IP, nội dung..."
                    className="w-64"
                  />
                  <Button type="submit" size="small" variant="secondary">
                    Tìm kiếm
                  </Button>
                </form>

                <div className="flex items-center gap-2">
                  <Select
                    value={whStatusFilter}
                    onValueChange={(value) => {
                      setWhOffset(0)
                      setWhStatusFilter(value)
                    }}
                  >
                    <Select.Trigger className="w-48">
                      <Select.Value />
                    </Select.Trigger>
                    <Select.Content>
                      <Select.Item value={ALL_STATUS}>
                        Tất cả kết quả
                      </Select.Item>
                      {Object.keys(WEBHOOK_STATUS_LABELS).map((status) => (
                        <Select.Item key={status} value={status}>
                          {WEBHOOK_STATUS_LABELS[status]}
                        </Select.Item>
                      ))}
                    </Select.Content>
                  </Select>

                  <Button
                    type="button"
                    size="small"
                    variant="secondary"
                    onClick={() => webhookLogsQuery.refetch()}
                  >
                    <ArrowPath />
                    Làm mới
                  </Button>
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-ui-border-base">
                <Table className={ADMIN_TABLE_CLASS}>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>Thời gian</Table.HeaderCell>
                    <Table.HeaderCell>Endpoint / IP</Table.HeaderCell>
                    <Table.HeaderCell>Kết quả</Table.HeaderCell>
                    <Table.HeaderCell>Mã tham chiếu / Đơn</Table.HeaderCell>
                    <Table.HeaderCell>Số tiền</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">
                      Chi tiết
                    </Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {webhookLogs.length === 0 ? (
                    <Table.Row>
                      <td colSpan={6} className="px-6 py-8 text-center">
                        <Text className="text-ui-fg-subtle">
                          Chưa ghi nhận request webhook VietQR nào.
                        </Text>
                      </td>
                    </Table.Row>
                  ) : (
                    webhookLogs.map((log: AdminVietqrWebhookLog) => {
                      const isExpanded = expandedWebhookId === log.id
                      return (
                        <Table.Row key={log.id}>
                          <Table.Cell>
                            <Text size="xsmall">
                              {formatRbacDateTimeVi(log.created_at)}
                            </Text>
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              {log.id}
                            </Text>
                          </Table.Cell>
                          <Table.Cell>
                            <Code>{log.endpoint}</Code>
                            <Text size="xsmall" className="text-ui-fg-subtle mt-0.5">
                              IP: {log.source_ip ?? "—"}
                            </Text>
                          </Table.Cell>
                          <Table.Cell>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge
                                color={
                                  WEBHOOK_STATUS_COLORS[log.processing_status] ??
                                  "grey"
                                }
                              >
                                {WEBHOOK_STATUS_LABELS[log.processing_status] ??
                                  log.processing_status}
                              </Badge>
                              {log.http_status_code !== null && (
                                <Code>HTTP {log.http_status_code}</Code>
                              )}
                            </div>
                            {log.error_message && (
                              <Text
                                size="xsmall"
                                className="text-ui-fg-error mt-1 max-w-xs truncate"
                              >
                                {log.error_message}
                              </Text>
                            )}
                          </Table.Cell>
                          <Table.Cell>
                            {log.reference_number ? (
                              <Code>{log.reference_number}</Code>
                            ) : (
                              <span>—</span>
                            )}
                            <Text size="xsmall" className="text-ui-fg-subtle mt-0.5">
                              {log.vietqr_order_id || log.order_id || log.content || ""}
                            </Text>
                            {(log.vietqr_order_id || log.order_id) && (
                              <button
                                type="button"
                                className="mt-1 text-xs font-medium text-ui-fg-interactive hover:underline"
                                onClick={() => {
                                  const target =
                                    log.vietqr_order_id || log.order_id || ""
                                  setTxSearchInput(target)
                                  setTxSearch(target)
                                  setTxStatusFilter(ALL_STATUS)
                                  setTxOffset(0)
                                  setSearchParams({ tab: "transactions" })
                                }}
                              >
                                Xem giao dịch ({log.vietqr_order_id || log.order_id})
                              </button>
                            )}
                          </Table.Cell>
                          <Table.Cell>
                            {log.amount !== null ? formatVnd(log.amount) : "—"}
                          </Table.Cell>
                          <Table.Cell className="text-right">
                            <Button
                              type="button"
                              size="small"
                              variant="secondary"
                              onClick={() =>
                                setExpandedWebhookId(isExpanded ? null : log.id)
                              }
                            >
                              {isExpanded ? "Ẩn JSON" : "Xem JSON"}
                            </Button>
                            {isExpanded && (
                              <pre className="mt-2 p-3 rounded-lg bg-ui-bg-subtle text-left text-[11px] overflow-x-auto max-w-md whitespace-pre-wrap">
                                {JSON.stringify(
                                  {
                                    auth_status: log.auth_status,
                                    error_message: log.error_message,
                                    headers: log.headers,
                                    payload: log.payload,
                                    response_body: log.response_body,
                                  },
                                  null,
                                  2
                                )}
                              </pre>
                            )}
                          </Table.Cell>
                        </Table.Row>
                      )
                    })
                  )}
                </Table.Body>
              </Table>
              </div>

              {totalWebhookLogs > TX_PAGE_SIZE && (
                <div className="flex items-center justify-between pt-2">
                  <Text size="small" className="text-ui-fg-subtle">
                    Hiển thị {whOffset + 1}–
                    {Math.min(whOffset + TX_PAGE_SIZE, totalWebhookLogs)} /{" "}
                    {totalWebhookLogs}
                  </Text>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="small"
                      variant="secondary"
                      disabled={whOffset === 0}
                      onClick={() =>
                        setWhOffset(Math.max(0, whOffset - TX_PAGE_SIZE))
                      }
                    >
                      Trang trước
                    </Button>
                    <Button
                      type="button"
                      size="small"
                      variant="secondary"
                      disabled={whOffset + TX_PAGE_SIZE >= totalWebhookLogs}
                      onClick={() => setWhOffset(whOffset + TX_PAGE_SIZE)}
                    >
                      Trang sau
                    </Button>
                  </div>
                </div>
              )}
            </Container>
          </Tabs.Content>
        )}
      </Tabs>

      <ManualConfirmVietqrDrawer
        transaction={manualConfirmTx}
        currencyCode={storeCurrency}
        onClose={() => setManualConfirmTx(null)}
      />
    </div>
  )
}

export const config = defineRouteConfig({
  label: "Thanh toán VietQR",
})

export default VietqrSettingsPage
