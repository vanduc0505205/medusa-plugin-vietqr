import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261209090735 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`alter table if exists "vietqr_config" drop constraint if exists "vietqr_config_environment_check";`);

    this.addSql(`alter table if exists "vietqr_config" add column if not exists "custom_base_url" text null;`);
    this.addSql(`alter table if exists "vietqr_config" add constraint "vietqr_config_environment_check" check("environment" in ('sandbox', 'production', 'custom'));`);
  }

  override async down(): Promise<void> {
    this.addSql(`alter table if exists "vietqr_config" drop constraint if exists "vietqr_config_environment_check";`);

    this.addSql(`alter table if exists "vietqr_config" drop column if exists "custom_base_url";`);

    this.addSql(`alter table if exists "vietqr_config" add constraint "vietqr_config_environment_check" check("environment" in ('sandbox', 'production'));`);
  }

}
