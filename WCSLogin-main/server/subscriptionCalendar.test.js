import test from 'node:test';
import assert from 'node:assert/strict';
import { getSubscriptionCalendarView } from '../src/lib/subscriptionCalendar.js';

const now = new Date('2026-04-15T12:00:00.000Z');
const subscription = (values = {}) => ({
  subscription_status: 'active',
  start_date: '2026-04-15T12:00:00.000Z',
  end_date: '2026-05-15T12:00:00.000Z',
  duration_days: 30,
  ...values
});

test('calendar view uses configured 30- and 60-day plan durations', () => {
  const thirtyDay = getSubscriptionCalendarView(subscription(), now);
  const sixtyDay = getSubscriptionCalendarView(subscription({
    duration_days: 60,
    end_date: '2026-06-14T12:00:00.000Z'
  }), now);

  assert.equal(thirtyDay.totalDays, 30);
  assert.equal(thirtyDay.daysRemaining, 30);
  assert.equal(thirtyDay.isCurrent, true);
  assert.equal(sixtyDay.totalDays, 60);
  assert.equal(sixtyDay.daysRemaining, 60);
  assert.equal(sixtyDay.isCurrent, true);
});

test('CAD minute fields do not affect a valid calendar subscription', () => {
  const result = getSubscriptionCalendarView(subscription({
    usage_limit: 0,
    remaining_time: 0,
    used_time: 90000
  }), now);

  assert.equal(result.isCurrent, true);
  assert.equal(result.status, 'Active');
});

test('a current trialing subscription remains eligible', () => {
  const result = getSubscriptionCalendarView(subscription({
    subscription_status: 'trialing',
    assigned_by: 'admin-id'
  }), now);

  assert.equal(result.isCurrent, true);
  assert.equal(result.status, 'Trialing');
});

test('calendar view denies expired, future, and ineligible statuses', () => {
  assert.equal(getSubscriptionCalendarView(subscription({
    end_date: '2026-04-15T11:59:59.999Z'
  }), now).status, 'Expired');
  assert.equal(getSubscriptionCalendarView(subscription({
    start_date: '2026-04-15T12:00:00.001Z'
  }), now).status, 'Scheduled');
  assert.equal(getSubscriptionCalendarView(subscription({
    subscription_status: 'suspended'
  }), now).isCurrent, false);
  assert.equal(getSubscriptionCalendarView(subscription({
    subscription_status: 'cancelled'
  }), now).status, 'Canceled');
  assert.equal(getSubscriptionCalendarView(null, now).isCurrent, false);
});
