import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

const storage = new AsyncLocalStorage();

const legacyContext = {
  source_type: 'legacy_unknown',
  actor_type: 'unknown',
  provenance_contract_version: 0,
};

export const getProvenanceContext = () => ({
  ...legacyContext,
  ...(storage.getStore() || {}),
});

export const runWithProvenanceContext = (context, callback) => (
  storage.run(
    {
      ...legacyContext,
      correlation_id: randomUUID(),
      ...context,
    },
    callback,
  )
);

export const setProvenanceActor = ({ id, role }) => {
  const context = storage.getStore();
  if (!context) return;
  context.actor_type = 'user';
  context.actor_id = id;
  context.actor_role = role;
};

export const setProvenanceSource = (sourceType) => {
  const context = storage.getStore();
  if (!context) return;
  context.source_type = sourceType;
};

export const beginProvenanceTransaction = async (client) => {
  await client.query('BEGIN');
  await setLocalProvenanceContext(client);
};

export const setLocalProvenanceContext = async (client, overrides = {}) => {
  const context = {
    ...getProvenanceContext(),
    ...overrides,
  };
  await client.query(
    `SELECT set_config('app.provenance_context', $1, TRUE)`,
    [JSON.stringify(context)],
  );
  return context;
};

