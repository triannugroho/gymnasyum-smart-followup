import 'dotenv/config';
import bcrypt from 'bcrypt';
import pool, { closeUserAdminPool, getUserAdminPool } from '../config/database.js';
import { normalizeCustomerPhone } from '../utils/customer-phone.js';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { demoMembers } from './demo-members.js';

const databaseName = 'gymnasyum_db';
const officialLocationNames = {
  Bintaro: 'Gymnasyum Bintaro',
  Kemang: 'Gymnasyum Kemang',
  Galaxy: 'Gymnasyum Galaxy',
};
const legacyLocationNames = {
  'Gymnasium Bintaro': 'Gymnasyum Bintaro',
  'Gymnasium Kemang': 'Gymnasyum Kemang',
  'Gymnasium Galaxy': 'Gymnasyum Galaxy',
};
export const customers = demoMembers.map(({
  name,
  email,
  phone,
  address,
  location,
}) => ({
  name,
  email,
  phone,
  address,
  location,
}));

const verifyDisposableTarget = async (client) => {
  if (
    process.env.NODE_ENV === 'production'
    || process.env.PGHOST !== 'localhost'
    || process.env.PGPORT !== '5432'
    || process.env.PGDATABASE !== databaseName
    || process.env.GYMNASIUM_PRIMARY_DATABASE_CONFIRM !== databaseName
  ) {
    throw new Error(
      'Customer account seed requires explicit confirmation for gymnasyum_db on localhost:5432.',
    );
  }

  const result = await client.query(`
    SELECT current_database() AS database,
      current_user AS role,
      inet_server_addr()::text AS server_address,
      inet_server_port() AS server_port,
      (
        inet_server_addr() <<= '127.0.0.0/8'::inet
        OR inet_server_addr() <<= '::1/128'::inet
      ) AS local_server
  `);
  const target = result.rows[0];
  if (
    target.database !== databaseName
    || target.role !== 'gymnasium_app'
    || target.server_port !== 5432
    || !target.local_server
  ) {
    throw new Error(
      'Customer account seed refused: connection is not the confirmed local application database.',
    );
  }
}

const getActiveLocations = async (client) => {
  const result = await client.query(
    `SELECT id, name
     FROM public.gym_locations
     WHERE status = 'active'
       AND name = ANY($1::text[])`,
    [[
      ...Object.values(officialLocationNames),
      ...Object.keys(legacyLocationNames),
    ]],
  );
  const locationsByName = new Map();
  for (const location of result.rows) {
    const canonicalName = legacyLocationNames[location.name] || location.name;
    if (
      locationsByName.has(canonicalName)
      && locationsByName.get(canonicalName) !== location.id
    ) {
      throw new Error(`Multiple active database locations map to ${canonicalName}.`);
    }
    locationsByName.set(canonicalName, location.id);
  }
  if (locationsByName.size !== Object.keys(officialLocationNames).length) {
    throw new Error('All three official active locations are required for portal accounts.');
  }
  return locationsByName;
};

const findExistingAccount = async (client, email) => {
  const result = await client.query(
    `SELECT id, role, is_active, name, gym_location_id
     FROM public.users
     WHERE pg_catalog.lower(email) = $1`,
    [email.toLowerCase()],
  );
  return result.rows[0] || null;
};

const findExistingCustomer = async (client, email) => {
  const result = await client.query(
    `SELECT customer.id, customer.user_id, customer.name, customer.phone,
       customer.address, customer.status
     FROM public.customers customer
     WHERE pg_catalog.lower(customer.email) = $1`,
    [email.toLowerCase()],
  );
  return result.rows[0] || null;
};

const accountMatches = (existing, profile, customer, locationId) => (
  existing.role === 'customer'
  && existing.is_active
  && existing.name === customer.name
  && profile.user_id === existing.id
  && profile.name === customer.name
  && profile.status === 'active'
  && normalizeCustomerPhone(profile.phone) === customer.phone
  && profile.address === customer.address
  && existing.gym_location_id === locationId
);

const createCustomer = async (client, customer, locationId, passwordHash) => {
  await client.query('BEGIN');
  try {
    const result = await client.query(
      `SELECT *
       FROM public.register_customer_account($1, $2, $3, $4, $5)`,
      [
        customer.name,
        customer.email,
        passwordHash,
        customer.phone,
        locationId,
      ],
    );
    const registration = result.rows[0];
    const addressResult = await client.query(
      `UPDATE public.customers
       SET address = $1,
           updated_at = pg_catalog.clock_timestamp()
       WHERE id = $2
         AND user_id = $3`,
      [customer.address, registration.customer_id, registration.user_id],
    );
    if (addressResult.rowCount !== 1) {
      throw new Error('Registered Customer profile address was not saved.');
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
};

const seed = async () => {
  const client = await pool.connect();
  try {
    await verifyDisposableTarget(client);
    const userAdminClient = getUserAdminPool();
    const userAdminTarget = await userAdminClient.query(`
      SELECT current_database() AS database,
        current_user AS role,
        inet_server_port() AS server_port,
        (
          inet_server_addr() <<= '127.0.0.0/8'::inet
          OR inet_server_addr() <<= '::1/128'::inet
        ) AS local_server
    `);
    if (
      userAdminTarget.rows[0].database !== databaseName
      || userAdminTarget.rows[0].role !== 'gymnasium_user_admin'
      || userAdminTarget.rows[0].server_port !== 5432
      || !userAdminTarget.rows[0].local_server
    ) {
      throw new Error('Customer account seed refused: user-admin connection target is invalid.');
    }

    const locations = await getActiveLocations(client);
    let created = 0;
    let alreadyPresent = 0;

    for (const customer of customers) {
      customer.phone = normalizeCustomerPhone(customer.phone);
      const locationId = locations.get(
        officialLocationNames[customer.location],
      );
      const existing = await findExistingAccount(
        userAdminClient,
        customer.email,
      );
      const profile = await findExistingCustomer(client, customer.email);
      if (existing || profile) {
        if (
          !existing
          || !profile
          || !accountMatches(existing, profile, customer, locationId)
        ) {
          throw new Error(
            'An account with a requested email exists but does not match the fixture.',
          );
        }
        alreadyPresent += 1;
        continue;
      }

      const passwordHash = await bcrypt.hash('12345678', 12);
      await createCustomer(client, customer, locationId, passwordHash);
      created += 1;
    }

    const verification = await client.query(
      `SELECT COUNT(*)::int AS account_count,
          COUNT(*) FILTER (WHERE customer.address IS NOT NULL)::int AS addresses,
          COUNT(DISTINCT account.gym_location_id)::int AS locations
       FROM public.users AS account
       JOIN public.customers AS customer ON customer.user_id = account.id
       WHERE account.role = 'customer'
         AND pg_catalog.lower(account.email) = ANY($1::text[])`,
      [customers.map(({ email }) => email)],
    );
    const { account_count: accountCount, addresses, locations: locationCount } =
      verification.rows[0];
    if (
      accountCount !== customers.length
      || addresses !== customers.length
      || locationCount !== Object.keys(officialLocationNames).length
    ) {
      throw new Error('Customer account fixture verification did not match all expected records.');
    }

    console.log(
      `Customer portal fixtures verified: ${created} created, `
      + `${alreadyPresent} already present, ${accountCount} total across 3 locations.`,
    );
  } finally {
    client.release();
    await closeUserAdminPool();
    await pool.end();
  }
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  seed().catch((error) => {
    console.error('Customer portal account fixture failed:', error.message);
    process.exitCode = 1;
  });
}
