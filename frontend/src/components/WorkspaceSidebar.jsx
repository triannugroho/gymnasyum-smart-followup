import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  LogOut,
  MapPin,
  Menu,
  X,
} from 'lucide-react';
import gymnasyumLogo from '../assets/gallery/gymnasyum-logo.png';
import LocationPicker from './LocationPicker.jsx';
import { useLocationContext } from '../contexts/LocationContext.js';
import '../assets/styles/shared/WorkspaceSidebar.css';

const COLLAPSE_STORAGE_KEY = 'gymnasyum_sidebar_collapsed';

const getInitialCollapsedState = () => {
  try {
    return localStorage.getItem(COLLAPSE_STORAGE_KEY) === 'true';
  } catch (error) {
    console.error('Gagal membaca preferensi sidebar:', error);
    return false;
  }
};

function WorkspaceSidebar({
  items,
  activePage,
  onNavigate,
  onLogout,
  locationLabel,
  location,
  currentUser,
  showLocation = true,
  locations = [],
  selectedLocationId,
  onLocationChange,
  allLocationsLabel,
  includeAllLocations,
  inactiveLocationLabel,
  isLocationActive,
  locationLoadError,
}) {
  const [isCollapsed, setIsCollapsed] = useState(getInitialCollapsedState);
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [isLocationModalOpen, setIsLocationModalOpen] = useState(false);
  const locationContext = useLocationContext();

  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSE_STORAGE_KEY, String(isCollapsed));
    } catch (error) {
      console.error('Gagal menyimpan preferensi sidebar:', error);
    }
  }, [isCollapsed]);

  const toggleCollapsed = () => {
    setIsCollapsed((previous) => !previous);
  };

  const handleNavigate = (page) => {
    onNavigate(page);
    if (window.matchMedia('(max-width: 700px)').matches) {
      setIsMobileOpen(false);
    }
  };

  const roleLabel = {
    admin: 'Admin',
    spv: 'SPV',
    customer: 'Customer',
  }[currentUser?.role] || currentUser?.role || '-';
  const locationStatus = currentUser?.gym_location_status === 'active'
    ? 'Aktif'
    : currentUser?.role === 'admin'
      ? 'Administrasi semua cabang'
      : 'Belum ditugaskan ke cabang aktif';
  const activeLocation = location
    || currentUser?.gym_location_name
    || (currentUser?.role === 'admin' ? 'Semua cabang' : 'Belum ditugaskan');
  const isAdmin = currentUser?.role === 'admin';
  const isOperationalUser = currentUser?.role === 'spv';
  const hasActiveLocation = isLocationActive
    ?? currentUser?.gym_location_status === 'active';
  const pickerLocations = isAdmin
    ? locations
    : locationContext?.locations || locations;
  const pickerSelectedLocationId = isAdmin
    ? selectedLocationId
    : locationContext?.selectedLocationId ?? selectedLocationId;
  const pickerLocationChange = isAdmin
    ? onLocationChange
    : locationContext?.onLocationChange || onLocationChange;
  const pickerLocationLoadError = isAdmin
    ? locationLoadError
    : locationContext?.locationLoadError || locationLoadError;
  const pickerIsLocationActive = isAdmin
    ? hasActiveLocation
    : locationContext?.activeLocation?.status === 'active' || hasActiveLocation;

  const sidebarClassName = [
    'workspace-sidebar',
    isCollapsed ? 'is-collapsed' : '',
    isMobileOpen ? 'is-mobile-open' : '',
  ].filter(Boolean).join(' ');

  return (
    <>
      <button
        type="button"
        className="workspace-sidebar__mobile-toggle"
        aria-label={isMobileOpen ? 'Tutup menu navigasi' : 'Buka menu navigasi'}
        aria-expanded={isMobileOpen}
        aria-controls="workspace-sidebar"
        onClick={() => setIsMobileOpen((previous) => !previous)}
      >
        {isMobileOpen ? <X size={21} /> : <Menu size={21} />}
      </button>

      {isMobileOpen && (
        <button
          type="button"
          className="workspace-sidebar__backdrop"
          aria-label="Tutup menu navigasi"
          onClick={() => setIsMobileOpen(false)}
        />
      )}

      <aside
        id="workspace-sidebar"
        className={sidebarClassName}
        aria-label="Navigasi utama"
      >
        <div className="workspace-sidebar__brand">
          <div
            className="workspace-sidebar__brand-copy"
            title="Gymnasyum · MEMBER RELATIONS"
            data-tooltip="Gymnasyum · MEMBER RELATIONS"
          >
            <img src={gymnasyumLogo} alt="Gymnasyum" />
            <div className="workspace-sidebar__brand-text">
              <strong>Gymnasyum</strong>
              <span>MEMBER RELATIONS</span>
            </div>
          </div>
          <button
            type="button"
            className="workspace-sidebar__collapse-toggle"
            aria-label={isCollapsed ? 'Perbesar sidebar' : 'Perkecil sidebar'}
            aria-expanded={!isCollapsed}
            title={isCollapsed ? 'Perbesar sidebar' : 'Perkecil sidebar'}
            onClick={toggleCollapsed}
          >
            {isCollapsed
              ? <ChevronRight size={16} />
              : <ChevronLeft size={16} />}
          </button>
        </div>

        {showLocation && (
          isAdmin || isOperationalUser ? (
            <div className="workspace-sidebar__location-area">
              <LocationPicker
                locationLabel={locationLabel || 'Lokasi aktif'}
                activeLocation={activeLocation}
                locations={pickerLocations}
                selectedLocationId={pickerSelectedLocationId}
                onLocationChange={pickerLocationChange}
                allLocationsLabel={allLocationsLabel || 'Semua cabang'}
                inactiveLocationLabel={inactiveLocationLabel || 'Tidak aktif'}
                isLocationActive={pickerIsLocationActive}
                includeAllLocations={includeAllLocations ?? isAdmin}
                disabled={isOperationalUser && pickerLocations.length === 0}
              />
              {pickerLocationLoadError && (
                <p className="workspace-sidebar__location-error" role="alert">
                  {pickerLocationLoadError}
                </p>
              )}
            </div>
          ) : (
            <button
              type="button"
              className="workspace-sidebar__location"
              onClick={() => setIsLocationModalOpen(true)}
              aria-label={`${locationLabel}: ${activeLocation}`}
              aria-haspopup="dialog"
              title={activeLocation}
              data-tooltip={activeLocation}
            >
              <span className="workspace-sidebar__location-icon" aria-hidden="true">
                <MapPin size={18} />
                <span
                  className={`workspace-sidebar__location-indicator${hasActiveLocation ? ' is-active' : ''}`}
                />
              </span>
              <span className="workspace-sidebar__location-copy">
                <span>{locationLabel}</span>
                <strong>{activeLocation}</strong>
              </span>
              <ChevronDown
                className="workspace-sidebar__location-chevron"
                size={17}
                aria-hidden="true"
              />
            </button>
          )
        )}

        <nav className="workspace-sidebar__navigation">
          {items.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={`workspace-sidebar__item ${
                activePage === id ? 'active' : ''
              }`}
              aria-current={activePage === id ? 'page' : undefined}
              aria-label={label}
              title={label}
              data-tooltip={label}
              onClick={() => handleNavigate(id)}
            >
              <Icon size={20} aria-hidden="true" />
              <span className="workspace-sidebar__label">{label}</span>
            </button>
          ))}
        </nav>

        <div className="workspace-sidebar__footer">
          <button
            type="button"
            className="workspace-sidebar__item workspace-sidebar__logout"
            aria-label="Keluar dari akun"
            title="Keluar dari akun"
            data-tooltip="Keluar dari akun"
            onClick={onLogout}
          >
            <LogOut size={20} aria-hidden="true" />
            <span className="workspace-sidebar__label">Keluar dari akun</span>
          </button>
        </div>
      </aside>

      {isLocationModalOpen && (
        <div className="workspace-location-modal__backdrop">
          <section
            className="workspace-location-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="workspace-location-modal-title"
          >
            <button
              type="button"
              className="workspace-location-modal__close"
              aria-label="Tutup informasi lokasi"
              onClick={() => setIsLocationModalOpen(false)}
            >
              <X size={18} />
            </button>
            <span className="workspace-location-modal__eyebrow">
              {locationLabel || 'Lokasi aktif'}
            </span>
            <h2 id="workspace-location-modal-title">{activeLocation}</h2>
            <dl>
              <div>
                <dt>Status lokasi</dt>
                <dd>{locationStatus}</dd>
              </div>
              <div>
                <dt>Pengguna</dt>
                <dd>{currentUser?.name || '-'}</dd>
              </div>
              <div>
                <dt>Role</dt>
                <dd>{roleLabel}</dd>
              </div>
            </dl>
            {isOperationalUser && (
              <button
                type="button"
                className="workspace-location-modal__members"
                disabled={!currentUser?.gym_location_id}
                onClick={() => {
                  setIsLocationModalOpen(false);
                  handleNavigate('pelanggan');
                }}
              >
                Lihat Member
              </button>
            )}
          </section>
          <button
            type="button"
            className="workspace-location-modal__dismiss"
            aria-label="Tutup informasi lokasi"
            onClick={() => setIsLocationModalOpen(false)}
          />
        </div>
      )}
    </>
  );
}

export default WorkspaceSidebar;
