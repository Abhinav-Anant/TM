// What the process screens share: field types, labels and the step ids the designer hands out.
export const FIELD_TYPES = [
  ['text', 'Short text'], ['longtext', 'Long text'], ['number', 'Number'], ['date', 'Date'],
  ['choice', 'Pick from a list'], ['yesno', 'Yes / no'], ['file', 'Photos or files'],
];
export const OPS = [['eq', 'is'], ['ne', 'is not'], ['gt', 'is more than'], ['gte', 'is at least'], ['lt', 'is less than'], ['lte', 'is at most']];

export const STATE_LABEL = { waiting: 'Not started', active: 'In progress', done: 'Done', skipped: 'Not needed' };
export const RUN_CHIP = { running: ['chip-active', 'In progress'], completed: ['chip-done', 'Finished'], cancelled: ['chip-mist', 'Cancelled'] };

export const newId = (prefix) => `${prefix}-${Math.random().toString(36).slice(2, 8)}`;

export const showValue = (field, value) => {
  if (value === undefined || value === null || value === '') return '–';
  if (field.type === 'yesno') return value === 'yes' ? 'Yes' : 'No';
  return String(value);
};

export const hoursLabel = (hours) => (hours >= 24 && hours % 24 === 0 ? `${hours / 24} day${hours === 24 ? '' : 's'}` : `${hours} h`);

export const dateTime = (value) => (value
  ? new Date(value).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })
  : '');

/** A starting point for an internet provider; every step is assigned to whoever starts it until the admin changes it. */
export const EXAMPLE_TEMPLATE = {
  name: 'New internet connection',
  description: 'From site survey to the first bill.',
  steps: [
    { key: 'survey', name: 'Site survey', dueHours: 48, checklist: ['Call the customer and fix a time'],
      fields: [{ key: 'feasible', label: 'Connection is feasible', type: 'yesno', required: true }, { key: 'fibre-metres', label: 'Fibre needed (metres)', type: 'number' }, { key: 'site-photos', label: 'Site photos', type: 'file' }],
      next: [{ to: 'fibre', when: { field: 'feasible', op: 'eq', value: 'yes' } }, { to: 'router', when: { field: 'feasible', op: 'eq', value: 'yes' } }, { to: 'decline', otherwise: true }] },
    { key: 'fibre', name: 'Lay fibre', dueHours: 72, fields: [{ key: 'optical-power', label: 'Optical power (dBm)', type: 'text', required: true }], next: [{ to: 'activate' }] },
    { key: 'router', name: 'Configure router', dueHours: 24, fields: [{ key: 'router-serial', label: 'Router serial number', type: 'text', required: true }], next: [{ to: 'activate' }] },
    { key: 'activate', name: 'Activate connection', dueHours: 8, checklist: ['Speed test done', 'Customer shown how to log a complaint'], next: [{ to: 'billing' }] },
    { key: 'billing', name: 'Raise first bill', dueHours: 24 },
    { key: 'decline', name: 'Tell the customer', dueHours: 24, fields: [{ key: 'reason', label: 'Reason', type: 'longtext', required: true }] },
  ],
};
