import { useEffect, useState } from 'react';
import useI18n from '../i18n/useI18n.js';
import '../assets/styles/shared/LiveClock.css';

function LiveClock() {
  const { language, t } = useI18n();
  const [currentTime, setCurrentTime] = useState(() => new Date());
  const locale = language === 'en' ? 'en-US' : 'id-ID';

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, []);

  const clockParts = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(currentTime);
  const clockTime = ['hour', 'minute', 'second']
    .map((partType) => clockParts.find((part) => part.type === partType).value)
    .join(':');
  const timeZone = new Intl.DateTimeFormat('id-ID', {
    timeZoneName: 'short',
  }).formatToParts(currentTime)
    .find((part) => part.type === 'timeZoneName')?.value
    || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const currentDate = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).format(currentTime);

  return (
    <div className="live-clock" aria-label={t('Waktu saat ini')}>
      <span className="live-clock__label">{t('Waktu saat ini')}</span>
      <div className="live-clock__time">
        <time className="live-clock__value" dateTime={currentTime.toISOString()}>
          {clockTime}
        </time>
        <span className="live-clock__zone">{timeZone}</span>
      </div>
      <time className="live-clock__date" dateTime={currentTime.toISOString()}>
        {currentDate}
      </time>
    </div>
  );
}

export default LiveClock;
