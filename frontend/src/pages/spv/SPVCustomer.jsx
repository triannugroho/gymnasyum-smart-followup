import { useEffect, useState } from 'react';
import {
  deleteCustomerAccount,
  getCustomerAccounts,
} from '../../services/api.js';
import '../../assets/styles/spv/SPVCustomer.css';
import ResponsiveCustomerCards from '../../components/ResponsiveCustomerCards.jsx';
import useI18n from '../../i18n/useI18n.js';

const getStatusLabel = (account, t) => (
  account.is_active ? t('Aktif') : t('Nonaktif')
);

const getStatusClass = (account) => (
  account.is_active ? 'status-active' : 'status-inactive'
);

function SPVCustomer() {
  const { t, formatDate, formatNumber } = useI18n();
  const [accounts, setAccounts] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');
  const [deletingAccountId, setDeletingAccountId] = useState('');

  useEffect(() => {
    let active = true;

    const loadCustomerAccounts = async () => {
      try {
        setIsLoading(true);
        setErrorMessage('');
        const result = await getCustomerAccounts({
          search: searchTerm.trim(),
        });

        if (active) setAccounts(result.accounts);
      } catch (error) {
        if (active) {
          setAccounts([]);
          setErrorMessage(error.message);
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };

    loadCustomerAccounts();

    return () => {
      active = false;
    };
  }, [searchTerm]);

  const handleDeleteAccount = async (account) => {
    const confirmed = window.confirm(t(
      'Hapus akun Customer {{name}} ({{email}})? Akun akan dinonaktifkan dan data operasional tetap disimpan.',
      { name: account.name, email: account.email },
    ));

    if (!confirmed) return;

    setDeletingAccountId(account.id);
    setErrorMessage('');

    try {
      await deleteCustomerAccount(account.id);
      setAccounts((currentAccounts) => currentAccounts.map((currentAccount) => (
        currentAccount.id === account.id
          ? { ...currentAccount, is_active: false }
          : currentAccount
      )));
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setDeletingAccountId('');
    }
  };

  const emptyMessage = searchTerm.trim()
    ? t('Tidak ada akun Customer yang cocok dengan pencarian.')
    : t('Belum ada akun Customer terdaftar.');

  return (
    <div className="spv-customers">
      <div className="spv-customers-heading">
        <div>
          <span className="spv-eyebrow">{t('AKUN CUSTOMER TERDAFTAR')}</span>
          <h1>{t('Data Pelanggan')}</h1>
          <p>
            {t('Data akun registrasi Customer pada cabang aktif Anda.')}
          </p>
        </div>

        <div className="spv-customer-total">
          <span>{t('Total Akun Customer')}</span>
          <strong>{formatNumber(accounts.length)}</strong>
        </div>
      </div>

      <section className="spv-customer-section">
        <div className="spv-customer-section-heading">
          <div>
            <h2>{t('Daftar Akun Customer')}</h2>
            <p>{t('Data akun registrasi Customer pada cabang aktif Anda.')}</p>
          </div>
        </div>

        <div className="spv-customer-toolbar">
          <input
            type="search"
            placeholder={t('Cari nama atau email Customer...')}
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
          />

          <span>{formatNumber(accounts.length)} {t('akun ditampilkan')}</span>
        </div>

        <ResponsiveCustomerCards
          customers={accounts}
          getName={(account) => account.name || t('Tanpa nama')}
          getStatusLabel={(account) => getStatusLabel(account, t)}
          getStatusClass={getStatusClass}
          getFields={(account) => [
            { label: t('Email'), value: account.email },
            {
              label: t('Lokasi'),
              value: account.gym_location_name || t('Belum ditugaskan'),
            },
            { label: t('Tanggal registrasi'), value: formatDate(account.created_at) },
          ]}
          renderActions={(account) => (
            <button
              type="button"
              className="delete-action"
              disabled={!account.is_active
                || deletingAccountId === account.id}
              onClick={() => handleDeleteAccount(account)}
            >
              {deletingAccountId === account.id
                ? t('Menghapus...')
                : t('Hapus')}
            </button>
          )}
          emptyMessage={emptyMessage}
          errorMessage={errorMessage ? t(errorMessage) : ''}
          loading={isLoading}
          loadingMessage={t('Memuat akun Customer...')}
        />

        <div className="spv-customer-footer">
          {t('Menampilkan {{shown}} akun Customer.', {
            shown: formatNumber(accounts.length),
          })}
        </div>
      </section>

      <div className="spv-customer-info">
        <strong>{t('Informasi Akun Customer')}</strong>
        <p>
          {t('SPV dapat melihat seluruh akun Customer terdaftar. Pengelolaan cabang tetap dilakukan oleh Admin.')}
        </p>
      </div>
    </div>
  );
}

export default SPVCustomer;
