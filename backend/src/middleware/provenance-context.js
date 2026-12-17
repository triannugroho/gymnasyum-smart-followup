import { getProvenanceContext, runWithProvenanceContext } from '../utils/provenance-context.js';

const provenanceContext = (req, res, next) => {
  runWithProvenanceContext(
    {
      source_type: 'operational_api',
      provenance_contract_version: 2,
    },
    () => {
      res.setHeader('X-Correlation-ID', getProvenanceContext().correlation_id);
      next();
    },
  );
};

export default provenanceContext;
