import { readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { runner } from 'node-pg-migrate';
import '../src/config/environment.js';
import { grantCustomerPortalBaselineRead } from '../src/config/database-provisioning.js';
import { resolveDatabaseProvisioningConfig } from '../src/config/database-provisioning-config.js';

const { Client } = pg;
const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const migrationDirectory = resolve(scriptDirectory, '../migrations');
const portalMigration = '1794981438259_add-customer-portal-linking.js';

const roleDefinitions = [
  { name: 'gymnasium_owner', login: false, inherit: true },
  { name: 'gymnasium_migrator', login: true, password: 'GYMNASIUM_MIGRATOR_PASSWORD' },
  { name: 'gymnasium_app', login: true, password: 'GYMNASIUM_APP_PASSWORD' },
  { name: 'gymnasium_scheduler', login: true, password: 'GYMNASIUM_SCHEDULER_PASSWORD' },
  { name: 'gymnasium_user_admin', login: true, password: 'GYMNASIUM_USER_ADMIN_PASSWORD' },
  { name: 'gymnasium_ml', login: false },
];

const requireEnvironment = () => (
  resolveDatabaseProvisioningConfig(process.env)
);

const connectionUrl = (provisionerUrl, database, user, password) => {
  const url = new URL(provisionerUrl);
  url.pathname = `/${database}`;
  if (user) url.username = user;
  if (password) url.password = password;
  return url.toString();
};

const executeFormatted = async (client, format, values) => {
  const result = await client.query(
    'SELECT pg_catalog.format($1::text, VARIADIC $2::text[]) AS statement',
    [format, values],
  );
  await client.query(result.rows[0].statement);
};

const ensureRoles = async (client, rolePasswords) => {
  for (const role of roleDefinitions) {
    const existing = await client.query(
      'SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = $1',
      [role.name],
    );
    if (existing.rowCount === 0) {
      await executeFormatted(
        client,
        'CREATE ROLE %I',
        [role.name],
      );
    }

    const login = role.login ? 'LOGIN' : 'NOLOGIN';
    const inheritance = role.inherit ? 'INHERIT' : 'NOINHERIT';
    const passwordClause = role.password ? ' PASSWORD %L' : '';
    const format = (
      `ALTER ROLE %I WITH ${login} ${inheritance} NOSUPERUSER NOCREATEDB `
      + `NOCREATEROLE NOREPLICATION NOBYPASSRLS${passwordClause}`
    );
    const values = [role.name];
    if (role.password) {
      const passwordName = {
        GYMNASIUM_MIGRATOR_PASSWORD: 'migrator',
        GYMNASIUM_APP_PASSWORD: 'app',
        GYMNASIUM_SCHEDULER_PASSWORD: 'scheduler',
        GYMNASIUM_USER_ADMIN_PASSWORD: 'userAdmin',
      }[role.password];
      values.push(rolePasswords[passwordName]);
    }
    await executeFormatted(client, format, values);
  }

  await client.query(`
    REVOKE gymnasium_owner FROM
      gymnasium_migrator, gymnasium_app, gymnasium_scheduler,
      gymnasium_user_admin;
    GRANT gymnasium_owner TO gymnasium_migrator;
    REVOKE gymnasium_app FROM
      gymnasium_migrator, gymnasium_scheduler, gymnasium_user_admin;
    REVOKE gymnasium_scheduler FROM
      gymnasium_migrator, gymnasium_app, gymnasium_user_admin;
    REVOKE gymnasium_user_admin FROM
      gymnasium_migrator, gymnasium_app, gymnasium_scheduler;
    REVOKE gymnasium_migrator FROM
      gymnasium_app, gymnasium_scheduler, gymnasium_user_admin;
  `);

  const roles = await client.query(`
    SELECT role_row.rolname,
      role_row.rolcanlogin,
      role_row.rolinherit,
      role_row.rolsuper,
      role_row.rolcreatedb,
      role_row.rolcreaterole,
      role_row.rolreplication,
      role_row.rolbypassrls
    FROM pg_catalog.pg_roles AS role_row
    WHERE role_row.rolname = ANY($1::name[])
  `, [roleDefinitions.map((role) => role.name)]);
  if (roles.rowCount !== roleDefinitions.length) {
    throw new Error('Database provisioning role verification failed');
  }

  const invalidRole = roles.rows.find((role) => {
    const definition = roleDefinitions.find((item) => item.name === role.rolname);
    return role.rolcanlogin !== definition.login
      || role.rolinherit !== Boolean(definition.inherit)
      || role.rolsuper
      || role.rolcreatedb
      || role.rolcreaterole
      || role.rolreplication
      || role.rolbypassrls;
  });
  if (invalidRole) {
    throw new Error(`Unexpected elevated or invalid attributes on ${invalidRole.rolname}`);
  }

  const memberships = await client.query(`
    SELECT member_role.rolname AS member,
      granted_role.rolname AS granted,
      membership.admin_option
    FROM pg_catalog.pg_auth_members AS membership
    JOIN pg_catalog.pg_roles AS member_role
      ON member_role.oid = membership.member
    JOIN pg_catalog.pg_roles AS granted_role
      ON granted_role.oid = membership.roleid
    WHERE member_role.rolname = ANY($1::name[])
      AND NOT (
        member_role.rolname = 'gymnasium_migrator'
        AND granted_role.rolname = 'gymnasium_owner'
        AND NOT membership.admin_option
      )
  `, [roleDefinitions.map((role) => role.name)]);
  if (memberships.rowCount > 0) {
    throw new Error('Unexpected database role membership remains after provisioning');
  }
};

const transferExistingObjectOwnership = async (
  provisionerUrl,
  database,
  previousOwner,
) => {
  if (previousOwner !== 'postgres') {
    throw new Error(
      `Owner adoption is restricted to databases currently owned by postgres; found ${previousOwner}`,
    );
  }

  const adoption = new Client({
    connectionString: connectionUrl(provisionerUrl, database),
    connectionTimeoutMillis: 10000,
  });
  await adoption.connect();
  try {
    const identity = await adoption.query(`
      SELECT session_user AS login_role,
        role_row.rolsuper AS is_superuser
      FROM pg_catalog.pg_roles AS role_row
      WHERE role_row.rolname = session_user
    `);
    if (!identity.rows[0]?.is_superuser) {
      throw new Error('Owner adoption requires a local superuser connection');
    }

    await adoption.query('BEGIN');
    try {
      const relations = await adoption.query(`
        SELECT namespace.nspname AS schema_name,
          relation.relname AS object_name,
          relation.relkind AS object_kind
        FROM pg_catalog.pg_class AS relation
        JOIN pg_catalog.pg_namespace AS namespace
          ON namespace.oid = relation.relnamespace
        WHERE namespace.nspname NOT IN (
          'pg_catalog', 'information_schema', 'pg_toast'
        )
          AND relation.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
          AND relation.relowner = (
            SELECT oid FROM pg_catalog.pg_roles WHERE rolname = $1
          )
          AND NOT EXISTS (
            SELECT 1
            FROM pg_catalog.pg_depend AS dependency
            WHERE dependency.classid = 'pg_catalog.pg_class'::regclass
              AND dependency.objid = relation.oid
              AND dependency.deptype = 'e'
          )
        ORDER BY namespace.nspname, relation.relname
      `, [previousOwner]);
      const relationCommands = {
        r: 'ALTER TABLE %I.%I OWNER TO %I',
        p: 'ALTER TABLE %I.%I OWNER TO %I',
        v: 'ALTER VIEW %I.%I OWNER TO %I',
        m: 'ALTER MATERIALIZED VIEW %I.%I OWNER TO %I',
        f: 'ALTER FOREIGN TABLE %I.%I OWNER TO %I',
        S: 'ALTER SEQUENCE %I.%I OWNER TO %I',
      };
      for (const relation of relations.rows) {
        await executeFormatted(
          adoption,
          relationCommands[relation.object_kind],
          [relation.schema_name, relation.object_name, 'gymnasium_owner'],
        );
      }

      const routines = await adoption.query(`
        SELECT namespace.nspname AS schema_name,
          routine.proname AS object_name,
          pg_catalog.pg_get_function_identity_arguments(routine.oid)
            AS identity_arguments
        FROM pg_catalog.pg_proc AS routine
        JOIN pg_catalog.pg_namespace AS namespace
          ON namespace.oid = routine.pronamespace
        WHERE namespace.nspname NOT IN (
          'pg_catalog', 'information_schema', 'pg_toast'
        )
          AND routine.proowner = (
            SELECT oid FROM pg_catalog.pg_roles WHERE rolname = $1
          )
          AND NOT EXISTS (
            SELECT 1
            FROM pg_catalog.pg_depend AS dependency
            WHERE dependency.classid = 'pg_catalog.pg_proc'::regclass
              AND dependency.objid = routine.oid
              AND dependency.deptype = 'e'
          )
        ORDER BY namespace.nspname, routine.proname
      `, [previousOwner]);
      for (const routine of routines.rows) {
        await executeFormatted(
          adoption,
          'ALTER ROUTINE %I.%I(%s) OWNER TO %I',
          [
            routine.schema_name,
            routine.object_name,
            routine.identity_arguments,
            'gymnasium_owner',
          ],
        );
      }

      const types = await adoption.query(`
        SELECT namespace.nspname AS schema_name,
          type_row.typname AS object_name,
          type_row.typtype AS type_kind
        FROM pg_catalog.pg_type AS type_row
        JOIN pg_catalog.pg_namespace AS namespace
          ON namespace.oid = type_row.typnamespace
        WHERE namespace.nspname NOT IN (
          'pg_catalog', 'information_schema', 'pg_toast'
        )
          AND type_row.typtype NOT IN ('c', 'p')
          AND type_row.typrelid = 0
          AND type_row.typelem = 0
          AND type_row.typowner = (
            SELECT oid FROM pg_catalog.pg_roles WHERE rolname = $1
          )
          AND NOT EXISTS (
            SELECT 1
            FROM pg_catalog.pg_depend AS dependency
            WHERE dependency.classid = 'pg_catalog.pg_type'::regclass
              AND dependency.objid = type_row.oid
              AND dependency.deptype = 'e'
          )
        ORDER BY namespace.nspname, type_row.typname
      `, [previousOwner]);
      for (const type of types.rows) {
        const command = type.type_kind === 'd'
          ? 'ALTER DOMAIN %I.%I OWNER TO %I'
          : 'ALTER TYPE %I.%I OWNER TO %I';
        await executeFormatted(
          adoption,
          command,
          [type.schema_name, type.object_name, 'gymnasium_owner'],
        );
      }

      const schemas = await adoption.query(`
        SELECT namespace.nspname AS schema_name
        FROM pg_catalog.pg_namespace AS namespace
        WHERE namespace.nspname NOT IN (
          'pg_catalog', 'information_schema', 'pg_toast'
        )
          AND namespace.nspowner = (
            SELECT oid FROM pg_catalog.pg_roles WHERE rolname = $1
          )
        ORDER BY namespace.nspname
      `, [previousOwner]);
      for (const schema of schemas.rows) {
        await executeFormatted(
          adoption,
          'ALTER SCHEMA %I OWNER TO %I',
          [schema.schema_name, 'gymnasium_owner'],
        );
      }
      await adoption.query('COMMIT');
    } catch (error) {
      await adoption.query('ROLLBACK');
      throw error;
    }
  } finally {
    await adoption.end();
  }
};

const ensureDatabase = async (
  client,
  database,
  provisionerUrl,
  adoptExistingDatabaseOwner,
) => {
  const result = await client.query(
    `SELECT pg_catalog.pg_get_userbyid(database_row.datdba) AS owner
     FROM pg_catalog.pg_database AS database_row
     WHERE database_row.datname = $1`,
    [database],
  );
  if (result.rowCount === 0) {
    const currentUser = (await client.query(
      'SELECT current_user AS role_name',
    )).rows[0].role_name;
    const membership = await client.query(
      `SELECT pg_catalog.pg_has_role(
         $1::name, 'gymnasium_owner', 'MEMBER'
       ) AS is_owner_member`,
      [currentUser],
    );
    const addedMembership = !membership.rows[0].is_owner_member;
    if (addedMembership) {
      await executeFormatted(
        client,
        'GRANT gymnasium_owner TO %I',
        [currentUser],
      );
    }
    try {
      await executeFormatted(
        client,
        'CREATE DATABASE %I OWNER gymnasium_owner',
        [database],
      );
    } finally {
      if (addedMembership) {
        await executeFormatted(
          client,
          'REVOKE gymnasium_owner FROM %I',
          [currentUser],
        );
      }
    }
  } else if (result.rows[0].owner !== 'gymnasium_owner') {
    if (!adoptExistingDatabaseOwner) {
      throw new Error(
        `Database ${database} must be owned by gymnasium_owner; found ${result.rows[0].owner}`,
      );
    }
    await transferExistingObjectOwnership(
      provisionerUrl,
      database,
      result.rows[0].owner,
    );
    await executeFormatted(
      client,
      'ALTER DATABASE %I OWNER TO %I',
      [database, 'gymnasium_owner'],
    );
    const ownerCheck = await client.query(
      `SELECT pg_catalog.pg_get_userbyid(datdba) AS owner
       FROM pg_catalog.pg_database WHERE datname = $1`,
      [database],
    );
    if (ownerCheck.rows[0]?.owner !== 'gymnasium_owner') {
      throw new Error('Database owner adoption verification failed');
    }
  }

  await executeFormatted(
    client,
    'REVOKE ALL ON DATABASE %I FROM PUBLIC',
    [database],
  );
  await executeFormatted(
    client,
    'GRANT CONNECT ON DATABASE %I TO gymnasium_migrator, gymnasium_app, gymnasium_scheduler, gymnasium_user_admin',
    [database],
  );
  await executeFormatted(
    client,
    'REVOKE CREATE, TEMPORARY ON DATABASE %I FROM gymnasium_migrator, gymnasium_app, gymnasium_scheduler, gymnasium_user_admin',
    [database],
  );
};

const ensureSchemaPrivileges = async (client) => {
  await client.query(`
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    REVOKE CREATE ON SCHEMA public
      FROM gymnasium_app, gymnasium_scheduler, gymnasium_user_admin;
    GRANT USAGE ON SCHEMA public TO gymnasium_app;
  `);
};

const getMigrationFiles = async () => {
  const files = (await readdir(migrationDirectory))
    .filter((name) => /^\d+_.+\.js$/.test(name))
    .sort();
  if (!files.includes(portalMigration)) {
    throw new Error(`Required migration ${portalMigration} was not found`);
  }
  return files;
};

const getAppliedMigrations = async (client) => {
  const table = await client.query(
    "SELECT pg_catalog.to_regclass('public.pgmigrations') AS migration_table",
  );
  if (!table.rows[0].migration_table) return [];
  return (await client.query(
    'SELECT name FROM public.pgmigrations ORDER BY id',
  )).rows.map((row) => row.name);
};

const applyMigrations = async (client, files) => {
  const applied = await getAppliedMigrations(client);
  if (
    applied.length > files.length
    || applied.some((name, index) => name !== files[index].replace(/\.js$/, ''))
  ) {
    throw new Error('Database migration history is not a valid ordered prefix');
  }

  const options = {
    dbClient: client,
    dir: migrationDirectory,
    direction: 'up',
    singleTransaction: false,
    advisoryLockMode: 'fail',
    migrationsSchema: 'public',
    migrationsTable: 'pgmigrations',
    log: (message) => console.log(message),
  };
  for (let index = applied.length; index < files.length; index += 1) {
    const migration = files[index];
    if (migration === portalMigration) {
      await grantCustomerPortalBaselineRead(client);
      console.log('Provisioned gymnasium_app SELECT on public.customers before migration 8259');
    }
    const result = await runner({ ...options, count: 1 });
    if (result.length !== 1) {
      throw new Error(`Expected exactly one migration to run: ${migration}`);
    }
  }
};

const verifyProvisionedDatabase = async (client, database) => {
  const result = await client.query(`
    SELECT session_user AS login_role,
      current_user AS effective_role,
      current_database() AS database_name,
      pg_catalog.pg_get_userbyid(database_row.datdba) AS database_owner,
      pg_catalog.has_schema_privilege(
        'gymnasium_app', 'public', 'USAGE'
      ) AS app_has_schema_usage,
      pg_catalog.has_schema_privilege(
        'gymnasium_app', 'public', 'CREATE'
      ) AS app_has_schema_create,
      pg_catalog.has_table_privilege(
        'gymnasium_app', 'public.customers', 'SELECT'
      ) AS app_has_table_level_customers_select,
      pg_catalog.has_table_privilege(
        'gymnasium_app', 'public.attendances', 'SELECT'
      ) AS app_has_table_level_attendances_select,
      (
        SELECT pg_catalog.bool_and(pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.customers', expected.column_name, 'SELECT'
        ))
        FROM pg_catalog.unnest(ARRAY[
          'id', 'name', 'email', 'phone', 'gender', 'address',
          'status', 'user_id', 'created_at', 'updated_at'
        ]::text[]) AS expected(column_name)
      ) AS app_has_required_customer_columns,
      (
        SELECT pg_catalog.bool_and(pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.attendances', expected.column_name, 'SELECT'
        ))
        FROM pg_catalog.unnest(ARRAY[
          'id', 'schedule_id', 'customer_id', 'recorded_by',
          'checked_in_at', 'created_at', 'status', 'notes'
        ]::text[]) AS expected(column_name)
      ) AS app_has_required_attendance_columns,
      pg_catalog.pg_has_role(
        'gymnasium_app', 'gymnasium_owner', 'MEMBER'
      ) AS app_is_owner_member,
      pg_catalog.pg_has_role(
        'gymnasium_scheduler', 'gymnasium_owner', 'MEMBER'
      ) AS scheduler_is_owner_member,
      pg_catalog.pg_has_role(
        'gymnasium_user_admin', 'gymnasium_owner', 'MEMBER'
      ) AS user_admin_is_owner_member
    FROM pg_catalog.pg_database AS database_row
    WHERE database_row.datname = current_database()
  `);
  const state = result.rows[0];
  if (
    !state
    || state.login_role !== 'gymnasium_migrator'
    || state.effective_role !== 'gymnasium_owner'
    || state.database_name !== database
    || state.database_owner !== 'gymnasium_owner'
    || !state.app_has_schema_usage
    || state.app_has_schema_create
    || state.app_has_table_level_customers_select
    || state.app_has_table_level_attendances_select
    || !state.app_has_required_customer_columns
    || !state.app_has_required_attendance_columns
    || state.app_is_owner_member
    || state.scheduler_is_owner_member
    || state.user_admin_is_owner_member
  ) {
    throw new Error('Final database ownership, role separation, or ACL verification failed');
  }
};

const main = async () => {
  const {
    database,
    provisionerUrl,
    rolePasswords,
    adoptExistingDatabaseOwner,
  } = requireEnvironment();
  const provisioner = new Client({
    connectionString: connectionUrl(provisionerUrl, 'postgres'),
    connectionTimeoutMillis: 10000,
  });
  await provisioner.connect();
  try {
    await ensureRoles(provisioner, rolePasswords);
    await ensureDatabase(
      provisioner,
      database,
      provisionerUrl,
      adoptExistingDatabaseOwner,
    );
  } finally {
    await provisioner.end();
  }

  const migrator = new Client({
    connectionString: connectionUrl(
      provisionerUrl,
      database,
      'gymnasium_migrator',
      rolePasswords.migrator,
    ),
    connectionTimeoutMillis: 10000,
  });
  await migrator.connect();
  try {
    await migrator.query('SET ROLE gymnasium_owner');
    await ensureSchemaPrivileges(migrator);
    const migrationFiles = await getMigrationFiles();
    await applyMigrations(migrator, migrationFiles);
    await verifyProvisionedDatabase(migrator, database);
  } finally {
    await migrator.end();
  }
  console.log(`Database provisioning complete: ${database}`);
};

main().catch((error) => {
  console.error('Database provisioning failed:', error.message);
  process.exitCode = 1;
});
