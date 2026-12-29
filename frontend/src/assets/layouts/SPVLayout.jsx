import '../../assets/styles/spv/SPVLayout.css';
import '../../assets/styles/spv/SPVRecordCards.css';
import ProfileDropdown from '../../components/ProfileDropdown.jsx';
import ThemeToggle from '../../components/ThemeToggle.jsx';
import {
  BarChart3,
  Bell,
  CalendarDays,
  ClipboardList,
  LayoutDashboard,
  UsersRound,
} from 'lucide-react';
import WorkspaceSidebar from '../../components/WorkspaceSidebar.jsx';
import LanguageSwitcher from '../../components/LanguageSwitcher.jsx';
import LocationContextProvider from '../../contexts/LocationContextProvider.jsx';
import useI18n from '../../i18n/useI18n.js';

function SPVLayout({
  children,
  currentUser,
  profilePhotoUrl,
  onLogout,
  isDarkMode,
  onToggleTheme,
  activePage,
  onNavigate,
  onOpenProfile,
  locations = [],
  selectedLocationId,
  onLocationChange,
  locationLoadError,
}) {
  const { t } = useI18n();
  const items = [
    { id: 'dashboard', label: t('Dashboard'), icon: LayoutDashboard },
    { id: 'followups', label: t('Semua Follow-up'), icon: ClipboardList },
    { id: 'pelanggan', label: t('Akun Customer Portal'), icon: UsersRound },
    { id: 'operational-customers', label: t('Customer Operasional'), icon: UsersRound },
    { id: 'absensi', label: t('Monitoring Absensi'), icon: ClipboardList },
    { id: 'schedule', label: t('Schedule / Class'), icon: CalendarDays },
    { id: 'laporan', label: t('Laporan'), icon: BarChart3 },
  ];

  const activeLocation = locations.find(
    (location) => location.id === selectedLocationId,
  ) || currentUser;
  const locationContext = {
    locations,
    selectedLocationId,
    onLocationChange,
    locationLoadError,
    activeLocation,
  };

  return (
    <LocationContextProvider value={locationContext}>
      <div className={`workspace-layout spv-layout ${isDarkMode ? 'dark' : 'light'}`}>
        <WorkspaceSidebar
          items={items}
          activePage={activePage}
          onNavigate={onNavigate}
          onLogout={onLogout}
          currentUser={currentUser}
          locationLabel={t('Lokasi aktif')}
          location={activeLocation?.displayName
            || activeLocation?.gym_location_name
            || activeLocation?.name
            || t('Belum ditugaskan')}
          isLocationActive={activeLocation?.status === 'active'
            || activeLocation?.gym_location_status === 'active'}
        />

        <main className="workspace-main spv-main">
          <header className="spv-topbar">
            <div className="spv-topbar-title">
              <h3>{t('Supervisor Dashboard')}</h3>
              <span>{currentUser?.gym_location_name || t('Belum ditugaskan')}</span>
            </div>

            <div className="spv-topbar-actions">
              <button
                type="button"
                className="spv-notification-button"
                aria-label={t('Notifikasi')}
                title={t('Notifikasi')}
              >
                <Bell size={18} />
              </button>

              <ThemeToggle
                isDarkMode={isDarkMode}
                onToggleTheme={onToggleTheme}
              />
              <LanguageSwitcher />

              <div className="spv-profile-avatar">
                <ProfileDropdown
                  currentUser={currentUser}
                  photoUrl={profilePhotoUrl}
                  onOpenProfile={onOpenProfile}
                  onLogout={onLogout}
                />
              </div>
            </div>
          </header>

          <section className="spv-content">
            {children}
          </section>
        </main>
      </div>
    </LocationContextProvider>
  );
}

export default SPVLayout;