import '../styles/admin/AdminLayout.css';
import ThemeToggle from '../../components/ThemeToggle.jsx';
import ProfileDropdown from '../../components/ProfileDropdown.jsx';
import LanguageSwitcher from '../../components/LanguageSwitcher.jsx';
import useI18n from '../../i18n/useI18n.js';
import WorkspaceSidebar from '../../components/WorkspaceSidebar.jsx';
import {
  Bell,
  ClipboardList,
  LayoutDashboard,
  Settings,
} from 'lucide-react';

function AdminLayout({
  children,
  isDarkMode,
  onToggleTheme,
  onLogout,
  onOpenProfile,
  onNavigate,
  currentUser,
  profilePhotoUrl,
  activePage,
  locations = [],
  selectedLocationId,
  includeAllLocations = true,
  onLocationChange,
  locationLoadError,
}) {
  const { t } = useI18n();
  const selectedLocation = locations.find(
    (locationItem) => locationItem.id === selectedLocationId,
  );
  const pageTitle = activePage === 'dashboard'
    ? t('Dashboard')
    : activePage === 'profile'
      ? t('Profil')
      : activePage === 'absensi'
        ? t('Monitoring Absensi')
        : t('Pengaturan');
  const items = [
    { id: 'dashboard', label: t('Dashboard'), icon: LayoutDashboard },
    { id: 'absensi', label: t('Monitoring Absensi'), icon: ClipboardList },
    { id: 'settings', label: t('Pengaturan'), icon: Settings },
  ];

  return (
    <div className={`workspace-layout admin-layout ${isDarkMode ? 'dark-mode' : 'light-mode'}`}>
      <WorkspaceSidebar
        items={items}
        activePage={activePage}
        onNavigate={onNavigate}
        onLogout={onLogout}
        currentUser={currentUser}
        locationLabel={t('Lokasi aktif')}
        location={selectedLocation?.name || t('Semua cabang')}
        locations={locations}
        selectedLocationId={selectedLocationId}
        includeAllLocations={includeAllLocations}
        onLocationChange={onLocationChange}
        allLocationsLabel={t('Semua cabang')}
        inactiveLocationLabel={t('Tidak aktif')}
        isLocationActive={!selectedLocation || selectedLocation.status === 'active'}
        locationLoadError={locationLoadError ? t(locationLoadError) : ''}
      />

      <div className="workspace-main admin-main">
        <header className="admin-topbar">
          <div className="breadcrumb">
            <span>{t('Smart Follow-up')}</span>
            <span>›</span>
            <strong>{pageTitle}</strong>
          </div>

          <div className="topbar-actions">
            <button
              type="button"
              className="admin-notification-button"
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

            <div className="admin-avatar">
                <ProfileDropdown
                    currentUser={currentUser}
                    photoUrl={profilePhotoUrl}
                    onOpenProfile={onOpenProfile}
                    onLogout={onLogout}
                />
            </div>
          </div>
        </header>

        <main className="admin-content">
          {children}
        </main>
      </div>
    </div>
  );
}

export default AdminLayout;