import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261209123822 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`alter table if exists "vietqr_transaction" drop constraint if exists "vietqr_transaction_status_check";`);

    this.addSql(`alter table if exists "vietqr_transaction" add column if not exists "last_error" text null;`);
    this.addSql(`alter table if exists "vietqr_transaction" add constraint "vietqr_transaction_status_check" check("status" in ('pending', 'paid', 'amount_mismatch', 'expired', 'refunded', 'cancelled', 'failed'));`);
  }

  override async down(): Promise<void> {
    this.addSql(`alter table if exists "vietqr_transaction" drop constraint if exists "vietqr_transaction_status_check";`);

    this.addSql(`alter table if exists "vietqr_transaction" drop column if exists "last_error";`);

    this.addSql(`alter table if exists "vietqr_transaction" add constraint "vietqr_transaction_status_check" check("status" in ('pending', 'paid', 'amount_mismatch', 'expired', 'refunded', 'cancelled'));`);
  }

}
