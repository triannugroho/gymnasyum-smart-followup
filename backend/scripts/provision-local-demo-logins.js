import 'dotenv/config';
import bcrypt from 'bcrypt';
import { randomInt } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pool, {
  closeUserAdminPool,
  getUserAdminPool,
} from '../src/config/database.js';

const demoAccounts = {
  admin: {
    name: 'Local Demo Admin',
    email: 'gymnasyum.demo.admin@example.com',
    role: 'admin',
  },
  spv: {
    name: 'Local Demo SPV',
    email: 'gymnasyum.demo.spv@example.com',
    role: 'spv',
  },
  customer: {
    name: 'Local Demo Customer',
    email: 'gymnasyum.demo.customer@example.com',
    role: 'customer',
  },
};

const DEMO_PASSWORD = '12345678';

const isLoopbackHost = (host) => [
  'localhost',
  '127.0.0.1',
  '::1',
].includes(host?.toLowerCase());

const verifyLocalDatabase = async () => {
  if (
    process.env.NODE_ENV === 'production'
    || !isLoopbackHost(process.env.PGHOST)
    || process.env.PGPORT !== '5432'
    || process.env.PGDATABASE !== 'gymnasyum_db'
  ) {
    throw new Error('Demo provisioning only supports localhost:5432/gymnasyum_db.');
  }

  const result = await pool.query(`
    SELECT current_database() AS database_name,
      current_setting('port') AS port,
      inet_server_addr()::text AS server_address
  `);
  const database = result.rows[0];
  const serverHost = database.server_address?.split('/')[0];

  if (
    database.database_name !== 'gymnasyum_db'
    || database.port !== '5432'
    || !isLoopbackHost(serverHost)
  ) {
    throw new Error('Connected database is not the expected local Gymnasyum database.');
  }
};

const createDemoPassword = () => DEMO_PASSWORD;

const ensureEmployee = async ({
  account,
  passwordHash,
  gymLocationId,
}) => {
  const userAdminPool = getUserAdminPool();
  const existing = await userAdminPool.query(
    `SELECT id, role FROM users WHERE lower(email) = $1`,
    [account.email],
  );

  if (existing.rowCount && existing.rows[0].role !== account.role) {
    throw new Error('A reserved local demo email is assigned to a different role.');
  }

  if (existing.rowCount) {
    await userAdminPool.query(
      `UPDATE users
       SET name = $1, password_hash = $2, is_active = TRUE,
         gym_location_id = $3, updated_at = clock_timestamp()
       WHERE id = $4`,
      [
        account.name,
        passwordHash,
        gymLocationId,
        existing.rows[0].id,
      ],
    );
    return;
  }

  await userAdminPool.query(
    `INSERT INTO users (name, email, password_hash, role, gym_location_id)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      account.name,
      account.email,
      passwordHash,
      account.role,
      gymLocationId,
    ],
  );
};

const ensureCustomer = async ({ account, passwordHash }) => {
  const existing = await pool.query(
    `SELECT id, role FROM users WHERE lower(email) = $1`,
    [account.email],
  );

  if (existing.rowCount && existing.rows[0].role !== 'customer') {
    throw new Error('The reserved local demo customer email has a different role.');
  }

  if (!existing.rowCount) {
    const phone = `+628${randomInt(1_000_000_000, 9_999_999_999)}`;
    await pool.query(
      `SELECT * FROM public.register_customer_account($1, $2, $3, $4)`,
      [
        account.name,
        account.email,
        passwordHash,
        phone,
      ],
    );
    return;
  }

  const customerId = existing.rows[0].id;
  const profile = await pool.query(
    `SELECT id FROM customers
     WHERE user_id = $1 AND status = 'active'
     LIMIT 1`,
    [customerId],
  );

  if (!profile.rowCount) {
    throw new Error('The local demo customer account has no active customer profile.');
  }

  await pool.query(
    `UPDATE users
     SET password_hash = $1, is_active = TRUE,
       gender = NULL, address = NULL,
       emergency_contact_name = NULL, emergency_contact_phone = NULL,
       profile_photo = NULL, profile_photo_mime_type = NULL,
       updated_at = clock_timestamp()
     WHERE id = $2`,
    [passwordHash, customerId],
  );
};

const updateLocalFrontendEnvironment = async (credentials) => {
  const envPath = fileURLToPath(
    new URL('../../frontend/.env.development.local', import.meta.url),
  );
  const ownedKeys = new Set([
    'VITE_DEMO_LOGIN_ENABLED',
    'VITE_DEMO_ADMIN_EMAIL',
    'VITE_DEMO_ADMIN_PASSWORD',
    'VITE_DEMO_SPV_EMAIL',
    'VITE_DEMO_SPV_PASSWORD',
    'VITE_DEMO_CUSTOMER_EMAIL',
    'VITE_DEMO_CUSTOMER_PASSWORD',
  ]);
  let previousContent = '';

  try {
    previousContent = await readFile(envPath, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const retainedLines = previousContent
    .split(/\r?\n/)
    .filter((line) => {
      const key = line.match(/^([A-Z0-9_]+)\s*=/)?.[1];
      return !ownedKeys.has(key);
    });
  const demoLines = [
    'VITE_DEMO_LOGIN_ENABLED=true',
    `VITE_DEMO_ADMIN_EMAIL=${demoAccounts.admin.email}`,
    `VITE_DEMO_ADMIN_PASSWORD=${credentials.admin}`,
    `VITE_DEMO_SPV_EMAIL=${demoAccounts.spv.email}`,
    `VITE_DEMO_SPV_PASSWORD=${credentials.spv}`,
    `VITE_DEMO_CUSTOMER_EMAIL=${demoAccounts.customer.email}`,
    `VITE_DEMO_CUSTOMER_PASSWORD=${credentials.customer}`,
  ];
  const content = [...retainedLines, ...demoLines].filter(Boolean).join('\n') + '\n';

  await writeFile(envPath, content, { encoding: 'utf8', mode: 0o600 });
};

const main = async () => {
  await verifyLocalDatabase();

  const locations = await pool.query(
    `SELECT id FROM gym_locations
     WHERE status = 'active'
     ORDER BY name, id
     LIMIT 1`,
  );
  if (!locations.rowCount) {
    throw new Error('An active local gym location is required for the demo SPV.');
  }

  const credentials = Object.fromEntries(
    Object.keys(demoAccounts).map((role) => [role, createDemoPassword()]),
  );
  const passwordHashes = Object.fromEntries(
    await Promise.all(
      Object.entries(credentials).map(async ([role, password]) => [
        role,
        await bcrypt.hash(password, 10),
      ]),
    ),
  );

  await ensureEmployee({
    account: demoAccounts.admin,
    passwordHash: passwordHashes.admin,
    gymLocationId: null,
  });
  await ensureEmployee({
    account: demoAccounts.spv,
    passwordHash: passwordHashes.spv,
    gymLocationId: locations.rows[0].id,
  });
  await ensureCustomer({
    account: demoAccounts.customer,
    passwordHash: passwordHashes.customer,
  });
  await updateLocalFrontendEnvironment(credentials);

  console.log(
    'Local demo login accounts are ready. Credentials were stored only in the ignored frontend/.env.development.local file; restart Vite if it is already running.',
  );
};

try {
  await main();
} catch (error) {
  console.error('Failed to provision local demo logins.');
  if (error.code) console.error(`Error code: ${error.code}`);
  process.exitCode = 1;
} finally {
  await pool.end();
  await closeUserAdminPool();
}
