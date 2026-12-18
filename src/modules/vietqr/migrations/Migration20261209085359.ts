import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261209085359 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`alter table if exists "vietqr_transaction" drop constraint if exists "vietqr_transaction_reference_number_unique";`);
    this.addSql(`alter table if exists "vietqr_transaction" drop constraint if exists "vietqr_transaction_vietqr_order_id_unique";`);
    this.addSql(`alter table if exists "vietqr_config" drop constraint if exists "vietqr_config_config_key_unique";`);
    this.addSql(`create table if not exists "vietqr_config" ("id" text not null, "config_key" text not null, "environment" text check ("environment" in ('sandbox', 'production')) not null default 'sandbox', "bank_code" text null, "bank_account" text null, "user_bank_name" text null, "content_prefix" text not null default 'SNH', "qr_expire_minutes" integer not null default 30, "terminal_code" text null, "sub_terminal_code" text null, "service_code" text null, "vietqr_username" text null, "vietqr_password_enc" text null, "callback_username" text null, "callback_password_enc" text null, "enable_auto_refund" boolean not null default false, "refund_secret_key_enc" text null, "updated_by" text null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "vietqr_config_pkey" primary key ("id"));`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_vietqr_config_config_key_unique" ON "vietqr_config" ("config_key") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_vietqr_config_deleted_at" ON "vietqr_config" ("deleted_at") WHERE deleted_at IS NULL;`);

    this.addSql(`create table if not exists "vietqr_transaction" ("id" text not null, "vietqr_order_id" text not null, "order_id" text not null, "order_display_id" integer null, "payment_collection_id" text not null, "payment_session_id" text not null, "reference_number" text null, "transaction_id" text null, "transaction_ref_id" text null, "bank_code" text not null, "bank_name" text null, "bank_account" text not null, "va_account" text null, "user_bank_name" text not null, "expected_amount" numeric not null, "paid_amount" numeric null, "content" text not null, "qr_code" text not null, "qr_link" text null, "img_id" text null, "status" text check ("status" in ('pending', 'paid', 'amount_mismatch', 'expired', 'refunded', 'cancelled')) not null default 'pending', "expires_at" timestamptz not null, "paid_at" timestamptz null, "last_checked_at" timestamptz null, "raw_callback" jsonb null, "metadata" jsonb null, "raw_expected_amount" jsonb not null, "raw_paid_amount" jsonb null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "vietqr_transaction_pkey" primary key ("id"));`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_vietqr_transaction_vietqr_order_id_unique" ON "vietqr_transaction" ("vietqr_order_id") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_vietqr_transaction_reference_number_unique" ON "vietqr_transaction" ("reference_number") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_vietqr_transaction_deleted_at" ON "vietqr_transaction" ("deleted_at") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_vietqr_tx_order_id" ON "vietqr_transaction" ("order_id") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_vietqr_tx_payment_session_id" ON "vietqr_transaction" ("payment_session_id") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_vietqr_tx_status_expires" ON "vietqr_transaction" ("status", "expires_at") WHERE deleted_at IS NULL;`);

    this.addSql(`create table if not exists "vietqr_webhook_log" ("id" text not null, "endpoint" text not null, "http_method" text not null default 'POST', "source_ip" text null, "auth_status" text not null default 'pending', "processing_status" text not null default 'received', "http_status_code" integer null, "reference_number" text null, "vietqr_order_id" text null, "transaction_id" text null, "bank_account" text null, "amount" numeric null, "content" text null, "order_id" text null, "vietqr_transaction_id" text null, "error_message" text null, "headers" jsonb null, "payload" jsonb null, "response_body" jsonb null, "raw_amount" jsonb null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "vietqr_webhook_log_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_vietqr_webhook_log_deleted_at" ON "vietqr_webhook_log" ("deleted_at") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_vietqr_wh_endpoint" ON "vietqr_webhook_log" ("endpoint") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_vietqr_wh_processing_status" ON "vietqr_webhook_log" ("processing_status") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_vietqr_wh_reference_number" ON "vietqr_webhook_log" ("reference_number") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_vietqr_wh_vietqr_order_id" ON "vietqr_webhook_log" ("vietqr_order_id") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "vietqr_config" cascade;`);

    this.addSql(`drop table if exists "vietqr_transaction" cascade;`);

    this.addSql(`drop table if exists "vietqr_webhook_log" cascade;`);
  }

}
