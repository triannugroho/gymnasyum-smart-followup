import { existsSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const expectedMigrationFiles = [
  '1794055029658_create-gymnasyum-schema.js',
  '1794055029659_add-followup-events.js',
  '1794055029660_add-reminder-workflow.js',
  '1794055029661_add-user-profile-photo.js',
  '1794055029662_add-schedule-master-data.js',
  '1794502500000_integrate-customer-memberships.js',
  '1794504000000_allow-independent-membership-classes.js',
  '1794505000000_add-gym-location-scope.js',
  '1794506000000_allow-customer-user-role.js',
  '1794507000000_add-customer-whatsapp-number.js',
  '1794981438253_add-customer-email-verification.js',
  '1794981438254_create-provenance-batch-ledger.js',
  '1794981438255_add-entity-provenance-audit.js',
  '1794981438256_create-ml-dataset-lineage.js',
  '1794981438257_rolelab-user-and-audit-hardening.js',
  '1794981438258_revoke-runtime-audit-insert.js',
  '1794981438259_add-customer-portal-linking.js',
  '1794981438260_fix-customer-portal-claim-rate-limit.js',
  '1794981438261_fix-customer-portal-claim-unnest.js',
  '1794981438262_fix-customer-portal-issue-unnest.js',
  '1794981438263_create-trusted-attendance-checkin.js',
  '1794981438264_add-trusted-attendance-status-events.js',
  '1794981438265_revoke-runtime-global-schedule-master-writes.js',
  '1794981438266_add-customer-registration-rate-limit.js',
  '1794981438267_add-ai-priority-classification-primitives.js',
  '1794981438268_add-genai-draft-event-metadata.js',
  '1794981438269_provision-reminder-scheduler-runtime.js',
  '1794981438270_provision-customer-portal-api-runtime.js',
  '1794981438271_provision-employee-dashboard-reminder-runtime.js',
  '1794981438272_scope-customer-attendance-read-acl.js',
  '1794981438273_grant-schedule-master-archive-read.js',
  '1794981438274_grant-schedule-location-mapping-read.js',
  '1794981438275_provision-schedule-location-write-runtime.js',
  '1794981438276_enforce-customer-phone-account-policy.js',
  '1794981438277_grant-phone-normalizer-to-user-admin.js',
  '1794981438278_grant-customer-account-created-at-read.js',
  '1794981438279_grant-followup-recommendation-draft-write.js',
  '1794981438280_grant-followup-event-insert.js',
  '1794981438281_grant-reminder-list-read.js',
  '1794981438282_grant-followup-review-write.js',
  '1794981438283_grant-reminder-event-read.js',
  '1794981438284_add-authentication-login-rate-limit.js',
  '1794981438285_register-customer-without-portal-code.js',
  '1794981438286_add-correlation-to-customer-registration.js',
];

export const resolvePortalIntegrationPaths = (bootstrapModuleUrl) => {
  const bootstrapPath = fileURLToPath(bootstrapModuleUrl);
  const bootstrapDirectory = dirname(bootstrapPath);
  const backendDirectory = resolve(bootstrapDirectory, '../../../..');
  const repositoryRoot = resolve(backendDirectory, '..');
  const migrationDirectory = resolve(backendDirectory, 'migrations');

  if (!existsSync(repositoryRoot) || !existsSync(resolve(repositoryRoot, '.git'))) {
    throw new Error(
      `Repository root not found; searched "${repositoryRoot}" for .git`,
    );
  }
  if (
    !existsSync(backendDirectory)
    || !existsSync(resolve(backendDirectory, 'package.json'))
  ) {
    throw new Error(
      `Backend directory not found; searched "${backendDirectory}" for package.json`,
    );
  }
  if (!existsSync(migrationDirectory)) {
    throw new Error(
      `Migration directory not found; searched "${migrationDirectory}"`,
    );
  }

  const migrationFiles = readdirSync(migrationDirectory, {
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
    .map((entry) => entry.name)
    .sort();
  const missingFiles = expectedMigrationFiles.filter(
    (file) => !migrationFiles.includes(file),
  );
  const unexpectedFiles = migrationFiles.filter(
    (file) => !expectedMigrationFiles.includes(file),
  );

  if (
    migrationFiles.length !== expectedMigrationFiles.length
    || migrationFiles.some(
      (file, index) => file !== expectedMigrationFiles[index],
    )
  ) {
    throw new Error(
      `Expected the exact ${expectedMigrationFiles.length}-file migration sequence; searched "${migrationDirectory}"; `
      + `found ${migrationFiles.length}; missing [${missingFiles.join(', ')}]; `
      + `unexpected [${unexpectedFiles.join(', ')}]; `
      + `found order [${migrationFiles.join(', ')}]`,
    );
  }

  return {
    repositoryRoot,
    backendDirectory,
    migrationDirectory,
    migrationFiles,
  };
};
