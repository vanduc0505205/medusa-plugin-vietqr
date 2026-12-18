export const VIETQR_MODULE = "vietqr"

// Các sự kiện được plugin VietQR phát ra qua Event Bus để dự án host lắng nghe tùy biến
export const VIETQR_EVENTS = {
  TRANSACTION_EXPIRED: "vietqr.transaction.expired",
  TRANSACTION_MANUAL_CONFIRMED: "vietqr.transaction.manual_confirmed",
} as const

export const VIETQR_ENVIRONMENTS = ["sandbox", "production", "custom"] as const
export type VietqrEnvironment = (typeof VIETQR_ENVIRONMENTS)[number]

export const VIETQR_TRANSACTION_STATUSES = [
  "pending",
  "paid",
  "amount_mismatch",
  "expired",
  "refunded",
  "cancelled",
  "failed",
] as const
export type VietqrTransactionStatus =
  (typeof VIETQR_TRANSACTION_STATUSES)[number]

export const VIETQR_DEFAULT_CONFIG_KEY = "default"
export const VIETQR_DEFAULT_CONTENT_PREFIX = "DH"
export const VIETQR_DEFAULT_QR_EXPIRE_MINUTES = 15
export const VIETQR_CALLBACK_TOKEN_TTL_SECONDS = 300
export const VIETQR_OUTBOUND_TOKEN_CACHE_TTL_MS = 270_000
export const VIETQR_MANUAL_CHECK_COOLDOWN_MS = 10_000
export const VIETQR_BANKS_API_URL = "https://api.vietqr.io/v3/banks"
export const VIETQR_BANKS_CACHE_TTL_MS = 24 * 60 * 60 * 1000

export const VIETQR_BASE_URLS: Record<
  Exclude<VietqrEnvironment, "custom">,
  string
> = {
  sandbox: "https://dev.vietqr.org",
  production: "https://api.vietqr.org",
}

export type VietqrBankOption = {
  code: string
  bin: string
  shortName: string
  name: string
  logo?: string | null
  transferSupported?: boolean
  recommendedForVa?: boolean
}

export const VIETQR_LEGACY_BANK_CODE_MAP: Record<string, string> = {
  AGR: "VBA",
  SAB: "SEAB",
}

// Synced from https://api.vietqr.io/v3/banks (transferSupported: true)
export const VIETQR_SUPPORTED_BANKS: ReadonlyArray<VietqrBankOption> = [
  {
    code: "ICB",
    bin: "970415",
    shortName: "VietinBank",
    name: "Ngân hàng TMCP Công thương Việt Nam",
    logo: "https://cdn.vietqr.io/img/ICB.svg",
    transferSupported: true,
  },
  {
    code: "VCB",
    bin: "970436",
    shortName: "Vietcombank",
    name: "Ngân hàng TMCP Ngoại Thương Việt Nam",
    logo: "https://cdn.vietqr.io/img/VCB.svg",
    transferSupported: true,
  },
  {
    code: "BIDV",
    bin: "970418",
    shortName: "BIDV",
    name: "Ngân hàng TMCP Đầu tư và Phát triển Việt Nam",
    logo: "https://cdn.vietqr.io/img/BIDV.svg",
    transferSupported: true,
    recommendedForVa: true,
  },
  {
    code: "VBA",
    bin: "970405",
    shortName: "Agribank",
    name: "Ngân hàng Nông nghiệp và Phát triển Nông thôn Việt Nam",
    logo: "https://cdn.vietqr.io/img/VBA.svg",
    transferSupported: true,
  },
  {
    code: "OCB",
    bin: "970448",
    shortName: "OCB",
    name: "Ngân hàng TMCP Phương Đông",
    logo: "https://cdn.vietqr.io/img/OCB.svg",
    transferSupported: true,
  },
  {
    code: "MB",
    bin: "970422",
    shortName: "MBBank",
    name: "Ngân hàng TMCP Quân đội",
    logo: "https://cdn.vietqr.io/img/MB.svg",
    transferSupported: true,
    recommendedForVa: true,
  },
  {
    code: "TCB",
    bin: "970407",
    shortName: "Techcombank",
    name: "Ngân hàng TMCP Kỹ thương Việt Nam",
    logo: "https://cdn.vietqr.io/img/TCB.svg",
    transferSupported: true,
  },
  {
    code: "ACB",
    bin: "970416",
    shortName: "ACB",
    name: "Ngân hàng TMCP Á Châu",
    logo: "https://cdn.vietqr.io/img/ACB.svg",
    transferSupported: true,
  },
  {
    code: "VPB",
    bin: "970432",
    shortName: "VPBank",
    name: "Ngân hàng TMCP Việt Nam Thịnh Vượng",
    logo: "https://cdn.vietqr.io/img/VPB.svg",
    transferSupported: true,
  },
  {
    code: "TPB",
    bin: "970423",
    shortName: "TPBank",
    name: "Ngân hàng TMCP Tiên Phong",
    logo: "https://cdn.vietqr.io/img/TPB.svg",
    transferSupported: true,
  },
  {
    code: "STB",
    bin: "970403",
    shortName: "Sacombank",
    name: "Ngân hàng TMCP Sài Gòn Tài Lộc",
    logo: "https://cdn.vietqr.io/img/SACOMBANK.svg",
    transferSupported: true,
  },
  {
    code: "HDB",
    bin: "970437",
    shortName: "HDBank",
    name: "Ngân hàng TMCP Phát triển Thành phố Hồ Chí Minh",
    logo: "https://cdn.vietqr.io/img/HDB.svg",
    transferSupported: true,
  },
  {
    code: "VCCB",
    bin: "970454",
    shortName: "VietCapitalBank",
    name: "Ngân hàng TMCP Bản Việt",
    logo: "https://cdn.vietqr.io/img/VCCB.svg",
    transferSupported: true,
  },
  {
    code: "SCB",
    bin: "970429",
    shortName: "SCB",
    name: "Ngân hàng TMCP Sài Gòn",
    logo: "https://cdn.vietqr.io/img/SCB.svg",
    transferSupported: true,
  },
  {
    code: "VIB",
    bin: "970441",
    shortName: "VIB",
    name: "Ngân hàng TMCP Quốc tế Việt Nam",
    logo: "https://cdn.vietqr.io/img/VIB.svg",
    transferSupported: true,
  },
  {
    code: "SHB",
    bin: "970443",
    shortName: "SHB",
    name: "Ngân hàng TMCP Sài Gòn - Hà Nội",
    logo: "https://cdn.vietqr.io/img/SHB.svg",
    transferSupported: true,
  },
  {
    code: "EIB",
    bin: "970431",
    shortName: "Eximbank",
    name: "Ngân hàng TMCP Xuất Nhập khẩu Việt Nam",
    logo: "https://cdn.vietqr.io/img/EIB.svg",
    transferSupported: true,
  },
  {
    code: "MSB",
    bin: "970426",
    shortName: "MSB",
    name: "Ngân hàng TMCP Hàng Hải",
    logo: "https://cdn.vietqr.io/img/MSB.svg",
    transferSupported: true,
  },
  {
    code: "CAKE",
    bin: "546034",
    shortName: "CAKE",
    name: "TMCP Việt Nam Thịnh Vượng - Ngân hàng số CAKE by VPBank",
    logo: "https://cdn.vietqr.io/img/CAKE.svg",
    transferSupported: true,
  },
  {
    code: "Ubank",
    bin: "546035",
    shortName: "Ubank",
    name: "TMCP Việt Nam Thịnh Vượng - Ngân hàng số Ubank by VPBank",
    logo: "https://cdn.vietqr.io/img/Ubank.svg",
    transferSupported: true,
  },
  {
    code: "TIMO",
    bin: "963388",
    shortName: "Timo",
    name: "Ngân hàng số Timo by Ban Viet Bank (Timo by Ban Viet Bank)",
    logo: "https://cdn.vietqr.io/img/TIMO.svg",
    transferSupported: true,
  },
  {
    code: "SGICB",
    bin: "970400",
    shortName: "SaigonBank",
    name: "Ngân hàng TMCP Sài Gòn Công Thương",
    logo: "https://cdn.vietqr.io/img/SGICB.svg",
    transferSupported: true,
  },
  {
    code: "BAB",
    bin: "970409",
    shortName: "BacABank",
    name: "Ngân hàng TMCP Bắc Á",
    logo: "https://cdn.vietqr.io/img/BAB.svg",
    transferSupported: true,
  },
  {
    code: "PVCB",
    bin: "970412",
    shortName: "PVcomBank",
    name: "Ngân hàng TMCP Đại Chúng Việt Nam",
    logo: "https://cdn.vietqr.io/img/PVCB.svg",
    transferSupported: true,
  },
  {
    code: "PVDB",
    bin: "971133",
    shortName: "PVcomBank Pay",
    name: "Ngân hàng số PVcomBank",
    logo: "https://cdn.vietqr.io/img/PVCB%20Pay.svg",
    transferSupported: true,
  },
  {
    code: "momo",
    bin: "971025",
    shortName: "MoMo",
    name: "CTCP Dịch Vụ Di Động Trực Tuyến",
    logo: "https://cdn.vietqr.io/img/momo.svg",
    transferSupported: true,
  },
  {
    code: "MBV",
    bin: "970414",
    shortName: "MBV",
    name: "Ngân hàng TNHH MTV Việt Nam Hiện Đại",
    logo: "https://cdn.vietqr.io/img/MBV.svg",
    transferSupported: true,
  },
  {
    code: "NCB",
    bin: "970419",
    shortName: "NCB",
    name: "Ngân hàng TMCP Quốc Dân",
    logo: "https://cdn.vietqr.io/img/NCB.svg",
    transferSupported: true,
  },
  {
    code: "SHBVN",
    bin: "970424",
    shortName: "ShinhanBank",
    name: "Ngân hàng TNHH MTV Shinhan Việt Nam",
    logo: "https://cdn.vietqr.io/img/SHBVN.svg",
    transferSupported: true,
  },
  {
    code: "ABB",
    bin: "970425",
    shortName: "ABBANK",
    name: "Ngân hàng TMCP An Bình",
    logo: "https://cdn.vietqr.io/img/ABB.svg",
    transferSupported: true,
  },
  {
    code: "VAB",
    bin: "970427",
    shortName: "VietABank",
    name: "Ngân hàng TMCP Việt Á",
    logo: "https://cdn.vietqr.io/img/VAB.svg",
    transferSupported: true,
  },
  {
    code: "NAB",
    bin: "970428",
    shortName: "NamABank",
    name: "Ngân hàng TMCP Nam Á",
    logo: "https://cdn.vietqr.io/img/NAB.svg",
    transferSupported: true,
  },
  {
    code: "PGB",
    bin: "970430",
    shortName: "PGBank",
    name: "Ngân hàng TMCP Thịnh vượng và Phát triển",
    logo: "https://cdn.vietqr.io/img/PGB.svg",
    transferSupported: true,
  },
  {
    code: "VIETBANK",
    bin: "970433",
    shortName: "VietBank",
    name: "Ngân hàng TMCP Việt Nam Thương Tín",
    logo: "https://cdn.vietqr.io/img/VIETBANK.svg",
    transferSupported: true,
  },
  {
    code: "BVB",
    bin: "970438",
    shortName: "BaoVietBank",
    name: "Ngân hàng TMCP Bảo Việt",
    logo: "https://cdn.vietqr.io/img/BVB.svg",
    transferSupported: true,
  },
  {
    code: "SEAB",
    bin: "970440",
    shortName: "SeABank",
    name: "Ngân hàng TMCP Đông Nam Á",
    logo: "https://cdn.vietqr.io/img/SEAB.svg",
    transferSupported: true,
  },
  {
    code: "COOPBANK",
    bin: "970446",
    shortName: "COOPBANK",
    name: "Ngân hàng Hợp tác xã Việt Nam",
    logo: "https://cdn.vietqr.io/img/COOPBANK.svg",
    transferSupported: true,
  },
  {
    code: "LPB",
    bin: "970449",
    shortName: "LPBank",
    name: "Ngân hàng TMCP Lộc Phát Việt Nam",
    logo: "https://cdn.vietqr.io/img/LPBANK.svg",
    transferSupported: true,
  },
  {
    code: "KLB",
    bin: "970452",
    shortName: "KienLongBank",
    name: "Ngân hàng TMCP Kiên Long",
    logo: "https://cdn.vietqr.io/img/KLB.svg",
    transferSupported: true,
  },
  {
    code: "KBank",
    bin: "668888",
    shortName: "KBank",
    name: "Ngân hàng Đại chúng TNHH Kasikornbank",
    logo: "https://cdn.vietqr.io/img/KBank.svg",
    transferSupported: true,
  },
  {
    code: "CBB",
    bin: "970444",
    shortName: "CBBank",
    name: "Ngân hàng Thương mại trách nhiệm hữu hạn một thành viên Ngoại thương Công nghệ số (Vietcombank Neo Limited)",
    logo: "https://cdn.vietqr.io/img/VCBNeo.svg",
    transferSupported: true,
  },
  {
    code: "CIMB",
    bin: "422589",
    shortName: "CIMB",
    name: "Ngân hàng TNHH MTV CIMB Việt Nam",
    logo: "https://cdn.vietqr.io/img/CIMB.svg",
    transferSupported: true,
  },
  {
    code: "IVB",
    bin: "970434",
    shortName: "IndovinaBank",
    name: "Ngân hàng TNHH Indovina",
    logo: "https://cdn.vietqr.io/img/IVB.svg",
    transferSupported: true,
  },
  {
    code: "WVN",
    bin: "970457",
    shortName: "Woori",
    name: "Ngân hàng TNHH MTV Woori Việt Nam",
    logo: "https://cdn.vietqr.io/img/WVN.svg",
    transferSupported: true,
  },
  {
    code: "KBHN",
    bin: "970462",
    shortName: "KookminHN",
    name: "Ngân hàng Kookmin - Chi nhánh Hà Nội",
    logo: "https://cdn.vietqr.io/img/KB.svg",
    transferSupported: true,
  },
  {
    code: "KBHCM",
    bin: "970463",
    shortName: "KookminHCM",
    name: "Ngân hàng Kookmin - Chi nhánh Thành phố Hồ Chí Minh",
    logo: "https://cdn.vietqr.io/img/KB.svg",
    transferSupported: true,
  },
  {
    code: "MVAS",
    bin: "971032",
    shortName: "MVAS",
    name: "Trung tâm Dịch vụ số Mobifone – Chi nhánh Tổng Công ty viễn thông Mobifone",
    logo: "https://cdn.vietqr.io/img/MVAS.svg",
    transferSupported: true,
  },
  {
    code: "ZALOPAY",
    bin: "971101",
    shortName: "ZaloPay",
    name: "Ví điện tử ZaloPay",
    logo: "https://cdn.vietqr.io/img/ZALOPAY.svg",
    transferSupported: true,
  },
  {
    code: "BAOKIM",
    bin: "971022",
    shortName: "BaoKim",
    name: "Công ty Cổ phần Thương mại Điện tử Bảo Kim",
    logo: "https://cdn.vietqr.io/img/BAOKIM.svg",
    transferSupported: true,
  },
  {
    code: "VICASSO",
    bin: "971022",
    shortName: "ViCasso",
    name: "Ví Casso by Bảo Kim",
    logo: "https://cdn.vietqr.io/img/VICASSO.svg",
    transferSupported: true,
  },
]
