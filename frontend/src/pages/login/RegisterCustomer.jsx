import { useEffect, useState } from 'react';
import '../../assets/styles/login/Login.css';
import gymnasyumLogo from '../../assets/gallery/gymnasyum-logo.png';
import ThemeToggle from '../../components/ThemeToggle.jsx';
import LanguageSwitcher from '../../components/LanguageSwitcher.jsx';
import useI18n from '../../i18n/useI18n.js';
import {
  getActiveGymLocations,
  registerCustomer,
} from '../../services/api.js';

function RegisterCustomer({
  isDarkMode,
  onToggleTheme,
  onBackToLogin,
}) {
  const { t } = useI18n();
  const [form, setForm] = useState({
    name: '',
    email: '',
    password: '',
    whatsappNumber: '',
    gymLocationId: '',
  });
  const [locations, setLocations] = useState([]);
  const [isLoadingLocations, setIsLoadingLocations] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRegistered, setIsRegistered] = useState(false);
  const [registeredEmail, setRegisteredEmail] = useState('');

  useEffect(() => {
    let isMounted = true;
    getActiveGymLocations()
      .then(({ locations: activeLocations }) => {
        if (isMounted) setLocations(activeLocations);
      })
      .catch((error) => {
        if (isMounted) setErrorMessage(error.message);
      })
      .finally(() => {
        if (isMounted) setIsLoadingLocations(false);
      });

    return () => {
      isMounted = false;
    };
  }, []);

  const handleChange = (event) => {
    const { name, value } = event.target;
    setForm((previous) => ({ ...previous, [name]: value }));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setErrorMessage('');
    setIsSubmitting(true);

    try {
      await registerCustomer({
        ...form,
        name: form.name.trim(),
        email: form.email.trim().toLowerCase(),
        whatsappNumber: form.whatsappNumber.trim(),
      });
      setForm((previous) => ({
        ...previous,
        password: '',
      }));
      setRegisteredEmail(form.email.trim().toLowerCase());
      setIsRegistered(true);
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className={`login-page ${isDarkMode ? 'dark-mode' : 'light-mode'}`}>
      <div className="login-theme-toggle">
        <LanguageSwitcher />
        <ThemeToggle
          isDarkMode={isDarkMode}
          onToggleTheme={onToggleTheme}
        />
      </div>
      <section className="login-card">
        <header className="login-header">
          {isRegistered ? t('Registrasi diterima') : t('Daftar akun Customer')}
        </header>

        <div className="login-content">
          <div className="login-welcome">
            <img
              src={gymnasyumLogo}
              alt="Gymnasyum Logo"
              className="login-logo"
            />
            <div>
              <h1>
                {isRegistered
                  ? t('Silakan masuk menggunakan email dan password yang didaftarkan.')
                  : t('Buat akun Customer')}
              </h1>
              <p>
                {isRegistered
                  ? (
                    <>
                      {t('Akun Customer berhasil dibuat.')}
                      <br />
                      {registeredEmail}
                    </>
                  )
                  : t('Lengkapi data berikut untuk mendaftar sebagai Customer.')}
              </p>
            </div>
          </div>

          {isRegistered ? (
            <div>
              <p className="login-register-link">
                <button type="button" onClick={onBackToLogin}>
                  {t('Kembali ke Login')}
                </button>
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit}>
              <div className="form-group">
                <label htmlFor="register-name">{t('Nama lengkap')}</label>
                <input
                  id="register-name"
                  name="name"
                  type="text"
                  autoComplete="name"
                  minLength={2}
                  maxLength={100}
                  value={form.name}
                  onChange={handleChange}
                  required
                  disabled={isSubmitting}
                />
              </div>

              <div className="form-group">
                <label htmlFor="register-email">{t('Email')}</label>
                <input
                  id="register-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  maxLength={150}
                  value={form.email}
                  onChange={handleChange}
                  required
                  disabled={isSubmitting}
                />
              </div>

              <div className="form-group">
                <label htmlFor="register-password">{t('Password')}</label>
                <input
                  id="register-password"
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={128}
                  title={t('Password minimal 8 karakter.')}
                  value={form.password}
                  onChange={handleChange}
                  required
                  disabled={isSubmitting}
                />
                <small className="login-field-hint">
                  {t('Minimal 8 karakter')}
                </small>
              </div>

              <div className="form-group">
                <label htmlFor="register-whatsapp">{t('Nomor WhatsApp')}</label>
                <input
                  id="register-whatsapp"
                  name="whatsappNumber"
                  type="tel"
                  autoComplete="tel"
                  inputMode="tel"
                  pattern="\+?[0-9\s]{8,24}"
                  title={t('Masukkan nomor WhatsApp yang valid, termasuk kode negara bila diperlukan.')}
                  value={form.whatsappNumber}
                  onChange={handleChange}
                  required
                  disabled={isSubmitting}
                />
              </div>

              <div className="form-group">
                <label htmlFor="register-location">{t('Cabang Utama')}</label>
                <select
                  id="register-location"
                  name="gymLocationId"
                  value={form.gymLocationId}
                  onChange={handleChange}
                  required
                  disabled={isLoadingLocations || locations.length === 0 || isSubmitting}
                >
                  <option value="">{t('Pilih cabang aktif')}</option>
                  {locations.map((location) => (
                    <option key={location.id} value={location.id}>
                      {location.name}
                    </option>
                  ))}
                </select>
                {locations.length === 0 && !isLoadingLocations && (
                  <small className="login-field-hint">
                    {t('Tidak ada cabang aktif yang tersedia untuk pendaftaran.')}
                  </small>
                )}
              </div>

              {errorMessage && (
                <p className="login-error" role="alert">
                  {t(errorMessage)}
                </p>
              )}

              <button
                type="submit"
                className="login-button"
                disabled={isSubmitting || isLoadingLocations || locations.length === 0}
              >
                {isSubmitting ? t('Memproses...') : t('Daftar')}
              </button>
              <p className="login-register-link">
                {t('Sudah punya akun?')}{' '}
                <button
                  type="button"
                  onClick={onBackToLogin}
                  disabled={isSubmitting}
                >
                  {t('Masuk')}
                </button>
              </p>
            </form>
          )}
        </div>
      </section>
    </main>
  );
}

export default RegisterCustomer;
