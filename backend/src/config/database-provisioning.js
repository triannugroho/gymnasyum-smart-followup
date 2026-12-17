export const grantCustomerPortalBaselineRead = async (client) => {
  const preflight = await client.query(`
    SELECT current_user AS effective_role,
      pg_catalog.pg_get_userbyid(relation.relowner) AS table_owner,
      pg_catalog.pg_has_role(
        'gymnasium_app', 'gymnasium_owner', 'MEMBER'
      ) AS app_is_owner_member,
      pg_catalog.has_schema_privilege(
        'gymnasium_app', 'public', 'CREATE'
      ) AS app_can_create_in_public
    FROM pg_catalog.pg_class AS relation
    JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname = 'public'
      AND relation.relname = 'customers'
      AND relation.relkind IN ('r', 'p')
  `);
  const customers = preflight.rows[0];

  if (
    !customers
    || customers.effective_role !== 'gymnasium_owner'
    || customers.table_owner !== 'gymnasium_owner'
    || customers.app_is_owner_member
    || customers.app_can_create_in_public
  ) {
    throw new Error(
      'Customer Portal baseline grant requires gymnasium_owner-owned customers and an isolated API role',
    );
  }

  await client.query(
    'GRANT SELECT ON TABLE public.customers TO gymnasium_app',
  );

  const verification = await client.query(`
    SELECT pg_catalog.has_table_privilege(
      'gymnasium_app', 'public.customers', 'SELECT'
    ) AS app_can_select_customers
  `);
  if (!verification.rows[0].app_can_select_customers) {
    throw new Error('Customer Portal baseline SELECT grant verification failed');
  }
};
