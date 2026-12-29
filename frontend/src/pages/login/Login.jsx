import { useState } from 'react';
import '../../assets/styles/login/Login.css';
import gymnasyumLogo from '../../assets/gallery/gymnasyum-logo.png';
import ThemeToggle from '../../components/ThemeToggle.jsx';
import LanguageSwitcher from '../../components/LanguageSwitcher.jsx';
import useI18n from '../../i18n/useI18n.js';

const localDemoAccounts = import.meta.env.DEV
  && import.meta.env.VITE_DEMO_LOGIN_ENABLED === 'true'
  ? {
    admin: {
      email: import.meta.env.VITE_DEMO_ADMIN_EMAIL,
      password: import.meta.env.VITE_DEMO_ADMIN_PASSWORD,
    },
    spv: {
      email: import.meta.env.VITE_DEMO_SPV_EMAIL,
      password: import.meta.env.VITE_DEMO_SPV_PASSWORD,
    },
    customer: {
      email: import.meta.env.VITE_DEMO_CUSTOMER_EMAIL,
      password: import.meta.env.VITE_DEMO_CUSTOMER_PASSWORD,
    },
  }
  : null;

const isLocalDemoApi = (() => {
  if (!localDemoAccounts) return false;

  try {
    const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:3000/api';
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(apiUrl).hostname);
  } catch {
    return false;
  }
})();

function Login({ onLogin,
  onRegister,
  onSwitchLogin,
  mode = 'employee',
  isDarkMode,
  onToggleTheme,
  isLoading = false,
  errorMessage = '',
}) {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const handleSubmit = (event) => {
    event.preventDefault();
    onLogin({ email, password });
  };
  const isCustomerLogin = mode === 'customer';
  const demoOptions = (isCustomerLogin
    ? [{ key: 'customer', label: t('Demo Customer') }]
    : [
      { key: 'admin', label: t('Demo Admin') },
      { key: 'spv', label: t('Demo SPV') },
    ]).filter(({ key }) => (
    localDemoAccounts?.[key]?.email && localDemoAccounts[key].password
  ));
  const handleDemoLogin = (credentials) => {
    setEmail(credentials.email);
    setPassword(credentials.password);
    onLogin(credentials);
  };

  return (
    <main className={`login-page ${isDarkMode ? 'dark-mode' : 'light-mode'}`}>
      <div className="login-theme-toggle">
        <LanguageSwitcher />
        <ThemeToggle isDarkMode={isDarkMode} onToggleTheme={onToggleTheme} />
      </div>

      <section className="login-card">
        <header className="login-header">
          {isCustomerLogin
            ? t('Customer Login')
            : t('Employee Login')}
        </header>

        <div className="login-content">
          <div className="login-welcome">
            <img
              src={gymnasyumLogo}
              alt="Gymnasyum Logo"
              className="login-logo"
            />

            <div>
              <h1>{t('Selamat datang kembali')}</h1>
              <p>
                {isCustomerLogin
                  ? t('Masuk ke portal Customer Anda.')
                  : t('Masuk sebagai Admin atau SPV.')}
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit}>
            <div className="form-group">
              <label htmlFor="email">Email</label>
              <input
                id="email"
                type="email"
                placeholder={t('Nama Email')}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                disabled={isLoading}
              />
            </div>

            <div className="form-group">
              <label htmlFor="password">{t('Kata sandi')}</label>

              <div className="password-wrapper">
                <input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  placeholder={t('Kata sandi')}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  disabled={isLoading}
                />

                <button
                  type="button"
                  className="toggle-password"
                  onClick={() => setShowPassword(!showPassword)}
                  disabled={isLoading}
                >
                  {showPassword ? t('Sembunyikan') : t('Lihat')}
                </button>
              </div>
            </div>

            {errorMessage && (
              <p className="login-error" role="alert">
                {t(errorMessage)}
              </p>
            )}
            <button
              type="submit"
              className="login-button"
              disabled={isLoading}
            >
              {isLoading ? t('Memproses...') : t('Masuk')}
            </button>
            {isLocalDemoApi && demoOptions.length > 0 && (
              <div className="login-demo-section">
                <p className="login-demo-label">{t('Akun demo lokal')}</p>
                <div className="login-demo-actions">
                  {demoOptions.map(({ key, label }) => {
                    const credentials = localDemoAccounts[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        className="login-demo-button"
                        onClick={() => handleDemoLogin(credentials)}
                        disabled={isLoading}
                      >
                        <strong className="login-demo-role">{label}</strong>
                        <span className="login-demo-credential">
                          <span className="login-demo-credential-label">{t('Email')}</span>
                          <code className="login-demo-credential-value">{credentials.email}</code>
                        </span>
                        <span className="login-demo-credential">
                          <span className="login-demo-credential-label">{t('Kata sandi')}</span>
                          <code className="login-demo-credential-value">{credentials.password}</code>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {isCustomerLogin ? (
              <>
                <p className="login-register-link">
                  {t('Belum punya akun Customer?')}{' '}
                  <button
                    type="button"
                    onClick={onRegister}
                    disabled={isLoading}
                  >
                    {t('Daftar dengan kode portal')}
                  </button>
                </p>
                <p className="login-register-link">
                  {t('Employee?')}{' '}
                  <button
                    type="button"
                    onClick={onSwitchLogin}
                    disabled={isLoading}
                  >
                    {t('Employee Login')}
                  </button>
                </p>
              </>
            ) : (
              <p className="login-register-link">
                {t('Customer?')}{' '}
                <button
                  type="button"
                  onClick={onSwitchLogin}
                  disabled={isLoading}
                >
                  {t('Customer Login')}
                </button>
              </p>
            )}
          </form>
        </div>
      </section>
    </main>
  );
}

export default Login;