import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Brings a database built from the earlier migrations up to the schema the entities expect.
 *
 * Until now these tables/columns were only ever added to live databases by hand-run SQL
 * (see scripts/*.sql), so a fresh database built from migrations could not be seeded or
 * booted. Every step checks first and skips what already exists, so this is a no-op on
 * databases that were patched by hand.
 */

const TABLES: Record<string, string> = {
  task_statuses: `CREATE TABLE \`task_statuses\` (
    \`id\` varchar(36) NOT NULL,
    \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    \`deleted_at\` datetime(6) NULL,
    \`created_by\` varchar(36) NULL,
    \`updated_by\` varchar(36) NULL,
    \`firm_id\` varchar(36) NOT NULL,
    \`code\` varchar(50) NOT NULL,
    \`label\` varchar(80) NOT NULL,
    \`color\` varchar(40) NULL,
    \`sort_order\` int NOT NULL DEFAULT '0',
    \`is_initial\` tinyint NOT NULL DEFAULT 0,
    \`is_terminal\` tinyint NOT NULL DEFAULT 0,
    \`is_system\` tinyint NOT NULL DEFAULT 0,
    INDEX \`IDX_task_statuses_firm\` (\`firm_id\`),
    INDEX \`IDX_task_statuses_firm_sort\` (\`firm_id\`, \`sort_order\`),
    UNIQUE INDEX \`UQ_task_statuses_firm_code\` (\`firm_id\`, \`code\`),
    PRIMARY KEY (\`id\`)
  ) ENGINE=InnoDB`,

  service_subtask_templates: `CREATE TABLE \`service_subtask_templates\` (
    \`id\` varchar(36) NOT NULL,
    \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    \`deleted_at\` datetime(6) NULL,
    \`created_by\` varchar(36) NULL,
    \`updated_by\` varchar(36) NULL,
    \`firm_id\` varchar(36) NOT NULL,
    \`service_id\` varchar(36) NOT NULL,
    \`title\` varchar(220) NOT NULL,
    \`description\` text NULL,
    \`sort_order\` int NOT NULL DEFAULT '0',
    \`estimated_hours\` decimal(8,2) NULL,
    \`priority\` enum ('low', 'medium', 'high', 'urgent') NOT NULL DEFAULT 'medium',
    INDEX \`IDX_service_subtask_templates_firm\` (\`firm_id\`),
    INDEX \`IDX_service_subtask_templates_firm_service_sort\` (\`firm_id\`, \`service_id\`, \`sort_order\`),
    PRIMARY KEY (\`id\`)
  ) ENGINE=InnoDB`,

  payment_advices: `CREATE TABLE \`payment_advices\` (
    \`id\` varchar(36) NOT NULL,
    \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    \`deleted_at\` datetime(6) NULL,
    \`created_by\` varchar(36) NULL,
    \`updated_by\` varchar(36) NULL,
    \`firm_id\` varchar(36) NOT NULL,
    \`advice_no\` varchar(40) NOT NULL,
    \`advice_date\` date NOT NULL,
    \`type\` enum ('received', 'made') NOT NULL DEFAULT 'received',
    \`customer_id\` varchar(36) NULL,
    \`party_name\` varchar(200) NULL,
    \`party_gstin\` varchar(20) NULL,
    \`party_pan\` varchar(15) NULL,
    \`party_address\` text NULL,
    \`invoice_id\` varchar(36) NULL,
    \`gross_amount\` bigint NOT NULL,
    \`tds_amount\` bigint NOT NULL DEFAULT '0',
    \`tds_section\` varchar(20) NULL,
    \`tds_rate\` decimal(5,2) NOT NULL DEFAULT '0.00',
    \`other_deductions\` bigint NOT NULL DEFAULT '0',
    \`net_amount\` bigint NOT NULL,
    \`mode\` enum ('cash', 'upi', 'neft', 'cheque', 'other') NOT NULL,
    \`reference_no\` varchar(120) NULL,
    \`bank_name\` varchar(120) NULL,
    \`transaction_date\` date NULL,
    \`narration\` text NULL,
    \`status\` enum ('draft', 'issued', 'cancelled') NOT NULL DEFAULT 'issued',
    \`pdf_url\` varchar(500) NULL,
    INDEX \`IDX_payment_advices_firm\` (\`firm_id\`),
    INDEX \`IDX_payment_advices_firm_invoice\` (\`firm_id\`, \`invoice_id\`),
    INDEX \`IDX_payment_advices_firm_customer\` (\`firm_id\`, \`customer_id\`),
    UNIQUE INDEX \`UQ_payment_advices_firm_advice_no\` (\`firm_id\`, \`advice_no\`),
    PRIMARY KEY (\`id\`)
  ) ENGINE=InnoDB`,
};

/** [table, column, column definition] */
const COLUMNS: Array<[string, string, string]> = [
  ['firms', 'state_code', 'varchar(5) NULL'],
  ['firms', 'signature_url', 'varchar(500) NULL'],
  ['firms', 'signatory_name', 'varchar(120) NULL'],
  ['firms', 'signatory_designation', 'varchar(120) NULL'],

  ['users', 'default_hourly_rate', 'bigint NULL'],
  ['users', 'cost_rate', 'bigint NULL'],

  ['enquiries', 'service_id', 'varchar(36) NULL'],
  ['enquiries', 'referral_name', 'varchar(255) NULL'],
  ['enquiries', 'referral_contact', 'varchar(50) NULL'],
  ['enquiries', 'referral_details', 'text NULL'],

  ['services_catalog', 'hsn_sac', 'varchar(20) NULL'],
  ['services_catalog', 'default_gst_rate', 'decimal(5,2) NULL'],
  ['services_catalog', 'default_hourly_rate', 'bigint NULL'],

  ['tasks', 'review_comments', 'text NULL'],
  ['tasks', 'staff_due_date', 'datetime(6) NULL'],
  ['tasks', 'review_date', 'datetime(6) NULL'],
  ['tasks', 'client_due_date', 'datetime(6) NULL'],
  ['tasks', 'hourly_rate', 'bigint NULL'],
  ['tasks', 'sort_order', "int NOT NULL DEFAULT '0'"],

  ['invoices', 'cess', "bigint NOT NULL DEFAULT '0'"],
  ['invoices', 'tds_paise', "bigint NOT NULL DEFAULT '0'"],
  ['invoices', 'tds_section', 'varchar(20) NULL'],
  ['invoices', 'tds_rate', "decimal(5,2) NOT NULL DEFAULT '0.00'"],
  ['invoices', 'round_off', "bigint NOT NULL DEFAULT '0'"],
  [
    'invoices',
    'gst_treatment',
    "enum ('regular', 'composition', 'unregistered', 'sez', 'export', 'export_with_payment') NOT NULL DEFAULT 'regular'",
  ],
  ['invoices', 'place_of_supply', 'varchar(5) NULL'],
  ['invoices', 'reverse_charge', 'tinyint NOT NULL DEFAULT 0'],
  ['invoices', 'customer_gstin_snapshot', 'varchar(20) NULL'],
  ['invoices', 'customer_state_code', 'varchar(5) NULL'],
  ['invoices', 'customer_name_snapshot', 'varchar(200) NULL'],
  ['invoices', 'customer_address_snapshot', 'text NULL'],
  ['invoices', 'irn', 'varchar(80) NULL'],
  ['invoices', 'amount_in_words', 'varchar(500) NULL'],
  ['invoices', 'follow_up_date', 'date NULL'],
  ['invoices', 'follow_up_note', 'varchar(500) NULL'],

  ['invoice_line_items', 'gst_rate', "decimal(5,2) NOT NULL DEFAULT '18.00'"],
  ['invoice_line_items', 'cgst_amount', "bigint NOT NULL DEFAULT '0'"],
  ['invoice_line_items', 'sgst_amount', "bigint NOT NULL DEFAULT '0'"],
  ['invoice_line_items', 'igst_amount', "bigint NOT NULL DEFAULT '0'"],
  ['invoice_line_items', 'cess_amount', "bigint NOT NULL DEFAULT '0'"],
  ['invoice_line_items', 'cess_rate', "decimal(5,2) NOT NULL DEFAULT '0.00'"],
];

export class SchemaCatchUp20261203000100 implements MigrationInterface {
  name = 'SchemaCatchUp20261203000100';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const [table, ddl] of Object.entries(TABLES)) {
      if (!(await queryRunner.hasTable(table))) {
        await queryRunner.query(ddl);
      }
    }

    for (const [table, column, definition] of COLUMNS) {
      if (!(await queryRunner.hasColumn(table, column))) {
        await queryRunner.query(`ALTER TABLE \`${table}\` ADD \`${column}\` ${definition}`);
      }
    }

    // Entity declares @Index(['firmId']); the earlier migration only created (firm_id, is_active).
    if (!(await this.hasSingleColumnIndex(queryRunner, 'automation_rules', 'firm_id'))) {
      await queryRunner.query('CREATE INDEX `IDX_automation_rules_firm` ON `automation_rules` (`firm_id`)');
    }
  }

  /**
   * Intentionally does nothing. On hand-patched databases these tables and columns predate
   * this migration and hold live data, and a migration cannot tell which ones it created,
   * so reverting must not drop them.
   */
  public async down(): Promise<void> {
    // no-op, see above
  }

  private async hasSingleColumnIndex(queryRunner: QueryRunner, table: string, column: string): Promise<boolean> {
    const rows: Array<{ cols: string }> = await queryRunner.query(
      `SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols
       FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
       GROUP BY INDEX_NAME`,
      [table],
    );
    return rows.some((r) => r.cols === column);
  }
}
