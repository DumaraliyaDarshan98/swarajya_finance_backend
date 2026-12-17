import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateUserReportingRelationships1745000000000
  implements MigrationInterface
{
  name = 'CreateUserReportingRelationships1745000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS user_reporting_relationships (
        id char(36) NOT NULL,
        user_id char(36) NOT NULL,
        reporting_person_id char(36) NOT NULL,
        created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uq_user_reporting_pair (user_id, reporting_person_id),
        KEY idx_urr_user_id (user_id),
        KEY idx_urr_reporting_person_id (reporting_person_id),
        CONSTRAINT fk_urr_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT fk_urr_reporting_person FOREIGN KEY (reporting_person_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    // Migrate legacy field_assistants.reporting_manager when it stores a user UUID.
    await queryRunner.query(`
      INSERT IGNORE INTO user_reporting_relationships (id, user_id, reporting_person_id, created_at)
      SELECT UUID(), fa.user_id, fa.reporting_manager, NOW()
      FROM field_assistants fa
      INNER JOIN users mgr ON mgr.id = fa.reporting_manager
      WHERE fa.user_id IS NOT NULL
        AND fa.reporting_manager IS NOT NULL
        AND fa.reporting_manager REGEXP '^[0-9a-fA-F-]{36}$'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS user_reporting_relationships`);
  }
}
