const localOrigins = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174',
];

const isHttpsOrigin = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value;
  } catch {
    return false;
  }
};

export const getAllowedFrontendOrigins = (environment = process.env) => {
  const configuredOrigins = environment.FRONTEND_URL;
  if (
    environment.NODE_ENV === 'production'
    && (!configuredOrigins || !configuredOrigins.trim())
  ) {
    throw new Error('FRONTEND_URL is required in production');
  }

  const origins = (configuredOrigins || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (environment.NODE_ENV !== 'production') {
    for (const origin of localOrigins) {
      if (!origins.includes(origin)) origins.push(origin);
    }
  }

  if (
    environment.NODE_ENV === 'production'
    && origins.some((origin) => !isHttpsOrigin(origin))
  ) {
    throw new Error('FRONTEND_URL must contain only HTTPS origins in production');
  }

  return origins;
};
