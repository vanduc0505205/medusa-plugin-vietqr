import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261209090302 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`alter table if exists "vietqr_config" alter column "qr_expire_minutes" type integer using ("qr_expire_minutes"::integer);`);
    this.addSql(`alter table if exists "vietqr_config" alter column "qr_expire_minutes" set default 15;`);

    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_vietqr_wh_vietqr_transaction_id" ON "vietqr_webhook_log" ("vietqr_transaction_id") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_vietqr_wh_order_id" ON "vietqr_webhook_log" ("order_id") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`alter table if exists "vietqr_config" alter column "qr_expire_minutes" type integer using ("qr_expire_minutes"::integer);`);
    this.addSql(`alter table if exists "vietqr_config" alter column "qr_expire_minutes" set default 30;`);

    this.addSql(`drop index if exists "IDX_vietqr_wh_vietqr_transaction_id";`);
    this.addSql(`drop index if exists "IDX_vietqr_wh_order_id";`);
  }

}
