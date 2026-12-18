import { defineWidgetConfig } from "@medusajs/admin-sdk"
import type { AdminOrder, DetailWidgetProps } from "@medusajs/framework/types"
import { ArrowPath } from "@medusajs/icons"
import {
  Badge,
  Button,
  Code,
  Container,
  Heading,
  Text,
  toast,
} from "@medusajs/ui"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import {
  MANUAL_CONFIRM_ALLOWED_STATUSES,
  ManualConfirmVietqrDrawer,
} from "../components/vietqr/manual-confirm-drawer"
import { useStoreDefaultCurrency } from "../lib/format-vi"
import {
  fetchMyRbac,
  formatRbacDateTimeVi,
  hasClientPermission,
} from "../lib/permissions"
import {
  checkAdminVietqrTransaction,
  formatVnd,
  generateAdminOrderVietqr,
  listAdminVietqrTransactions,
  type VietqrTransactionStatus,
} from "../lib/vietqr-api"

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

const OrderVietqrWidget = ({ data }: DetailWidgetProps<AdminOrder>) => {
  const queryClient = useQueryClient()
  const storeCurrency = useStoreDefaultCurrency()
  const currencyCode = data.currency_code || storeCurrency
  const [manualConfirmOpen, setManualConfirmOpen] = useState(false)

  const meQuery = useQuery({
    queryKey: ["admin-rbac-me"],
    queryFn: fetchMyRbac,
  })

  const myPermissions = meQuery.data?.permissions ?? []
  const canReadPayments = Boolean(
    meQuery.data?.is_super_admin ||
      hasClientPermission(myPermissions, "order_payments", "read")
  )
  const canUpdatePayments = Boolean(
    meQuery.data?.is_super_admin ||
      hasClientPermission(myPermissions, "order_payments", "update")
  )

  const txQuery = useQuery({
    queryKey: ["admin-vietqr-order-tx", data.id],
    queryFn: () =>
      listAdminVietqrTransactions({
        order_id: data.id,
        limit: 5,
      }),
    enabled: Boolean(meQuery.data && canReadPayments && data.id),
  })

  const checkMutation = useMutation({
    mutationFn: (id: string) => checkAdminVietqrTransaction(id),
    onSuccess: (res) => {
      if (res.captured) {
        toast.success("Giao dịch VietQR đã được xác nhận thanh toán.")
        queryClient.invalidateQueries({ queryKey: ["orders"] })
        queryClient.invalidateQueries({
          queryKey: ["admin-affiliate-order-attr", data.id],
        })
        queryClient.invalidateQueries({
          queryKey: ["admin-affiliate-commissions"],
        })
        queryClient.invalidateQueries({ queryKey: ["admin-affiliate-wallets"] })
        window.setTimeout(() => {
          queryClient.invalidateQueries({
            queryKey: ["admin-affiliate-order-attr", data.id],
          })
          queryClient.invalidateQueries({
            queryKey: ["admin-affiliate-commissions"],
          })
          queryClient.invalidateQueries({ queryKey: ["admin-affiliate-wallets"] })
        }, 800)
      } else {
        toast.info(
          `Trạng thái hiện tại: ${STATUS_LABELS[res.status] ?? res.status}`
        )
      }
      queryClient.invalidateQueries({
        queryKey: ["admin-vietqr-order-tx", data.id],
      })
      queryClient.invalidateQueries({
        queryKey: ["admin-vietqr-transactions"],
      })
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Tra soát thất bại.")
    },
  })

  const generateMutation = useMutation({
    mutationFn: () => generateAdminOrderVietqr(data.id),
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
        toast.success("Đã tạo mã giao dịch VietQR cho đơn hàng.")
      }
      queryClient.invalidateQueries({
        queryKey: ["admin-vietqr-order-tx", data.id],
      })
      queryClient.invalidateQueries({
        queryKey: ["admin-vietqr-transactions"],
      })
    },
    onError: (err) => {
      toast.error(
        err instanceof Error
          ? err.message
          : "Không thể tạo giao dịch VietQR cho đơn hàng."
      )
      queryClient.invalidateQueries({
        queryKey: ["admin-vietqr-order-tx", data.id],
      })
      queryClient.invalidateQueries({
        queryKey: ["admin-vietqr-transactions"],
      })
    },
  })

  if (!canReadPayments || txQuery.isError || !txQuery.data) {
    return null
  }

  const transactions = txQuery.data.transactions ?? []
  const orderUsesVietqr = Boolean(txQuery.data.order_uses_vietqr)
  const orderStatus = txQuery.data.order_status ?? data.status
  const isOrderCanceled = orderStatus === "canceled"

  if (transactions.length === 0) {
    if (!orderUsesVietqr) {
      return null
    }

    return (
      <Container className="divide-y p-0">
        <div className="flex items-center justify-between px-6 py-4">
          <Heading level="h2">Thanh toán VietQR</Heading>
          <Badge color={isOrderCanceled ? "grey" : "red"}>
            {isOrderCanceled ? "Đã hủy" : "Chưa tạo giao dịch"}
          </Badge>
        </div>

        <div className="px-6 py-4 space-y-2 text-sm">
          <Text size="small" className="text-ui-fg-error">
            Đơn hàng sử dụng phương thức VietQR nhưng chưa có giao dịch VietQR
            được khởi tạo. Khách hàng sẽ chưa thấy mã QR hoặc thông tin chuyển
            khoản.
          </Text>
        </div>

        {canUpdatePayments && !isOrderCanceled && (
          <div className="px-6 py-3 flex justify-end">
            <Button
              type="button"
              size="small"
              variant="secondary"
              isLoading={generateMutation.isPending}
              onClick={() => generateMutation.mutate()}
            >
              <ArrowPath />
              Tạo mã VietQR ngay
            </Button>
          </div>
        )}
      </Container>
    )
  }

  const latest = transactions[0]
  const isFailed = latest.status === "failed"
  const isQuickLink = latest.metadata?.mode === "quicklink"
  const attemptCount =
    typeof latest.metadata?.attempt_count === "number"
      ? latest.metadata.attempt_count
      : null
  const failedAt =
    typeof latest.metadata?.failed_at === "string"
      ? latest.metadata.failed_at
      : null
  const canCheck =
    canUpdatePayments &&
    (latest.status === "pending" ||
      latest.status === "expired" ||
      latest.status === "amount_mismatch")
  const canManualConfirm =
    canUpdatePayments &&
    !isOrderCanceled &&
    MANUAL_CONFIRM_ALLOWED_STATUSES.includes(latest.status)
  const isManualConfirmed = Boolean(latest.metadata?.manual_confirmed)
  const manualConfirmBy =
    typeof latest.metadata?.manual_confirmed_by_email === "string" &&
    latest.metadata.manual_confirmed_by_email
      ? latest.metadata.manual_confirmed_by_email
      : typeof latest.metadata?.manual_confirmed_by === "string"
        ? latest.metadata.manual_confirmed_by
        : null
  const manualConfirmReason =
    typeof latest.metadata?.manual_confirm_reason === "string"
      ? latest.metadata.manual_confirm_reason
      : null
  const manualConfirmedAt =
    typeof latest.metadata?.manual_confirmed_at === "string"
      ? latest.metadata.manual_confirmed_at
      : null

  return (
    <Container className="divide-y p-0">
      <div className="flex items-center justify-between px-6 py-4">
        <Heading level="h2">Thanh toán VietQR</Heading>
        <div className="flex items-center gap-1.5">
          {isManualConfirmed && (
            <Badge color="blue">Xác nhận thủ công</Badge>
          )}
          <Badge color={STATUS_COLORS[latest.status] ?? "grey"}>
            {STATUS_LABELS[latest.status] ?? latest.status}
          </Badge>
        </div>
      </div>

      {isFailed && (
        <div className="bg-ui-bg-subtle px-6 py-4 space-y-1.5">
          <Text size="small" weight="plus" className="text-ui-fg-error">
            Không thể khởi tạo giao dịch VietQR
          </Text>
          <Text size="small" className="text-ui-fg-error break-words">
            {latest.last_error ||
              "Không thể tạo mã VietQR cho đơn hàng này. Vui lòng kiểm tra cấu hình hoặc thử lại."}
          </Text>
          {(attemptCount !== null || failedAt) && (
            <Text size="xsmall" className="text-ui-fg-subtle">
              {attemptCount !== null ? `Số lần thử: ${attemptCount}` : ""}
              {attemptCount !== null && failedAt ? " · " : ""}
              {failedAt ? `Lúc ${formatRbacDateTimeVi(failedAt)}` : ""}
            </Text>
          )}
        </div>
      )}

      <div className="flex flex-col gap-y-2 px-6 py-4 text-sm">
        <div className="flex items-center justify-between gap-2">
          <Text size="small" className="text-ui-fg-subtle">
            Mã VietQR
          </Text>
          <Code>{latest.vietqr_order_id}</Code>
        </div>

        {latest.content && (
          <div className="flex items-center justify-between gap-2">
            <Text size="small" className="text-ui-fg-subtle">
              Nội dung CK
            </Text>
            <Text size="small" weight="plus">
              {latest.content}
            </Text>
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <Text size="small" className="text-ui-fg-subtle">
            Số tiền cần thu
          </Text>
          <Text size="small" weight="plus">
            {formatVnd(latest.expected_amount, currencyCode)}
          </Text>
        </div>

        {isQuickLink && (
          <div className="flex items-center justify-between gap-2">
            <Text size="small" className="text-ui-fg-subtle">
              Chế độ
            </Text>
            <Text size="small" className="text-ui-fg-subtle">
              QuickLink (không qua API)
            </Text>
          </div>
        )}

        {latest.paid_amount !== null && (
          <div className="flex items-center justify-between gap-2">
            <Text size="small" className="text-ui-fg-subtle">
              Đã nhận
            </Text>
            <Text size="small" weight="plus">
              {formatVnd(latest.paid_amount, currencyCode)}
            </Text>
          </div>
        )}

        {latest.reference_number && (
          <div className="flex items-center justify-between gap-2">
            <Text size="small" className="text-ui-fg-subtle">
              Mã tham chiếu NH
            </Text>
            <Code>{latest.reference_number}</Code>
          </div>
        )}

        {latest.paid_at && (
          <div className="flex items-center justify-between gap-2">
            <Text size="small" className="text-ui-fg-subtle">
              Thanh toán lúc
            </Text>
            <Text size="small">{formatRbacDateTimeVi(latest.paid_at)}</Text>
          </div>
        )}

        {isManualConfirmed && (
          <div className="mt-1 rounded-md border border-ui-border-base bg-ui-bg-subtle p-3 space-y-1">
            <Text size="xsmall" weight="plus">
              Đối soát thủ công
            </Text>
            {manualConfirmBy && (
              <Text size="xsmall" className="text-ui-fg-subtle">
                Người xác nhận: {manualConfirmBy}
              </Text>
            )}
            {manualConfirmedAt && (
              <Text size="xsmall" className="text-ui-fg-subtle">
                Thời điểm xác nhận: {formatRbacDateTimeVi(manualConfirmedAt)}
              </Text>
            )}
            {manualConfirmReason && (
              <Text size="xsmall" className="text-ui-fg-subtle break-words">
                Lý do: {manualConfirmReason}
              </Text>
            )}
          </div>
        )}
      </div>

      {(isFailed && canUpdatePayments && !isOrderCanceled) ||
      canCheck ||
      canManualConfirm ? (
        <div className="px-6 py-3 flex flex-wrap justify-end gap-2">
          {isFailed && canUpdatePayments && !isOrderCanceled && (
            <Button
              type="button"
              size="small"
              variant="secondary"
              isLoading={generateMutation.isPending}
              onClick={() => generateMutation.mutate()}
            >
              <ArrowPath />
              Tạo lại mã VietQR
            </Button>
          )}

          {canCheck && (
            <Button
              type="button"
              size="small"
              variant="secondary"
              isLoading={checkMutation.isPending}
              onClick={() => checkMutation.mutate(latest.id)}
            >
              <ArrowPath />
              Tra soát ngay
            </Button>
          )}

          {canManualConfirm && (
            <Button
              type="button"
              size="small"
              variant="primary"
              onClick={() => setManualConfirmOpen(true)}
            >
              Xác nhận thủ công
            </Button>
          )}
        </div>
      ) : null}

      <ManualConfirmVietqrDrawer
        transaction={manualConfirmOpen ? latest : null}
        currencyCode={currencyCode}
        onClose={() => setManualConfirmOpen(false)}
      />
    </Container>
  )
}

export const config = defineWidgetConfig({
  zone: "order.details.side.after",
})

export default OrderVietqrWidget
