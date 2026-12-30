import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import '../../../config/environment.js';

const isLocalDatabase = (
  process.env.PGHOST === 'localhost'
  && process.env.PGPORT === '5432'
  && process.env.PGDATABASE === 'gymnasyum_db'
);

test('runtime app role can update schedule membership links used during approval', {
  skip: !isLocalDatabase
    || !process.env.PGPASSWORD_APP
    ? 'Local gymnasyum_db runtime credentials are required.'
    : false,
}, async () => {
  const client = new pg.Client({
    host: process.env.PGHOST,
    port: Number(process.env.PGPORT),
    user: 'gymnasium_app',
    password: process.env.PGPASSWORD_APP,
    database: process.env.PGDATABASE,
  });
  await client.connect();
  try {
    const target = await client.query(
      `SELECT id
       FROM schedule_members
       WHERE membership_id IS NOT NULL
       LIMIT 1`,
    );
    if (!target.rowCount) {
      await client.query(
        `UPDATE schedule_members
         SET membership_id = membership_id
         WHERE FALSE`,
      );
      return;
    }
    await client.query('BEGIN');
    const result = await client.query(
      `UPDATE schedule_members
       SET membership_id = membership_id
       WHERE id = $1
       RETURNING id`,
      [target.rows[0].id],
    );
    assert.equal(result.rowCount, 1);
    await client.query('ROLLBACK');
  } finally {
    await client.end();
  }
});
