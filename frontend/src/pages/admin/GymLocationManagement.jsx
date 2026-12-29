import {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import '../../assets/styles/admin/AdminSettings.css';
import Modal from '../../components/Modal.jsx';
import {
  archiveScheduleMaster,
  createScheduleMaster,
  createGymLocation,
  deleteScheduleMaster,
  getGymLocations,
  getLocationMasterData,
  getPendingLocationMappings,
  mapScheduleToLocation,
  restoreScheduleMaster,
  updateGymLocation,
  updateLocationMasterData,
  updateScheduleMaster,
} from '../../services/api.js';
import useI18n from '../../i18n/useI18n.js';

const resources = [
  ['packages', 'Paket Membership', 'Paket'],
  ['classes', 'Class Membership', 'Kelas'],
  ['trainers', 'Trainer', 'Trainer'],
];
const masterPageSize = 8;

const createEmptyMasterForm = () => ({
  name: '',
  usageType: 'group_class',
  sessionQuota: '',
  tier: '',
  specialization: '',
  whatsappNumber: '',
  isActive: true,
});

const countAvailableMasterItems = (items = []) => items.filter(
  (item) => item.isAvailable && !item.archivedAt && item.isActive !== false,
).length;

function GymLocationManagement({ locations, onLocationsChanged }) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [selectedLocationId, setSelectedLocationId] = useState('');
  const [editingLocationId, setEditingLocationId] = useState(null);
  const [editingLocationName, setEditingLocationName] = useState('');
  const activeLocationId = selectedLocationId
    || locations.find((location) => location.status === 'active')?.id
    || locations[0]?.id
    || '';
  const [masterDataState, setMasterDataState] = useState({
    locationId: null,
    data: null,
  });
  const [masterStatusFilter, setMasterStatusFilter] = useState('all');
  const [masterPageState, setMasterPageState] = useState({
    key: '',
    page: 1,
  });
  const [masterSearch, setMasterSearch] = useState({
    packages: '',
    classes: '',
    trainers: '',
  });
  const [pendingSchedules, setPendingSchedules] = useState([]);
  const [scheduleMappingSelections, setScheduleMappingSelections] = useState({});
  const masterDataKey = activeLocationId;
  const [loadedMasterDataKey, setLoadedMasterDataKey] = useState(null);
  const isLoading = loadedMasterDataKey !== masterDataKey;
  const masterData = !isLoading
    && masterDataState.locationId === activeLocationId
    ? masterDataState.data
    : null;
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [masterResource, setMasterResource] = useState('trainers');
  const [editingMasterId, setEditingMasterId] = useState(null);
  const [masterForm, setMasterForm] = useState(createEmptyMasterForm);
  const [isMasterModalOpen, setIsMasterModalOpen] = useState(false);
  const [pendingMasterAction, setPendingMasterAction] = useState(null);

  const selectedLocation = useMemo(
    () => locations.find((location) => location.id === activeLocationId),
    [locations, activeLocationId],
  );
  const activeLocations = useMemo(
    () => locations.filter((location) => location.status === 'active'),
    [locations],
  );
  const defaultMappingLocationId = activeLocationId
    && activeLocations.some((location) => location.id === activeLocationId)
    ? activeLocationId
    : activeLocations[0]?.id || '';
  const masterListKey = JSON.stringify([
    activeLocationId,
    masterResource,
    masterStatusFilter,
    masterSearch[masterResource],
  ]);
  const masterPage = masterPageState.key === masterListKey
    ? masterPageState.page
    : 1;
  const masterItems = masterData?.[masterResource] || [];
  const filteredMasterItems = masterItems.filter((item) => {
    const matchesSearch = item.name
      .toLowerCase()
      .includes(masterSearch[masterResource].trim().toLowerCase());
    const isArchived = Boolean(item.archivedAt);
    const isActive = !isArchived
      && (masterResource !== 'trainers' || item.isActive);
    return matchesSearch && (
      masterStatusFilter === 'all'
      || (masterStatusFilter === 'active' && isActive)
      || (masterStatusFilter === 'archived' && isArchived)
    );
  });
  const masterPageCount = Math.max(
    1,
    Math.ceil(filteredMasterItems.length / masterPageSize),
  );
  const safeMasterPage = Math.min(masterPage, masterPageCount);
  const masterPageStart = (safeMasterPage - 1) * masterPageSize;
  const visibleMasterItems = filteredMasterItems.slice(
    masterPageStart,
    masterPageStart + masterPageSize,
  );

  const refreshPendingSchedules = useCallback(async () => {
    const result = await getPendingLocationMappings();
    setPendingSchedules(result.pendingMappings.schedules);
  }, []);

  const refreshLocations = useCallback(async () => {
    const result = await getGymLocations();
    onLocationsChanged(result.locations);
  }, [onLocationsChanged]);

  useEffect(() => {
    let active = true;
    Promise.all([
      getPendingLocationMappings(),
      activeLocationId
        ? getLocationMasterData(activeLocationId, true)
        : Promise.resolve(null),
    ])
      .then(([pendingResult, data]) => {
        if (active) {
          setPendingSchedules(pendingResult.pendingMappings.schedules);
          setMasterDataState({ locationId: activeLocationId, data });
        }
      })
      .catch((error) => {
        if (active) {
          setMasterDataState({ locationId: activeLocationId, data: null });
          setErrorMessage(error.message);
        }
      })
      .finally(() => {
        if (active) setLoadedMasterDataKey(masterDataKey);
      });

    return () => {
      active = false;
    };
  }, [activeLocationId, masterDataKey]);

  const handleCreateLocation = async (event) => {
    event.preventDefault();
    setIsSaving(true);
    setErrorMessage('');
    try {
      await createGymLocation(name.trim());
      setName('');
      await refreshLocations();
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleEditLocation = (location) => {
    setSelectedLocationId(location.id);
    setEditingLocationId(location.id);
    setEditingLocationName(location.name);
    setErrorMessage('');
  };

  const handleSaveLocation = async (event) => {
    event.preventDefault();
    if (!editingLocationId) return;

    setIsSaving(true);
    setErrorMessage('');
    try {
      await updateGymLocation(editingLocationId, {
        name: editingLocationName.trim(),
      });
      await refreshLocations();
      setEditingLocationId(null);
      setEditingLocationName('');
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setIsSaving(false);
    }
  };

  const closeLocationEdit = () => {
    if (isSaving) return;
    setEditingLocationId(null);
    setEditingLocationName('');
    setErrorMessage('');
  };

  const handleToggleLocation = async (location) => {
    if (
      location.status === 'active'
      && !window.confirm(t(
        'Menonaktifkan cabang {{name}} akan membuat SPV dan Staff yang ditugaskan ke cabang ini tidak dapat login atau mengakses operasional. Assignment pengguna dan data historis tidak akan dihapus. Lanjutkan?',
        { name: location.name },
      ))
    ) {
      return;
    }

    setIsSaving(true);
    setErrorMessage('');
    try {
      await updateGymLocation(location.id, {
        status: location.status === 'active' ? 'inactive' : 'active',
      });
      await refreshLocations();
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setIsSaving(false);
    }
  };

  const toggleMaster = (resource, id) => {
    setMasterDataState((previousState) => ({
      ...previousState,
      data: {
        ...previousState.data,
        [resource]: previousState.data[resource].map((item) => (
          item.id === id
            ? { ...item, isAvailable: !item.isAvailable }
            : item
        )),
      },
    }));
  };

  const handleSaveMasterData = async () => {
    if (!activeLocationId || !masterData) return;
    setIsSaving(true);
    setErrorMessage('');
    try {
      const result = await updateLocationMasterData(activeLocationId, {
        packageIds: masterData.packages
          .filter((item) => item.isAvailable && !item.archivedAt)
          .map((item) => item.id),
        classIds: masterData.classes
          .filter((item) => item.isAvailable && !item.archivedAt)
          .map((item) => item.id),
        trainerIds: masterData.trainers
          .filter((item) => item.isAvailable && !item.archivedAt)
          .map((item) => item.id),
      });
      const data = { ...result.data };
      resources.forEach(([resource]) => {
        const archivedItems = masterData[resource]
          .filter((item) => item.archivedAt)
          .map((item) => ({ ...item, isAvailable: false }));
        data[resource] = [...data[resource], ...archivedItems]
          .sort((left, right) => left.name.localeCompare(right.name));
      });
      setMasterDataState({ locationId: activeLocationId, data });
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setIsSaving(false);
    }
  };

  const resetMasterForm = () => {
    setEditingMasterId(null);
    setMasterForm(createEmptyMasterForm());
    setIsMasterModalOpen(false);
    setErrorMessage('');
  };

  const openMasterCreate = (resource) => {
    setMasterResource(resource);
    setEditingMasterId(null);
    setMasterForm(createEmptyMasterForm());
    setErrorMessage('');
    setIsMasterModalOpen(true);
  };

  const handleEditMaster = (resource, item) => {
    setMasterResource(resource);
    setEditingMasterId(item.id);
    setMasterForm({
      name: item.name,
      usageType: item.usageType || 'group_class',
      sessionQuota: item.sessionQuota ?? '',
      tier: item.tier || '',
      specialization: item.specialization || '',
      whatsappNumber: item.whatsappNumber || '',
      isActive: item.isActive ?? true,
    });
    setErrorMessage('');
    setIsMasterModalOpen(true);
  };

  const handleSaveMaster = async (event) => {
    event.preventDefault();
    setIsSaving(true);
    setErrorMessage('');
    const data = { name: masterForm.name.trim() };
    if (masterResource === 'packages') {
      data.usage_type = masterForm.usageType;
      data.session_quota = masterForm.sessionQuota === ''
        ? null
        : Number(masterForm.sessionQuota);
    }
    if (masterResource === 'trainers') {
      data.tier = masterForm.tier;
      data.specialization = masterForm.specialization.trim();
      data.whatsapp_number = masterForm.whatsappNumber.trim();
      data.is_active = masterForm.isActive;
    }

    try {
      let result;
      if (editingMasterId) {
        result = await updateScheduleMaster(
          masterResource,
          editingMasterId,
          data,
        );
      } else {
        result = await createScheduleMaster(masterResource, data);
      }
      setMasterDataState((previousState) => {
        if (
          previousState.locationId !== activeLocationId
          || !previousState.data
        ) {
          return previousState;
        }
        const existingItems = previousState.data[masterResource];
        const updatedMaster = {
          ...result.master,
          isAvailable: existingItems.find(
            (item) => item.id === result.master.id,
          )?.isAvailable || false,
        };
        const hasItem = existingItems.some(
          (item) => item.id === result.master.id,
        );
        return {
          ...previousState,
          data: {
            ...previousState.data,
            [masterResource]: hasItem
              ? existingItems.map((item) => (
                item.id === updatedMaster.id ? updatedMaster : item
              ))
              : [...existingItems, updatedMaster]
                .sort((left, right) => left.name.localeCompare(right.name)),
          },
        };
      });
      resetMasterForm();
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setIsSaving(false);
    }
  };

  const requestMasterAction = (type, resource, item) => {
    setPendingMasterAction({ type, resource, item });
    setErrorMessage('');
  };

  const closeMasterActionModal = () => {
    if (isSaving) return;
    setPendingMasterAction(null);
    setErrorMessage('');
  };

  const handleConfirmMasterAction = async () => {
    if (!pendingMasterAction) return;

    setIsSaving(true);
    setErrorMessage('');
    try {
      if (pendingMasterAction.type === 'delete') {
        await deleteScheduleMaster(
          pendingMasterAction.resource,
          pendingMasterAction.item.id,
        );
      } else if (pendingMasterAction.type === 'archive') {
        await archiveScheduleMaster(
          pendingMasterAction.resource,
          pendingMasterAction.item.id,
        );
      } else {
        await restoreScheduleMaster(
          pendingMasterAction.resource,
          pendingMasterAction.item.id,
        );
      }

      setMasterDataState((previousState) => {
        if (
          previousState.locationId !== activeLocationId
          || !previousState.data
        ) {
          return previousState;
        }
        const resourceItems = previousState.data[
          pendingMasterAction.resource
        ];
        if (pendingMasterAction.type === 'delete') {
          return {
            ...previousState,
            data: {
              ...previousState.data,
              [pendingMasterAction.resource]: resourceItems.filter(
                (item) => item.id !== pendingMasterAction.item.id,
              ),
            },
          };
        }

        const isArchiving = pendingMasterAction.type === 'archive';
        const nextItems = resourceItems.map((item) => (
          item.id === pendingMasterAction.item.id
            ? {
              ...item,
              archivedAt: isArchiving ? new Date().toISOString() : null,
              ...(isArchiving && pendingMasterAction.resource === 'trainers'
                ? { isActive: false }
                : {}),
            }
            : item
        ));

        return {
          ...previousState,
          data: {
            ...previousState.data,
            [pendingMasterAction.resource]: nextItems,
          },
        };
      });
      setPendingMasterAction(null);
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleMapSchedule = async (schedule) => {
    const locationId = scheduleMappingSelections[schedule.id]
      || defaultMappingLocationId;
    const location = activeLocations.find((item) => item.id === locationId);
    if (!location || !window.confirm(t(
      'Petakan Jadwal Legacy ke {{location}}? Seluruh riwayat terkait akan tetap dipertahankan.',
      {
        location: location.name,
      },
    ))) {
      return;
    }
    setIsSaving(true);
    setErrorMessage('');
    try {
      await mapScheduleToLocation(locationId, schedule.id);
      await refreshPendingSchedules();
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setIsSaving(false);
    }
  };

  const renderMasterForm = () => (
    <form className="location-master-form" onSubmit={handleSaveMaster}>
      <label className="settings-field" htmlFor="master-name">
        <span>
          {masterResource === 'packages'
            ? t('Nama Paket')
            : masterResource === 'classes'
              ? t('Nama Kelas')
              : t('Nama Trainer')}
        </span>
        <input
          id="master-name"
          value={masterForm.name}
          onChange={(event) => setMasterForm((current) => ({
            ...current,
            name: event.target.value,
          }))}
          minLength={2}
          maxLength={150}
          required
          disabled={isSaving}
          autoFocus
        />
      </label>
      {masterResource === 'packages' && (
        <>
          <label className="settings-field" htmlFor="master-usage-type">
            <span>{t('Jenis Penggunaan')}</span>
            <select
              id="master-usage-type"
              value={masterForm.usageType}
              onChange={(event) => setMasterForm((current) => ({
                ...current,
                usageType: event.target.value,
              }))}
              disabled={isSaving}
              required
            >
              <option value="group_class">{t('membership.type.group_class')}</option>
              <option value="personal_training">{t('membership.type.personal_training')}</option>
              <option value="open_gym">{t('membership.type.open_gym')}</option>
            </select>
          </label>
          <label className="settings-field" htmlFor="master-session-quota">
            <span>{t('Kuota sesi')}</span>
            <input
              id="master-session-quota"
              type="number"
              min="0"
              step="1"
              value={masterForm.sessionQuota}
              onChange={(event) => setMasterForm((current) => ({
                ...current,
                sessionQuota: event.target.value,
              }))}
              placeholder={t('Tidak dibatasi / belum ditentukan')}
              disabled={isSaving}
            />
          </label>
        </>
      )}
      {masterResource === 'trainers' && (
        <>
          <label className="settings-field" htmlFor="trainer-tier">
            <span>{t('Tier / level')}</span>
            <select
              id="trainer-tier"
              value={masterForm.tier}
              onChange={(event) => setMasterForm((current) => ({
                ...current,
                tier: event.target.value,
              }))}
              disabled={isSaving}
              required
            >
              <option value="">{t('Pilih tier')}</option>
              <option value="Junior Coach">{t('Junior Coach')}</option>
              <option value="Senior Coach">{t('Senior Coach')}</option>
              <option value="Master Trainer">{t('Master Trainer')}</option>
            </select>
          </label>
          <label className="settings-field" htmlFor="trainer-specialization">
            <span>{t('Spesialisasi')}</span>
            <input
              id="trainer-specialization"
              value={masterForm.specialization}
              onChange={(event) => setMasterForm((current) => ({
                ...current,
                specialization: event.target.value,
              }))}
              placeholder={t('Contoh: Personal Training, Boxing, Calisthenics')}
              minLength={2}
              maxLength={150}
              required
              disabled={isSaving}
            />
          </label>
          <label className="settings-field" htmlFor="trainer-whatsapp">
            <span>{t('Nomor WhatsApp')}</span>
            <input
              id="trainer-whatsapp"
              type="tel"
              value={masterForm.whatsappNumber}
              onChange={(event) => setMasterForm((current) => ({
                ...current,
                whatsappNumber: event.target.value,
              }))}
              minLength={7}
              maxLength={32}
              required
              disabled={isSaving}
            />
          </label>
          <label className="location-master-active" htmlFor="trainer-is-active">
            <input
              id="trainer-is-active"
              type="checkbox"
              checked={masterForm.isActive}
              onChange={(event) => setMasterForm((current) => ({
                ...current,
                isActive: event.target.checked,
              }))}
              disabled={isSaving}
            />
            <span>{t('Trainer aktif')}</span>
          </label>
        </>
      )}
      <div className="location-master-form__actions">
        <button
          type="submit"
          className="create-account-button"
          disabled={isSaving || isLoading}
        >
          {isSaving
            ? t('Menyimpan...')
            : editingMasterId
              ? t('Simpan perubahan')
              : t('Tambah')}
        </button>
      </div>
    </form>
  );

  return (
    <section className="settings-card location-management">
      <div className="settings-card-heading">
        <h2>{t('Cabang dan pemetaan data')}</h2>
        <p>
          {t('Atur cabang operasional dan ketersediaan master bersama. Data lama yang belum dipetakan tetap tersimpan sampai Admin mengonfirmasi pemetaan.')}
        </p>
      </div>

      <form className="location-create-form" onSubmit={handleCreateLocation}>
        <label className="settings-field" htmlFor="gym-location-name">
          <span>{t('Nama cabang baru')}</span>
          <input
            id="gym-location-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t('Contoh: Gymnasyum BSD')}
            minLength={2}
            maxLength={150}
            required
          />
        </label>
        <button
          type="submit"
          className="create-account-button"
          disabled={isSaving}
        >
          {t('Tambah cabang')}
        </button>
      </form>

      <div className="location-branch-list" aria-label={t('Daftar cabang Gymnasyum')}>
        {locations.map((location) => (
          <article
            className={`location-branch-item${location.id === activeLocationId ? ' selected' : ''}`}
            key={location.id}
          >
            <div className="location-branch-item__heading">
              <h3>{location.name}</h3>
              <span className={`account-status ${location.status}`}>
                {location.status === 'active' ? t('Aktif') : t('Nonaktif')}
              </span>
            </div>
            <div className="location-branch-item__details">
              {location.id === activeLocationId && masterData ? (
                <>
                  <span>{t('Master tersedia')}</span>
                  <span>
                    {countAvailableMasterItems(masterData.packages)} {t('Paket')}
                  </span>
                  <span>
                    {countAvailableMasterItems(masterData.classes)} {t('Kelas')}
                  </span>
                  <span>
                    {countAvailableMasterItems(masterData.trainers)} {t('Trainer')}
                  </span>
                </>
              ) : (
                <span>{t('Pilih Kelola data untuk melihat master yang tersedia.')}</span>
              )}
            </div>

            <div className="location-branch-actions">
              <button
                type="button"
                className="toggle-account-button"
                aria-pressed={location.id === activeLocationId}
                onClick={() => setSelectedLocationId(location.id)}
                disabled={isSaving}
              >
                {location.id === activeLocationId
                  ? t('Dipilih')
                  : t('Kelola data')}
              </button>
              <button
                type="button"
                className="toggle-account-button"
                onClick={() => handleEditLocation(location)}
                disabled={isSaving}
              >
                {t('Edit')}
              </button>
              <button
                type="button"
                className="toggle-account-button"
                onClick={() => handleToggleLocation(location)}
                disabled={isSaving}
              >
                {location.status === 'active'
                  ? t('Nonaktifkan')
                  : t('Aktifkan')}
              </button>
            </div>
          </article>
        ))}
        {!locations.length && (
          <p className="account-description">{t('Belum ada cabang.')}</p>
        )}
      </div>
      {(isLoading || pendingSchedules.length > 0) && (
        <section className="pending-location-mappings settings-card">
          <div className="pending-location-mappings__heading">
            <h3>{t('Data yang membutuhkan pemetaan Admin')}</h3>
            {!isLoading && (
              <span className="pending-location-mappings__count">
                {pendingSchedules.length} {t('Jadwal')}
              </span>
            )}
          </div>
          {isLoading ? (
            <p className="account-description">{t('Memuat data pemetaan...')}</p>
          ) : (
            <>
              <h4>{t('Jadwal tanpa cabang')}</h4>
              {pendingSchedules.map((schedule, index) => (
                <article className="pending-location-item" key={schedule.id}>
                  <div>
                    <strong>
                      {t('Jadwal Legacy')} {index + 1}
                    </strong>
                    <small>
                      {t('Kehadiran')}: {schedule.attendanceCount}
                      {' · '}
                      {t('Reminder')}: {schedule.reminderCount}
                    </small>
                  </div>
                  <div className="pending-location-item__action">
                    <label className="settings-field">
                      <span>{t('Cabang tujuan')}</span>
                      <select
                        value={scheduleMappingSelections[schedule.id]
                          || defaultMappingLocationId}
                        onChange={(event) => setScheduleMappingSelections((current) => ({
                          ...current,
                          [schedule.id]: event.target.value,
                        }))}
                        disabled={isSaving || !activeLocations.length}
                      >
                        {activeLocations.map((location) => (
                          <option key={location.id} value={location.id}>
                            {location.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      className="toggle-account-button"
                      onClick={() => handleMapSchedule(schedule)}
                      disabled={isSaving || !activeLocations.length}
                    >
                      {t('Petakan jadwal')}
                    </button>
                  </div>
                </article>
              ))}
            </>
          )}
        </section>
      )}
      <Modal
        open={Boolean(editingLocationId)}
        title={`${t('Edit nama')} ${locations.find((location) => location.id === editingLocationId)?.name || ''}`}
        onClose={closeLocationEdit}
        closeDisabled={isSaving}
      >
        {errorMessage && !isMasterModalOpen && !pendingMasterAction && (
          <p className="account-description" role="alert">{t(errorMessage)}</p>
        )}
        <form className="location-branch-edit" onSubmit={handleSaveLocation}>
          <label className="settings-field">
            <span>{t('Nama cabang')}</span>
            <input
              value={editingLocationName}
              onChange={(event) => setEditingLocationName(event.target.value)}
              minLength={2}
              maxLength={150}
              required
              autoFocus
            />
          </label>
          <div className="location-branch-actions">
            <button
              type="submit"
              className="create-account-button"
              disabled={isSaving}
            >
              {isSaving ? t('Menyimpan...') : t('Simpan')}
            </button>
          </div>
        </form>
      </Modal>

      {locations.length > 0 && (
        <div className="location-management__controls">
          <label className="settings-field" htmlFor="managed-location">
            <span>{t('Cabang untuk pemetaan dan master')}</span>
            <select
              id="managed-location"
              value={activeLocationId}
              onChange={(event) => setSelectedLocationId(event.target.value)}
            >
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </label>
          {selectedLocation && (
            <div className="location-management__status">
              <span className={`account-status ${selectedLocation.status}`}>
                {selectedLocation.status === 'active' ? t('Aktif') : t('Nonaktif')}
              </span>
            </div>
          )}
        </div>
      )}

      {masterData && (
        <div className="location-master-availability">
          <div className="location-master-tabs" role="group" aria-label={t('Kategori master data')}>
            {resources.map(([resource, , tabLabel]) => (
              <button
                key={resource}
                type="button"
                className={`location-master-tab${masterResource === resource ? ' active' : ''}`}
                aria-pressed={masterResource === resource}
                onClick={() => setMasterResource(resource)}
              >
                <span>{t(tabLabel)}</span>
                <span className="location-master-tab__count">
                  {masterData[resource].length}
                </span>
              </button>
            ))}
          </div>
          <section
            className="location-master-group"
            aria-labelledby={`location-master-${masterResource}-heading`}
          >
            <div className="location-master-group__heading">
              <h3 id={`location-master-${masterResource}-heading`}>
                {t(resources.find(([resource]) => resource === masterResource)?.[1] || '')}
              </h3>
              <button
                type="button"
                className="toggle-account-button"
                onClick={() => openMasterCreate(masterResource)}
                disabled={isSaving || isLoading}
              >
                {t('Tambah')}
              </button>
            </div>
            <div className="location-master-filters">
              <label className="settings-field">
                <span>{t('Cari nama')}</span>
                <input
                  type="search"
                  className="location-master-search"
                  aria-label={t('Cari master {{name}}', {
                    name: t(resources.find(([resource]) => resource === masterResource)?.[1] || ''),
                  })}
                  value={masterSearch[masterResource]}
                  onChange={(event) => {
                    const { value } = event.target;
                    setMasterSearch((current) => ({
                      ...current,
                      [masterResource]: value,
                    }));
                  }}
                />
              </label>
              <label className="settings-field">
                <span>{t('Status item')}</span>
                <select
                  value={masterStatusFilter}
                  onChange={(event) => setMasterStatusFilter(event.target.value)}
                >
                  <option value="all">{t('Semua')}</option>
                  <option value="active">{t('Aktif')}</option>
                  <option value="archived">{t('Diarsipkan')}</option>
                </select>
              </label>
            </div>
            <div className="location-master-list">
              {visibleMasterItems.length ? (
                visibleMasterItems.map((item) => {
                  const itemStatus = (
                    item.archivedAt
                    || (masterResource === 'trainers' && !item.isActive)
                  ) ? 'inactive' : 'active';
                  const itemStatusLabel = item.archivedAt
                    ? 'Diarsipkan'
                    : itemStatus === 'inactive'
                      ? 'Nonaktif'
                      : 'Aktif';
                  const itemAvailable = item.isAvailable && !item.archivedAt;
                  return (
                    <div key={item.id} className="location-master-option">
                      <label className="location-master-option__availability">
                        <input
                          type="checkbox"
                          aria-label={t('Atur ketersediaan {{name}}', {
                            name: item.name,
                          })}
                          checked={itemAvailable}
                          onChange={() => toggleMaster(masterResource, item.id)}
                          disabled={isSaving || Boolean(item.archivedAt) || (
                            masterResource === 'trainers'
                            && !item.isActive
                            && !item.isAvailable
                          )}
                        />
                        <span>
                          {itemAvailable ? t('Tersedia') : t('Tidak tersedia')}
                        </span>
                      </label>
                      <span className="location-master-option__details">
                        <strong>{item.name}</strong>
                        {item.usageType && <small>{t(item.usageType)}</small>}
                        {masterResource === 'packages'
                          && Number.isInteger(item.sessionQuota) && (
                            <small>
                              {t('{{count}} sesi', { count: item.sessionQuota })}
                            </small>
                        )}
                        {masterResource === 'trainers' && (
                          <>
                            <small>
                              {[item.tier, item.specialization]
                                .filter(Boolean)
                                .join(' · ') || t('Detail trainer belum dilengkapi')}
                            </small>
                            {item.whatsappNumber && (
                              <small>{t('WhatsApp')}: {item.whatsappNumber}</small>
                            )}
                          </>
                        )}
                      </span>
                      <span className={`account-status ${itemStatus}`}>
                        {t(itemStatusLabel)}
                      </span>
                      <div className="location-master-option__actions">
                        <button
                          type="button"
                          className="toggle-account-button"
                          onClick={() => handleEditMaster(masterResource, item)}
                          disabled={isSaving || Boolean(item.archivedAt)}
                        >
                          {t('Edit')}
                        </button>
                        <button
                          type="button"
                          className="toggle-account-button"
                          onClick={() => requestMasterAction(
                            item.archivedAt ? 'restore' : 'archive',
                            masterResource,
                            item,
                          )}
                          disabled={isSaving}
                        >
                          {t(item.archivedAt ? 'Pulihkan' : 'Arsipkan')}
                        </button>
                        <button
                          type="button"
                          className="toggle-account-button delete-account-button"
                          onClick={() => requestMasterAction('delete', masterResource, item)}
                          disabled={isSaving}
                        >
                          {t('Hapus')}
                        </button>
                      </div>
                    </div>
                  );
                })
              ) : (
                <p className="account-description">
                  {masterItems.length
                    ? t('Tidak ada master data untuk filter ini.')
                    : t('Belum ada data master.')}
                </p>
              )}
            </div>
            {filteredMasterItems.length > masterPageSize && (
              <nav className="location-master-pagination" aria-label={t('Navigasi halaman master data')}>
                <small>
                  {t('Menampilkan {{from}}-{{to}} dari {{total}}', {
                    from: masterPageStart + 1,
                    to: Math.min(masterPageStart + masterPageSize, filteredMasterItems.length),
                    total: filteredMasterItems.length,
                  })}
                </small>
                <div>
                  <button
                    type="button"
                    className="toggle-account-button"
                    onClick={() => setMasterPageState({
                      key: masterListKey,
                      page: safeMasterPage - 1,
                    })}
                    disabled={safeMasterPage <= 1}
                  >
                    {t('Sebelumnya')}
                  </button>
                  <span>
                    {t('Halaman {{page}} dari {{total}}', {
                      page: safeMasterPage,
                      total: masterPageCount,
                    })}
                  </span>
                  <button
                    type="button"
                    className="toggle-account-button"
                    onClick={() => setMasterPageState({
                      key: masterListKey,
                      page: safeMasterPage + 1,
                    })}
                    disabled={safeMasterPage >= masterPageCount}
                  >
                    {t('Berikutnya')}
                  </button>
                </div>
              </nav>
            )}
          </section>
          <button
            type="button"
            className="create-account-button"
            onClick={handleSaveMasterData}
            disabled={isSaving}
          >
            {t('Simpan ketersediaan master')}
          </button>
        </div>
      )}

      <Modal
        open={isMasterModalOpen}
        title={`${t(editingMasterId ? 'Edit' : 'Tambah')} ${t(
          resources.find(([resource]) => resource === masterResource)?.[1] || '',
        )}`}
        onClose={resetMasterForm}
        closeDisabled={isSaving}
        size="large"
      >
        {errorMessage && (
          <p className="account-description" role="alert">{t(errorMessage)}</p>
        )}
        {renderMasterForm()}
      </Modal>

      <Modal
        open={Boolean(pendingMasterAction)}
        title={t(
          pendingMasterAction?.type === 'delete'
            ? 'Konfirmasi hapus master'
            : pendingMasterAction?.type === 'restore'
              ? 'Konfirmasi pulihkan master'
              : 'Konfirmasi arsipkan master',
        )}
        onClose={closeMasterActionModal}
        closeDisabled={isSaving}
        actions={pendingMasterAction && (
          <>
            <button
              type="button"
              className={pendingMasterAction.type === 'delete'
                ? 'toggle-account-button delete-account-button'
                : 'create-account-button'}
              onClick={handleConfirmMasterAction}
              disabled={isSaving}
            >
              {isSaving
                ? t('Memproses...')
                : pendingMasterAction.type === 'delete'
                  ? t('Hapus permanen')
                  : t(pendingMasterAction.type === 'restore'
                    ? 'Pulihkan'
                    : 'Arsipkan')}
            </button>
            {pendingMasterAction.type === 'delete'
              && errorMessage === 'Schedule master data is used by a schedule or customer membership'
              && (
                <button
                  type="button"
                  className="toggle-account-button"
                  onClick={() => {
                    setPendingMasterAction((current) => (
                      current ? { ...current, type: 'archive' } : current
                    ));
                    setErrorMessage('');
                  }}
                  disabled={isSaving}
                >
                  {t('Arsipkan saja')}
                </button>
              )}
          </>
        )}
      >
        {errorMessage && (
          <p className="account-description" role="alert">{t(errorMessage)}</p>
        )}
        {pendingMasterAction?.type === 'delete' ? (
          <p className="account-description">
            {t(
              'Master "{{name}}" akan dihapus permanen jika belum pernah digunakan oleh membership atau jadwal. Penghapusan berlaku di semua cabang.',
              { name: pendingMasterAction.item.name },
            )}
          </p>
        ) : pendingMasterAction?.type === 'restore' ? (
          <p className="account-description">
            {t(
              'Master "{{name}}" akan dipulihkan dan kembali tersedia untuk pemetaan.',
              { name: pendingMasterAction.item.name },
            )}
          </p>
        ) : (
          <p className="account-description">
            {t(
              'Master "{{name}}" akan diarsipkan dan tidak tersedia untuk pilihan baru. Riwayat yang ada tetap dipertahankan.',
              { name: pendingMasterAction?.item.name || '' },
            )}
          </p>
        )}
      </Modal>

      {errorMessage && (
        <p className="account-description" role="alert">{t(errorMessage)}</p>
      )}
    </section>
  );
}

export default GymLocationManagement;
