import '../../assets/styles/customer/CustomerLayout.css';
import { Bell, LayoutDashboard } from 'lucide-react';
import ProfileDropdown from '../../components/ProfileDropdown.jsx';
import ThemeToggle from '../../components/ThemeToggle.jsx';
import LanguageSwitcher from '../../components/LanguageSwitcher.jsx';
import WorkspaceSidebar from '../../components/WorkspaceSidebar.jsx';
import useI18n from '../../i18n/useI18n.js';

function CustomerLayout({
  children,
  currentUser,
  profilePhotoUrl,
  isDarkMode,
  onToggleTheme,
  onLogout,
  activePage,
  onNavigate,
  onOpenProfile,
}) {
  const { t } = useI18n();
  const items = [
    { id: 'dashboard', label: t('Dashboard'), icon: LayoutDashboard },
  ];
  const pageTitle = activePage === 'profile'
    ? t('Profil saya')
    : t('Dashboard Customer');

  return (
    <div className={`workspace-layout customer-layout ${isDarkMode ? 'dark-mode' : 'light-mode'}`}>
      <WorkspaceSidebar
        items={items}
        activePage={activePage}
        onNavigate={onNavigate}
        onLogout={onLogout}
        currentUser={currentUser}
        showLocation={false}
      />

      <div className="workspace-main customer-main">
        <header className="customer-topbar">
          <div className="customer-topbar-title">
            <span>{t('Smart Follow-up')}</span>
            <strong>{pageTitle}</strong>
          </div>

          <div className="customer-topbar-actions">
            <button
              type="button"
              className="customer-notification-button"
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
            <div className="customer-profile-avatar">
              <ProfileDropdown
                currentUser={currentUser}
                photoUrl={profilePhotoUrl}
                onOpenProfile={onOpenProfile}
                onLogout={onLogout}
              />
            </div>
          </div>
        </header>

        <main className="customer-content">
          {children}
        </main>
      </div>
    </div>
  );
}

export default CustomerLayout;
