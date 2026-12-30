import { useState } from 'react';
import useI18n from '../i18n/useI18n.js';

const resources = [
  {
    key: 'classes',
    label: 'Kelas',
    fieldLabel: 'Nama Kelas',
  },
  {
    key: 'packages',
    label: 'Paket',
    fieldLabel: 'Nama Paket',
    requiresUsageType: true,
  },
  {
    key: 'trainers',
    label: 'Trainer',
    fieldLabel: 'Nama Trainer',
  },
  {
    key: 'locations',
    label: 'Lokasi',
    fieldLabel: 'Nama Lokasi',
  },
];

function ScheduleMasterData({ data, loading }) {
  const { t } = useI18n();
  const [activeResource, setActiveResource] = useState(resources[0].key);

  const resource = resources.find((item) => item.key === activeResource);
  const items = data?.[activeResource] || [];

  return (
    <section className="schedule-master-panel">
      <div className="schedule-master-heading">
        <div>
          <h2>{t('Master Data Jadwal')}</h2>
          <p>{t('Master data ini hanya menampilkan data yang tersedia di cabang aktif SPV.')}</p>
        </div>
      </div>

      <div className="schedule-master-tabs" role="tablist" aria-label={t('Kategori master data')}>
        {resources.map((item) => (
          <button
            type="button"
            role="tab"
            aria-selected={activeResource === item.key}
            className={activeResource === item.key ? 'active' : ''}
            key={item.key}
            onClick={() => setActiveResource(item.key)}
          >
            {t(item.label)}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="schedule-empty-state"><p>{t('Memuat master data...')}</p></div>
      ) : items.length === 0 ? (
        <div className="schedule-empty-state">
          <p>{t('Belum ada {{category}}.', { category: t(resource.label).toLowerCase() })}</p>
        </div>
      ) : (
        <div className="schedule-master-table-wrapper">
          <table className="schedule-master-table">
            <thead>
              <tr>
                <th>{t(resource.fieldLabel)}</th>
                {resource.requiresUsageType && <th>{t('Jenis Penggunaan')}</th>}
                {resource.key === 'trainers' && <th>{t('Cabang')}</th>}
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td>{item.name}</td>
                  {resource.requiresUsageType && (
                    <td>{t(`membership.type.${item.usageType}`)}</td>
                  )}
                  {resource.key === 'trainers' && (
                    <td>
                      <span className="schedule-master-branch-badge">
                        {item.gymLocationName || t('Belum ditentukan')}
                      </span>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default ScheduleMasterData;
