import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { VIETQR_MODULE } from "../modules/vietqr"
import type VietqrModuleService from "../modules/vietqr/service"
import { reconcileVietqrTransactionWorkflow } from "../workflows/vietqr/reconcile-vietqr-transaction"

const BATCH_LIMIT = 50
const EXPIRED_BACKLOG_LIMIT = 20
const RECONCILE_LOCK_KEY = "vietqr:reconcile-transactions-job"

export default async function reconcileVietqrTransactionsJob(
  container: MedusaContainer
) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)

  const runBatch = async () => {
    const vietqrService = container.resolve<VietqrModuleService>(VIETQR_MODULE)
    // Query pending rows separately so stuck expired rows can never starve active/overdue pending orders
    const pendingTransactions = await vietqrService.listVietqrTransactions(
      {
        status: "pending",
      },
      {
        order: { expires_at: "ASC" },
        take: BATCH_LIMIT,
      }
    )

    const expiredBacklog = await vietqrService.listVietqrTransactions(
      {
        status: "expired",
      },
      {
        order: { expires_at: "DESC" },
        take: EXPIRED_BACKLOG_LIMIT,
      }
    )

    const batch = [...pendingTransactions, ...expiredBacklog]

    for (const tx of batch) {
      try {
        await reconcileVietqrTransactionWorkflow(container).run({
          input: { transaction_id: tx.id },
        })
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        logger.warn(
          `VietQR scheduled reconciliation failed for ${tx.id} (${tx.vietqr_order_id}): ${msg}`
        )
      }
    }
  }

  try {
    const hasLocking =
      typeof (container as { hasRegistration?: unknown }).hasRegistration ===
        "function" && container.hasRegistration(Modules.LOCKING)
    if (hasLocking) {
      const lockingService = container.resolve(Modules.LOCKING) as {
        execute<T>(
          key: string,
          job: () => Promise<T>,
          args?: { timeout?: number }
        ): Promise<T>
      }
      await lockingService.execute(RECONCILE_LOCK_KEY, runBatch, {
        timeout: 1,
      })
    } else {
      await runBatch()
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    logger.warn(`[vietqr] Scheduled reconciliation skipped/failed: ${msg}`)
  }
}

export const config = {
  name: "reconcile-vietqr-transactions",
  schedule: "* * * * *",
}
