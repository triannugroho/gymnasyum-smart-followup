import 'dotenv/config';
import pool from '../config/database.js';

const demoCustomerNotes = 'Fictional demo member; seeded for local product demonstration.';
const primaryDatabaseName = 'gymnasyum_db';
const primaryDatabaseConfirmationVariable = 'GYMNASIUM_PRIMARY_DATABASE_CONFIRM';
const demoDataDeletes = [
  {
    table: 'followup_events',
    statement: `DELETE FROM followup_events event
      USING customers customer
      WHERE event.customer_id = customer.id AND customer.notes = $1`,
  },
  {
    table: 'followup_recommendations',
    statement: `DELETE FROM followup_recommendations recommendation
      USING customers customer
      WHERE recommendation.customer_id = customer.id AND customer.notes = $1`,
  },
  {
    table: 'followups',
    statement: `DELETE FROM followups followup
      USING customers customer
      WHERE followup.customer_id = customer.id AND customer.notes = $1`,
  },
  {
    table: 'reminder_events',
    statement: `DELETE FROM reminder_events event
      USING reminders reminder, customers customer
      WHERE event.reminder_id = reminder.id
        AND reminder.customer_id = customer.id
        AND customer.notes = $1`,
  },
  {
    table: 'reminders',
    statement: `DELETE FROM reminders reminder
      USING customers customer
      WHERE reminder.customer_id = customer.id AND customer.notes = $1`,
  },
  {
    table: 'attendances',
    statement: `DELETE FROM attendances attendance
      USING customers customer
      WHERE attendance.customer_id = customer.id AND customer.notes = $1`,
  },
  {
    table: 'schedule_members',
    statement: `DELETE FROM schedule_members membership
      USING customers customer
      WHERE membership.customer_id = customer.id AND customer.notes = $1`,
  },
  {
    table: 'customer_memberships',
    statement: `DELETE FROM customer_memberships membership
      USING customers customer
      WHERE membership.customer_id = customer.id AND customer.notes = $1`,
  },
  {
    table: 'staff_notifications',
    statement: `DELETE FROM staff_notifications
      WHERE title LIKE '[DEMO-SEED]%'
        AND payload @> '{"demoSeed": true}'::jsonb`,
    usesCustomerNotes: false,
  },
];

const resetDemoData = async () => {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Demo data reset is disabled in production.');
  }
  const client = await pool.connect();
  let transactionOpen = false;
  try {
    const target = await client.query(
      `SELECT current_database() AS database,
         inet_server_addr()::text AS server_address,
         inet_server_port() AS server_port,
         (inet_server_addr() <<= '127.0.0.0/8'::inet
           OR inet_server_addr() <<= '::1/128'::inet) AS local_server,
         to_regclass('public.pgmigrations') IS NOT NULL AS migration_table,
         to_regclass('public.data_ingestion_batches') IS NOT NULL
           AS provenance_enabled`,
    );
    const connection = target.rows[0];
    if (
      connection.database !== primaryDatabaseName
      || process.env[primaryDatabaseConfirmationVariable] !== primaryDatabaseName
      || process.env.PGHOST !== 'localhost'
      || process.env.PGPORT !== '5432'
      || connection.server_port !== 5432
      || !connection.local_server
      || !connection.migration_table
    ) {
      throw new Error(
        `Demo reset refused. Require explicit confirmation for ${primaryDatabaseName} on localhost:5432, a loopback connection, and a migration ledger. Connected database: ${connection.database}.`,
      );
    }
    if (connection.provenance_enabled) {
      throw new Error(
        'Demo reset is disabled after provenance is enabled because append-only audit history cannot be purged.',
      );
    }

    console.log(JSON.stringify({
      message: 'Verified explicitly confirmed primary target; beginning demo-only operational reset.',
      database: connection.database,
      serverAddress: connection.server_address,
      serverPort: connection.server_port,
    }, null, 2));
    await client.query('BEGIN');
    transactionOpen = true;
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtext('gymnasium-smart-followup-demo-reset'))`,
    );

    const deletedRows = {};
    for (const deletion of demoDataDeletes) {
      const parameters = deletion.usesCustomerNotes === false ? [] : [demoCustomerNotes];
      const result = await client.query(deletion.statement, parameters);
      deletedRows[deletion.table] = result.rowCount;
    }
    await client.query('COMMIT');
    transactionOpen = false;
    console.log(JSON.stringify({
      message: 'Fixture customer operations reset; customer profiles, schedules, users, sessions, migration ledger, branches, and master data were preserved.',
      deletedRows,
      totalDeleted: Object.values(deletedRows).reduce((total, count) => total + count, 0),
    }, null, 2));
  } catch (error) {
    if (transactionOpen) await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
};

resetDemoData().catch((error) => {
  console.error(`Demo data reset failed: ${error.message}`);
  process.exitCode = 1;
});
