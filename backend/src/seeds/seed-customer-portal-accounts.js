import 'dotenv/config';
import bcrypt from 'bcrypt';
import pool, { closeUserAdminPool, getUserAdminPool } from '../config/database.js';
import { normalizeCustomerPhone } from '../utils/customer-phone.js';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const databaseName = 'gymnasyum_db';
const officialLocationNames = {
  Bintaro: 'Gymnasium Bintaro',
  Kemang: 'Gymnasium Kemang',
  Galaxy: 'Gymnasyum Galaxy',
};
export const customers = [
  {
    name: 'Nanda Permata',
    email: 'nanda.permata95@gmail.com',
    phone: '6281292003311',
    address: 'Jl. Bintaro Tengah Blok N2 No. 10, Tangerang Selatan',
    location: 'Bintaro',
  },
  {
    name: 'Ilham Fauzi',
    email: 'ilham.fauzi92@gmail.com',
    phone: '6281392003312',
    address: 'Jl. Kemang Selatan VIII No. 22, Jakarta Selatan',
    location: 'Kemang',
  },
  {
    name: 'Vina Oktaviani',
    email: 'vina.oktaviani98@gmail.com',
    phone: '6285792003313',
    address: 'Jl. Ampera Raya No. 55, Jakarta Selatan',
    location: 'Kemang',
  },
  {
    name: 'Galih Prakoso',
    email: 'galih.prakoso89@gmail.com',
    phone: '6281292003314',
    address: 'Jl. Pulo Sirih Utama Blok FE No. 14, Bekasi Selatan',
    location: 'Galaxy',
  },
  {
    name: 'Cindy Larasati',
    email: 'cindy.larasati96@gmail.com',
    phone: '6282192003315',
    address: 'Jl. Nusa Indah Blok D4 No. 27, Grand Galaxy City, Bekasi',
    location: 'Galaxy',
  },
  {
    name: 'Raka Pratama Wijaya',
    email: 'raka.wijaya94@gmail.com',
    phone: '6281287412031',
    address: 'Jl. Bintaro Utama 3A No. 14, Pondok Karya, Tangerang Selatan',
    location: 'Bintaro',
  },
  {
    name: 'Salsa Nabila Putri',
    email: 'salsanabila.putri@gmail.com',
    phone: '6281319048821',
    address: 'Jl. Kesehatan Raya No. 27, Bintaro, Pesanggrahan, Jakarta Selatan',
    location: 'Bintaro',
  },
  {
    name: 'Bima Sakti Nugroho',
    email: 'bima.nugroho88@gmail.com',
    phone: '6285772194402',
    address: 'Komp. Bintaro Jaya Sektor 5, Jl. Mandar Utama Blok DC2 No. 8',
    location: 'Bintaro',
  },
  {
    name: 'Dinda Maharani',
    email: 'dinda.maharani97@gmail.com',
    phone: '6281290347715',
    address: 'Jl. Cendrawasih Raya No. 42, Sawah Lama, Ciputat, Tangerang Selatan',
    location: 'Bintaro',
  },
  {
    name: 'Reza Mahendra',
    email: 'reza.mahendra89@gmail.com',
    phone: '6281384529012',
    address: 'Jl. Kemang Timur No. 31, Bangka, Mampang Prapatan, Jakarta Selatan',
    location: 'Kemang',
  },
  {
    name: 'Clarissa Putri Utami',
    email: 'clarissa.utami98@gmail.com',
    phone: '6281298734120',
    address: 'Jl. Ampera Raya No. 18, Ragunan, Pasar Minggu, Jakarta Selatan',
    location: 'Kemang',
  },
  {
    name: 'Farhan Fadillah',
    email: 'farhan.fadillah91@gmail.com',
    phone: '6282114568930',
    address: 'Jl. Bangka XI No. 9, Pela Mampang, Mampang Prapatan, Jakarta Selatan',
    location: 'Kemang',
  },
  {
    name: 'Nadia Kusuma Wardani',
    email: 'nadia.wardani95@gmail.com',
    phone: '6281388201149',
    address: 'Jl. Galaxy Raya Blok H No. 12, Jakasetia, Bekasi Selatan',
    location: 'Galaxy',
  },
  {
    name: 'Gilang Ramadhan',
    email: 'gilang.ramadhan90@gmail.com',
    phone: '6285691034578',
    address: 'Jl. Boulevard Barat Raya Blok RGA No. 25, Grand Galaxy City, Bekasi',
    location: 'Galaxy',
  },
  {
    name: 'Tari Anggraini',
    email: 'tari.anggraini96@gmail.com',
    phone: '6281210983364',
    address: 'Jl. Taman Aster Blok N3 No. 7, Jakasetia, Bekasi Selatan',
    location: 'Galaxy',
  },
];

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
    [Object.values(officialLocationNames)],
  );
  const locationsByName = new Map(
    result.rows.map((location) => [location.name, location.id]),
  );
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
       customer.address, customer.status,
       EXISTS (
         SELECT 1
         FROM public.customer_memberships membership
         WHERE membership.customer_id = customer.id
       ) AS has_membership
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
  && !profile.has_membership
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
          COUNT(*) FILTER (
            WHERE NOT EXISTS (
              SELECT 1
              FROM public.customer_memberships membership
              WHERE membership.customer_id = customer.id
            )
          )::int AS without_membership,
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
      || verification.rows[0].without_membership !== customers.length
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
