import { dayKey, formatDate } from './dates';

const TIME = { hour: 'numeric', minute: '2-digit' };

/** "10:00 am – 11:30 am", with the date when the span leaves the day. */
export const spanText = (start, end) => {
  const sameDay = dayKey(start) === dayKey(end);
  return sameDay
    ? `${formatDate(start, { day: 'numeric', month: 'short' })}, ${formatDate(start, TIME)} – ${formatDate(end, TIME)}`
    : `${formatDate(start, { day: 'numeric', month: 'short', ...TIME })} – ${formatDate(end, { day: 'numeric', month: 'short', ...TIME })}`;
};
