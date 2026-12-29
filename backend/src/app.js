import express from 'express';
import cors from 'cors';
import helmet from 'helmet';

import { getAllowedFrontendOrigins } from './config/frontend-origins.js';
import routes from './routes/index.js';
import errorHandler from './middleware/error-handler.js';
import provenanceContext from './middleware/provenance-context.js';

const app = express();

const allowedOrigins = getAllowedFrontendOrigins();

app.use(helmet());

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      return callback(new Error('Origin not allowed by CORS'));
    },
    credentials: true,
  }),
);

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(provenanceContext);

app.use('/api', (req, res, next) => {
  const isDemoUtilityRoute = req.path
    .split('/')
    .some((segment) => /(?:^|[-_])(seed|demo|fixtures?|bootstrap)(?:$|[-_])/i.test(segment));
  if (process.env.NODE_ENV === 'production' && isDemoUtilityRoute) {
    return res.status(404).json({
      status: 'fail',
      message: 'Route not found',
    });
  }
  return next();
}, routes);

app.use((req, res) => {
  return res.status(404).json({
    status: 'fail',
    message: 'Route not found',
  });
});

app.use(errorHandler);

export default app;
