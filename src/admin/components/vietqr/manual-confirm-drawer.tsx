import {
  Badge,
  Button,
  Code,
  Drawer,
  Input,
  Label,
  Text,
  Textarea,
  toast,
} from "@medusajs/ui"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import {
  type AdminVietqrTransaction,
  formatVnd,
  manualConfirmAdminVietqrTransaction,
  type VietqrTransactionStatus,
} from "../../lib/vietqr-api"

export const MANUAL_CONFIRM_ALLOWED_STATUSES: ReadonlyArray<VietqrTransactionStatus> =
  ["pending", "expired", "amount_mismatch", "failed"]

const STATUS_LABELS: Record<VietqrTransactionStatus, string> = {
  pending: "Chờ thanh toán",
  paid: "Đã thanh toán",
  amount_mismatch: "Lệch số tiền",
  expired: "Hết hạn",
  refunded: "Đã hoàn tiền",
  cancelled: "Đã hủy",
  failed: "Lỗi khởi tạo",
}

function toLocalDateTimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function ManualConfirmVietqrDrawer({
  transaction,
  currencyCode = "vnd",
  onClose,
  onSuccess,
}: {
  transaction: AdminVietqrTransaction | null
  currencyCode?: string | null
  onClose: () => void
  onSuccess?: () => void
}) {
  const queryClient = useQueryClient()
  const [referenceNumber, setReferenceNumber] = useState("")
  const [paidAmount, setPaidAmount] = useState("")
  const [reason, setReason] = useState("")
  const [paidAtInput, setPaidAtInput] = useState("")
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    if (!transaction) {
      setFormError(null)
      return
    }
    setReferenceNumber(transaction.reference_number ?? "")
    setPaidAmount(String(Math.round(Number(transaction.expected_amount) || 0)))
    setReason("")
    setPaidAtInput(toLocalDateTimeInputValue(new Date()))
    setFormError(null)
  }, [transaction])

  const expectedAmount = Math.round(Number(transaction?.expected_amount ?? 0))
  const parsedPaidAmount = Math.round(Number(paidAmount))

  const confirmMutation = useMutation({
    mutationFn: async () => {
      if (!transaction) {
        throw new Error("Không tìm thấy giao dịch VietQR.")
      }
      const trimmedRef = referenceNumber.trim()
      if (trimmedRef.length < 3) {
        throw new Error("Mã tham chiếu ngân hàng phải có ít nhất 3 ký tự.")
      }
      if (!Number.isFinite(parsedPaidAmount) || parsedPaidAmount < expectedAmount) {
        throw new Error(
          `Số tiền thực nhận phải lớn hơn hoặc bằng ${formatVnd(expectedAmount, currencyCode)}.`
        )
      }
      const trimmedReason = reason.trim()
      if (trimmedReason.length < 5) {
        throw new Error(
          "Vui lòng nhập lý do đối soát thủ công (tối thiểu 5 ký tự)."
        )
      }

      let paidAtIso: string | null = null
      if (paidAtInput.trim()) {
        const parsedDate = new Date(paidAtInput)
        if (Number.isNaN(parsedDate.getTime())) {
          throw new Error("Thời điểm nhận tiền không hợp lệ.")
        }
        paidAtIso = parsedDate.toISOString()
      }

      return manualConfirmAdminVietqrTransaction(transaction.id, {
        reference_number: trimmedRef,
        paid_amount: parsedPaidAmount,
        reason: trimmedReason,
        paid_at: paidAtIso,
      })
    },
    onSuccess: () => {
      toast.success(
        "Đã xác nhận thanh toán VietQR thủ công và cập nhật đơn hàng."
      )
      if (transaction?.order_id) {
        queryClient.invalidateQueries({
          queryKey: ["admin-vietqr-order-tx", transaction.order_id],
        })
        queryClient.invalidateQueries({
          queryKey: ["admin-affiliate-order-attr", transaction.order_id],
        })
      }
      queryClient.invalidateQueries({
        queryKey: ["admin-vietqr-transactions"],
      })
      queryClient.invalidateQueries({ queryKey: ["orders"] })
      queryClient.invalidateQueries({
        queryKey: ["admin-affiliate-commissions"],
      })
      queryClient.invalidateQueries({ queryKey: ["admin-affiliate-wallets"] })
      window.setTimeout(() => {
        if (transaction?.order_id) {
          queryClient.invalidateQueries({
            queryKey: ["admin-affiliate-order-attr", transaction.order_id],
          })
        }
        queryClient.invalidateQueries({
          queryKey: ["admin-affiliate-commissions"],
        })
        queryClient.invalidateQueries({ queryKey: ["admin-affiliate-wallets"] })
      }, 800)
      onSuccess?.()
      onClose()
    },
    onError: (err) => {
      const msg =
        err instanceof Error
          ? err.message
          : "Không thể xác nhận thanh toán thủ công."
      setFormError(msg)
      toast.error(msg)
      if (transaction?.order_id) {
        queryClient.invalidateQueries({
          queryKey: ["admin-vietqr-order-tx", transaction.order_id],
        })
      }
      queryClient.invalidateQueries({
        queryKey: ["admin-vietqr-transactions"],
      })
    },
  })

  const canSubmit =
    Boolean(transaction) &&
    referenceNumber.trim().length >= 3 &&
    Number.isFinite(parsedPaidAmount) &&
    parsedPaidAmount >= expectedAmount &&
    reason.trim().length >= 5 &&
    !confirmMutation.isPending

  return (
    <Drawer
      open={Boolean(transaction)}
      onOpenChange={(open) => {
        if (!open && !confirmMutation.isPending) {
          onClose()
        }
      }}
    >
      <Drawer.Content>
        <Drawer.Header>
          <Drawer.Title>Xác nhận thanh toán VietQR thủ công</Drawer.Title>
          <Drawer.Description>
            Chỉ dùng sau khi kế toán đã kiểm tra sao kê ngân hàng thực nhận tiền
            cho đơn hàng này. Thao tác sẽ đánh dấu đơn đã thanh toán, duyệt hoa
            hồng (nếu có) và ghi Audit Log.
          </Drawer.Description>
        </Drawer.Header>

        {transaction && (
          <Drawer.Body className="space-y-4 overflow-y-auto">
            <div className="rounded-lg border border-ui-border-base bg-ui-bg-subtle p-4 space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <Text size="small" className="text-ui-fg-subtle">
                  Mã VietQR
                </Text>
                <Code>{transaction.vietqr_order_id}</Code>
              </div>
              {transaction.order_display_id !== null && (
                <div className="flex items-center justify-between gap-2">
                  <Text size="small" className="text-ui-fg-subtle">
                    Đơn hàng
                  </Text>
                  <Text size="small" weight="plus">
                    #{transaction.order_display_id}
                  </Text>
                </div>
              )}
              {transaction.content && (
                <div className="flex items-center justify-between gap-2">
                  <Text size="small" className="text-ui-fg-subtle">
                    Nội dung CK dự kiến
                  </Text>
                  <Text size="small" weight="plus">
                    {transaction.content}
                  </Text>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <Text size="small" className="text-ui-fg-subtle">
                  Số tiền cần thu
                </Text>
                <Text size="small" weight="plus">
                  {formatVnd(expectedAmount, currencyCode)}
                </Text>
              </div>
              <div className="flex items-center justify-between gap-2">
                <Text size="small" className="text-ui-fg-subtle">
                  Trạng thái hiện tại
                </Text>
                <Badge color="orange" size="2xsmall">
                  {STATUS_LABELS[transaction.status] ?? transaction.status}
                </Badge>
              </div>
            </div>

            {formError && (
              <div
                role="alert"
                className="rounded-lg border border-ui-border-error bg-ui-bg-subtle px-3 py-2 text-xs text-ui-fg-error"
              >
                {formError}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="vietqr-manual-ref" size="small" weight="plus">
                Mã tham chiếu / Mã giao dịch ngân hàng *
              </Label>
              <Input
                id="vietqr-manual-ref"
                placeholder="VD: FT26348123456789"
                value={referenceNumber}
                onChange={(e) => {
                  setFormError(null)
                  setReferenceNumber(e.target.value)
                }}
              />
              <Text size="xsmall" className="text-ui-fg-subtle">
                Lấy từ sao kê ngân hàng để đối soát và chống xác nhận trùng giữa
                các đơn hàng.
              </Text>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="vietqr-manual-amount" size="small" weight="plus">
                Số tiền thực nhận (VNĐ) *
              </Label>
              <Input
                id="vietqr-manual-amount"
                type="number"
                min={expectedAmount}
                step={1}
                value={paidAmount}
                onChange={(e) => {
                  setFormError(null)
                  setPaidAmount(e.target.value)
                }}
              />
              <Text size="xsmall" className="text-ui-fg-subtle">
                Phải lớn hơn hoặc bằng số tiền cần thu (
                {formatVnd(expectedAmount, currencyCode)}).
              </Text>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="vietqr-manual-paid-at" size="small" weight="plus">
                Thời điểm nhận tiền
              </Label>
              <Input
                id="vietqr-manual-paid-at"
                type="datetime-local"
                value={paidAtInput}
                onChange={(e) => setPaidAtInput(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="vietqr-manual-reason" size="small" weight="plus">
                Lý do xác nhận thủ công *
              </Label>
              <Textarea
                id="vietqr-manual-reason"
                rows={3}
                placeholder="VD: Khách chuyển khoản sai nội dung (thiếu mã đơn), đã đối chiếu sao kê ngân hàng."
                value={reason}
                onChange={(e) => {
                  setFormError(null)
                  setReason(e.target.value)
                }}
              />
            </div>
          </Drawer.Body>
        )}

        <Drawer.Footer>
          <Button
            type="button"
            variant="secondary"
            disabled={confirmMutation.isPending}
            onClick={onClose}
          >
            Hủy
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={!canSubmit}
            isLoading={confirmMutation.isPending}
            onClick={() => confirmMutation.mutate()}
          >
            Xác nhận đã thanh toán
          </Button>
        </Drawer.Footer>
      </Drawer.Content>
    </Drawer>
  )
}
