import { useEffect, useState } from 'react';
import {
  createCustomer,
  createFollowUpProgress,
  deactivateCustomer,
  getCustomerById,
  getCustomers,
  getScheduleMasterData,
  updateCustomer,
} from '../../services/api.js';
import useI18n from '../../i18n/useI18n.js';
import '../../assets/styles/spv/SPVOperationalCustomers.css';
import Modal from '../../components/Modal.jsx';

const PAGE_SIZE = 10;

const emptyForm = {
  name: '',
  email: '',
  phone: '',
  gender: '',
  address: '',
  notes: '',
  membership_package_id: '',
  membership_class_id: '',
  membership_start: '',
  membership_end: '',
  session_quota: '',
  trainer_id: '',
};

const dateValue = (value) => (value ? String(value).slice(0, 10) : '');

const formFromCustomer = (customer) => ({
  name: customer.name || '',
  email: customer.email || '',
  phone: customer.phone || '',
  gender: customer.gender || '',
  address: customer.address || '',
  notes: customer.notes || '',
  membership_package_id: customer.membership_package_id || '',
  membership_class_id: customer.membership_class_id || '',
  membership_start: dateValue(customer.membership_start),
  membership_end: dateValue(customer.membership_end),
  session_quota: customer.session_quota === null
    || customer.session_quota === undefined
    ? ''
    : String(customer.session_quota),
  trainer_id: customer.trainer_id || '',
});

const createPayload = (form) => ({
  name: form.name.trim(),
  email: form.email.trim() || null,
  phone: form.phone.trim(),
  gender: form.gender || null,
  address: form.address.trim() || null,
  notes: form.notes.trim() || null,
  membership_package_id: form.membership_package_id || null,
  membership_class_id: form.membership_class_id || null,
  membership_start: form.membership_start || null,
  membership_end: form.membership_end,
  ...(form.session_quota === ''
    ? {}
    : { session_quota: Number(form.session_quota) }),
  trainer_id: form.trainer_id || null,
  contact_permission: true,
});

const updatePayload = (form, customer) => {
  const payload = {};
  const textFields = ['name', 'email', 'phone', 'address', 'notes'];

  textFields.forEach((field) => {
    const value = form[field].trim();
    if (value !== String(customer[field] || '').trim()) {
      payload[field] = value;
    }
  });

  if ((form.gender || '') !== (customer.gender || '')) {
    payload.gender = form.gender || null;
  }
  if (form.membership_package_id !== (customer.membership_package_id || '')) {
    payload.membership_package_id = form.membership_package_id || null;
  }
  if (form.membership_class_id !== (customer.membership_class_id || '')) {
    payload.membership_class_id = form.membership_class_id || null;
  }
  if (form.membership_start !== dateValue(customer.membership_start)) {
    payload.membership_start = form.membership_start || null;
  }
  if (form.membership_end !== dateValue(customer.membership_end)) {
    payload.membership_end = form.membership_end || null;
  }
  if (form.session_quota === '') {
    if (customer.session_quota !== null && customer.session_quota !== undefined) {
      payload.session_quota = null;
    }
  } else if (Number(form.session_quota) !== Number(customer.session_quota)) {
    payload.session_quota = Number(form.session_quota);
  }
  if (form.trainer_id !== (customer.trainer_id || '')) {
    payload.trainer_id = form.trainer_id || null;
  }
  payload.contact_permission = true;

  return payload;
};

const membershipLabel = (customer) => {
  const values = [];
  if (customer.membership_package) values.push(customer.membership_package);
  if (customer.membership_class_name) values.push(customer.membership_class_name);
  return values.join(' / ');
};

const progressLabels = {
  needs_contact: 'Perlu dihubungi',
  contacted: 'Sudah dihubungi',
  reschedule: 'Jadwal ulang',
  renew_membership: 'Perpanjang paket',
};

const whatsappDigits = (phone) => {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
};

function SPVOperationalCustomers() {
  const { t } = useI18n();
  const [customers, setCustomers] = useState([]);
  const [pagination, setPagination] = useState({
    page: 1,
    total: 0,
    totalPages: 1,
  });
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('active');
  const [page, setPage] = useState(1);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const [masterData, setMasterData] = useState(null);
  const [masterLoading, setMasterLoading] = useState(true);
  const [masterError, setMasterError] = useState('');

  const [dialog, setDialog] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [formLoading, setFormLoading] = useState(false);
  const [formLoadError, setFormLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [deactivatingId, setDeactivatingId] = useState('');
  const [progressStatus, setProgressStatus] = useState('needs_contact');
  const [progressNote, setProgressNote] = useState('');
  const [progressSaving, setProgressSaving] = useState(false);
  const [progressError, setProgressError] = useState('');

  useEffect(() => {
    let active = true;
    let correctingPage = false;

    const params = {
      page: String(page),
      limit: String(PAGE_SIZE),
    };
    if (search.trim()) params.search = search.trim();
    if (statusFilter !== 'all') params.status = statusFilter;

    getCustomers(params)
      .then((data) => {
        if (!Array.isArray(data.customers) || !data.pagination) {
          throw new Error('Respons daftar customer tidak valid.');
        }
        if (!active) return;

        const totalPages = Math.max(1, data.pagination.totalPages);
        if (page > totalPages) {
          correctingPage = true;
          setLoading(true);
          setPage(totalPages);
          return;
        }
        setCustomers(data.customers);
        setPagination({
          page: data.pagination.page,
          total: data.pagination.total,
          totalPages,
        });
      })
      .catch((error) => {
        if (active) setListError(error.message || 'Gagal memuat daftar customer.');
      })
      .finally(() => {
        if (active && !correctingPage) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [page, refreshVersion, search, statusFilter]);

  useEffect(() => {
    let active = true;

    getScheduleMasterData()
      .then((data) => {
        if (
          !Array.isArray(data.packages)
          || !Array.isArray(data.classes)
          || !Array.isArray(data.trainers)
        ) {
          throw new Error('Respons master membership tidak valid.');
        }
        if (active) setMasterData(data);
      })
      .catch((error) => {
        if (active) {
          setMasterError(error.message || 'Gagal memuat pilihan membership.');
        }
      })
      .finally(() => {
        if (active) setMasterLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const membershipOptionsAvailable = Boolean(
    masterData?.packages.length || masterData?.classes.length,
  );
  const membershipEndRequired = dialog === 'create'
    || Boolean(
      selectedCustomer?.has_membership && selectedCustomer.membership_end,
    )
    || Boolean(
      dialog === 'edit'
      && !selectedCustomer?.has_membership
      && (form.membership_package_id || form.membership_class_id),
    );

  const openCreate = () => {
    setSelectedCustomer(null);
    setForm(emptyForm);
    setFormLoadError(false);
    setFormError('');
    setSuccessMessage('');
    setDialog('create');
  };

  const openDetail = async (customer) => {
    setDialog('detail');
    setSelectedCustomer(customer);
    setDetailError('');
    setProgressStatus('needs_contact');
    setProgressNote('');
    setProgressError('');
    try {
      const data = await getCustomerById(customer.id);
      if (!data?.customer) {
        throw new Error('Respons detail customer tidak valid.');
      }
      setSelectedCustomer(data.customer);
    } catch (error) {
      setDetailError(error.message || 'Gagal memuat detail customer.');
    }
  };

  const openEdit = async (customer) => {
    setDialog('edit');
    setSelectedCustomer(customer);
    setForm(formFromCustomer(customer));
    setFormLoading(true);
    setFormLoadError(false);
    setFormError('');
    setSuccessMessage('');
    try {
      const data = await getCustomerById(customer.id);
      if (!data?.customer) {
        throw new Error('Respons detail customer tidak valid.');
      }
      setSelectedCustomer(data.customer);
      setForm(formFromCustomer(data.customer));
    } catch (error) {
      setFormLoadError(true);
      setFormError(error.message || 'Gagal memuat detail customer.');
    } finally {
      setFormLoading(false);
    }
  };

  const closeDialog = () => {
    if (saving || formLoading || progressSaving) return;
    setDialog('');
    setSelectedCustomer(null);
    setFormError('');
    setDetailError('');
    setFormLoadError(false);
    setProgressError('');
  };

  const updateForm = (event) => {
    const { name, value, type, checked } = event.target;
    setForm((current) => ({
      ...current,
      [name]: type === 'checkbox' ? checked : value,
    }));
  };

  const changePage = (nextPage) => {
    setLoading(true);
    setListError('');
    setPage(nextPage);
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setFormError('');
    if (formLoadError) return;

    const payload = dialog === 'create'
      ? createPayload(form)
      : updatePayload(form, selectedCustomer);
    const membershipDataChanged = dialog === 'create'
      || [
        'membership_package_id',
        'membership_class_id',
        'membership_start',
        'membership_end',
        'session_quota',
        'trainer_id',
        'notes',
      ].some((field) => Object.hasOwn(payload, field));
    if (
      membershipDataChanged
      && !form.membership_package_id
      && !form.membership_class_id
    ) {
      setFormError(t('Pilih minimal satu opsi membership.'));
      return;
    }
    const membershipDatesChanged = dialog === 'create'
      || form.membership_start !== dateValue(selectedCustomer?.membership_start)
      || form.membership_end !== dateValue(selectedCustomer?.membership_end);
    if (
      membershipDatesChanged
      && (
        dialog === 'create'
        || !selectedCustomer?.has_membership
        || selectedCustomer?.membership_end
      )
      && !form.membership_end
    ) {
      setFormError(t('Tanggal berakhir wajib diisi.'));
      return;
    }
    if (
      membershipDataChanged
      && !selectedCustomer?.has_membership
      && !form.membership_end
    ) {
      setFormError(t('Tanggal berakhir wajib diisi.'));
      return;
    }
    if (
      membershipDatesChanged
      && form.membership_start
      && form.membership_end
      && form.membership_start > form.membership_end
    ) {
      setFormError(t('Tanggal mulai membership harus sebelum tanggal berakhir.'));
      return;
    }

    if (dialog === 'edit' && !Object.keys(payload).length) {
      setFormError(t('Tidak ada perubahan untuk disimpan.'));
      return;
    }

    setSaving(true);
    try {
      if (dialog === 'create') {
        await createCustomer(payload);
        setSuccessMessage(t('Customer berhasil ditambahkan.'));
      } else {
        await updateCustomer(selectedCustomer.id, payload);
        setSuccessMessage(t('Perubahan customer berhasil disimpan.'));
      }
      setDialog('');
      setSelectedCustomer(null);
      setListError('');
      setLoading(true);
      setRefreshVersion((current) => current + 1);
    } catch (error) {
      setFormError(error.message || t('Gagal menyimpan data customer.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDeactivate = async (customer) => {
    const confirmed = window.confirm(
      t('Nonaktifkan customer "{{name}}"?', { name: customer.name }),
    );
    if (!confirmed) return;

    setListError('');
    setSuccessMessage('');
    setLoading(true);
    setDeactivatingId(customer.id);
    try {
      await deactivateCustomer(customer.id);
      setSuccessMessage(t('Customer berhasil dinonaktifkan.'));
      setRefreshVersion((current) => current + 1);
    } catch (error) {
      setListError(error.message || t('Gagal menonaktifkan customer.'));
      setLoading(false);
    } finally {
      setDeactivatingId('');
    }
  };

  const handleProgressSubmit = async (event) => {
    event.preventDefault();
    if (!selectedCustomer) return;
    setProgressSaving(true);
    setProgressError('');
    try {
      const { event: savedEvent } = await createFollowUpProgress(
        selectedCustomer.id,
        { status: progressStatus, note: progressNote.trim() },
      );
      setSelectedCustomer((current) => ({
        ...current,
        last_followup_status: savedEvent.status,
        last_followup_note: savedEvent.note,
        last_followup_at: savedEvent.createdAt,
        last_followup_by: savedEvent.performedBy || null,
      }));
      setProgressNote('');
      setSuccessMessage(t('Catatan follow-up berhasil disimpan.'));
      setRefreshVersion((current) => current + 1);
    } catch (error) {
      setProgressError(error.message || t('Gagal menyimpan catatan follow-up.'));
    } finally {
      setProgressSaving(false);
    }
  };

  const title = dialog === 'create'
    ? t('Tambah Customer')
    : dialog === 'edit'
      ? t('Edit Customer')
      : t('Detail Customer');
  const membershipReadOnly = (
    dialog === 'edit' && selectedCustomer?.status !== 'active'
  );
  const membershipChoiceChanged = dialog === 'create'
    || form.membership_package_id !== (selectedCustomer?.membership_package_id || '')
    || form.membership_class_id !== (selectedCustomer?.membership_class_id || '');
  const saveDisabled = saving || (
    membershipChoiceChanged && (masterLoading || Boolean(masterError))
  ) || formLoadError;

  return (
    <main className="spv-operational-customers">
      <header className="operational-customers-header">
        <div>
          <span className="operational-customers-eyebrow">
            {t('CUSTOMER OPERASIONAL')}
          </span>
          <h1>{t('Customer Operasional')}</h1>
          <p>{t('Kelola data customer operasional di lokasi aktif Anda.')}</p>
        </div>
        <button
          type="button"
          className="operational-customer-primary-button"
          onClick={openCreate}
          disabled={masterLoading || Boolean(masterError) || !membershipOptionsAvailable}
        >
          {t('Tambah Customer')}
        </button>
      </header>

      {masterError && (
        <p className="operational-customer-alert" role="alert">
          {t('Pilihan membership tidak dapat dimuat.')}: {t(masterError)}
        </p>
      )}
      {!masterLoading && !masterError && !membershipOptionsAvailable && (
        <p className="operational-customer-alert" role="status">
          {t('Belum ada pilihan membership aktif untuk lokasi ini.')}
        </p>
      )}
      {listError && (
        <p className="operational-customer-alert" role="alert">
          {t(listError)}
        </p>
      )}
      {successMessage && (
        <p className="operational-customer-success" role="status">
          {successMessage}
        </p>
      )}

      <section className="operational-customer-panel">
        <div className="operational-customer-toolbar">
          <div>
            <h2>{t('Daftar Customer')}</h2>
            <p>{t('Data bersumber dari customer operasional lokasi aktif.')}</p>
          </div>
          <div className="operational-customer-filters">
            <label>
              <span>{t('Cari Customer')}</span>
              <input
                type="search"
                value={search}
                placeholder={t('Cari nama, email, nomor telepon, atau paket...')}
                onChange={(event) => {
                  setLoading(true);
                  setListError('');
                  setSearch(event.target.value);
                  setPage(1);
                }}
              />
            </label>
            <label>
              <span>{t('Status membership')}</span>
              <select
                value={statusFilter}
                onChange={(event) => {
                  setLoading(true);
                  setListError('');
                  setStatusFilter(event.target.value);
                  setPage(1);
                }}
              >
                <option value="active">{t('Aktif')}</option>
                <option value="inactive">{t('Nonaktif')}</option>
                <option value="all">{t('Semua status')}</option>
              </select>
            </label>
          </div>
        </div>

        <div className="operational-customer-cards spv-record-list">
          {loading ? (
            <p className="spv-record-list__message">{t('Memuat daftar customer...')}</p>
          ) : customers.length === 0 ? (
            <p className="spv-record-list__message">
              {t(search ? 'Tidak ada customer yang cocok.' : 'Belum ada customer untuk filter ini.')}
            </p>
          ) : customers.map((customer) => (
            <article className="spv-record-card" key={customer.id}>
              <header className="spv-record-card__header">
                <div>
                  <h3 className="spv-record-card__title">{customer.name}</h3>
                  <span className="operational-customer-card-email">
                    {customer.email || '—'}
                  </span>
                </div>
                <span className={`operational-customer-status spv-record-card__badge ${
                  customer.has_membership
                    ? customer.status === 'active' ? 'is-success' : 'is-danger'
                    : customer.status === 'active' ? '' : 'is-danger'
                }`}>
                  {t(!customer.has_membership && customer.status === 'active'
                    ? 'Terdaftar'
                    : customer.status === 'active'
                      ? 'Aktif'
                      : 'Nonaktif')}
                </span>
              </header>

              <dl className="spv-record-card__fields">
                <div className="spv-record-card__field">
                  <dt className="spv-record-card__label">{t('WhatsApp')}</dt>
                  <dd className="spv-record-card__value">{customer.phone || '—'}</dd>
                  {whatsappDigits(customer.phone) ? (
                    <a
                      className="operational-customer-whatsapp"
                      href={`https://wa.me/${whatsappDigits(customer.phone)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {t('Chat via WhatsApp')}
                    </a>
                  ) : (
                    <small className="operational-customer-contact-hint">
                      {t('Nomor WhatsApp belum diisi')}
                    </small>
                  )}
                </div>
                <div className="spv-record-card__field">
                  <dt className="spv-record-card__label">{t('Membership')}</dt>
                  <dd className="spv-record-card__value">
                    {membershipLabel(customer) || t('Belum ada membership')}
                  </dd>
                </div>
                <div className="spv-record-card__field">
                  <dt className="spv-record-card__label">{t('Sisa sesi')}</dt>
                  <dd className="spv-record-card__value">
                    {Number.isInteger(Number(customer.session_quota))
                      && customer.session_quota !== null
                      ? t('{{remaining}} dari {{total}} sesi', {
                        remaining: customer.remaining_sessions,
                        total: customer.session_quota,
                      })
                      : t('Belum ditentukan')}
                  </dd>
                </div>
                <div className="spv-record-card__field">
                  <dt className="spv-record-card__label">{t('Berakhir')}</dt>
                  <dd className="spv-record-card__value">
                    {dateValue(customer.membership_end) || '—'}
                  </dd>
                </div>
                <div className="spv-record-card__field">
                  <dt className="spv-record-card__label">{t('Trainer')}</dt>
                  <dd className="spv-record-card__value">{customer.trainer_name || '—'}</dd>
                </div>
                <div className="spv-record-card__field">
                  <dt className="spv-record-card__label">{t('Follow-up terakhir')}</dt>
                  <dd className="spv-record-card__value">
                    {customer.last_followup_status ? (
                      <>
                        <strong>{t(progressLabels[customer.last_followup_status])}</strong>
                        <small>{customer.last_followup_note}</small>
                        <small>
                          {dateValue(customer.last_followup_at)}
                          {customer.last_followup_by
                            ? ` · ${customer.last_followup_by}`
                            : ''}
                        </small>
                      </>
                    ) : '—'}
                  </dd>
                </div>
              </dl>

              <div className="operational-customer-actions spv-record-card__actions">
                <button type="button" onClick={() => openDetail(customer)}>
                  {t('Catat follow-up')}
                </button>
                <button
                  type="button"
                  onClick={() => openEdit(customer)}
                >
                  {t('Edit')}
                </button>
                <button
                  type="button"
                  className="is-danger"
                  disabled={
                    customer.status !== 'active'
                    || deactivatingId === customer.id
                  }
                  onClick={() => handleDeactivate(customer)}
                >
                  {deactivatingId === customer.id
                    ? t('Memproses...')
                    : t('Nonaktifkan')}
                </button>
              </div>
            </article>
          ))}
        </div>

        <footer className="operational-customer-pagination">
          <span>
            {t('Total {{total}} customer', { total: pagination.total })}
          </span>
          <div>
            <button
              type="button"
              onClick={() => changePage(Math.max(1, page - 1))}
              disabled={loading || page <= 1}
            >
              {t('Sebelumnya')}
            </button>
            <span>{page} / {pagination.totalPages}</span>
            <button
              type="button"
              onClick={() => changePage(Math.min(pagination.totalPages, page + 1))}
              disabled={loading || page >= pagination.totalPages}
            >
              {t('Berikutnya')}
            </button>
          </div>
        </footer>
      </section>

      <Modal
        open={Boolean(dialog)}
        title={title}
        onClose={closeDialog}
        closeDisabled={saving || formLoading || progressSaving}
        cancelLabel={dialog === 'detail' ? 'Tutup' : 'Batal'}
        showCancel={dialog === 'detail'}
        size="large"
      >
            {dialog === 'detail' ? (
              <div className="operational-customer-detail">
                {detailError && <p role="alert">{t(detailError)}</p>}
                {!selectedCustomer ? (
                  <p>{t('Memuat detail customer...')}</p>
                ) : (
                  <>
                    <dl>
                      <div><dt>{t('Nama Customer')}</dt><dd>{selectedCustomer.name}</dd></div>
                      <div><dt>{t('Email')}</dt><dd>{selectedCustomer.email || '—'}</dd></div>
                      <div><dt>{t('Nomor telepon')}</dt><dd>{selectedCustomer.phone || '—'}</dd></div>
                      <div><dt>{t('Jenis kelamin')}</dt><dd>{selectedCustomer.gender ? t(selectedCustomer.gender) : '—'}</dd></div>
                      <div><dt>{t('Alamat')}</dt><dd>{selectedCustomer.address || '—'}</dd></div>
                      <div><dt>{t('Membership')}</dt><dd>
                        {membershipLabel(selectedCustomer)
                          || t('Belum ada membership')}
                      </dd></div>
                      <div><dt>{t('Sisa sesi')}</dt><dd>
                        {Number.isInteger(Number(selectedCustomer.session_quota))
                          && selectedCustomer.session_quota !== null
                          ? t('{{remaining}} dari {{total}} sesi', {
                            remaining: selectedCustomer.remaining_sessions,
                            total: selectedCustomer.session_quota,
                          })
                          : t('Belum ditentukan')}
                      </dd></div>
                      <div><dt>{t('Tanggal mulai')}</dt><dd>{dateValue(selectedCustomer.membership_start) || '—'}</dd></div>
                      <div><dt>{t('Tanggal berakhir')}</dt><dd>{dateValue(selectedCustomer.membership_end) || '—'}</dd></div>
                      <div><dt>{t('Trainer')}</dt><dd>{selectedCustomer.trainer_name || '—'}</dd></div>
                      <div><dt>{t('Catatan')}</dt><dd>{selectedCustomer.notes || '—'}</dd></div>
                      <div><dt>{t('Status membership')}</dt><dd>
                        {t(!selectedCustomer.has_membership && selectedCustomer.status === 'active'
                          ? 'Terdaftar'
                          : selectedCustomer.status === 'active'
                            ? 'Aktif'
                            : 'Nonaktif')}
                      </dd></div>
                    </dl>
                    <section className="operational-customer-progress-panel">
                      <h3>{t('Follow-up terakhir')}</h3>
                      {selectedCustomer.last_followup_status ? (
                        <p>
                          <strong>{t(progressLabels[selectedCustomer.last_followup_status])}</strong>
                          {' — '}
                          {selectedCustomer.last_followup_note}
                          <small>
                            {dateValue(selectedCustomer.last_followup_at)}
                            {selectedCustomer.last_followup_by
                              ? ` · ${selectedCustomer.last_followup_by}`
                              : ''}
                          </small>
                        </p>
                      ) : (
                        <p>{t('Belum ada catatan follow-up.')}</p>
                      )}
                      {selectedCustomer.status === 'active' ? (
                        <form onSubmit={handleProgressSubmit}>
                          {progressError && (
                            <p className="operational-customer-alert" role="alert">
                              {t(progressError)}
                            </p>
                          )}
                          <label>
                            <span>{t('Status follow-up')}</span>
                            <select
                              value={progressStatus}
                              onChange={(event) => setProgressStatus(event.target.value)}
                              disabled={progressSaving}
                            >
                              {Object.entries(progressLabels).map(([value, label]) => (
                                <option key={value} value={value}>{t(label)}</option>
                              ))}
                            </select>
                          </label>
                          <label>
                            <span>{t('Catatan progres')}</span>
                            <textarea
                              value={progressNote}
                              onChange={(event) => setProgressNote(event.target.value)}
                              minLength={1}
                              maxLength={5000}
                              rows={3}
                              required
                              disabled={progressSaving}
                            />
                          </label>
                          <button
                            type="submit"
                            className="operational-customer-primary-button"
                            disabled={progressSaving || !progressNote.trim()}
                          >
                            {progressSaving
                              ? t('Menyimpan...')
                              : t('Simpan catatan')}
                          </button>
                        </form>
                      ) : (
                        <p>{t('Customer nonaktif tidak dapat menerima catatan follow-up baru.')}</p>
                      )}
                    </section>
                  </>
                )}
              </div>
            ) : (
              <form className="operational-customer-form" onSubmit={handleSubmit}>
                {formError && <p className="operational-customer-alert" role="alert">{t(formError)}</p>}
                {masterError && <p className="operational-customer-alert" role="alert">{t(masterError)}</p>}
                {membershipReadOnly && (
                  <p className="operational-customer-form-hint">
                    {t('Membership nonaktif tidak dapat diubah dari formulir ini.')}
                  </p>
                )}
                {formLoading ? (
                  <p>{t('Memuat detail customer...')}</p>
                ) : (
                  <>
                    <div className="operational-customer-form-grid">
                      <label>
                        <span>{t('Nama Customer')} *</span>
                        <input
                          name="name"
                          value={form.name}
                          onChange={updateForm}
                          minLength="2"
                          maxLength="150"
                          required
                        />
                      </label>
                      <label>
                        <span>{t('Nomor telepon')} *</span>
                        <input
                          name="phone"
                          type="tel"
                          value={form.phone}
                          onChange={updateForm}
                          minLength="8"
                          maxLength="30"
                          required
                        />
                      </label>
                      <label>
                        <span>{t('Email')}</span>
                        <input
                          name="email"
                          type="email"
                          value={form.email}
                          onChange={updateForm}
                          maxLength="150"
                        />
                      </label>
                      <label>
                        <span>{t('Jenis kelamin')}</span>
                        <select name="gender" value={form.gender} onChange={updateForm}>
                          <option value="">{t('Pilih jenis kelamin')}</option>
                          <option value="male">{t('Laki-laki')}</option>
                          <option value="female">{t('Perempuan')}</option>
                          <option value="other">{t('Lainnya')}</option>
                        </select>
                      </label>
                      <label>
                        <span>{t('Paket Membership')}</span>
                        <select
                          name="membership_package_id"
                          value={form.membership_package_id}
                          onChange={updateForm}
                          disabled={membershipReadOnly}
                        >
                          <option value="">{t('Pilih paket membership')}</option>
                          {masterData?.packages.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.sessionQuota === null || item.sessionQuota === undefined
                                ? item.name
                                : `${item.name} · ${t('{{count}} sesi', {
                                  count: item.sessionQuota,
                                })}`}
                            </option>
                          ))}
                          {form.membership_package_id
                            && !masterData?.packages.some((item) => item.id === form.membership_package_id)
                            && (
                              <option value={form.membership_package_id}>
                                {selectedCustomer?.membership_package || t('Membership saat ini')}
                              </option>
                            )}
                        </select>
                      </label>
                      <label>
                        <span>{t('Class Membership')}</span>
                        <select
                          name="membership_class_id"
                          value={form.membership_class_id}
                          onChange={updateForm}
                          disabled={membershipReadOnly}
                        >
                          <option value="">{t('Pilih class membership')}</option>
                          {masterData?.classes.map((item) => (
                            <option key={item.id} value={item.id}>{item.name}</option>
                          ))}
                          {form.membership_class_id
                            && !masterData?.classes.some((item) => item.id === form.membership_class_id)
                            && (
                              <option value={form.membership_class_id}>
                                {selectedCustomer?.membership_class_name || t('Membership saat ini')}
                              </option>
                            )}
                        </select>
                      </label>
                      <label>
                        <span>{t('Tanggal mulai')}</span>
                        <input
                          name="membership_start"
                          type="date"
                          value={form.membership_start}
                          onChange={updateForm}
                          disabled={membershipReadOnly}
                        />
                      </label>
                      <label>
                        <span>
                          {t('Tanggal berakhir')}
                          {membershipEndRequired ? ' *' : ''}
                        </span>
                        <input
                          name="membership_end"
                          type="date"
                          value={form.membership_end}
                          onChange={updateForm}
                          required={membershipEndRequired}
                          disabled={membershipReadOnly}
                        />
                      </label>
                      <label>
                        <span>{t('Kuota sesi')}</span>
                        <input
                          name="session_quota"
                          type="number"
                          min="0"
                          max="1000"
                          step="1"
                          value={form.session_quota}
                          onChange={updateForm}
                          disabled={membershipReadOnly}
                        />
                      </label>
                      <label>
                        <span>{t('Trainer')}</span>
                        <select
                          name="trainer_id"
                          value={form.trainer_id}
                          onChange={updateForm}
                          disabled={membershipReadOnly}
                        >
                          <option value="">{t('Pilih trainer')}</option>
                          {masterData?.trainers.map((item) => (
                            <option key={item.id} value={item.id}>{item.name}</option>
                          ))}
                          {form.trainer_id
                            && !masterData?.trainers.some((item) => item.id === form.trainer_id)
                            && (
                              <option value={form.trainer_id}>
                                {selectedCustomer?.trainer_name || t('Trainer saat ini')}
                              </option>
                            )}
                        </select>
                      </label>
                      <label className="operational-customer-full-field">
                        <span>{t('Alamat')}</span>
                        <textarea
                          name="address"
                          value={form.address}
                          onChange={updateForm}
                          rows="2"
                        />
                      </label>
                      <label className="operational-customer-full-field">
                        <span>{t('Catatan')}</span>
                        <textarea
                          name="notes"
                          value={form.notes}
                          onChange={updateForm}
                          rows="3"
                        />
                      </label>
                    </div>
                    <p className="operational-customer-form-hint">
                      {t('Pilih minimal satu opsi membership untuk mengaktifkan customer Terdaftar.')}
                    </p>
                    <footer className="operational-customer-form-actions">
                      <button type="button" onClick={closeDialog} disabled={saving}>
                        {t('Batal')}
                      </button>
                      <button
                        type="submit"
                        className="operational-customer-primary-button"
                        disabled={saveDisabled}
                      >
                        {saving ? t('Menyimpan...') : t('Simpan')}
                      </button>
                    </footer>
                  </>
                )}
              </form>
            )}
      </Modal>
    </main>
  );
}

export default SPVOperationalCustomers;
