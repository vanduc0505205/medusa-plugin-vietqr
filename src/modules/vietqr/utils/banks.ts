import {
  VIETQR_BANKS_API_URL,
  VIETQR_BANKS_CACHE_TTL_MS,
  VIETQR_LEGACY_BANK_CODE_MAP,
  VIETQR_SUPPORTED_BANKS,
  type VietqrBankOption,
} from "../constants"

type VietqrV3BankApiItem = {
  bin?: unknown
  code?: unknown
  shortName?: unknown
  name?: unknown
  transferSupported?: unknown
  logos?: {
    rectangle?: {
      svg?: unknown
      png?: unknown
    }
  }
}

type VietqrV3BanksResponse = {
  code?: unknown
  data?: VietqrV3BankApiItem[]
}

const REQUEST_TIMEOUT_MS = 6_000

let cachedBanks: VietqrBankOption[] | null = null
let cachedExpiresAtMs = 0

export function clearVietqrBanksCache(): void {
  cachedBanks = null
  cachedExpiresAtMs = 0
}

function normalizeBankSearchToken(raw: string): string {
  return raw
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
}

export function formatVietqrBankDisplayName(bank: VietqrBankOption): string {
  const shortName = bank.shortName?.trim()
  const fullName = bank.name?.trim()
  if (shortName && fullName && shortName !== fullName) {
    return `${shortName} — ${fullName}`
  }
  return shortName || fullName || bank.code
}

export function findVietqrBank(
  codeOrBinOrName: string | null | undefined,
  banks?: ReadonlyArray<VietqrBankOption>
): VietqrBankOption | undefined {
  if (!codeOrBinOrName) {
    return undefined
  }
  const trimmed = codeOrBinOrName.trim()
  if (!trimmed) {
    return undefined
  }

  const upper = trimmed.toUpperCase()
  const mappedUpper = VIETQR_LEGACY_BANK_CODE_MAP[upper] ?? upper
  const list = banks ?? cachedBanks ?? VIETQR_SUPPORTED_BANKS

  const byCodeOrBin = list.find(
    (b) => b.code.toUpperCase() === mappedUpper || b.bin === trimmed
  )
  if (byCodeOrBin) {
    return byCodeOrBin
  }

  const normalized = normalizeBankSearchToken(trimmed)
  const prefixToken = normalizeBankSearchToken(
    trimmed.split(/\s*[—–-]\s*|\(/)[0] ?? ""
  )

  return list.find((b) => {
    const shortNorm = normalizeBankSearchToken(b.shortName || "")
    const fullNorm = normalizeBankSearchToken(b.name || "")
    const displayNorm = normalizeBankSearchToken(formatVietqrBankDisplayName(b))
    return (
      shortNorm === normalized ||
      fullNorm === normalized ||
      displayNorm === normalized ||
      (prefixToken !== "" &&
        (shortNorm === prefixToken ||
          b.code.toUpperCase() === prefixToken.toUpperCase()))
    )
  })
}

export function normalizeVietqrBankCode(
  raw: string | null | undefined,
  banks?: ReadonlyArray<VietqrBankOption>
): string {
  if (!raw) {
    return ""
  }
  const trimmed = raw.trim()
  if (!trimmed) {
    return ""
  }
  const matched = findVietqrBank(trimmed, banks)
  if (matched) {
    return matched.code
  }
  const upper = trimmed.toUpperCase()
  return VIETQR_LEGACY_BANK_CODE_MAP[upper] ?? upper
}

export async function getVietqrBanks(
  forceRefresh = false
): Promise<VietqrBankOption[]> {
  const now = Date.now()
  if (!forceRefresh && cachedBanks && now < cachedExpiresAtMs) {
    return cachedBanks
  }

  if (!forceRefresh && process.env.NODE_ENV === "test") {
    return [...VIETQR_SUPPORTED_BANKS]
  }

  try {
    const res = await fetch(VIETQR_BANKS_API_URL, {
      method: "GET",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })

    if (!res.ok) {
      return cachedBanks ?? [...VIETQR_SUPPORTED_BANKS]
    }

    const payload = (await res.json()) as VietqrV3BanksResponse
    if (payload?.code !== "00" || !Array.isArray(payload.data)) {
      return cachedBanks ?? [...VIETQR_SUPPORTED_BANKS]
    }

    const mapped: VietqrBankOption[] = []
    for (const item of payload.data) {
      if (item?.transferSupported !== true) {
        continue
      }
      const code = typeof item.code === "string" ? item.code.trim() : ""
      const bin = typeof item.bin === "string" ? item.bin.trim() : ""
      const shortName =
        typeof item.shortName === "string"
          ? item.shortName.normalize("NFC").trim()
          : ""
      const name =
        typeof item.name === "string" ? item.name.normalize("NFC").trim() : ""
      if (!code || !name) {
        continue
      }
      const svgLogo =
        typeof item.logos?.rectangle?.svg === "string"
          ? item.logos.rectangle.svg
          : null
      const pngLogo =
        typeof item.logos?.rectangle?.png === "string"
          ? item.logos.rectangle.png
          : null

      mapped.push({
        code,
        bin,
        shortName: shortName || code,
        name,
        logo: svgLogo ?? pngLogo,
        transferSupported: true,
        ...(code === "MB" || code === "BIDV" ? { recommendedForVa: true } : {}),
      })
    }

    if (mapped.length === 0) {
      return cachedBanks ?? [...VIETQR_SUPPORTED_BANKS]
    }

    cachedBanks = mapped
    cachedExpiresAtMs = Date.now() + VIETQR_BANKS_CACHE_TTL_MS
    return mapped
  } catch {
    return cachedBanks ?? [...VIETQR_SUPPORTED_BANKS]
  }
}
