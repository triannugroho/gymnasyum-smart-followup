import { createHmac } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { resolvePortalIntegrationPaths } from './portal-it-paths.js';

const { Client } = pg;
const {
  backendDirectory,
  migrationFiles,
} = resolvePortalIntegrationPaths(import.meta.url);
const host = process.env.PORTAL_TEST_HOST;
const port = Number(process.env.PORTAL_TEST_PORT);
const database = process.env.PORTAL_TEST_DATABASE;
const fixtures = JSON.parse(process.env.PORTAL_TEST_FIXTURES_JSON || '');
const keyConfiguration = JSON.parse(
  process.env.PORTAL_TEST_HMAC_KEYS_JSON || '',
);
const clients = [];
let stage = 'target-validation';
let currentMigration = null;

const migration8258 = '1794981438258_revoke-runtime-audit-insert.js';
const migration8259 = '1794981438259_add-customer-portal-linking.js';
const migration8260 = '1794981438260_fix-customer-portal-claim-rate-limit.js';
const migration8261 = '1794981438261_fix-customer-portal-claim-unnest.js';
const migration8262 = '1794981438262_fix-customer-portal-issue-unnest.js';
const migration8263 = '1794981438263_create-trusted-attendance-checkin.js';
const migration8264 = '1794981438264_add-trusted-attendance-status-events.js';
const migration8265 = '1794981438265_revoke-runtime-global-schedule-master-writes.js';
const migration8266 = '1794981438266_add-customer-registration-rate-limit.js';
const migration8267 = '1794981438267_add-ai-priority-classification-primitives.js';
const migration8268 = '1794981438268_add-genai-draft-event-metadata.js';
const migration8269 = '1794981438269_provision-reminder-scheduler-runtime.js';
const migration8270 = '1794981438270_provision-customer-portal-api-runtime.js';
const migration8271 = '1794981438271_provision-employee-dashboard-reminder-runtime.js';
const migration8272 = '1794981438272_scope-customer-attendance-read-acl.js';
const migration8273 = '1794981438273_grant-schedule-master-archive-read.js';
const migration8274 = '1794981438274_grant-schedule-location-mapping-read.js';
const migration8275 = '1794981438275_provision-schedule-location-write-runtime.js';
const migration8276 = '1794981438276_enforce-customer-phone-account-policy.js';
const migration8277 = '1794981438277_grant-phone-normalizer-to-user-admin.js';
const migration8278 = '1794981438278_grant-customer-account-created-at-read.js';
const migration8279 = '1794981438279_grant-followup-recommendation-draft-write.js';
const migration8280 = '1794981438280_grant-followup-event-insert.js';
const migration8281 = '1794981438281_grant-reminder-list-read.js';
const migration8282 = '1794981438282_grant-followup-review-write.js';
const migration8283 = '1794981438283_grant-reminder-event-read.js';
const migration8284 = '1794981438284_add-authentication-login-rate-limit.js';
const migration8285 = '1794981438285_register-customer-without-portal-code.js';
const migration8286 = '1794981438286_add-correlation-to-customer-registration.js';

const aclTrackedTables = [
  'users',
  'customers',
  'sessions',
  'gym_locations',
  'customer_memberships',
  'schedule_packages',
  'schedule_classes',
  'schedule_members',
  'schedule_trainers',
  'schedule_locations',
  'schedules',
  'gym_location_packages',
  'gym_location_classes',
  'gym_location_trainers',
  'attendances',
  'reminders',
  'reminder_events',
  'followups',
  'followup_recommendations',
  'followup_events',
  'staff_notifications',
  'customer_portal_link_hmac_key_versions',
  'customer_portal_link_codes',
  'customer_portal_link_claim_attempts',
  'customer_portal_registration_attempts',
  'authentication_login_failures',
  'authentication_login_reservations',
  'customer_audit_events',
  'attendance_operations',
  'attendance_events',
  'attendance_event_heads',
  'provenance_source_types',
  'provenance_writer_role_map',
  'provenance_write_gaps',
  'data_ingestion_batches',
  'data_ingestion_batch_attempts',
  'data_ingestion_batch_effects',
  'pgmigrations',
];

const fixtureReaderColumnGrants = [
  'GRANT SELECT (id, email, role, is_active, gym_location_id) ON TABLE public.users TO gymnasium_portal_test_reader',
  'GRANT SELECT (id, user_id) ON TABLE public.customers TO gymnasium_portal_test_reader',
  'GRANT SELECT (name, id) ON TABLE public.pgmigrations TO gymnasium_portal_test_reader',
  'GRANT SELECT (customer_id, event_type, actor_id, actor_role, source_type, changed_fields, after_state, recorded_at) ON TABLE public.customer_audit_events TO gymnasium_portal_test_reader',
  'GRANT SELECT (code_hmac, key_version, customer_id, issued_by, identity_verified_by, identity_verified_at, issued_at, consumed_at, revoked_at, expires_at) ON TABLE public.customer_portal_link_codes TO gymnasium_portal_test_reader',
  'GRANT SELECT (user_id, failed_at) ON TABLE public.customer_portal_link_claim_attempts TO gymnasium_portal_test_reader',
  'GRANT SELECT (fingerprint, attempted_at) ON TABLE public.customer_portal_registration_attempts TO gymnasium_portal_test_reader',
  'GRANT SELECT (id, status, sent_by, assigned_to, approved_by, approval_status) ON TABLE public.reminders TO gymnasium_portal_test_reader',
  'GRANT SELECT (reminder_id, event_type, performed_by, gym_location_id, created_at) ON TABLE public.reminder_events TO gymnasium_portal_test_reader',
  'GRANT SELECT (id, name, usage_type, archived_at) ON TABLE public.schedule_packages TO gymnasium_portal_test_reader',
  'GRANT SELECT (id, name, archived_at) ON TABLE public.schedule_classes TO gymnasium_portal_test_reader',
  'GRANT SELECT (package_id, gym_location_id, is_available) ON TABLE public.gym_location_packages TO gymnasium_portal_test_reader',
  'GRANT SELECT (class_id, gym_location_id, is_available) ON TABLE public.gym_location_classes TO gymnasium_portal_test_reader',
];

const validateMigrationOrder = () => {
  const migration8258Index = migrationFiles.indexOf(migration8258);
  const migration8259Index = migrationFiles.indexOf(migration8259);
  const migration8260Index = migrationFiles.indexOf(migration8260);
  const migration8261Index = migrationFiles.indexOf(migration8261);
  const migration8262Index = migrationFiles.indexOf(migration8262);
  const migration8263Index = migrationFiles.indexOf(migration8263);
  const migration8264Index = migrationFiles.indexOf(migration8264);
  const migration8265Index = migrationFiles.indexOf(migration8265);
  const migration8266Index = migrationFiles.indexOf(migration8266);
  const migration8267Index = migrationFiles.indexOf(migration8267);
  const migration8268Index = migrationFiles.indexOf(migration8268);
  const migration8269Index = migrationFiles.indexOf(migration8269);
  const migration8270Index = migrationFiles.indexOf(migration8270);
  const migration8271Index = migrationFiles.indexOf(migration8271);
  const migration8272Index = migrationFiles.indexOf(migration8272);
  const migration8273Index = migrationFiles.indexOf(migration8273);
  const migration8274Index = migrationFiles.indexOf(migration8274);
  const migration8275Index = migrationFiles.indexOf(migration8275);
  const migration8276Index = migrationFiles.indexOf(migration8276);
  const migration8277Index = migrationFiles.indexOf(migration8277);
  const migration8278Index = migrationFiles.indexOf(migration8278);
  const migration8279Index = migrationFiles.indexOf(migration8279);
  const migration8280Index = migrationFiles.indexOf(migration8280);
  const migration8281Index = migrationFiles.indexOf(migration8281);
  const migration8282Index = migrationFiles.indexOf(migration8282);
  const migration8283Index = migrationFiles.indexOf(migration8283);
  const migration8284Index = migrationFiles.indexOf(migration8284);
  const migration8285Index = migrationFiles.indexOf(migration8285);
  const migration8286Index = migrationFiles.indexOf(migration8286);
  if (
    migrationFiles.length !== 44
    || migration8258Index !== 15
    || migration8259Index !== 16
    || migration8260Index !== 17
    || migration8261Index !== 18
    || migration8262Index !== 19
    || migration8263Index !== 20
    || migration8264Index !== 21
    || migration8265Index !== 22
    || migration8266Index !== 23
    || migration8267Index !== 24
    || migration8268Index !== 25
    || migration8269Index !== 26
    || migration8270Index !== 27
    || migration8271Index !== 28
    || migration8272Index !== 29
    || migration8273Index !== 30
    || migration8274Index !== 31
    || migration8275Index !== 32
    || migration8276Index !== 33
    || migration8277Index !== 34
    || migration8278Index !== 35
    || migration8279Index !== 36
    || migration8280Index !== 37
    || migration8281Index !== 38
    || migration8282Index !== 39
    || migration8283Index !== 40
    || migration8284Index !== 41
    || migration8285Index !== 42
    || migration8286Index !== 43
  ) {
    throw new Error('Unexpected disposable migration order');
  }
}

const requireDisposableTarget = () => {
  if (
    process.env.PORTAL_TEST_DISPOSABLE_DATABASE_CONFIRMED !== 'YES'
    || process.env.PORTAL_TEST_CLEANUP_CONFIRMED !== 'YES'
    || host !== '127.0.0.1'
    || port !== 55441
    || typeof database !== 'string'
    || !/^gymnasium_portal_it_[a-z0-9_]{1,40}$/.test(database)
  ) {
    throw new Error('Disposable target confirmation failed');
  }
  for (const name of [
    'PORTAL_TEST_ADMIN_PASSWORD',
    'PORTAL_TEST_APP_PASSWORD',
    'PORTAL_TEST_SCHEDULER_PASSWORD',
    'PORTAL_TEST_USER_ADMIN_PASSWORD',
    'PORTAL_TEST_INSPECTOR_PASSWORD',
    'PORTAL_TEST_MIGRATOR_PASSWORD',
    'PORTAL_TEST_JWT_SECRET',
    'PORTAL_TEST_JWT_REFRESH_SECRET',
  ]) {
    if (!process.env[name]) throw new Error('Required test environment missing');
  }
  if (
    !keyConfiguration
    || !keyConfiguration['1']
    || !keyConfiguration['2']
  ) {
    throw new Error('Test HMAC configuration missing');
  }
}

const connect = async (options) => {
  const client = new Client({ connectionTimeoutMillis: 10000, ...options });
  clients.push(client);
  await client.connect();
  return client;
};

const createLoginRole = async (
  client,
  roleName,
  password,
  { noInherit = false } = {},
) => {
  const attributes = noInherit ? 'LOGIN NOINHERIT' : 'LOGIN';
  const statement = await client.query(
    `SELECT pg_catalog.format(
       'CREATE ROLE %I ${attributes} PASSWORD %L', $1::text, $2::text
     ) AS ddl`,
    [roleName, password],
  );
  await client.query(statement.rows[0].ddl);
};

const provisionUsingDeploymentCommand = () => {
  const provisionerUrl = new URL('postgresql://localhost/postgres');
  provisionerUrl.hostname = host;
  provisionerUrl.port = String(port);
  provisionerUrl.username = 'postgres';
  provisionerUrl.password = process.env.PORTAL_TEST_ADMIN_PASSWORD;

  const environment = {
    ...process.env,
    DATABASE_PROVISIONER_URL: provisionerUrl.toString(),
    DATABASE_NAME: database,
    GYMNASIUM_MIGRATOR_PASSWORD: process.env.PORTAL_TEST_MIGRATOR_PASSWORD,
    GYMNASIUM_APP_PASSWORD: process.env.PORTAL_TEST_APP_PASSWORD,
    GYMNASIUM_SCHEDULER_PASSWORD: process.env.PORTAL_TEST_SCHEDULER_PASSWORD,
    GYMNASIUM_USER_ADMIN_PASSWORD:
      process.env.PORTAL_TEST_USER_ADMIN_PASSWORD,
  };

  try {
    execFileSync(
      process.execPath,
      [resolve(backendDirectory, 'scripts', 'provision-database.js')],
      {
        cwd: backendDirectory,
        env: environment,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
  } catch (error) {
    throw new Error(
      `Official database provisioning command failed with exit code ${error.status ?? 'unknown'}`,
      { cause: error },
    );
  }
};

const grantTestPrivileges = async (client) => {
  await client.query(
    'GRANT USAGE ON SCHEMA public TO gymnasium_portal_test_reader',
  );
  for (const statement of fixtureReaderColumnGrants) {
    await client.query(statement);
  }
};

const appAclSignature = (snapshot) => JSON.stringify({
  tables: snapshot.tables
    .filter((entry) => entry.app)
    .map((entry) => `${entry.table_name}:${entry.privilege}`)
    .sort(),
  columns: snapshot.columns
    .filter((entry) => entry.role_name === 'gymnasium_app')
    .map((entry) => (
      `${entry.table_name}:${entry.column_name}:${entry.privilege_type}`
    ))
    .sort(),
  sequences: snapshot.sequences
    .filter((entry) => entry.app)
    .map((entry) => `${entry.sequence_name}:${entry.privilege}`)
    .sort(),
});

const readAclSnapshot = async (client) => {
  const roles = (await client.query(`
    SELECT pg_catalog.pg_get_userbyid(database_row.datdba) AS database_owner,
      owner_role.rolcanlogin AS owner_can_login,
      app_role.rolsuper AS app_is_superuser,
      app_role.rolbypassrls AS app_bypasses_rls,
      pg_catalog.pg_has_role(
        'gymnasium_app', 'gymnasium_owner', 'MEMBER'
      ) AS app_is_owner_member,
      pg_catalog.pg_has_role(
        'gymnasium_scheduler', 'gymnasium_owner', 'MEMBER'
      ) AS scheduler_is_owner_member,
      pg_catalog.pg_has_role(
        'gymnasium_user_admin', 'gymnasium_owner', 'MEMBER'
      ) AS user_admin_is_owner_member,
      pg_catalog.has_database_privilege(
        'gymnasium_portal_test_reader', current_database(), 'CONNECT'
      ) AS reader_can_connect
    FROM pg_catalog.pg_roles owner_role
    CROSS JOIN pg_catalog.pg_roles app_role
    CROSS JOIN pg_catalog.pg_database database_row
    WHERE owner_role.rolname = 'gymnasium_owner'
      AND app_role.rolname = 'gymnasium_app'
      AND database_row.datname = current_database()
  `)).rows[0];
  const tables = (await client.query(
    `SELECT relation.relname AS table_name,
       privilege.privilege,
       pg_catalog.has_table_privilege(
         'gymnasium_app', relation.oid, privilege.privilege
       ) AS app,
       pg_catalog.has_table_privilege(
         'gymnasium_portal_test_reader', relation.oid, privilege.privilege
       ) AS reader
     FROM pg_catalog.pg_class relation
     JOIN pg_catalog.pg_namespace namespace
       ON namespace.oid = relation.relnamespace
     CROSS JOIN unnest(ARRAY[
       'SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'
     ]::text[]) privilege(privilege)
     WHERE namespace.nspname = 'public'
       AND relation.relkind IN ('r', 'p')
       AND relation.relname = ANY($1::text[])
       AND (
         pg_catalog.has_table_privilege(
           'gymnasium_app', relation.oid, privilege.privilege
         )
         OR pg_catalog.has_table_privilege(
           'gymnasium_portal_test_reader', relation.oid, privilege.privilege
         )
       )
     ORDER BY relation.relname, privilege.privilege`,
    [aclTrackedTables],
  )).rows;
  const columns = (await client.query(
    `SELECT relation.relname AS table_name,
       attribute.attname AS column_name,
       role_row.rolname AS role_name,
       acl.privilege_type
     FROM pg_catalog.pg_class relation
     JOIN pg_catalog.pg_namespace namespace
       ON namespace.oid = relation.relnamespace
     JOIN pg_catalog.pg_attribute attribute
       ON attribute.attrelid = relation.oid
       AND attribute.attnum > 0
       AND NOT attribute.attisdropped
     CROSS JOIN LATERAL pg_catalog.aclexplode(attribute.attacl) acl
     JOIN pg_catalog.pg_roles role_row ON role_row.oid = acl.grantee
     WHERE namespace.nspname = 'public'
       AND relation.relkind IN ('r', 'p')
       AND relation.relname = ANY($1::text[])
       AND role_row.rolname IN ('gymnasium_app', 'gymnasium_portal_test_reader')
     ORDER BY relation.relname, attribute.attname, role_row.rolname,
       acl.privilege_type`,
    [aclTrackedTables],
  )).rows;
  const sequences = (await client.query(`
    SELECT relation.relname AS sequence_name, privilege.privilege,
      pg_catalog.has_sequence_privilege(
        'gymnasium_app', relation.oid, privilege.privilege
      ) AS app,
      pg_catalog.has_sequence_privilege(
        'gymnasium_portal_test_reader', relation.oid, privilege.privilege
      ) AS reader
    FROM pg_catalog.pg_class relation
    JOIN pg_catalog.pg_namespace namespace
      ON namespace.oid = relation.relnamespace
    CROSS JOIN unnest(ARRAY['USAGE', 'SELECT', 'UPDATE']::text[])
      privilege(privilege)
    WHERE namespace.nspname = 'public'
      AND relation.relkind = 'S'
      AND (
        pg_catalog.has_sequence_privilege(
          'gymnasium_app', relation.oid, privilege.privilege
        )
        OR pg_catalog.has_sequence_privilege(
          'gymnasium_portal_test_reader', relation.oid, privilege.privilege
        )
      )
    ORDER BY relation.relname, privilege.privilege
  `)).rows;
  return { roles, tables, columns, sequences };
};

const insertCustomerPortalFixtures = async (client) => {
  await client.query(`
    INSERT INTO public.customer_portal_link_hmac_key_versions (
      key_version, can_issue, can_verify
    )
    VALUES (2, FALSE, TRUE)
  `);
  const locationA = (await client.query(
    `SELECT id FROM public.gym_locations
     WHERE name = ANY($1::text[]) AND status = 'active'
     ORDER BY CASE WHEN name = 'Gymnasyum Bintaro' THEN 0 ELSE 1 END
     LIMIT 1`,
    [['Gymnasyum Bintaro', 'Gymnasium Bintaro']],
  )).rows[0];
  if (!locationA) throw new Error('Default test location missing');

  const locationB = (await client.query(
    `INSERT INTO public.gym_locations (id, name, status)
     VALUES ($1, 'Portal QA Location B', 'active')
     RETURNING id`,
    [fixtures.locationBId],
  )).rows[0];
  const ptPackage = (await client.query(
    `SELECT id, name FROM public.schedule_packages
     WHERE usage_type = 'personal_training' AND archived_at IS NULL
     ORDER BY name LIMIT 1`,
  )).rows[0];
  const groupPackage = (await client.query(
    `SELECT id, name FROM public.schedule_packages
     WHERE usage_type = 'group_class' AND archived_at IS NULL
     ORDER BY name LIMIT 1`,
  )).rows[0];
  const groupClass = (await client.query(
    `SELECT id FROM public.schedule_classes
     WHERE archived_at IS NULL ORDER BY name LIMIT 1`,
  )).rows[0];
  if (!ptPackage || !groupPackage || !groupClass) {
    throw new Error('Schedule master fixtures missing');
  }

  await client.query(
    `INSERT INTO public.gym_location_packages (gym_location_id, package_id)
     VALUES ($1, $2), ($1, $3)
     ON CONFLICT (gym_location_id, package_id) DO NOTHING`,
    [locationB.id, ptPackage.id, groupPackage.id],
  );
  await client.query(
    `INSERT INTO public.gym_location_classes (gym_location_id, class_id)
     VALUES ($1, $2)
     ON CONFLICT (gym_location_id, class_id) DO NOTHING`,
    [locationB.id, groupClass.id],
  );

  const userRows = [
    [fixtures.issuerSpvId, 'Portal QA Issuer', 'portal-qa-issuer@example.test', 'spv', locationA.id],
    [fixtures.staffId, 'Portal QA Staff', 'portal-qa-staff@example.test', 'staff', locationA.id],
    [fixtures.outsideSpvId, 'Portal QA Outside SPV', 'portal-qa-outside@example.test', 'spv', locationB.id],
    [fixtures.postWindowCustomerId, 'Portal QA Window Customer', 'portal-qa-window@example.test', 'customer', null],
  ];
  for (const [id, name, email, role, locationId] of userRows) {
    await client.query(
      `INSERT INTO public.users (
         id, name, email, password_hash, role, is_active, gym_location_id,
         whatsapp_number, email_verified_at
       )
       VALUES ($1, $2, $3, 'test-fixture-password-not-used', $4, TRUE, $5,
         '18005550001', clock_timestamp())`,
      [id, name, email, role, locationId],
    );
  }

  const expiredCustomer = (await client.query(
    `INSERT INTO public.customers (
       id, name, email, phone, membership_package, membership_end,
       contact_permission, status, created_by, membership_package_id
     )
     VALUES (
       $1,
       'Portal QA Expired Code Customer', 'portal-qa-expired@example.test',
       '18005550002', $2, CURRENT_DATE + 30, TRUE, 'active', $3, $4
     )
     RETURNING id`,
    [
      fixtures.expiredCustomerId,
      ptPackage.name,
      fixtures.issuerSpvId,
      ptPackage.id,
    ],
  )).rows[0];
  const expiredDigest = createHmac(
    'sha256',
    Buffer.from(keyConfiguration['1'], 'base64'),
  )
    .update(fixtures.expiredCode, 'utf8')
    .digest();
  await client.query(
    `WITH fixture_clock AS MATERIALIZED (
       SELECT pg_catalog.clock_timestamp() AS base_time
     )
     INSERT INTO public.customer_portal_link_codes (
       customer_id, code_hmac, key_version, issued_by,
       identity_verified_by, identity_verified_at, issued_at, expires_at
     )
     SELECT $1, $2::bytea, 1, $3, $3,
       fixture_clock.base_time - interval '30 minutes',
       fixture_clock.base_time - interval '30 minutes',
       fixture_clock.base_time - interval '15 minutes'
     FROM fixture_clock`,
    [
      expiredCustomer.id,
      `\\x${expiredDigest.toString('hex')}`,
      fixtures.issuerSpvId,
    ],
  );
  await client.query(
    `INSERT INTO public.customer_portal_link_claim_attempts (user_id, failed_at)
     VALUES ($1, ARRAY[
       clock_timestamp() - interval '16 minutes',
       clock_timestamp() - interval '17 minutes',
       clock_timestamp() - interval '18 minutes',
       clock_timestamp() - interval '19 minutes',
       clock_timestamp() - interval '20 minutes'
     ]::timestamptz[])`,
    [fixtures.postWindowCustomerId],
  );
};

const verifyMigrationHistory = async (client) => {
  await client.query('BEGIN READ ONLY');
  try {
    const identity = (await client.query(
      `SELECT current_database() AS database_name,
         current_setting('server_version_num')::integer AS server_version_num`,
    )).rows[0];
    const history = (await client.query(
      `SELECT COUNT(*) FILTER (
           WHERE name = '1794981438259_add-customer-portal-linking'
         )::integer AS migration_8259,
         COUNT(*) FILTER (
           WHERE name = '1794981438260_fix-customer-portal-claim-rate-limit'
         )::integer AS migration_8260,
         COUNT(*) FILTER (
           WHERE name = '1794981438261_fix-customer-portal-claim-unnest'
         )::integer AS migration_8261,
         COUNT(*) FILTER (
           WHERE name = '1794981438262_fix-customer-portal-issue-unnest'
         )::integer AS migration_8262,
         COUNT(*) FILTER (
           WHERE name = '1794981438263_create-trusted-attendance-checkin'
         )::integer AS migration_8263,
         COUNT(*) FILTER (
           WHERE name = '1794981438264_add-trusted-attendance-status-events'
         )::integer AS migration_8264,
         COUNT(*) FILTER (
           WHERE name = '1794981438265_revoke-runtime-global-schedule-master-writes'
         )::integer AS migration_8265,
         COUNT(*) FILTER (
           WHERE name = '1794981438266_add-customer-registration-rate-limit'
         )::integer AS migration_8266,
         COUNT(*) FILTER (
           WHERE name = '1794981438267_add-ai-priority-classification-primitives'
         )::integer AS migration_8267,
         COUNT(*) FILTER (
           WHERE name = '1794981438268_add-genai-draft-event-metadata'
         )::integer AS migration_8268,
         COUNT(*) FILTER (
           WHERE name = '1794981438269_provision-reminder-scheduler-runtime'
         )::integer AS migration_8269,
         COUNT(*) FILTER (
           WHERE name = '1794981438270_provision-customer-portal-api-runtime'
         )::integer AS migration_8270,
         COUNT(*) FILTER (
           WHERE name = '1794981438271_provision-employee-dashboard-reminder-runtime'
         )::integer AS migration_8271,
         COUNT(*) FILTER (
           WHERE name = '1794981438272_scope-customer-attendance-read-acl'
         )::integer AS migration_8272,
         COUNT(*) FILTER (
           WHERE name = '1794981438273_grant-schedule-master-archive-read'
         )::integer AS migration_8273,
         COUNT(*) FILTER (
           WHERE name = '1794981438274_grant-schedule-location-mapping-read'
         )::integer AS migration_8274,
         COUNT(*) FILTER (
           WHERE name = '1794981438275_provision-schedule-location-write-runtime'
         )::integer AS migration_8275,
         COUNT(*) FILTER (
           WHERE name = '1794981438276_enforce-customer-phone-account-policy'
         )::integer AS migration_8276,
         COUNT(*) FILTER (
           WHERE name = '1794981438277_grant-phone-normalizer-to-user-admin'
         )::integer AS migration_8277,
         COUNT(*) FILTER (
           WHERE name = '1794981438278_grant-customer-account-created-at-read'
         )::integer AS migration_8278,
         COUNT(*) FILTER (
           WHERE name = '1794981438279_grant-followup-recommendation-draft-write'
         )::integer AS migration_8279,
         COUNT(*) FILTER (
           WHERE name = '1794981438280_grant-followup-event-insert'
         )::integer AS migration_8280,
         COUNT(*) FILTER (
           WHERE name = '1794981438281_grant-reminder-list-read'
         )::integer AS migration_8281,
         COUNT(*) FILTER (
           WHERE name = '1794981438282_grant-followup-review-write'
         )::integer AS migration_8282,
         COUNT(*) FILTER (
           WHERE name = '1794981438283_grant-reminder-event-read'
         )::integer AS migration_8283,
         COUNT(*) FILTER (
           WHERE name = '1794981438284_add-authentication-login-rate-limit'
         )::integer AS migration_8284,
         COUNT(*) FILTER (
           WHERE name = '1794981438285_register-customer-without-portal-code'
         )::integer AS migration_8285,
         COUNT(*) FILTER (
           WHERE name = '1794981438286_add-correlation-to-customer-registration'
         )::integer AS migration_8286,
         COUNT(*)::integer AS total_migrations
       FROM public.pgmigrations`,
    )).rows[0];
    if (
      identity.database_name !== database
      || identity.server_version_num !== 180006
      || history.migration_8259 !== 1
      || history.migration_8260 !== 1
      || history.migration_8261 !== 1
      || history.migration_8262 !== 1
      || history.migration_8263 !== 1
      || history.migration_8264 !== 1
      || history.migration_8265 !== 1
      || history.migration_8266 !== 1
      || history.migration_8267 !== 1
      || history.migration_8268 !== 1
      || history.migration_8269 !== 1
      || history.migration_8270 !== 1
      || history.migration_8271 !== 1
      || history.migration_8272 !== 1
      || history.migration_8273 !== 1
      || history.migration_8274 !== 1
      || history.migration_8275 !== 1
      || history.migration_8276 !== 1
      || history.migration_8277 !== 1
      || history.migration_8278 !== 1
      || history.migration_8279 !== 1
      || history.migration_8280 !== 1
      || history.migration_8281 !== 1
      || history.migration_8282 !== 1
      || history.migration_8283 !== 1
      || history.migration_8284 !== 1
      || history.migration_8285 !== 1
      || history.migration_8286 !== 1
      || history.total_migrations !== 44
    ) {
      throw new Error('Disposable migration history verification failed');
    }
    const roles = (await client.query(`
      SELECT
        NOT owner_role.rolcanlogin AS owner_is_no_login,
        app_role.rolcanlogin AS app_is_login,
        scheduler_role.rolcanlogin AS scheduler_is_login,
        user_admin_role.rolcanlogin AS user_admin_is_login,
        NOT user_admin_role.rolinherit AS user_admin_is_no_inherit,
        migrator_role.rolcanlogin AS migrator_is_login,
        NOT migrator_role.rolinherit AS migrator_is_no_inherit,
        pg_catalog.pg_has_role(
          'gymnasium_migrator', 'gymnasium_owner', 'MEMBER'
        ) AS migrator_is_owner_member,
        pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        ) AS app_is_owner_member,
        pg_catalog.pg_has_role(
          'gymnasium_scheduler', 'gymnasium_owner', 'MEMBER'
        ) AS scheduler_is_owner_member,
        pg_catalog.pg_has_role(
          'gymnasium_user_admin', 'gymnasium_owner', 'MEMBER'
        ) AS user_admin_is_owner_member,
        pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_scheduler', 'MEMBER'
        ) AS app_is_scheduler_member,
        pg_catalog.pg_has_role(
          'gymnasium_scheduler', 'gymnasium_user_admin', 'MEMBER'
        ) AS scheduler_is_user_admin_member,
        pg_catalog.pg_has_role(
          'gymnasium_user_admin', 'gymnasium_app', 'MEMBER'
        ) AS user_admin_is_app_member,
        pg_catalog.pg_get_userbyid(database_row.datdba)
          = 'gymnasium_owner' AS database_owned_by_owner
      FROM pg_catalog.pg_roles AS owner_role
      CROSS JOIN pg_catalog.pg_roles AS app_role
      CROSS JOIN pg_catalog.pg_roles AS scheduler_role
      CROSS JOIN pg_catalog.pg_roles AS user_admin_role
      CROSS JOIN pg_catalog.pg_roles AS migrator_role
      CROSS JOIN pg_catalog.pg_database AS database_row
      WHERE owner_role.rolname = 'gymnasium_owner'
        AND app_role.rolname = 'gymnasium_app'
        AND scheduler_role.rolname = 'gymnasium_scheduler'
        AND user_admin_role.rolname = 'gymnasium_user_admin'
        AND migrator_role.rolname = 'gymnasium_migrator'
        AND database_row.datname = current_database()
    `)).rows[0];
    if (
      !roles
      || !roles.owner_is_no_login
      || !roles.app_is_login
      || !roles.scheduler_is_login
      || !roles.user_admin_is_login
      || !roles.user_admin_is_no_inherit
      || !roles.migrator_is_login
      || !roles.migrator_is_no_inherit
      || !roles.migrator_is_owner_member
      || roles.app_is_owner_member
      || roles.scheduler_is_owner_member
      || roles.user_admin_is_owner_member
      || roles.app_is_scheduler_member
      || roles.scheduler_is_user_admin_member
      || roles.user_admin_is_app_member
      || !roles.database_owned_by_owner
    ) {
      throw new Error('Disposable database role ownership verification failed');
    }
  } finally {
    await client.query('ROLLBACK');
  }
};

const main = async () => {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Customer Portal integration bootstrap is disabled in production.');
  }
  requireDisposableTarget();
  validateMigrationOrder();
  stage = 'test-role-and-database-bootstrap';
  const bootstrap = await connect({
    host,
    port,
    database: 'postgres',
    user: 'postgres',
    password: process.env.PORTAL_TEST_ADMIN_PASSWORD,
  });
  await bootstrap.query("SET password_encryption = 'scram-sha-256'");
  await createLoginRole(
    bootstrap,
    'gymnasium_portal_test_reader',
    process.env.PORTAL_TEST_INSPECTOR_PASSWORD,
    { noInherit: true },
  );
  await bootstrap.end();

  stage = 'official-database-provisioning';
  provisionUsingDeploymentCommand();
  stage = 'test-privileges-and-fixtures';
  const testDatabase = await connect({
    host,
    port,
    database,
    user: 'postgres',
    password: process.env.PORTAL_TEST_ADMIN_PASSWORD,
  });
  const baselineAcl = await readAclSnapshot(testDatabase);
  if (
    baselineAcl.roles?.database_owner !== 'gymnasium_owner'
    || baselineAcl.roles.owner_can_login
    || baselineAcl.roles.app_is_superuser
    || baselineAcl.roles.app_bypasses_rls
    || baselineAcl.roles.app_is_owner_member
    || baselineAcl.roles.scheduler_is_owner_member
    || baselineAcl.roles.user_admin_is_owner_member
  ) {
    throw new Error('Official provisioning baseline ACL verification failed');
  }
  console.log(`ACL_BASELINE_OFFICIAL=${JSON.stringify(baselineAcl)}`);
  await grantTestPrivileges(testDatabase);
  await testDatabase.query(
    `SELECT pg_catalog.format(
       'GRANT CONNECT ON DATABASE %I TO gymnasium_portal_test_reader',
       $1::text
     ) AS ddl`,
    [database],
  ).then(async ({ rows }) => {
    await testDatabase.query(rows[0].ddl);
  });
  const fixtureAcl = await readAclSnapshot(testDatabase);
  const fixtureGrants = {
    app: { tableGrants: [], columnGrants: [], sequenceGrants: [] },
    testReader: {
      connect: true,
      columnSelects: fixtureReaderColumnGrants,
    },
  };
  console.log(`ACL_FIXTURE_ADDITIONS=${JSON.stringify(fixtureGrants)}`);
  console.log(`ACL_EFFECTIVE_DURING_TEST=${JSON.stringify(fixtureAcl)}`);
  if (appAclSignature(baselineAcl) !== appAclSignature(fixtureAcl)) {
    throw new Error('Test fixture unexpectedly changed gymnasium_app ACL');
  }
  const baselineTablePrivileges = new Set(baselineAcl.tables
    .filter((entry) => entry.app)
    .map((entry) => `${entry.table_name}:${entry.privilege}`));
  const baselineColumnPrivileges = new Set(baselineAcl.columns
    .filter((entry) => entry.role_name === 'gymnasium_app')
    .map((entry) => (
      `${entry.table_name}:${entry.column_name}:${entry.privilege_type}`
    )));
  const appInternalAccess = fixtureAcl.tables.filter((entry) => (
    entry.app
    && [
      'customer_portal_link_hmac_key_versions',
      'customer_portal_link_codes',
      'customer_portal_link_claim_attempts',
      'customer_portal_registration_attempts',
      'customer_audit_events',
      'attendance_operations',
      'attendance_events',
      'attendance_event_heads',
      'provenance_write_gaps',
      'data_ingestion_batches',
      'data_ingestion_batch_attempts',
      'data_ingestion_batch_effects',
      'pgmigrations',
    ].includes(entry.table_name)
    && !baselineTablePrivileges.has(
      `${entry.table_name}:${entry.privilege}`,
    )
  ));
  const readerPrivateAccess = fixtureAcl.tables.filter((entry) => (
    entry.reader
    && [
      'attendances',
      'attendance_operations',
      'attendance_events',
      'attendance_event_heads',
      'customer_portal_link_hmac_key_versions',
      'provenance_write_gaps',
      'data_ingestion_batches',
      'data_ingestion_batch_attempts',
      'data_ingestion_batch_effects',
    ].includes(entry.table_name)
  ));
  const protectedTableNames = [
    'customer_portal_link_hmac_key_versions',
    'customer_portal_link_codes',
    'customer_portal_link_claim_attempts',
    'customer_portal_registration_attempts',
    'customer_audit_events',
    'attendance_operations',
    'attendance_events',
    'attendance_event_heads',
    'provenance_write_gaps',
    'data_ingestion_batches',
    'data_ingestion_batch_attempts',
    'data_ingestion_batch_effects',
    'pgmigrations',
  ];
  const appInternalColumnAccess = fixtureAcl.columns.filter((entry) => (
    entry.role_name === 'gymnasium_app'
    && protectedTableNames.includes(entry.table_name)
    && !baselineColumnPrivileges.has(
      `${entry.table_name}:${entry.column_name}:${entry.privilege_type}`,
    )
  ));
  const readerPrivateColumnAccess = fixtureAcl.columns.filter((entry) => (
    entry.role_name === 'gymnasium_portal_test_reader'
    && [
      'attendances',
      'attendance_operations',
      'attendance_events',
      'attendance_event_heads',
      'customer_portal_link_hmac_key_versions',
      'provenance_write_gaps',
      'data_ingestion_batches',
      'data_ingestion_batch_attempts',
      'data_ingestion_batch_effects',
    ].includes(entry.table_name)
  ));
  if (
    appInternalAccess.length
    || readerPrivateAccess.length
    || appInternalColumnAccess.length
    || readerPrivateColumnAccess.length
  ) {
    throw new Error('Fixture ACL unexpectedly exposes internal or private tables');
  }
  await insertCustomerPortalFixtures(testDatabase);
  stage = 'migration-history-verification';
  await verifyMigrationHistory(testDatabase);
  const userAdminRuntime = await connect({
    host,
    port,
    database,
    user: 'gymnasium_user_admin',
    password: process.env.PORTAL_TEST_USER_ADMIN_PASSWORD,
  });
  try {
    const userAdminAccess = (await userAdminRuntime.query(`
      SELECT session_user,
        pg_catalog.has_column_privilege(
          current_user, 'public.users', 'role', 'INSERT'
        ) AS can_create_role,
        pg_catalog.has_column_privilege(
          current_user, 'public.users', 'role', 'UPDATE'
        ) AS can_update_role,
        pg_catalog.has_column_privilege(
          current_user, 'public.users', 'password_hash', 'SELECT'
        ) AS can_read_password_hash,
        pg_catalog.has_table_privilege(
          current_user, 'public.users', 'DELETE'
        ) AS can_delete_users,
        pg_catalog.pg_has_role(
          current_user, 'gymnasium_owner', 'MEMBER'
        ) AS is_owner_member
    `)).rows[0];
    if (
      userAdminAccess.session_user !== 'gymnasium_user_admin'
      || !userAdminAccess.can_create_role
      || !userAdminAccess.can_update_role
      || userAdminAccess.can_read_password_hash
      || userAdminAccess.can_delete_users
      || userAdminAccess.is_owner_member
    ) {
      throw new Error('User-admin runtime login or ACL verification failed');
    }
  } finally {
    await userAdminRuntime.end();
  }
  await testDatabase.end();
  console.log('BOOTSTRAP=PASS official-provisioning=PASS migrations=44 portal-fixtures=ready');
};

const secretEnvironmentNames = [
  'PORTAL_TEST_ADMIN_PASSWORD',
  'PORTAL_TEST_APP_PASSWORD',
  'PORTAL_TEST_SCHEDULER_PASSWORD',
  'PORTAL_TEST_USER_ADMIN_PASSWORD',
  'PORTAL_TEST_INSPECTOR_PASSWORD',
  'PORTAL_TEST_MIGRATOR_PASSWORD',
  'PORTAL_TEST_HMAC_KEYS_JSON',
  'PORTAL_TEST_JWT_SECRET',
  'PORTAL_TEST_JWT_REFRESH_SECRET',
  'PGPASSWORD_APP',
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  'CUSTOMER_PORTAL_HMAC_KEYS_JSON',
];

const redactSecrets = (value) => {
  let redacted = String(value ?? '');
  for (const name of secretEnvironmentNames) {
    const secret = process.env[name];
    if (secret) redacted = redacted.split(secret).join('[REDACTED]');
  }
  return redacted;
};

let failureDetails = null;
try {
  await main();
} catch (error) {
  failureDetails = {
    stage,
    migration: currentMigration,
    sqlstate: error.code || null,
    message: redactSecrets(error.message || error.name || 'Unknown error'),
    detail: error.detail ? redactSecrets(error.detail) : null,
    hint: error.hint ? redactSecrets(error.hint) : null,
  };
  process.exitCode = 1;
} finally {
  for (const client of clients) {
    if (!client.ended) {
      try {
        await client.end();
      } catch {
        process.exitCode = 1;
      }
    }
  }
}

if (failureDetails) {
  console.error(`BOOTSTRAP=FAIL ${JSON.stringify(failureDetails)}`);
}
