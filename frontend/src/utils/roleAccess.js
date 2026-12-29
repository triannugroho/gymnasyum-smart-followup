const ADMIN_ALLOWED_PAGES = new Set([
  'dashboard',
  'settings',
  'profile',
  'absensi',
]);
const SPV_ALLOWED_PAGES = new Set([
  'dashboard',
  'followups',
  'pelanggan',
  'operational-customers',
  'absensi',
  'schedule',
  'laporan',
  'profile',
]);
const CUSTOMER_ALLOWED_PAGES = new Set(['dashboard', 'profile']);

export const PAGE_PATHS = {
  dashboard: '/',
  settings: '/settings',
  profile: '/profile',
  followups: '/followups',
  'operational-customers': '/operational-customers',
  pelanggan: '/pelanggan',
  absensi: '/absensi',
  schedule: '/schedule',
  laporan: '/laporan',
};
const PATH_PAGES = new Map(
  Object.entries(PAGE_PATHS).map(([page, path]) => [path, page]),
);
PATH_PAGES.set('/dashboard', 'dashboard');

export const getAllowedPages = (role) => {
  if (role === 'admin') return ADMIN_ALLOWED_PAGES;
  if (role === 'spv') return SPV_ALLOWED_PAGES;
  if (role === 'customer') return CUSTOMER_ALLOWED_PAGES;
  return new Set();
};

export const getPageFromPath = (pathname) => {
  const normalizedPath = pathname.replace(/\/+$/, '') || '/';
  return PATH_PAGES.get(normalizedPath) || null;
};
