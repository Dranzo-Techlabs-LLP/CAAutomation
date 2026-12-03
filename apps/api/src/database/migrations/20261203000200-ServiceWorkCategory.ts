import { MigrationInterface, QueryRunner } from 'typeorm';
import { guessWorkCategory } from '../../services-catalog/work-category';

/**
 * Adds services_catalog.work_category (drives the Work Tracker dashboard) and fills it in
 * for existing services from their code/name. Safe to re-run: the column is only added
 * when missing, and only services with no category yet are touched.
 */
export class ServiceWorkCategory20261203000200 implements MigrationInterface {
  name = 'ServiceWorkCategory20261203000200';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasColumn('services_catalog', 'work_category'))) {
      await queryRunner.query('ALTER TABLE `services_catalog` ADD `work_category` varchar(40) NULL');
    }

    const services: Array<{ id: string; code: string; name: string }> = await queryRunner.query(
      'SELECT id, code, name FROM `services_catalog` WHERE `work_category` IS NULL',
    );
    for (const s of services) {
      const category = guessWorkCategory(s.code, s.name);
      if (category) {
        await queryRunner.query('UPDATE `services_catalog` SET `work_category` = ? WHERE id = ?', [category, s.id]);
      }
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasColumn('services_catalog', 'work_category')) {
      await queryRunner.query('ALTER TABLE `services_catalog` DROP COLUMN `work_category`');
    }
  }
}
