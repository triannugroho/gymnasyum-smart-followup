import followupContactPolicy from '../../../config/followup-contact-policy.json' with { type: 'json' };

export const REMINDER_TIME_ZONE = followupContactPolicy.timezone;

const getOperationalDateKey = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: REMINDER_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const dateParts = Object.fromEntries(
    parts.map(({ type, value: partValue }) => [type, partValue]),
  );
  return `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
};

export const groupRemindersByOperationalDate = (
  reminders,
  now = new Date(),
) => {
  const todayKey = getOperationalDateKey(now);
  const groups = { today: [], overdue: [], undated: [], other: [] };

  reminders.forEach((reminder) => {
    const reminderDateKey = getOperationalDateKey(reminder.scheduledAt);
    if (reminderDateKey === todayKey) {
      groups.today.push(reminder);
    } else if (
      reminder.status === 'scheduled'
      && reminder.approvalStatus === 'approved'
      && !reminderDateKey
    ) {
      groups.undated.push(reminder);
    } else if (
      reminder.status === 'scheduled'
      && reminder.approvalStatus === 'approved'
      && reminderDateKey < todayKey
    ) {
      groups.overdue.push(reminder);
    } else {
      groups.other.push(reminder);
    }
  });

  return groups;
};
