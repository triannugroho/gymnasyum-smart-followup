/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @param run {() => void | undefined}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.addColumn('users', {
    email_verified_at: {
      type: 'timestamptz',
    },
  });

  pgm.createTable('customer_email_verification_tokens', {
    user_id: {
      type: 'uuid',
      primaryKey: true,
      references: 'users',
      onDelete: 'CASCADE',
    },
    token_hash: {
      type: 'char(64)',
      notNull: true,
      unique: true,
    },
    expires_at: {
      type: 'timestamptz',
      notNull: true,
    },
    last_sent_at: {
      type: 'timestamptz',
      notNull: true,
    },
    send_window_started_at: {
      type: 'timestamptz',
      notNull: true,
    },
    send_count: {
      type: 'integer',
      notNull: true,
      default: 1,
    },
    consumed_at: {
      type: 'timestamptz',
    },
  });

  pgm.addConstraint(
    'customer_email_verification_tokens',
    'customer_email_verification_send_count_check',
    { check: 'send_count >= 1' },
  );
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @param run {() => void | undefined}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.dropTable('customer_email_verification_tokens');
  pgm.dropColumn('users', 'email_verified_at');
};
