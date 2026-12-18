import { useQuery } from "@tanstack/react-query"
import { sdk } from "./sdk"

let defaultStoreCurrencyCode = "VND"

/**
 * Resolves the active Admin UI locale for Intl formatting (`"vi-VN"` when
 * Vietnamese is active, otherwise browser default).
 */
export function resolveAdminLocale(): string | undefined {
  if (typeof window === "undefined") {
    return "vi-VN"
  }
  const lng = (
    window.localStorage?.getItem("lng") ||
    document.documentElement?.lang ||
    "vi"
  )
    .trim()
    .toLowerCase()
  return lng.startsWith("vi") ? "vi-VN" : undefined
}

/**
 * Fetches the store's configured default currency from `/admin/stores`
 * (gracefully falling back to the cached/default currency on error or 403).
 */
export async function fetchStoreDefaultCurrency(): Promise<string> {
  try {
    const res = await sdk.client.fetch<{
      stores?: Array<{
        supported_currencies?: Array<{
          currency_code?: string
          is_default?: boolean
        }>
      }>
    }>("/admin/stores", { method: "GET" })
    const supported = res.stores?.[0]?.supported_currencies ?? []
    const preferred =
      supported.find((c) => c.is_default)?.currency_code ??
      supported[0]?.currency_code
    if (preferred && preferred.trim()) {
      defaultStoreCurrencyCode = preferred.trim().toUpperCase()
    }
  } catch {
    // Non-fatal for restricted roles: retain cached store/fallback currency
  }
  return defaultStoreCurrencyCode
}

/**
 * React Query hook that loads and returns the store's default configured currency code.
 */
export function useStoreDefaultCurrency(): string {
  const query = useQuery({
    queryKey: ["admin-store-default-currency"],
    queryFn: fetchStoreDefaultCurrency,
    staleTime: 5 * 60 * 1000,
    retry: false,
  })
  return query.data ?? defaultStoreCurrencyCode
}

/**
 * Formats a numeric amount using the specified currency code (or the store's
 * configured default currency) and the active Admin locale.
 */
export function formatCurrencyAmount(
  amount: number | string | null | undefined,
  currencyCode?: string | null
): string {
  if (amount === null || amount === undefined || amount === "") {
    return "—"
  }
  const num = Number(amount)
  if (!Number.isFinite(num)) {
    return "—"
  }
  const code = (
    currencyCode?.trim() ||
    defaultStoreCurrencyCode ||
    "VND"
  ).toUpperCase()
  return new Intl.NumberFormat(resolveAdminLocale(), {
    style: "currency",
    currency: code,
    currencyDisplay: "narrowSymbol",
  }).format(num)
}

/**
 * Formats an amount using the provided currency code or configured store currency.
 */
export function formatVndVi(
  amount: number | string | null | undefined,
  currencyCode?: string | null
): string {
  return formatCurrencyAmount(amount, currencyCode)
}

/**
 * Formats an ISO date/Date deterministically as `HH:mm dd/MM/yyyy`
 * (or `HH:mm:ss dd/MM/yyyy` when `includeSeconds` is true).
 */
export function formatDateTimeVi(
  isoDate?: string | Date | null,
  options?: { includeSeconds?: boolean }
): string {
  if (!isoDate) {
    return "—"
  }
  const date = isoDate instanceof Date ? isoDate : new Date(isoDate)
  if (Number.isNaN(date.getTime())) {
    return String(isoDate)
  }

  const pad = (n: number) => String(n).padStart(2, "0")
  const hours = pad(date.getHours())
  const minutes = pad(date.getMinutes())
  const seconds = pad(date.getSeconds())
  const day = pad(date.getDate())
  const month = pad(date.getMonth() + 1)
  const year = date.getFullYear()

  const timePart = options?.includeSeconds
    ? `${hours}:${minutes}:${seconds}`
    : `${hours}:${minutes}`
  return `${timePart} ${day}/${month}/${year}`
}
