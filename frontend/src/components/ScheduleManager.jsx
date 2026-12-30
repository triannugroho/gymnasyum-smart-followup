import { useEffect, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  createSchedule,
  deleteSchedule,
  getAllCustomers,
  getScheduleMasterData,
  getSchedules,
  updateSchedule,
} from '../services/api';
import '../assets/styles/shared/ScheduleManager.css';
import '../assets/styles/shared/ScheduleMasterData.css';
import useI18n from '../i18n/useI18n.js';
import ScheduleMasterData from './ScheduleMasterData.jsx';
import Modal from './Modal.jsx';

const emptyForm = {
  type: 'group_class',
  classId: '',
  packageId: '',
  trainerId: '',
  locationId: '',
  memberIds: [],
  capacity: 12,
  startsAt: '',
  endsAt: '',
};

const isWomenOnlyClass = (className) => (
  typeof className === 'string'
  && /\bwom[ae]n[-\s]+only\b/i.test(className)
);

const toLocalDateTime = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return localDate.toISOString().slice(0, 16);
};

const toApiDateTime = (value) => new Date(value).toISOString();

const pad2 = (value) => String(value).padStart(2, '0');
const dateKey = (date) => (
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
);

function ScheduleDateTimeField({ id, label, value, onChange }) {
  const { t, locale } = useI18n();
  const pickerRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [viewMonth, setViewMonth] = useState(() => new Date());
  const selectedDate = value ? value.slice(0, 10) : '';
  const selectedHour = value ? value.slice(11, 13) : '09';
  const selectedMinute = value ? value.slice(14, 16) : '00';
  const [year, month, day] = selectedDate
    ? selectedDate.split('-').map(Number)
    : [];
  const selectedDay = selectedDate
    ? new Date(year, month - 1, day)
    : null;
  const visibleDays = Array.from({ length: 42 }, (_, index) => (
    new Date(
      viewMonth.getFullYear(),
      viewMonth.getMonth(),
      1 - viewMonth.getDay() + index,
    )
  ));
  const weekdays = Array.from({ length: 7 }, (_, index) => (
    new Date(2024, 0, 7 + index).toLocaleDateString(locale, {
      weekday: 'short',
    })
  ));
  const monthLabel = new Intl.DateTimeFormat(locale, {
    month: 'long',
    year: 'numeric',
  }).format(viewMonth);
  const selectedLabel = selectedDay
    ? new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(year, month - 1, day, Number(selectedHour), Number(selectedMinute)))
    : '';

  useEffect(() => {
    if (!open) return undefined;
    const handleOutsideClick = (event) => {
      if (!pickerRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [open]);

  const updateTime = (hour = selectedHour, minute = selectedMinute) => {
    if (selectedDate) onChange(`${selectedDate}T${hour}:${minute}`);
  };

  const selectDate = (date) => {
    onChange(`${dateKey(date)}T${selectedHour}:${selectedMinute}`);
  };

  return (
    <div className="schedule-date-field" ref={pickerRef}>
      <label htmlFor={`${id}-trigger`}>{label}</label>
      <button
        id={`${id}-trigger`}
        type="button"
        className="schedule-date-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={`${id}-picker`}
        onClick={() => {
          if (!open && selectedDay) {
            setViewMonth(new Date(selectedDay.getFullYear(), selectedDay.getMonth(), 1));
          }
          setOpen(!open);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false);
        }}
      >
        <span className={selectedLabel ? '' : 'placeholder'}>
          {selectedLabel || t('schedule.date.select')}
        </span>
        <CalendarDays size={17} aria-hidden="true" />
      </button>
      {open && (
        <div
          id={`${id}-picker`}
          className="schedule-date-picker"
          role="dialog"
          aria-label={label}
        >
          <div className="schedule-date-picker-header">
            <button
              type="button"
              aria-label={t('schedule.date.previousMonth')}
              onClick={() => setViewMonth((current) => (
                new Date(current.getFullYear(), current.getMonth() - 1, 1)
              ))}
            >
              <ChevronLeft size={17} aria-hidden="true" />
            </button>
            <strong>{monthLabel}</strong>
            <button
              type="button"
              aria-label={t('schedule.date.nextMonth')}
              onClick={() => setViewMonth((current) => (
                new Date(current.getFullYear(), current.getMonth() + 1, 1)
              ))}
            >
              <ChevronRight size={17} aria-hidden="true" />
            </button>
          </div>
          <div className="schedule-calendar-grid">
            {weekdays.map((weekday, index) => (
              <span className="schedule-calendar-weekday" key={`${weekday}-${index}`}>
                {weekday}
              </span>
            ))}
            {visibleDays.map((date) => {
              const isSelected = dateKey(date) === selectedDate;
              const outsideMonth = date.getMonth() !== viewMonth.getMonth();
              return (
                <button
                  type="button"
                  className={[
                    'schedule-calendar-day',
                    isSelected ? 'selected' : '',
                    outsideMonth ? 'outside-month' : '',
                  ].filter(Boolean).join(' ')}
                  aria-label={date.toLocaleDateString(locale, { dateStyle: 'full' })}
                  aria-pressed={isSelected}
                  key={dateKey(date)}
                  onClick={() => selectDate(date)}
                >
                  {date.getDate()}
                </button>
              );
            })}
          </div>
          <div className="schedule-date-time-fields">
            <label htmlFor={`${id}-hour`}>{t('schedule.date.hour')}</label>
            <select
              id={`${id}-hour`}
              value={selectedHour}
              disabled={!selectedDate}
              onChange={(event) => updateTime(event.target.value)}
            >
              {Array.from({ length: 24 }, (_, hour) => pad2(hour)).map((hour) => (
                <option value={hour} key={hour}>{hour}</option>
              ))}
            </select>
            <span aria-hidden="true">:</span>
            <label htmlFor={`${id}-minute`}>{t('schedule.date.minute')}</label>
            <select
              id={`${id}-minute`}
              value={selectedMinute}
              disabled={!selectedDate}
              onChange={(event) => updateTime(selectedHour, event.target.value)}
            >
              {Array.from({ length: 60 }, (_, minute) => pad2(minute)).map((minute) => (
                <option value={minute} key={minute}>{minute}</option>
              ))}
            </select>
          </div>
          <div className="schedule-date-picker-footer">
            <button type="button" onClick={() => setOpen(false)}>
              {t('schedule.date.done')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ScheduleManager({ title, description, canManage }) {
  const { t, formatDateTime } = useI18n();
  const memberPickerRef = useRef(null);
  const [schedules, setSchedules] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [masterData, setMasterData] = useState({
    classes: [],
    packages: [],
    trainers: [],
    locations: [],
  });
  const [editingMembers, setEditingMembers] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [activeSection, setActiveSection] = useState('schedules');
  const [editingId, setEditingId] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const [memberPickerOpen, setMemberPickerOpen] = useState(false);

  useEffect(() => {
    if (!memberPickerOpen) return undefined;
    const handleOutsidePointer = (event) => {
      if (!memberPickerRef.current?.contains(event.target)) {
        setMemberPickerOpen(false);
      }
    };
    const handleEscape = (event) => {
      if (event.key === 'Escape') setMemberPickerOpen(false);
    };
    document.addEventListener('pointerdown', handleOutsidePointer);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointer);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [memberPickerOpen]);

  const loadData = async () => {
    try {
      const [scheduleData, customerData, masterDataResult] = await Promise.all([
        getSchedules(),
        getAllCustomers(),
        getScheduleMasterData(),
      ]);
      setSchedules(scheduleData.schedules || []);
      setMasterData(masterDataResult);
      setCustomers(customerData.customers || []);
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    Promise.all([
      getSchedules(),
      getAllCustomers(),
      getScheduleMasterData(),
    ])
      .then(([scheduleData, customerData, masterDataResult]) => {
        if (!active) return;
        setSchedules(scheduleData.schedules || []);
        setMasterData(masterDataResult);
        setCustomers(customerData.customers || []);
      })
      .catch((loadError) => {
        if (active) setError(loadError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const updateForm = (field, value) => {
    setForm((previous) => ({ ...previous, [field]: value }));
  };

  const startCreate = () => {
    setActiveSection('schedules');
    setError('');
    setEditingId('');
    setForm(emptyForm);
    setEditingMembers([]);
    setMemberSearch('');
    setMemberPickerOpen(false);
    setFormOpen(true);
  };

  const startEdit = (schedule) => {
    setError('');
    const members = schedule.members?.length
      ? schedule.members
      : schedule.type === 'personal_training' && schedule.customerId
        ? [{ id: schedule.customerId, name: schedule.customerName }]
        : [];
    setEditingId(schedule.id);
    setEditingMembers(members);
    setForm({
      type: schedule.type,
      classId: schedule.type === 'group_class' ? schedule.classId || '' : '',
      packageId: schedule.packageId || '',
      trainerId: schedule.trainerId || '',
      locationId: schedule.locationId || '',
      memberIds: members.map((member) => member.id),
      capacity: schedule.capacity ?? (schedule.type === 'group_class' ? 12 : 1),
      startsAt: toLocalDateTime(schedule.startsAt),
      endsAt: toLocalDateTime(schedule.endsAt),
    });
    setMemberSearch('');
    setMemberPickerOpen(false);
    setFormOpen(true);
  };

  const closeForm = () => {
    if (saving) return;
    setFormOpen(false);
    setEditingId('');
    setForm(emptyForm);
    setEditingMembers([]);
    setMemberSearch('');
    setMemberPickerOpen(false);
    setError('');
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!form.classId && !form.packageId) {
      setError('schedule.validation.categoryRequired');
      return;
    }
    if (!form.startsAt) {
      setError('schedule.validation.startRequired');
      return;
    }
    if (!form.endsAt) {
      setError('schedule.validation.endRequired');
      return;
    }
    if (form.startsAt && form.endsAt && form.endsAt <= form.startsAt) {
      setError('schedule.validation.endBeforeStart');
      return;
    }
    if (form.type === 'personal_training' && !form.memberIds.length) {
      setError('Pilih setidaknya satu member untuk Personal Training.');
      return;
    }
    if (!form.trainerId) {
      setError('schedule.validation.trainerRequired');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload = {
        type: form.type,
        class_id: form.classId || null,
        package_id: form.packageId || null,
        trainer_id: form.trainerId || null,
        location_id: form.locationId || null,
        member_ids: form.memberIds,
        capacity: Number(form.capacity),
        starts_at: toApiDateTime(form.startsAt),
        ends_at: toApiDateTime(form.endsAt),
      };
      if (editingId) {
        await updateSchedule(editingId, payload);
      } else {
        await createSchedule(payload);
      }
      setFormOpen(false);
      setEditingId('');
      setForm(emptyForm);
      setEditingMembers([]);
      setMemberSearch('');
      setMemberPickerOpen(false);
      setLoading(true);
      await loadData();
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (schedule) => {
    if (!window.confirm(t('Hapus jadwal "{{title}}"?', { title: schedule.title }))) return;
    setError('');
    setLoading(true);
    try {
      await deleteSchedule(schedule.id);
      await loadData();
    } catch (deleteError) {
      setError(deleteError.message);
      setLoading(false);
    }
  };

  const expectedMembershipType = form.type === 'group_class'
    ? 'group_class'
    : 'personal_training';
  const selectedClass = masterData.classes.find(
    (item) => item.id === form.classId,
  );
  const selectedClassRequiresFemale = isWomenOnlyClass(selectedClass?.name);
  const isMemberEligible = (customer) => (
    customer.status === 'active'
    && customer.membership_verified
    && customer.membership_current
    && (
      customer.remaining_sessions == null
      || Number(customer.remaining_sessions) > 0
    )
    && (
      !selectedClassRequiresFemale
      || String(customer.gender || '').toLowerCase() === 'female'
    )
    && (
      form.type === 'group_class'
        ? (
        form.classId
        && (
          customer.membership_class_id === form.classId
          || (
            !customer.membership_class_id
            && customer.membership_package_type === 'group_class'
          )
        )
        )
        : customer.membership_package_type === expectedMembershipType
    )
  );
  const eligibleCustomers = customers.filter(isMemberEligible);
  const unavailableSelectedMembers = form.memberIds.filter((memberId) => {
    const customer = customers.find((item) => item.id === memberId);
    return customer ? !isMemberEligible(customer) : true;
  });
  const compatiblePackages = masterData.packages.filter(
    (item) => item.usageType === expectedMembershipType,
  );

  return (
    <div className="schedule-manager">
      <div className="schedule-page-header">
        <div>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
        {canManage && activeSection === 'schedules' && (
          <button
            type="button"
            className="schedule-primary-button"
            onClick={startCreate}
          >
            {t('Tambah Jadwal')}
          </button>
        )}
      </div>

      {error && <p className="schedule-error" role="alert">{t(error)}</p>}

      {canManage && (
        <div className="schedule-manager-tabs" role="tablist" aria-label={t('Bagian Schedule / Class')}>
          <button
            type="button"
            role="tab"
            aria-selected={activeSection === 'schedules'}
            className={activeSection === 'schedules' ? 'active' : ''}
            onClick={() => setActiveSection('schedules')}
          >
            {t('Jadwal')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeSection === 'masterData'}
            className={activeSection === 'masterData' ? 'active' : ''}
            onClick={() => {
              setActiveSection('masterData');
              setFormOpen(false);
            }}
          >
            {t('Master Data')}
          </button>
        </div>
      )}

      {activeSection === 'masterData' && canManage ? (
        <ScheduleMasterData
          data={masterData}
          loading={loading}
          onRefresh={loadData}
        />
      ) : (
        <>
          <Modal
            open={formOpen && canManage}
            title={editingId ? t('Edit Jadwal') : t('Tambah Jadwal')}
            onClose={closeForm}
            closeDisabled={saving}
            size="large"
          >
        <form className="schedule-form" onSubmit={handleSubmit}>
          {error && <p className="schedule-error" role="alert">{t(error)}</p>}
          <div className="schedule-form-grid">
            <label>
              {t('Nama Kelas')}
              <select
                value={form.classId}
                disabled={form.type !== 'group_class'}
                onChange={(event) => updateForm('classId', event.target.value)}
              >
                <option value="">{t('Tidak dipilih')}</option>
                {masterData.classes.map((item) => (
                  <option value={item.id} key={item.id}>{item.name}</option>
                ))}
              </select>
            </label>

            <label>
              {t('Nama Paket')}
              <select
                value={form.packageId}
                onChange={(event) => updateForm('packageId', event.target.value)}
              >
                <option value="">{t('Tidak dipilih')}</option>
                {compatiblePackages.map((item) => (
                  <option value={item.id} key={item.id}>{item.name}</option>
                ))}
              </select>
            </label>

            <label>
              {t('Tipe Kegiatan')}
              <select
                value={form.type}
                onChange={(event) => {
                  const type = event.target.value;
                  const packageType = type === 'group_class'
                    ? 'group_class'
                    : 'personal_training';
                  setForm((previous) => ({
                    ...previous,
                    type,
                    classId: type === 'group_class' ? previous.classId : '',
                    capacity: type === 'group_class' ? 12 : 1,
                    packageId: masterData.packages.some(
                      (item) => item.id === previous.packageId
                        && item.usageType === packageType,
                    )
                      ? previous.packageId
                      : '',
                  }));
                }}
              >
                <option value="group_class">{t('Kelas Grup')}</option>
                <option value="personal_training">{t('Personal Training')}</option>
              </select>
            </label>

            <label>
              {t('Kapasitas')}
              <input
                type="number"
                min="1"
                max="100"
                step="1"
                value={form.capacity}
                onChange={(event) => updateForm('capacity', event.target.value)}
                required
              />
            </label>

            <ScheduleDateTimeField
              id="schedule-start"
              label={t('Tanggal dan waktu mulai')}
              value={form.startsAt}
              onChange={(value) => {
                updateForm('startsAt', value);
                setError('');
              }}
            />

            <ScheduleDateTimeField
              id="schedule-end"
              label={t('Tanggal dan waktu selesai')}
              value={form.endsAt}
              onChange={(value) => {
                updateForm('endsAt', value);
                setError('');
              }}
            />

            <label>
              {t('Trainer')}
              <select
                value={form.trainerId}
                onChange={(event) => updateForm('trainerId', event.target.value)}
              >
                <option value="">{t('Tidak dipilih')}</option>
                {masterData.trainers.map((item) => (
                  <option
                    value={item.id}
                    key={item.id}
                    disabled={item.isActive === false}
                  >
                    {item.name}
                    {item.isActive === false ? ` (${t('Nonaktif')})` : ''}
                  </option>
                ))}
              </select>
            </label>

            <label>
              {t('Lokasi')}
              <select
                value={form.locationId}
                onChange={(event) => updateForm('locationId', event.target.value)}
              >
                <option value="">{t('Tidak dipilih')}</option>
                {masterData.locations.map((item) => (
                  <option value={item.id} key={item.id}>{item.name}</option>
                ))}
              </select>
            </label>

            {unavailableSelectedMembers.length > 0 && (
              <p className="schedule-error" role="alert">
                {t('schedule.members.ineligibleSelected', {
                  count: unavailableSelectedMembers.length,
                })}
              </p>
            )}

            <div className="schedule-member-picker" ref={memberPickerRef}>
              <label htmlFor="schedule-member-search">
                {t('Member Peserta Kelas')}
                <span className="schedule-member-count">
                  {t('schedule.members.selectedCount', {
                    count: form.memberIds.length,
                  })}
                </span>
              </label>
              <div className="schedule-member-selected">
                {form.memberIds.map((id) => {
                  const member = customers.find((customer) => customer.id === id)
                    || editingMembers.find((customer) => customer.id === id);
                  return member ? (
                    <span className="schedule-member-chip" key={member.id}>
                      {member.name}
                      <button
                        type="button"
                        aria-label={t('schedule.members.remove', { name: member.name })}
                        onClick={() => updateForm(
                          'memberIds',
                          form.memberIds.filter((memberId) => memberId !== member.id),
                        )}
                      >
                        ×
                      </button>
                    </span>
                  ) : null;
                })}
              </div>
              <div className="schedule-member-combobox">
                <input
                  id="schedule-member-search"
                  type="search"
                  role="combobox"
                  aria-label={t('schedule.members.search')}
                  aria-expanded={memberPickerOpen}
                  aria-controls="schedule-member-options"
                  aria-autocomplete="list"
                  autoComplete="off"
                  placeholder={t('schedule.members.searchPlaceholder')}
                  value={memberSearch}
                  onFocus={() => setMemberPickerOpen(true)}
                  onChange={(event) => {
                    setMemberSearch(event.target.value);
                    setMemberPickerOpen(true);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') setMemberPickerOpen(false);
                  }}
                />
                {memberPickerOpen && (
                  <div
                    className="schedule-member-options"
                    id="schedule-member-options"
                    role="listbox"
                    aria-multiselectable="true"
                  >
                    {eligibleCustomers
                      .filter((customer) => customer.name
                        .toLowerCase()
                        .includes(memberSearch.trim().toLowerCase()))
                      .map((customer) => {
                        const selected = form.memberIds.includes(customer.id);
                        return (
                          <button
                            type="button"
                            className={selected ? 'selected' : ''}
                            role="option"
                            aria-selected={selected}
                            key={customer.id}
                            onClick={() => {
                              updateForm(
                                'memberIds',
                                selected
                                  ? form.memberIds.filter((id) => id !== customer.id)
                                  : [...form.memberIds, customer.id],
                              );
                              setMemberSearch('');
                              setMemberPickerOpen(false);
                            }}
                          >
                            <span>{customer.name}</span>
                            <span aria-hidden="true">{selected ? '✓' : ''}</span>
                          </button>
                        );
                      })}
                    {!eligibleCustomers.some((customer) => customer.name
                      .toLowerCase()
                      .includes(memberSearch.trim().toLowerCase())) && (
                      <p className="schedule-member-empty">
                        {t(eligibleCustomers.length
                          ? 'schedule.members.noResults'
                          : 'schedule.members.noEligible')}
                      </p>
                    )}
                  </div>
                )}
                {memberPickerOpen && (
                  <button
                    type="button"
                    className="schedule-member-close"
                    onClick={() => setMemberPickerOpen(false)}
                  >
                    {t('schedule.members.close')}
                  </button>
                )}
              </div>
            </div>
          </div>
          <div className="schedule-form-actions">
            <button type="submit" className="schedule-primary-button" disabled={saving}>
              {saving ? t('Menyimpan...') : t('Simpan Jadwal')}
            </button>
          </div>
        </form>
          </Modal>

          {loading ? (
        <div className="schedule-empty-state"><p>{t('Memuat jadwal...')}</p></div>
      ) : schedules.length === 0 ? (
        <div className="schedule-empty-state">
          <h3>{t('Jadwal Belum Tersedia')}</h3>
          <p>{t('Jadwal kelas dan personal training akan ditampilkan di sini.')}</p>
        </div>
      ) : (
        <div className="schedule-record-list spv-record-list">
          {schedules.map((schedule) => {
            const members = (schedule.members || []).map((member) => member.name);
            const participants = members.length
              ? members
              : schedule.type === 'personal_training' && schedule.customerName
                ? [schedule.customerName]
                : [];
            return (
              <article className="schedule-record-card spv-record-card" key={schedule.id}>
                <header className="spv-record-card__header">
                  <div>
                    <h3 className="spv-record-card__title">
                      {t(schedule.className || schedule.title)}
                    </h3>
                    {schedule.className && schedule.packageName && (
                      <span className="schedule-package-label">
                        {t('Paket')}: {schedule.packageName}
                      </span>
                    )}
                  </div>
                  <span className="spv-record-card__badge">
                    {schedule.type === 'group_class'
                      ? t('Kelas Grup')
                      : t('Personal Training')}
                  </span>
                </header>
                <dl className="spv-record-card__fields">
                  <div className="spv-record-card__field">
                    <dt className="spv-record-card__label">{t('Tanggal dan Waktu')}</dt>
                    <dd className="spv-record-card__value">
                      {formatDateTime(schedule.startsAt)}
                      <br />
                      {t('Sampai')} {formatDateTime(schedule.endsAt)}
                    </dd>
                  </div>
                  <div className="spv-record-card__field">
                    <dt className="spv-record-card__label">{t('Trainer')}</dt>
                    <dd className="spv-record-card__value">
                      {schedule.trainerName || t('Belum ditentukan')}
                    </dd>
                  </div>
                  <div className="spv-record-card__field">
                    <dt className="spv-record-card__label">{t('Member')}</dt>
                    <dd className="spv-record-card__value">
                      {participants.length ? participants.join(', ') : t('Belum ada')}
                    </dd>
                  </div>
                  <div className="spv-record-card__field">
                    <dt className="spv-record-card__label">{t('Kapasitas')}</dt>
                    <dd className="spv-record-card__value">
                      {schedule.bookedCount ?? participants.length} / {schedule.capacity}
                    </dd>
                  </div>
                  {schedule.description && (
                    <div className="spv-record-card__field">
                      <dt className="spv-record-card__label">{t('Detail')}</dt>
                      <dd className="spv-record-card__value">
                        {schedule.description}
                        <small className="schedule-record-location">
                          {t('Lokasi')}: {schedule.location || t('Belum ditentukan')}
                        </small>
                      </dd>
                    </div>
                  )}
                </dl>
                {canManage && (
                  <div className="schedule-actions spv-record-card__actions">
                    <button type="button" onClick={() => startEdit(schedule)}>
                      {t('Edit')}
                    </button>
                    <button
                      type="button"
                      className="schedule-danger-button"
                      onClick={() => handleDelete(schedule)}
                    >
                      {t('Hapus')}
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
        </>
      )}
    </div>
  );
}

export default ScheduleManager;
