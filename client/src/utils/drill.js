import { basePathFor } from './roles';

/**
 * Where a number goes when clicked. Every count on a dashboard or report links to the
 * list of rows behind it, pre-filtered through URL params the list pages read on load
 * (useTaskList for tasks, Leads.jsx for leads). `label` is shown on the list as
 * "Showing ...", so the reader knows why the list is short.
 */
const query = (params) => {
  const clean = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false);
  return clean.length ? `?${new URLSearchParams(clean)}` : '';
};

export const tasksUrl = (user, params = {}) => `${basePathFor(user)}/tasks${query(params)}`;
export const leadsUrl = (params = {}) => `/sales/leads${query(params)}`;

/** A calendar day (YYYY-MM-DD, IST like every count in the app) as its first / last instant, for created / completed windows. */
export const dayStart = (day) => (day ? new Date(`${day}T00:00:00+05:30`).toISOString() : '');
export const dayEnd = (day) => (day ? new Date(`${day}T23:59:59.999+05:30`).toISOString() : '');
