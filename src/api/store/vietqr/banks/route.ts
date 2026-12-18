import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getVietqrBanks } from "../../../../modules/vietqr/utils/banks"

export async function GET(_req: MedusaRequest, res: MedusaResponse) {
  const banks = await getVietqrBanks()
  return res.status(200).json({
    banks: banks.map((bank) => ({
      code: bank.code,
      bin: bank.bin,
      shortName: bank.shortName,
      name: bank.name,
      logo: bank.logo ?? null,
    })),
  })
}
