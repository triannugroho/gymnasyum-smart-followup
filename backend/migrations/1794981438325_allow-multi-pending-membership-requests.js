/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    DROP INDEX IF EXISTS public.customer_membership_requests_pending_customer_unique;

    CREATE UNIQUE INDEX customer_membership_requests_pending_target_unique
      ON public.customer_membership_requests (customer_id, target_membership_id)
      WHERE status = 'pending' AND target_membership_id IS NOT NULL;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    DROP INDEX IF EXISTS public.customer_membership_requests_pending_target_unique;

    CREATE UNIQUE INDEX customer_membership_requests_pending_customer_unique
      ON public.customer_membership_requests (customer_id)
      WHERE status = 'pending';
  `);
};
