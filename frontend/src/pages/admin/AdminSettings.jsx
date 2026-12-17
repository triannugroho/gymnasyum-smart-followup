import { useEffect, useState } from 'react';
import "../../assets/styles/admin/AdminSettings.css";
import {
  createUser,
  deleteCustomerAccount,
  deleteUser,
  getUsers,
  getCustomerAccounts,
  getGymLocations,
  getUserProfilePhoto,
  updateCustomerAccountLocation,
  updateCustomerAccountStatus,
  updateUser,
} from '../../services/api.js';
import useI18n from '../../i18n/useI18n.js';
import GymLocationManagement from './GymLocationManagement.jsx';
import { useSearchParams } from 'react-router-dom';
import Modal from '../../components/Modal.jsx';

const settingsTabsByQuery = {
  access: 'accounts',
  customers: 'customer-accounts',
  branches: 'locations',
};

const settingsQueryByTab = {
  accounts: 'access',
  'customer-accounts': 'customers',
  locations: 'branches',
};

function AccountAvatar({ account }) {
  const { t } = useI18n();
  const [photoUrl, setPhotoUrl] = useState(null);
  const initials = account.name
    .split(' ')
    .map((word) => word[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  useEffect(() => {
    let active = true;
    let objectUrl;

    getUserProfilePhoto(account.id)
      .then((photoBlob) => {
        if (!active || !photoBlob) return;
        objectUrl = URL.createObjectURL(photoBlob);
        setPhotoUrl(objectUrl);
      })
      .catch((error) => {
        console.error(`Gagal memuat foto akun ${account.id}:`, error);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [account.id]);

  if (photoUrl) {
    return (
      <img
        className="account-avatar"
        src={photoUrl}
        alt={t('Foto profil {{name}}', { name: account.name })}
      />
    );
  }

  return <div className="account-avatar">{initials}</div>;
}

const roles = [
  {
    value: 'admin',
    label: 'Admin',
    description: 'Kelola akun karyawan dan hak akses sistem.',
  },
  {
    value: 'spv',
    label: 'SPV',
    description: 'Kelola operasional, membership, dan follow-up pelanggan.',
  },
];

const LEGACY_STAFF_DESCRIPTION =
  'Staff adalah role historis dan tidak termasuk role yang didukung MVP.';

function Settings() {
  const { t, formatDate } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const activeTab = settingsTabsByQuery[requestedTab] || 'accounts';
  const [accounts, setAccounts] = useState([]);
  const [customerAccounts, setCustomerAccounts] = useState([]);
  const [locations, setLocations] = useState([]);
  const [customerAccountSearch, setCustomerAccountSearch] = useState('');
  const [customerLocationFilter, setCustomerLocationFilter] = useState('all');
  const [customerStatusFilter, setCustomerStatusFilter] = useState('all');
  const [customerLocationDrafts, setCustomerLocationDrafts] = useState({});
  const [assigningCustomerId, setAssigningCustomerId] = useState('');
  const [deletingCustomerId, setDeletingCustomerId] = useState('');
  const [updatingCustomerStatusId, setUpdatingCustomerStatusId] = useState('');
  const [customerAccountError, setCustomerAccountError] = useState('');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState(roles[0].value);
  const [gymLocationId, setGymLocationId] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [isCreateAccountModalOpen, setIsCreateAccountModalOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    if (settingsTabsByQuery[requestedTab]) return;

    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', 'access');
    setSearchParams(nextParams, { replace: true });
  }, [requestedTab, searchParams, setSearchParams]);

  const handleTabChange = (tab) => {
    const queryTab = settingsQueryByTab[tab];
    if (!queryTab || searchParams.get('tab') === queryTab) return;

    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', queryTab);
    setSearchParams(nextParams);
  };

  useEffect(() => {
    let isMounted = true;

    Promise.all([getUsers(), getGymLocations(), getCustomerAccounts()])
      .then(([users, locationResult, customerAccountResult]) => {
        if (isMounted) {
          setAccounts(users);
          setLocations(locationResult.locations);
          setCustomerAccounts(customerAccountResult.accounts);
        }
      })
      .catch((error) => {
        if (isMounted) {
          setErrorMessage(error.message);
          setCustomerAccountError(error.message);
        }
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, []);

  const resetForm = () => {
    setName('');
    setEmail('');
    setPassword('');
    setRole(roles[0].value);
    setGymLocationId('');
    setEditingId(null);
  };

  const closeAccountEdit = () => {
    if (isSaving) return;
    resetForm();
    setErrorMessage('');
  };

  const openCreateAccount = () => {
    resetForm();
    setErrorMessage('');
    setIsCreateAccountModalOpen(true);
  };

  const closeCreateAccount = () => {
    if (isSaving) return;
    resetForm();
    setErrorMessage('');
    setIsCreateAccountModalOpen(false);
  };

  const handleEditAccount = (account) => {
    setIsCreateAccountModalOpen(false);
    setEditingId(account.id);
    setName(account.name);
    setEmail(account.email);
    setRole(account.role);
    setGymLocationId(account.gym_location_id || '');
    setPassword('');
    setErrorMessage('');
  };

  const handleSubmitAccount = async (event) => {
    event.preventDefault();
    setIsSaving(true);
    setErrorMessage('');

    try {
      const accountData = {
        name: name.trim(),
        email: email.trim(),
        gym_location_id: gymLocationId || null,
      };

      const editingAccount = accounts.find((account) => account.id === editingId);
      if (!['customer', 'staff'].includes(editingAccount?.role)) {
        accountData.role = role;
      }

      if (password) accountData.password = password;

      if (editingId) {
        await updateUser(editingId, accountData);
      } else {
        await createUser({ ...accountData, password });
        resetForm();
        setIsCreateAccountModalOpen(false);
      }

      const [users, locationResult] = await Promise.all([
        getUsers(),
        getGymLocations(),
      ]);
      setAccounts(users);
      setLocations(locationResult.locations);
      resetForm();
      setIsCreateAccountModalOpen(false);
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleChangeRole = async (id, newRole) => {
    setIsSaving(true);
    setErrorMessage('');

    try {
      await updateUser(id, { role: newRole });
      setAccounts(await getUsers());
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleStatus = async (account) => {
    setIsSaving(true);
    setErrorMessage('');

    try {
      await updateUser(account.id, { is_active: !account.is_active });
      setAccounts(await getUsers());
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteAccount = async (account) => {
    const confirmed = window.confirm(t(
      'Hapus akun {{name}} secara permanen? Tindakan ini tidak dapat dibatalkan. Jika ada riwayat operasional/audit yang harus dipertahankan, gunakan Nonaktifkan.',
      { name: account.name },
    ));

    if (!confirmed) return;

    setIsSaving(true);
    setErrorMessage('');

    try {
      await deleteUser(account.id);
      setAccounts((currentAccounts) => currentAccounts.filter(
        (currentAccount) => currentAccount.id !== account.id,
      ));
      if (editingId === account.id) resetForm();
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleAssignCustomerLocation = async (account) => {
    const locationId = customerLocationDrafts[account.id]
      ?? account.gym_location_id
      ?? '';

    setAssigningCustomerId(account.id);
    setCustomerAccountError('');

    try {
      const { account: updatedAccount } = await updateCustomerAccountLocation(
        account.id,
        locationId || null,
      );
      setCustomerAccounts((currentAccounts) => currentAccounts.map((current) => (
        current.id === updatedAccount.id ? updatedAccount : current
      )));
      setCustomerLocationDrafts((currentDrafts) => ({
        ...currentDrafts,
        [account.id]: updatedAccount.gym_location_id || '',
      }));
    } catch (error) {
      setCustomerAccountError(error.message);
    } finally {
      setAssigningCustomerId('');
    }
  };

  const handleDeleteCustomerAccount = async (account) => {
    const confirmed = window.confirm(t(
      'Hapus akun Customer {{name}} ({{email}}) secara permanen? Tindakan ini tidak dapat dibatalkan. Jika ada riwayat operasional/audit yang harus dipertahankan, penghapusan akan ditolak.',
      { name: account.name, email: account.email },
    ));

    if (!confirmed) return;

    setDeletingCustomerId(account.id);
    setCustomerAccountError('');

    try {
      await deleteCustomerAccount(account.id);
      setCustomerAccounts((currentAccounts) => currentAccounts.filter(
        (currentAccount) => currentAccount.id !== account.id,
      ));
    } catch (error) {
      setCustomerAccountError(error.message);
    } finally {
      setDeletingCustomerId('');
    }
  };

  const handleToggleCustomerAccountStatus = async (account) => {
    setUpdatingCustomerStatusId(account.id);
    setCustomerAccountError('');

    try {
      const { account: updatedAccount } = await updateCustomerAccountStatus(
        account.id,
        !account.is_active,
      );
      setCustomerAccounts((currentAccounts) => currentAccounts.map((current) => (
        current.id === updatedAccount.id
          ? { ...current, is_active: updatedAccount.is_active }
          : current
      )));
    } catch (error) {
      setCustomerAccountError(error.message);
    } finally {
      setUpdatingCustomerStatusId('');
    }
  };

  const filteredCustomerAccounts = customerAccounts.filter((account) => (
    [account.name, account.email, account.whatsapp_number || '']
      .some((value) => value.toLowerCase().includes(customerAccountSearch.trim().toLowerCase()))
    && (
      customerLocationFilter === 'all'
      || (customerLocationFilter === 'unassigned' && !account.gym_location_id)
      || account.gym_location_id === customerLocationFilter
    )
    && (
      customerStatusFilter === 'all'
      || (customerStatusFilter === 'active' && account.is_active)
      || (customerStatusFilter === 'inactive' && !account.is_active)
    )
  ));
  const activeLocations = locations.filter(
    (location) => location.status === 'active',
  );
  const accountForm = (
    <form className="account-form" onSubmit={handleSubmitAccount}>
      <div className="settings-field">
        <label htmlFor="account-name">{t('Nama lengkap')}</label>
        <input
          id="account-name"
          type="text"
          placeholder={t('Masukkan nama lengkap')}
          value={name}
          onChange={(event) => setName(event.target.value)}
          required
        />
      </div>
      <div className="settings-field">
        <label htmlFor="account-location">{t('Lokasi Gymnasyum')}</label>
        <select
          id="account-location"
          value={gymLocationId}
          onChange={(event) => setGymLocationId(event.target.value)}
        >
          <option value="">{t('Belum ditugaskan')}</option>
          {locations
            .filter((location) => location.status === 'active')
            .map((location) => (
              <option key={location.id} value={location.id}>{location.name}</option>
            ))}
        </select>
        <small>{t('SPV tanpa lokasi aktif tidak dapat membuka data operasional.')}</small>
      </div>
      <div className="settings-field">
        <label htmlFor="account-email">{t('Email')}</label>
        <input
          id="account-email"
          type="email"
          placeholder="nama@gymnasyum.id"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
      </div>
      <div className="settings-field">
        <label htmlFor="account-password">{t('Kata sandi')}</label>
        <input
          id="account-password"
          type="password"
          placeholder={editingId
            ? t('Kosongkan jika tidak ingin mengubah')
            : t('Buat password akun')}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          minLength={8}
          required={!editingId}
        />
        <small>
          {editingId
            ? t('Jika diisi, password minimal 8 karakter.')
            : t('Password minimal 8 karakter.')}
        </small>
      </div>
      <div className="settings-field">
        <label htmlFor="account-role">{t('Peran')}</label>
        {accounts.some((account) => (
          account.id === editingId && ['customer', 'staff'].includes(account.role)
        )) ? (
          <span className="account-role-label">
            {accounts.find((account) => account.id === editingId)?.role === 'staff'
              ? t('Staff (historical; unsupported)')
              : t('Customer')}
          </span>
        ) : (
          <select
            id="account-role"
            value={role}
            onChange={(event) => setRole(event.target.value)}
          >
            {roles.map((item) => (
              <option key={item.value} value={item.value}>{t(item.label)}</option>
            ))}
          </select>
        )}
      </div>
      <div className="account-form-actions">
        <button
          type="submit"
          className="create-account-button"
          disabled={isSaving}
        >
          {isSaving
            ? t('Menyimpan...')
            : editingId
              ? t('Simpan Perubahan')
              : t('Buat akun')}
        </button>
      </div>
    </form>
  );

  return (
    <section className="settings-page">
      <div className="settings-heading">
        <span className="settings-eyebrow">
          {t('ADMINISTRATOR SISTEM')}
        </span>

        <h1>{t('Administrasi sistem')}</h1>
      </div>

      <div className="settings-tabs" role="tablist" aria-label={t('Kategori pengaturan')}>
        <button
          id="settings-tab-accounts"
          type="button"
          role="tab"
          aria-selected={activeTab === 'accounts'}
          aria-controls="settings-panel-accounts"
          className={`settings-tab${activeTab === 'accounts' ? ' active' : ''}`}
          onClick={() => handleTabChange('accounts')}
        >
          {t('Akun & Hak Akses')}
        </button>
        <button
          id="settings-tab-customer-accounts"
          type="button"
          role="tab"
          aria-selected={activeTab === 'customer-accounts'}
          aria-controls="settings-panel-customer-accounts"
          className={`settings-tab${activeTab === 'customer-accounts' ? ' active' : ''}`}
          onClick={() => handleTabChange('customer-accounts')}
        >
          {t('Akun Customer')}
        </button>
        <button
          id="settings-tab-locations"
          type="button"
          role="tab"
          aria-selected={activeTab === 'locations'}
          aria-controls="settings-panel-locations"
          className={`settings-tab${activeTab === 'locations' ? ' active' : ''}`}
          onClick={() => handleTabChange('locations')}
        >
          {t('Manajemen Cabang')}
        </button>
      </div>

      <section
        className="settings-card"
        id="settings-panel-accounts"
        role="tabpanel"
        aria-labelledby="settings-tab-accounts"
        hidden={activeTab !== 'accounts'}
      >
        <div className="settings-card-heading-row">
          <div className="settings-card-heading">
            <h2>{t('Akun dan hak akses')}</h2>

            <p>
              {t('Administrator membuat akun Admin dan SPV, mengelola hak akses, dan menonaktifkan akun internal.')}
            </p>
          </div>
          <button
            type="button"
            className="create-account-button"
            onClick={openCreateAccount}
            disabled={isSaving}
          >
            {t('Buat akun')}
          </button>
        </div>

        {errorMessage && !editingId && !isCreateAccountModalOpen && (
          <p className="account-description" role="alert">
            {t(errorMessage)}
          </p>
        )}
        <Modal
          open={isCreateAccountModalOpen}
          title={t('Buat akun')}
          onClose={closeCreateAccount}
          closeDisabled={isSaving}
          size="large"
        >
          {isCreateAccountModalOpen && accountForm}
          {errorMessage && isCreateAccountModalOpen && (
            <p className="account-description" role="alert">
              {t(errorMessage)}
            </p>
          )}
        </Modal>
        <Modal
          open={Boolean(editingId)}
          title={`${t('Edit')} ${name}`}
          onClose={closeAccountEdit}
          closeDisabled={isSaving}
          size="large"
        >
          {editingId && accountForm}
          {errorMessage && (
            <p className="account-description" role="alert">
              {t(errorMessage)}
            </p>
          )}
        </Modal>

        <div className="account-list">
          {isLoading ? (
            <p className="account-description">{t('Memuat akun...')}</p>
          ) : accounts.map((account) => (
            <article
              className="account-item"
              key={account.id}
            >
              <AccountAvatar account={account} />

              <div className="account-details">
                <h3>{account.name}</h3>
                <p className="account-email">
                  {account.email}
                </p>
                <p className="account-description">
                  {t('Lokasi')}: {account.gym_location_name || t('Belum ditugaskan')}
                </p>

                <div className="account-controls">
                  {account.role === 'customer' || account.role === 'staff' ? (
                    <span className="account-role-label">
                      {account.role === 'staff'
                        ? t('Staff (historical; unsupported)')
                        : t('Customer')}
                    </span>
                  ) : (
                    <select
                      value={account.role}
                      onChange={(event) =>
                        handleChangeRole(
                          account.id,
                          event.target.value
                        )
                      }
                      aria-label={t('role_of', { name: account.name })}
                      disabled={isSaving}
                    >
                      {roles.map((item) => (
                        <option key={item.value} value={item.value}>
                          {t(item.label)}
                        </option>
                      ))}
                    </select>
                  )}

                  <span
                    className={`account-status ${
                      account.is_active ? 'active' : 'inactive'
                    }`}
                  >
                    {account.is_active ? t('Aktif') : t('Nonaktif')}
                  </span>

                  <button
                    type="button"
                    className="toggle-account-button"
                    onClick={() => handleToggleStatus(account)}
                    disabled={isSaving}
                  >
                    {account.is_active
                      ? t('Nonaktifkan')
                      : t('Aktifkan')}
                  </button>
                  
                  <button
                    type="button"
                    className="toggle-account-button"
                    onClick={() => handleEditAccount(account)}
                    disabled={isSaving}
                  >
                    {t('Edit')}
                  </button>

                  <button
                    type="button"
                    className="toggle-account-button delete-account-button"
                    onClick={() => handleDeleteAccount(account)}
                    disabled={isSaving}
                  >
                    {t('Hapus')}
                  </button>

                </div>

                <p className="account-description">
                  {t(
                    account.role === 'staff'
                      ? LEGACY_STAFF_DESCRIPTION
                      : roles.find((item) => item.value === account.role)?.description || '',
                  )}
                </p>
              </div>
            </article>
          ))}
          {!isLoading && accounts.length === 0 && !errorMessage && (
            <p className="account-description">{t('Belum ada akun pengguna.')}</p>
          )}
        </div>
      </section>

      <section
        className="settings-card"
        id="settings-panel-customer-accounts"
        role="tabpanel"
        aria-labelledby="settings-tab-customer-accounts"
        hidden={activeTab !== 'customer-accounts'}
      >
        <div className="settings-card-heading">
          <h2>{t('Akun Customer terdaftar')}</h2>
          <p>
            {t('Customer memilih cabang saat registrasi. Admin dapat menggunakan pilihan cabang untuk koreksi atau memindahkan akun.')}
          </p>
        </div>

        <div className="customer-account-search">
          <input
            type="search"
            aria-label={t('Cari nama atau email Customer')}
            placeholder={t('Cari nama atau email Customer...')}
            value={customerAccountSearch}
            onChange={(event) => setCustomerAccountSearch(event.target.value)}
          />
          <label>
            <span>{t('Filter cabang')}</span>
            <select
              value={customerLocationFilter}
              onChange={(event) => setCustomerLocationFilter(event.target.value)}
            >
              <option value="all">{t('Semua cabang')}</option>
              <option value="unassigned">{t('Belum ditugaskan')}</option>
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{t('Filter status akun')}</span>
            <select
              value={customerStatusFilter}
              onChange={(event) => setCustomerStatusFilter(event.target.value)}
            >
              <option value="all">{t('Semua status')}</option>
              <option value="active">{t('Aktif')}</option>
              <option value="inactive">{t('Nonaktif')}</option>
            </select>
          </label>
        </div>

        {customerAccountError && (
          <p className="account-description" role="alert">
            {t(customerAccountError)}
          </p>
        )}

        <div className="account-list">
          {isLoading ? (
            <p className="account-description">{t('Memuat akun Customer...')}</p>
          ) : filteredCustomerAccounts.map((account) => {
            const selectedLocationId = customerLocationDrafts[account.id]
              ?? account.gym_location_id
              ?? '';

            return (
              <article className="account-item" key={account.id}>
                <div className="account-avatar">
                  {account.name.slice(0, 1).toUpperCase()}
                </div>
                <div className="account-details">
                  <h3>{account.name}</h3>
                  <p className="account-email">{account.email}</p>
                  <p className="account-description">
                    {t('Nomor WhatsApp')}: {account.whatsapp_number || t('Belum diisi')}
                  </p>
                  <p className="account-description">
                    {t('Terdaftar')}: {formatDate(account.created_at)}
                    {' · '}
                    {account.is_active ? t('Aktif') : t('Nonaktif')}
                    {' · '}
                    {account.gym_location_name || t('Belum ditugaskan')}
                  </p>
                  <div className="account-controls">
                    <select
                      value={selectedLocationId}
                      aria-label={t('Cabang untuk {{name}}', { name: account.name })}
                      onChange={(event) => setCustomerLocationDrafts((current) => ({
                        ...current,
                        [account.id]: event.target.value,
                      }))}
                      disabled={assigningCustomerId === account.id}
                    >
                      <option value="">{t('Belum ditugaskan')}</option>
                      {account.gym_location_id
                        && !activeLocations.some(
                          (location) => location.id === account.gym_location_id,
                        ) && (
                        <option value={account.gym_location_id} disabled>
                          {account.gym_location_name || t('Cabang nonaktif')}
                        </option>
                      )}
                      {activeLocations.map((location) => (
                        <option key={location.id} value={location.id}>
                          {location.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="toggle-account-button"
                      onClick={() => handleAssignCustomerLocation(account)}
                      disabled={assigningCustomerId === account.id}
                    >
                      {assigningCustomerId === account.id
                        ? t('Menyimpan...')
                        : t('Tetapkan cabang')}
                    </button>
                    <button
                      type="button"
                      className="toggle-account-button"
                      onClick={() => handleToggleCustomerAccountStatus(account)}
                      disabled={updatingCustomerStatusId === account.id}
                    >
                      {updatingCustomerStatusId === account.id
                        ? t('Menyimpan...')
                        : account.is_active
                          ? t('Nonaktifkan')
                          : t('Aktifkan')}
                    </button>
                    <button
                      type="button"
                      className="toggle-account-button delete-account-button"
                      onClick={() => handleDeleteCustomerAccount(account)}
                      disabled={deletingCustomerId === account.id}
                    >
                      {deletingCustomerId === account.id
                        ? t('Menghapus...')
                        : t('Hapus')}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
          {!isLoading
            && !customerAccountError
            && filteredCustomerAccounts.length === 0 && (
            <p className="account-description">
              {customerAccountSearch.trim()
                || customerLocationFilter !== 'all'
                || customerStatusFilter !== 'all'
                ? t('Tidak ada akun Customer yang cocok dengan filter.')
                : t('Belum ada akun Customer terdaftar.')}
            </p>
          )}
        </div>
      </section>

      <section
        id="settings-panel-locations"
        role="tabpanel"
        aria-labelledby="settings-tab-locations"
        hidden={activeTab !== 'locations'}
      >
        {activeTab === 'locations' && (
          <GymLocationManagement
            locations={locations}
            onLocationsChanged={setLocations}
          />
        )}
      </section>
    </section>
  );
}

export default Settings;
