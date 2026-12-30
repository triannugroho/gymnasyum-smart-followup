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

test('runtime app role can replace membership columns for class approval', {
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
    await client.query('BEGIN');
    const target = await client.query(
      `SELECT id
       FROM customer_memberships
       WHERE status = 'active'
         AND gym_location_id IS NOT NULL
         AND membership_package_id IS NOT NULL
         AND membership_class_id IS NOT NULL
         AND trainer_id IS NOT NULL
       LIMIT 1`,
    );
    if (!target.rowCount) {
      await client.query('ROLLBACK');
      return;
    }

    const result = await client.query(
      `UPDATE customer_memberships
       SET gym_location_id = gym_location_id,
         membership_package_id = membership_package_id,
         membership_class_id = membership_class_id,
         trainer_id = trainer_id,
         membership_start = membership_start,
         membership_end = membership_end,
         session_quota = session_quota,
         status = status,
         updated_at = NOW(),
         created_by = created_by,
         session_usage_started_at = session_usage_started_at,
         package_name_snapshot = package_name_snapshot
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

test('membership approval parameters accept null and filled class targets', {
  skip: !isLocalDatabase
    || !process.env.PGPASSWORD
    ? 'Local gymnasyum_db owner credentials are required.'
    : false,
}, async () => {
  const client = new pg.Client({
    host: process.env.PGHOST,
    port: Number(process.env.PGPORT),
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE,
  });

  test('class approval persists a one-day membership and selected schedule link', {
    skip: !isLocalDatabase
      || !process.env.PGPASSWORD
      ? 'Local gymnasyum_db owner credentials are required.'
      : false,
  }, async () => {
    const client = new pg.Client({
      host: process.env.PGHOST,
      port: Number(process.env.PGPORT),
      user: process.env.PGUSER,
      password: process.env.PGPASSWORD,
      database: process.env.PGDATABASE,
    });
    await client.connect();
    try {
      await client.query('BEGIN');
      const source = await client.query(
        `SELECT schedule.id AS "scheduleId",
           schedule.class_id AS "classId",
           schedule.gym_location_id AS "locationId",
           schedule.trainer_id AS "trainerId",
           schedule.starts_at AS "startsAt",
           customer.id AS "customerId",
           customer.user_id AS "userId"
         FROM schedules schedule
         JOIN schedule_classes schedule_class
           ON schedule_class.id = schedule.class_id
         JOIN customers customer
           ON customer.status = 'active'
         WHERE schedule.status = 'scheduled'
           AND schedule.deleted_at IS NULL
           AND schedule.starts_at > NOW()
           AND NOT EXISTS (
             SELECT 1
             FROM schedule_members schedule_member
             WHERE schedule_member.schedule_id = schedule.id
               AND schedule_member.customer_id = customer.id
               AND schedule_member.removed_at IS NULL
           )
         LIMIT 1`,
      );
      if (!source.rowCount) {
        await client.query('ROLLBACK');
        return;
      }

      const values = source.rows[0];
      const membership = await client.query(
        `INSERT INTO customer_memberships (
           customer_id, gym_location_id, membership_package_id,
           membership_class_id, trainer_id, membership_start,
           membership_end, session_quota, contact_permission, status,
           created_by, session_usage_started_at
         )
         VALUES (
           $1::uuid, $2::uuid, NULL, $3::uuid, $4::uuid,
           ($5::timestamptz AT TIME ZONE 'Asia/Jakarta')::date,
           ($5::timestamptz AT TIME ZONE 'Asia/Jakarta')::date,
           1, FALSE, 'active', $6::uuid, $5::timestamptz
         )
         RETURNING id, membership_package_id AS "packageId",
           membership_class_id AS "classId", membership_start AS "startDate",
           membership_end AS "endDate", session_quota AS "sessionQuota"`,
        [
          values.customerId,
          values.locationId,
          values.classId,
          values.trainerId,
          values.startsAt,
          values.userId,
        ],
      );
      assert.equal(membership.rows[0].packageId, null);
      assert.equal(membership.rows[0].classId, values.classId);
      assert.equal(membership.rows[0].sessionQuota, 1);
      assert.equal(
        membership.rows[0].startDate.toISOString().slice(0, 10),
        membership.rows[0].endDate.toISOString().slice(0, 10),
      );

      const booking = await client.query(
        `INSERT INTO schedule_members (
           schedule_id, customer_id, membership_id
         )
         VALUES ($1::uuid, $2::uuid, $3::uuid)
         RETURNING id`,
        [values.scheduleId, values.customerId, membership.rows[0].id],
      );
      assert.equal(booking.rowCount, 1);

      const conflict = await client.query(
        `SELECT 1
         FROM schedule_members schedule_member
         JOIN schedules existing_schedule
           ON existing_schedule.id = schedule_member.schedule_id
         WHERE schedule_member.customer_id = $1::uuid
           AND schedule_member.removed_at IS NULL
           AND existing_schedule.starts_at = $2::timestamptz
           AND existing_schedule.id <> $3::uuid
         LIMIT 1`,
        [values.customerId, values.startsAt, values.scheduleId],
      );
      assert.equal(conflict.rowCount, 0);
      await client.query('ROLLBACK');
    } finally {
      await client.end();
    }
  });
  await client.connect();
  try {
    await client.query('BEGIN');
    const source = await client.query(
      `SELECT membership.id, membership.customer_id, membership.gym_location_id,
         membership.membership_package_id, membership.membership_class_id,
         membership.trainer_id, membership.session_quota, membership.created_by
       FROM customer_memberships membership
       WHERE membership.status = 'active'
         AND membership.gym_location_id IS NOT NULL
         AND membership.membership_package_id IS NOT NULL
         AND membership.trainer_id IS NOT NULL
       LIMIT 1`,
    );
    if (!source.rowCount) {
      await client.query('ROLLBACK');
      return;
    }

    const values = source.rows[0];
    for (const targetClassId of [null, values.membership_class_id]) {
      const result = await client.query(
        `WITH approval_date AS (
           SELECT clock_timestamp() AS started_at,
             (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date AS start_date
         )
         INSERT INTO customer_memberships (
           customer_id, gym_location_id, membership_package_id,
           membership_class_id, trainer_id, membership_start,
           membership_end, session_quota, contact_permission, status,
           created_by, session_usage_started_at
         )
         SELECT $1::uuid, $2::uuid, $3::uuid, $7::uuid, $4::uuid,
           approval_date.start_date,
           (approval_date.start_date + INTERVAL '1 year')::date,
           $5::integer, FALSE, 'active', $6::uuid, approval_date.started_at
         FROM approval_date
         RETURNING id`,
        [
           values.customer_id,
          values.gym_location_id,
          values.membership_package_id,
          values.trainer_id,
          values.session_quota,
           values.created_by,
          targetClassId,
        ],
      );
      assert.equal(result.rowCount, 1);
    }

    const updateResult = await client.query(
      `UPDATE customer_memberships
       SET gym_location_id = $2::uuid,
         membership_package_id = $3::uuid,
         membership_class_id = $7::uuid,
         trainer_id = $4::uuid,
         session_quota = $5::integer,
         created_by = $6::uuid,
         status = 'active',
         updated_at = NOW()
       WHERE id = $8::uuid
         AND customer_id = $1::uuid
       RETURNING id`,
      [
        values.customer_id,
        values.gym_location_id,
        values.membership_package_id,
        values.trainer_id,
        values.session_quota,
        values.created_by,
        null,
        values.id,
      ],
    );
    assert.equal(updateResult.rowCount, 1);
    await client.query('ROLLBACK');
  } finally {
    await client.end();
  }
});

test('active memberships can share one customer, location, and package', {
  skip: !isLocalDatabase
    || !process.env.PGPASSWORD
    ? 'Local gymnasyum_db owner credentials are required.'
    : false,
}, async () => {
  const client = new pg.Client({
    host: process.env.PGHOST,
    port: Number(process.env.PGPORT),
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE,
  });
  await client.connect();
  try {
    await client.query('BEGIN');
    const source = await client.query(
      `SELECT customer_id, gym_location_id, membership_package_id,
         membership_class_id, trainer_id, membership_start, membership_end,
         session_quota, created_by, session_usage_started_at
       FROM customer_memberships
       WHERE status = 'active'
         AND gym_location_id IS NOT NULL
         AND membership_package_id IS NOT NULL
       LIMIT 1`,
    );
    if (!source.rowCount) {
      await client.query('ROLLBACK');
      return;
    }

    const result = await client.query(
      `INSERT INTO customer_memberships (
         customer_id, gym_location_id, membership_package_id,
         membership_class_id, trainer_id, membership_start, membership_end,
         session_quota, status, created_by, session_usage_started_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active', $9, $10)
       RETURNING id`,
      [
        source.rows[0].customer_id,
        source.rows[0].gym_location_id,
        source.rows[0].membership_package_id,
        source.rows[0].membership_class_id,
        source.rows[0].trainer_id,
        source.rows[0].membership_start,
        source.rows[0].membership_end,
        source.rows[0].session_quota,
        source.rows[0].created_by,
        source.rows[0].session_usage_started_at,
      ],
    );
    assert.equal(result.rowCount, 1);
    await client.query('ROLLBACK');
  } finally {
    await client.end();
  }
});
