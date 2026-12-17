const DAY_MS = 24 * 60 * 60 * 1000;
const ACTIVE_STATUSES = new Set(['active', 'trialing']);

const parseTimestamp = (value) => {
  if (!value) return null;
  const timestamp = new Date(value).getTime();
  return Number.isNaN(timestamp) ? null : timestamp;
};

const formatStatus = (status) => status
  .replace(/[_-]+/g, ' ')
  .replace(/\b\w/g, (letter) => letter.toUpperCase());

export const getSubscriptionCalendarView = (subscription, now = new Date()) => {
  if (!subscription) {
    return {
      totalDays: 0,
      daysPassed: 0,
      daysRemaining: 0,
      status: 'No subscription',
      isCurrent: false
    };
  }

  const nowTimestamp = now.getTime();
  const startTimestamp = parseTimestamp(subscription.start_date);
  const endTimestamp = parseTimestamp(subscription.end_date);
  const configuredDays = Number(subscription.duration_days);
  const totalDays = Number.isFinite(configuredDays) && configuredDays > 0
    ? configuredDays
    : startTimestamp !== null && endTimestamp !== null
      ? Math.max(1, Math.ceil((endTimestamp - startTimestamp) / DAY_MS))
      : 0;
  const elapsedDays = startTimestamp === null
    ? 0
    : Math.max(0, Math.floor((nowTimestamp - startTimestamp) / DAY_MS));
  const daysPassed = totalDays > 0 ? Math.min(totalDays, elapsedDays) : elapsedDays;
  const daysRemaining = endTimestamp === null
    ? 0
    : Math.max(0, Math.ceil((endTimestamp - nowTimestamp) / DAY_MS));
  const rawStatus = String(subscription.subscription_status || '').trim().toLowerCase();
  const isCurrent = ACTIVE_STATUSES.has(rawStatus)
    && startTimestamp !== null
    && endTimestamp !== null
    && startTimestamp <= nowTimestamp
    && nowTimestamp < endTimestamp;

  let status;
  if (['canceled', 'cancelled'].includes(rawStatus)) {
    status = 'Canceled';
  } else if (rawStatus === 'expired' || (ACTIVE_STATUSES.has(rawStatus) && endTimestamp !== null && nowTimestamp >= endTimestamp)) {
    status = 'Expired';
  } else if (ACTIVE_STATUSES.has(rawStatus) && startTimestamp === null) {
    status = 'Invalid (missing start)';
  } else if (ACTIVE_STATUSES.has(rawStatus) && endTimestamp === null) {
    status = 'Invalid (missing expiry)';
  } else if (ACTIVE_STATUSES.has(rawStatus) && nowTimestamp < startTimestamp) {
    status = 'Scheduled';
  } else {
    status = rawStatus ? formatStatus(rawStatus) : 'Unknown';
  }

  return { totalDays, daysPassed, daysRemaining, status, isCurrent };
};
