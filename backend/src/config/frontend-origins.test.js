import assert from 'node:assert/strict';
import test from 'node:test';
import { getAllowedFrontendOrigins } from './frontend-origins.js';

test('development allows localhost and 127.0.0.1 frontend aliases', () => {
  const origins = getAllowedFrontendOrigins({
    NODE_ENV: 'development',
    FRONTEND_URL: 'http://localhost:5173',
  });

  assert.ok(origins.includes('http://localhost:5173'));
  assert.ok(origins.includes('http://127.0.0.1:5173'));
});

test('production only allows explicitly configured HTTPS origins', () => {
  const origins = getAllowedFrontendOrigins({
    NODE_ENV: 'production',
    FRONTEND_URL: 'https://app.example.com',
  });

  assert.deepEqual(origins, ['https://app.example.com']);
  assert.throws(
    () => getAllowedFrontendOrigins({
      NODE_ENV: 'production',
      FRONTEND_URL: 'http://127.0.0.1:5173',
    }),
    /only HTTPS origins/,
  );
});
