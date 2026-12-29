import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { BrowserRouter } from 'react-router-dom';
import Login from './pages/login/Login.jsx';
import RegisterCustomer from './pages/login/RegisterCustomer.jsx';

const Settings = lazy(() => import('./pages/admin/AdminSettings.jsx'));
const AdminDashboard = lazy(() => import('./pages/admin/AdminDashboard.jsx'));
const Profile = lazy(() => import('./pages/Profile.jsx'));

import AdminLayout from './assets/layouts/AdminLayout.jsx';

import SPVLayout from './assets/layouts/SPVLayout.jsx';
const SPVDashboard = lazy(() => import('./pages/spv/SPVDashboard.jsx'));
const SPVFollowUps = lazy(() => import('./pages/spv/SPVFollowUps.jsx'));
const SPVCustomer = lazy(() => import('./pages/spv/SPVCustomer.jsx'));
const SPVAttendance = lazy(() => import('./pages/spv/SPVAttendance.jsx'));
const SPVSchedule = lazy(() => import('./pages/spv/SPVSchedule.jsx'));
const SPVReports = lazy(() => import('./pages/spv/SPVReports.jsx'));
const SPVOperationalCustomers = lazy(
  () => import('./pages/spv/SPVOperationalCustomers.jsx'),
);

import CustomerLayout from './assets/layouts/CustomerLayout.jsx';
const CustomerDashboard = lazy(
  () => import('./pages/customer/CustomerDashboard.jsx'),
);

import {
  loginRequest as apiLogin,
  customerLoginRequest as apiCustomerLogin,
  getCurrentUser as getMe,
  getActiveGymLocations,
  getGymLocations,
  getOwnProfilePhoto,
  logoutRequest as apiLogout,
  setActiveLocationId,
} from './services/api.js';
import useI18n from './i18n/useI18n.js';
import {
  getAllowedPages,
  getPageFromPath,
  PAGE_PATHS,
} from './utils/roleAccess.js';

const getSpvLocationStorageKey = (userId) =>
  `gymnasyum_spv_active_location_${userId}`;

const getSpvLocationDisplayName = (location) => (
  location.name === 'Gymnasyum Galaxy'
    ? 'Gymnasium Galaxy'
    : location.name
);

const updatePageUrl = (
  page,
  { replace = false, search = window.location.search } = {},
) => {
  const path = PAGE_PATHS[page];
  if (!path) return;

  const searchParams = new URLSearchParams(search);
  if (!['settings', 'profile'].includes(page)) {
    searchParams.delete('tab');
  }
  const normalizedSearch = searchParams.toString();
  const nextSearch = normalizedSearch ? `?${normalizedSearch}` : '';

  if (
    window.location.pathname === path
    && window.location.search === nextSearch
  ) return;

  const method = replace ? 'replaceState' : 'pushState';
  window.history[method](
    {},
    '',
    `${path}${nextSearch}${window.location.hash}`,
  );
};

const getAuthPageFromPath = () => {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/register') return 'register';
  if (path === '/customer/login') return 'customer-login';
  return 'employee-login';
};

const updateAuthUrl = (page, { replace = false } = {}) => {
  const paths = {
    register: '/register',
    'customer-login': '/customer/login',
    'employee-login': '/employee/login',
    login: '/employee/login',
  };
  const path = paths[page] || paths['employee-login'];
  const method = replace ? 'replaceState' : 'pushState';
  window.history[method](
    {},
    '',
    `${path}${window.location.hash}`,
  );
};

function App() {
  const { t } = useI18n();
  const [session, setSession] = useState(null);
  const [profilePhotoUrl, setProfilePhotoUrl] = useState(null);
  const profilePhotoUrlRef = useRef(null);
  const profilePhotoRequestVersionRef = useRef(0);
  const [isDarkMode, setIsDarkMode] = useState(() => {
    const savedTheme = localStorage.getItem('gymnasyum_theme');
    return savedTheme ? savedTheme === 'dark' : true;
  });

  const [activePage, setActivePage] = useState('dashboard');
  const [isLoading, setIsLoading] = useState(true);
  const [loginError, setLoginError] = useState('');
  const [adminLocations, setAdminLocations] = useState([]);
  const [adminLocationId, setAdminLocationId] = useState('');
  const [adminLocationLoadError, setAdminLocationLoadError] = useState('');
  const [spvLocations, setSpvLocations] = useState([]);
  const [spvLocationId, setSpvLocationId] = useState('');
  const [spvLocationLoadError, setSpvLocationLoadError] = useState('');
  const [authPage, setAuthPage] = useState(getAuthPageFromPath);
  const handleNavigate = (page, options = {}) => {
    const allowedPages = getAllowedPages(session?.role);
    const nextPage = allowedPages.has(page) ? page : 'dashboard';
    setActivePage(nextPage);
    updatePageUrl(nextPage, options);

    if (session?.role) {
      localStorage.setItem(
        `gymnasyum_active_page_${session.role}`,
        nextPage,
      );
    }
  };

  const handleProfileUpdated = (updatedUser) => {
    setSession((previous) => ({ ...previous, ...updatedUser }));
  };

  const handleOpenRegister = () => {
    setAuthPage('register');
    updateAuthUrl('register');
  };

  const handleBackToLogin = () => {
    setAuthPage('customer-login');
    updateAuthUrl('customer-login', { replace: true });
  };

  const handleSwitchLogin = () => {
    const nextPage = authPage === 'customer-login'
      ? 'employee-login'
      : 'customer-login';
    setAuthPage(nextPage);
    setLoginError('');
    updateAuthUrl(nextPage);
  };

  const handleProfilePhotoUpdated = useCallback(async (photoBlob) => {
    const requestVersion = ++profilePhotoRequestVersionRef.current;

    if (photoBlob === undefined) {
      photoBlob = await getOwnProfilePhoto();
      if (requestVersion !== profilePhotoRequestVersionRef.current) {
        return null;
      }
    }

    if (profilePhotoUrlRef.current) {
      URL.revokeObjectURL(profilePhotoUrlRef.current);
    }

    const nextPhotoUrl = photoBlob ? URL.createObjectURL(photoBlob) : null;
    profilePhotoUrlRef.current = nextPhotoUrl;
    setProfilePhotoUrl(nextPhotoUrl);
    return photoBlob;
  }, []);

  useEffect(() => {
    let active = true;

    if (!session?.id) return undefined;
    handleProfilePhotoUpdated()
      .catch((error) => {
        if (active) console.error('Gagal memuat foto profil:', error);
      });

    return () => {
      active = false;
    };
  }, [session?.id, handleProfilePhotoUpdated]);

  useEffect(() => () => {
    profilePhotoRequestVersionRef.current += 1;
    if (profilePhotoUrlRef.current) {
      URL.revokeObjectURL(profilePhotoUrlRef.current);
      profilePhotoUrlRef.current = null;
    }
  }, []);

  useEffect(() => {
    const restoreSession = async () => {
      try {
        const result = await getMe();
        const user = result.user;

        setSession(user);
        const pageFromPath = getPageFromPath(window.location.pathname);
        const allowedPages = getAllowedPages(user.role);
        const restoredPage = allowedPages.has(pageFromPath)
          ? pageFromPath
          : 'dashboard';
        setActivePage(restoredPage);
        if (restoredPage !== pageFromPath) {
          updatePageUrl(restoredPage, { replace: true });
        }
      } catch {
        setSession(null);
        const path = window.location.pathname.replace(/\/+$/, '') || '/';
        if (
          !['/', '/employee/login', '/customer/login', '/register'].includes(path)
        ) {
          updateAuthUrl('employee-login', { replace: true });
        }
      } finally {
        setIsLoading(false);
      }
    };

    restoreSession();
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      if (!session?.role) {
        const nextAuthPage = getAuthPageFromPath();
        setAuthPage(nextAuthPage);
        const normalizedPath = window.location.pathname.replace(/\/+$/, '') || '/';
        if (
          !['/', '/employee/login', '/customer/login', '/register']
            .includes(normalizedPath)
        ) {
          updateAuthUrl('employee-login', { replace: true });
        }
        return;
      }

      const pageFromPath = getPageFromPath(window.location.pathname);
      const allowedPages = getAllowedPages(session.role);
      const nextPage = allowedPages.has(pageFromPath)
        ? pageFromPath
        : 'dashboard';
      setActivePage(nextPage);
      if (nextPage !== pageFromPath) {
        updatePageUrl(nextPage, { replace: true });
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [session?.role]);

  useEffect(() => {
    if (session?.role !== 'admin') {
      return undefined;
    }

    let active = true;
    getGymLocations()
      .then(({ locations }) => {
        if (active) {
          setAdminLocations(locations);
          setAdminLocationLoadError('');
        }
      })
      .catch((error) => {
        if (active) setAdminLocationLoadError(error.message);
      });

    return () => {
      active = false;
    };
  }, [session?.id, session?.role]);

  useEffect(() => {
    if (session?.role === 'admin') {
      setActiveLocationId(
        adminLocationId || session.gym_location_id || null,
      );
      return undefined;
    }
    if (session?.role !== 'spv') {
      setActiveLocationId(null);
      return undefined;
    }

    let active = true;
    getActiveGymLocations()
      .then(({ locations }) => {
        if (!active) return;
        const availableLocations = locations.map((location) => ({
          ...location,
          displayName: getSpvLocationDisplayName(location),
        }));
        if (availableLocations.length === 0) {
          throw new Error('Tidak ada cabang SPV aktif yang tersedia.');
        }

        let savedLocationId = '';
        try {
          savedLocationId = localStorage.getItem(
            getSpvLocationStorageKey(session.id),
          ) || '';
        } catch (error) {
          console.error('Gagal membaca preferensi lokasi SPV:', error);
        }

        const selectedLocation = availableLocations.find(
          (location) => location.id === savedLocationId,
        ) || availableLocations.find(
          (location) => location.id === session.gym_location_id,
        ) || availableLocations[0];

        setSpvLocations(availableLocations);
        setSpvLocationId(selectedLocation.id);
        setSpvLocationLoadError('');
        setActiveLocationId(selectedLocation.id);
      })
      .catch((error) => {
        if (!active) return;
        setSpvLocationLoadError(error.message);
        setActiveLocationId(session.gym_location_id);
      });

    return () => {
      active = false;
    };
  }, [
    adminLocationId,
    session?.id,
    session?.role,
    session?.gym_location_id,
  ]);

  const activeRole = session?.role;
  const isOperationalUser = activeRole === 'spv';
  const selectedSpvLocation = spvLocations.find(
    (location) => location.id === spvLocationId,
  );
  const activeSpvLocationId = selectedSpvLocation?.id
    || session?.gym_location_id
    || '';
  const spvCurrentUser = activeRole === 'spv' && session
    ? {
      ...session,
      gym_location_id: activeSpvLocationId,
      gym_location_name: selectedSpvLocation?.name
        ? getSpvLocationDisplayName(selectedSpvLocation)
        : session.gym_location_name,
      gym_location_status: selectedSpvLocation?.status
        || session.gym_location_status,
    }
    : session;

  const handleSpvLocationChange = (locationId) => {
    const nextLocation = spvLocations.find(
      (location) => location.id === locationId,
    );
    if (!nextLocation) return;

    setSpvLocationId(nextLocation.id);
    setActiveLocationId(nextLocation.id);
    setSpvLocationLoadError('');
    try {
      localStorage.setItem(
        getSpvLocationStorageKey(session.id),
        nextLocation.id,
      );
    } catch (error) {
      console.error('Gagal menyimpan preferensi lokasi SPV:', error);
      setSpvLocationLoadError('Preferensi cabang tidak dapat disimpan.');
    }
  };

  const handleAdminLocationChange = (locationId) => {
    setAdminLocationId(locationId);
    setActiveLocationId(locationId || session?.gym_location_id || null);
  };

  const handleToggleTheme = () => {
    setIsDarkMode((prev) => {
      const nextTheme = !prev;

      localStorage.setItem(
        'gymnasyum_theme',
        nextTheme ? 'dark' : 'light'
      );

      return nextTheme;
    });
  };

  const handleLogin = async ({ email, password }) => {
    setLoginError('');
    setIsLoading(true);

    try {
      const login = authPage === 'customer-login'
        ? apiCustomerLogin
        : apiLogin;
      const user = await login({ email, password });

      handleProfilePhotoUpdated(null);
      setSession(user);
      const pageFromPath = getPageFromPath(window.location.pathname);
      const allowedPages = getAllowedPages(user.role);
      const nextPage = allowedPages.has(pageFromPath)
        ? pageFromPath
        : 'dashboard';
      setActivePage(nextPage);
      if (nextPage !== pageFromPath) {
        updatePageUrl(nextPage, { replace: true });
      }
    } catch (error) {
      setLoginError(
        t(error.message || 'Login gagal. Periksa email dan password.'),
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      await apiLogout();
    } catch (error) {
      console.error('Logout error:', error);
    } finally {
      handleProfilePhotoUpdated(null);
      setAdminLocations([]);
      setAdminLocationId('');
      setAdminLocationLoadError('');
      setSpvLocations([]);
      setSpvLocationId('');
      setSpvLocationLoadError('');
      setActiveLocationId(null);
      setSession(null);
      setActivePage('dashboard');
      setAuthPage('employee-login');
      updateAuthUrl('employee-login', { replace: true });
    }
  };

  if (
    isOperationalUser
    && (!session.gym_location_id || session.gym_location_status !== 'active')
  ) {
    return (
      <main className={`workspace-access-denied ${isDarkMode ? 'dark-mode' : 'light-mode'}`}>
        <section role="alert">
          <h1>{t('Akses operasional belum tersedia')}</h1>
          <p>
            {t('Akun belum ditugaskan ke cabang aktif. Hubungi Admin sebelum mengakses data operasional.')}
          </p>
          <button type="button" onClick={handleLogout}>
            {t('Keluar dari akun')}
          </button>
        </section>
      </main>
    );
  }

  if (isLoading && !session) {
    return (
      <main className="login-page">
        <p>{t('Memeriksa sesi akun...')}</p>
      </main>
    );
  }

  if (!session) {
    if (authPage === 'register') {
      return (
        <RegisterCustomer
          isDarkMode={isDarkMode}
          onToggleTheme={handleToggleTheme}
          onBackToLogin={handleBackToLogin}
        />
      );
    }

    return (
      <Login
        onLogin={handleLogin}
        onRegister={handleOpenRegister}
        onSwitchLogin={handleSwitchLogin}
        mode={authPage === 'customer-login' ? 'customer' : 'employee'}
        isDarkMode={isDarkMode}
        onToggleTheme={handleToggleTheme}
        isLoading={isLoading}
        errorMessage={loginError}
      />
    );
  }

  if (activeRole === 'spv') {
    return (
      <SPVLayout
        currentUser={spvCurrentUser}
        profilePhotoUrl={profilePhotoUrl}
        isDarkMode={isDarkMode}
        onToggleTheme={handleToggleTheme}
        onLogout={handleLogout}
        activePage={activePage}
        onNavigate={handleNavigate}
        onOpenProfile={() => handleNavigate('profile')}
        locations={spvLocations}
        selectedLocationId={activeSpvLocationId}
        onLocationChange={handleSpvLocationChange}
        locationLoadError={spvLocationLoadError ? t(spvLocationLoadError) : ''}
      >
        <Suspense fallback={<p role="status">{t('Memuat...')}</p>}>
          {activePage === 'dashboard' && (
            <SPVDashboard
              currentUserId={spvCurrentUser.id}
              currentUserRole={spvCurrentUser.role}
              currentUserLocationId={activeSpvLocationId}
              onNavigate={handleNavigate}
              key={`dashboard-${activeSpvLocationId}`}
            />
          )}
          {activePage === 'pelanggan' && (
            <SPVCustomer key={`portal-customers-${activeSpvLocationId}`} />
          )}
          {activePage === 'operational-customers' && (
            <SPVOperationalCustomers key={`operational-customers-${activeSpvLocationId}`} />
          )}
          {activePage === 'followups' && (
            <SPVFollowUps
              currentUserId={spvCurrentUser.id}
              currentUserRole={spvCurrentUser.role}
              currentUserLocationId={activeSpvLocationId}
              key={`followups-${activeSpvLocationId}`}
            />
          )}
          {activePage === 'absensi' && (
            <SPVAttendance
              currentUserRole={spvCurrentUser.role}
              key={`attendance-${activeSpvLocationId}`}
            />
          )}
          {activePage === 'schedule' && (
            <SPVSchedule key={`schedule-${activeSpvLocationId}`} />
          )}
          {activePage === 'laporan' && (
            <SPVReports key={`reports-${activeSpvLocationId}`} />
          )}

          {activePage === 'profile' && (
            <BrowserRouter key="spv-profile">
              <Profile
                currentUser={session}
                photoUrl={profilePhotoUrl}
                onProfileUpdated={handleProfileUpdated}
                onProfilePhotoUpdated={handleProfilePhotoUpdated}
              />
            </BrowserRouter>
          )}
        </Suspense>
      </SPVLayout>
    );
  }

  if (activeRole === 'customer') {
    return (
      <CustomerLayout
        currentUser={session}
        profilePhotoUrl={profilePhotoUrl}
        isDarkMode={isDarkMode}
        onToggleTheme={handleToggleTheme}
        onLogout={handleLogout}
        activePage={activePage}
        onNavigate={handleNavigate}
        onOpenProfile={() => handleNavigate('profile')}
      >
        <Suspense fallback={<p role="status">{t('Memuat...')}</p>}>
          {activePage === 'dashboard' && <CustomerDashboard />}
          {activePage === 'profile' && (
            <BrowserRouter key="customer-profile">
              <Profile
                currentUser={session}
                photoUrl={profilePhotoUrl}
                onProfileUpdated={handleProfileUpdated}
                onProfilePhotoUpdated={handleProfilePhotoUpdated}
              />
            </BrowserRouter>
          )}
        </Suspense>
      </CustomerLayout>
    );
  }

  if (activeRole !== 'admin') {
    return (
      <main className={`workspace-access-denied ${isDarkMode ? 'dark-mode' : 'light-mode'}`}>
        <section role="alert">
          <h1>{t('Akses aplikasi tidak tersedia')}</h1>
          <p>{t('Akun ini tidak memiliki akses ke aplikasi.')}</p>
          <button type="button" onClick={handleLogout}>
            {t('Keluar dari akun')}
          </button>
        </section>
      </main>
    );
  }

  return (
    <AdminLayout
      currentUser={session}
      profilePhotoUrl={profilePhotoUrl}
      isDarkMode={isDarkMode}
      onToggleTheme={handleToggleTheme}
      onLogout={handleLogout}
      onOpenProfile={() => handleNavigate('profile')}
      onNavigate={handleNavigate}
      activePage={activePage}
      locations={adminLocations}
      selectedLocationId={activePage === 'absensi'
        ? adminLocationId || session.gym_location_id
        : adminLocationId}
      includeAllLocations={activePage !== 'absensi'}
      onLocationChange={handleAdminLocationChange}
      locationLoadError={adminLocationLoadError}
    >
      <Suspense fallback={<p role="status">{t('Memuat...')}</p>}>
        {activePage === 'dashboard' ? (
          <AdminDashboard locationId={adminLocationId} />
        ) : activePage === 'absensi' ? (
          <SPVAttendance
            currentUserRole={session.role}
            key={`attendance-${adminLocationId || session.gym_location_id}`}
          />
        ) : activePage === 'profile' ? (
          <BrowserRouter key="admin-profile">
            <Profile
              currentUser={session}
              photoUrl={profilePhotoUrl}
              onProfileUpdated={handleProfileUpdated}
              onProfilePhotoUpdated={handleProfilePhotoUpdated}
            />
          </BrowserRouter>
        ) : (
          <BrowserRouter key="admin-settings">
            <Settings />
          </BrowserRouter>
        )}
      </Suspense>
    </AdminLayout>
  );
}

export default App;
