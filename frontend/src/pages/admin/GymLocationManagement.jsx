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
  mapMembershipGroupToLocation,
  mapScheduleToLocation,
  restoreScheduleMaster,
  updateGymLocation,
  updateLocationMasterData,
  updateScheduleMaster,
} from '../../services/api.js';
import useI18n from '../../i18n/useI18n.js';

const resources = [
  ['packages', 'Paket Membership'],
  ['classes', 'Class Membership'],
  ['trainers', 'Trainer'],
];

const createEmptyMasterForm = () => ({
  name: '',
  usageType: 'group_class',
  sessionQuota: '',
  tier: '',
  specialization: '',
  whatsappNumber: '',
  isActive: true,
});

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
  const [showArchivedItems, setShowArchivedItems] = useState(false);
  const [masterSearch, setMasterSearch] = useState({
    packages: '',
    classes: '',
    trainers: '',
  });
  const [pendingMappings, setPendingMappings] = useState({
    schedules: [],
    memberships: {
      totalPending: 0,
      needsLocationMapping: 0,
      needsPackageMapping: 0,
    },
    membershipGroups: [],
    availablePackages: [],
  });
  const [mappingSelections, setMappingSelections] = useState({});
  const masterDataKey = `${activeLocationId}:${showArchivedItems}`;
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

  const refreshPendingMappings = useCallback(async () => {
    const result = await getPendingLocationMappings();
    setPendingMappings(result.pendingMappings);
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
        ? getLocationMasterData(activeLocationId, showArchivedItems)
        : Promise.resolve(null),
    ])
      .then(([pendingResult, data]) => {
        if (active) {
          setPendingMappings(pendingResult.pendingMappings);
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
  }, [activeLocationId, showArchivedItems, masterDataKey]);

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
      if (showArchivedItems) {
        resources.forEach(([resource]) => {
          const archivedItems = masterData[resource]
            .filter((item) => item.archivedAt)
            .map((item) => ({ ...item, isAvailable: false }));
          data[resource] = [...data[resource], ...archivedItems]
            .sort((left, right) => left.name.localeCompare(right.name));
        });
      }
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
        const nextItems = isArchiving && !showArchivedItems
          ? resourceItems.filter((item) => item.id !== pendingMasterAction.item.id)
          : resourceItems.map((item) => (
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
    const locationId = mappingSelections[`schedule:${schedule.id}`]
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
      await refreshPendingMappings();
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleMapMembershipGroup = async (group) => {
    const mappingKey = (
      `membership:${group.mappingKind}:${group.sourceLocationId || 'unmapped'}`
      + `:${group.legacyPackageLabel}`
    );
    const locationId = group.sourceLocationId
      || mappingSelections[mappingKey]
      || defaultMappingLocationId;
    const packageId = group.needsPackageMapping
      ? mappingSelections[`${mappingKey}:package`]
      : undefined;
    if (!locationId || (group.needsPackageMapping && !packageId)) return;

    setIsSaving(true);
    setErrorMessage('');
    try {
      await mapMembershipGroupToLocation({
        locationId,
        sourceLocationId: group.sourceLocationId,
        legacyPackageLabel: group.legacyPackageLabel,
        mappingKind: group.mappingKind,
        ...(packageId ? { packageId } : {}),
      });
      await refreshPendingMappings();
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

            <div className="location-branch-actions">
              <button
                type="button"
                className="toggle-account-button"
                aria-pressed={location.id === activeLocationId}
                onClick={() => setSelectedLocationId(location.id)}
                disabled={isSaving}
              >
                {location.id === activeLocationId
                  ? t('Cabang dipilih')
                  : t('Kelola data')}
              </button>
              <button
                type="button"
                className="toggle-account-button"
                onClick={() => handleEditLocation(location)}
                disabled={isSaving}
              >
                {t('Edit nama')}
              </button>
              <button
                type="button"
                className="toggle-account-button"
                onClick={() => handleToggleLocation(location)}
                disabled={isSaving}
              >
                {location.status === 'active'
                  ? t('Nonaktifkan cabang')
                  : t('Aktifkan cabang')}
              </button>
            </div>
          </article>
        ))}
        {!locations.length && (
          <p className="account-description">{t('Belum ada cabang.')}</p>
        )}
      </div>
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
          <label className="location-master-archive-toggle">
            <input
              type="checkbox"
              checked={showArchivedItems}
              onChange={(event) => setShowArchivedItems(event.target.checked)}
              disabled={isSaving || isLoading}
            />
            <span>{t('Tampilkan item diarsipkan')}</span>
          </label>
          {resources.map(([resource, label]) => {
            const items = masterData[resource];
            const searchTerm = masterSearch[resource].trim().toLowerCase();
            const visibleItems = items.filter((item) => (
              item.name.toLowerCase().includes(searchTerm)
            ));

            return (
              <section
                key={resource}
                className="location-master-group"
                aria-labelledby={`location-master-${resource}-heading`}
              >
                <div className="location-master-group__heading">
                  <h3 id={`location-master-${resource}-heading`}>{t(label)}</h3>
                  <button
                    type="button"
                    className="toggle-account-button"
                    onClick={() => openMasterCreate(resource)}
                    disabled={isSaving || isLoading}
                  >
                    {t('Tambah')}
                  </button>
                </div>
                {items.length > 5 && (
                  <input
                    type="search"
                    className="location-master-search"
                    aria-label={t('Cari master {{name}}', { name: t(label) })}
                    placeholder={t('Cari')}
                    value={masterSearch[resource]}
                    onChange={(event) => setMasterSearch((current) => ({
                      ...current,
                      [resource]: event.target.value,
                    }))}
                  />
                )}
                {visibleItems.length ? (
                  visibleItems.map((item) => (
                    <div key={item.id} className="location-master-option">
                      <input
                        type="checkbox"
                        aria-label={t('Atur ketersediaan {{name}}', {
                          name: item.name,
                        })}
                        checked={item.isAvailable}
                        onChange={() => toggleMaster(resource, item.id)}
                        disabled={isSaving || Boolean(item.archivedAt) || (
                          resource === 'trainers'
                          && !item.isActive
                          && !item.isAvailable
                        )}
                      />
                      <span className="location-master-option__details">
                        <strong>{item.name}</strong>
                        {item.archivedAt && (
                          <small className="account-status inactive">
                            {t('Diarsipkan')}
                          </small>
                        )}
                        {item.usageType && <small>{t(item.usageType)}</small>}
                        {resource === 'packages' && Number.isInteger(item.sessionQuota) && (
                          <small>
                            {t('{{count}} sesi', { count: item.sessionQuota })}
                          </small>
                        )}
                        {resource === 'trainers' && (
                          <>
                            <small>
                              {[item.tier, item.specialization]
                                .filter(Boolean)
                                .join(' · ') || t('Detail trainer belum dilengkapi')}
                            </small>
                            {item.whatsappNumber && (
                              <small>{t('WhatsApp')}: {item.whatsappNumber}</small>
                            )}
                            <small className={`account-status ${item.isActive ? 'active' : 'inactive'}`}>
                              {item.isActive ? t('Aktif') : t('Nonaktif')}
                            </small>
                          </>
                        )}
                      </span>
                      <div className="location-master-option__actions">
                        <button
                          type="button"
                          className="toggle-account-button"
                          onClick={() => handleEditMaster(resource, item)}
                          disabled={isSaving || Boolean(item.archivedAt)}
                        >
                          {t('Edit')}
                        </button>
                        <button
                          type="button"
                          className="toggle-account-button"
                          onClick={() => requestMasterAction(
                            item.archivedAt ? 'restore' : 'archive',
                            resource,
                            item,
                          )}
                          disabled={isSaving}
                        >
                          {t(item.archivedAt ? 'Pulihkan' : 'Arsipkan')}
                        </button>
                        <button
                          type="button"
                          className="toggle-account-button delete-account-button"
                          onClick={() => requestMasterAction('delete', resource, item)}
                          disabled={isSaving}
                        >
                          {t('Hapus')}
                        </button>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="account-description">
                    {items.length
                      ? t('Tidak ada item yang cocok dengan pencarian.')
                      : t('Belum ada data master.')}
                  </p>
                )}
              </section>
            );
          })}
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

      <section className="pending-location-mappings settings-card">
        <h3>{t('Data yang membutuhkan pemetaan Admin')}</h3>
        {isLoading ? (
          <p className="account-description">{t('Memuat data pemetaan...')}</p>
        ) : (
          <>
            <h4>{t('Jadwal tanpa cabang')}</h4>
            {pendingMappings.schedules.length ? (
              pendingMappings.schedules.map((schedule) => (
                <article className="pending-location-item" key={schedule.id}>
                  <div>
                    <strong>
                      {t('Jadwal Legacy')} {pendingMappings.schedules.indexOf(schedule) + 1}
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
                        value={mappingSelections[`schedule:${schedule.id}`]
                          || defaultMappingLocationId}
                        onChange={(event) => setMappingSelections((current) => ({
                          ...current,
                          [`schedule:${schedule.id}`]: event.target.value,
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
              ))
            ) : (
              <p className="account-description">{t('Tidak ada jadwal yang menunggu pemetaan.')}</p>
            )}

            <h4>{t('Membership tanpa cabang atau paket master')}</h4>
            <p className="account-description">
              {t('Total membership yang menunggu pemetaan')}: {pendingMappings.memberships.totalPending}
            </p>
            <p className="account-description">
              {t('Tanpa cabang')}: {pendingMappings.memberships.needsLocationMapping}
            </p>
            <p className="account-description">
              {t('Tanpa paket master')}: {pendingMappings.memberships.needsPackageMapping}
            </p>
            <p className="account-description">
              {t('Detail membership individual disembunyikan untuk menjaga privasi Customer.')}
            </p>
            {pendingMappings.membershipGroups?.length ? (
              <div className="pending-location-groups">
                {pendingMappings.membershipGroups.map((group) => {
                  const mappingKey = (
                    `membership:${group.mappingKind}:`
                    + `${group.sourceLocationId || 'unmapped'}:`
                    + group.legacyPackageLabel
                  );
                  const targetLocationId = group.sourceLocationId
                    || mappingSelections[mappingKey]
                    || defaultMappingLocationId;
                  const targetLocation = activeLocations.find(
                    (location) => location.id === targetLocationId,
                  );
                  const packages = pendingMappings.availablePackages.filter(
                    (item) => item.locationId === targetLocationId,
                  );
                  return (
                    <article
                      className="pending-location-item pending-location-item--group"
                      key={mappingKey}
                    >
                      <div>
                        <strong>{group.legacyPackageLabel}</strong>
                        <small>
                          {t('Jenis membership')}: {t(
                            group.mappingKind === 'class' ? 'Class Membership' : 'Paket Membership',
                          )}
                          {' · '}
                          {t('Jumlah')}: {group.totalCount}
                          {' · '}
                          {t('Tanpa cabang')}: {group.needsLocationMapping}
                          {group.needsPackageMapping > 0 && (
                            <>
                              {' · '}
                              {t('Tanpa paket master')}: {group.needsPackageMapping}
                            </>
                          )}
                        </small>
                      </div>
                      <div className="pending-location-item__action">
                        {group.sourceLocationId ? (
                          <div className="settings-field">
                            <span>{t('Cabang asal')}</span>
                            <strong>
                              {group.sourceLocationName || t('Cabang tidak diketahui')}
                            </strong>
                          </div>
                        ) : (
                          <label className="settings-field">
                            <span>{t('Cabang tujuan')}</span>
                            <select
                              value={targetLocationId}
                              onChange={(event) => setMappingSelections((current) => ({
                                ...current,
                                [mappingKey]: event.target.value,
                                [`${mappingKey}:package`]: '',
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
                        )}
                        {group.needsPackageMapping > 0 && (
                          <label className="settings-field">
                            <span>{t('Paket Membership master')}</span>
                            <select
                              value={mappingSelections[`${mappingKey}:package`] || ''}
                              onChange={(event) => setMappingSelections((current) => ({
                                ...current,
                                [`${mappingKey}:package`]: event.target.value,
                              }))}
                              disabled={isSaving || !packages.length}
                              required
                            >
                              <option value="">{t('Pilih paket membership')}</option>
                              {packages.map((item) => (
                                <option key={item.id} value={item.id}>
                                  {item.name}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        {group.sourceLocationId && !targetLocation && (
                          <small className="pending-location-item__warning">
                            {t('Cabang asal tidak aktif. Aktifkan cabang tersebut sebelum memetakan paket.')}
                          </small>
                        )}
                        <button
                          type="button"
                          className="toggle-account-button"
                          onClick={() => handleMapMembershipGroup(group)}
                          disabled={isSaving
                            || !targetLocation
                            || (group.needsPackageMapping > 0 && !packages.length)
                            || (group.needsPackageMapping > 0
                              && !mappingSelections[`${mappingKey}:package`])}
                        >
                          {t('Petakan grup')}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <p className="account-description">
                {t('Tidak ada grup membership yang menunggu pemetaan.')}
              </p>
            )}
          </>
        )}
      </section>

      {errorMessage && (
        <p className="account-description" role="alert">{t(errorMessage)}</p>
      )}
    </section>
  );
}

export default GymLocationManagement;
