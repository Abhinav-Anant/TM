/**
 * Ready-made designs for an internet provider. Opening one only fills the designer: nothing exists until the
 * admin saves it. Steps go to the department head or whoever starts it, so they work before anyone is named.
 */
const starter = { type: 'starter' };
const head = { type: 'departmentHead', department: null };
const yes = (field) => ({ field, op: 'eq', value: 'yes' });

export const PROCESS_TEMPLATES = [
  {
    name: 'New internet connection',
    description: 'From site survey to the first bill.',
    steps: [
      { key: 'survey', name: 'Site survey', assignee: starter, dueHours: 48, checklist: ['Call the customer and fix a time'],
        fields: [{ key: 'feasible', label: 'Connection is feasible', type: 'yesno', required: true }, { key: 'fibre-metres', label: 'Fibre needed (metres)', type: 'number' }, { key: 'site-photos', label: 'Site photos', type: 'file' }],
        next: [{ to: 'fibre', when: yes('feasible') }, { to: 'router', when: yes('feasible') }, { to: 'decline', otherwise: true }] },
      { key: 'fibre', name: 'Lay fibre', assignee: head, dueHours: 72, fields: [{ key: 'optical-power', label: 'Optical power (dBm)', type: 'text', required: true }], next: [{ to: 'activate' }] },
      { key: 'router', name: 'Configure router', assignee: starter, dueHours: 24, fields: [{ key: 'router-serial', label: 'Router serial number', type: 'text', required: true }], next: [{ to: 'activate' }] },
      { key: 'activate', name: 'Activate connection', assignee: starter, dueHours: 8, checklist: ['Speed test done', 'Customer shown how to log a complaint'], next: [{ to: 'billing' }] },
      { key: 'billing', name: 'Raise first bill', assignee: head, dueHours: 24 },
      { key: 'decline', name: 'Tell the customer', assignee: starter, dueHours: 24, fields: [{ key: 'reason', label: 'Reason', type: 'longtext', required: true }] },
    ],
  },
  {
    name: 'Fault repair',
    description: 'From the complaint to the customer confirming the line works.',
    steps: [
      { key: 'log', name: 'Call the customer and check the line', assignee: starter, dueHours: 2, priority: 'High',
        fields: [{ key: 'fault-type', label: 'Fault', type: 'choice', required: true, options: ['No internet', 'Slow speed', 'Keeps dropping', 'Other'] }, { key: 'visit-needed', label: 'A site visit is needed', type: 'yesno', required: true }],
        next: [{ to: 'visit', when: yes('visit-needed') }, { to: 'remote', otherwise: true }] },
      { key: 'remote', name: 'Fix remotely', assignee: starter, dueHours: 4, priority: 'High', fields: [{ key: 'remote-fix', label: 'What was done', type: 'longtext', required: true }], next: [{ to: 'confirm' }] },
      { key: 'visit', name: 'Visit and repair', assignee: head, dueHours: 24, priority: 'High',
        fields: [{ key: 'cause', label: 'Cause found', type: 'longtext', required: true }, { key: 'repair-photos', label: 'Photos', type: 'file' }], next: [{ to: 'confirm' }] },
      { key: 'confirm', name: 'Confirm with the customer', assignee: starter, dueHours: 4, checklist: ['Customer says it works', 'Speed test done'] },
    ],
  },
  {
    name: 'Disconnection',
    description: 'Close an account: final bill, equipment back, port freed.',
    steps: [
      { key: 'request', name: 'Confirm the request', assignee: starter, dueHours: 24, checklist: ['Offer to sort out the problem'],
        fields: [{ key: 'still-leaving', label: 'Customer still wants to leave', type: 'yesno', required: true }, { key: 'leaving-reason', label: 'Why', type: 'longtext' }],
        next: [{ to: 'dues', when: yes('still-leaving') }, { to: 'stay', otherwise: true }] },
      { key: 'stay', name: 'Note how the customer was kept', assignee: starter, dueHours: 24, fields: [{ key: 'kept-how', label: 'What was agreed', type: 'longtext', required: true }] },
      { key: 'dues', name: 'Raise the final bill', assignee: head, dueHours: 48, fields: [{ key: 'final-amount', label: 'Final amount (₹)', type: 'number', required: true }], next: [{ to: 'pickup' }, { to: 'port' }] },
      { key: 'pickup', name: 'Collect the equipment', assignee: starter, dueHours: 72, fields: [{ key: 'router-returned', label: 'Router returned', type: 'yesno', required: true }], next: [{ to: 'close' }] },
      { key: 'port', name: 'Disable the connection and free the port', assignee: starter, dueHours: 24, next: [{ to: 'close' }] },
      { key: 'close', name: 'Close the account', assignee: head, dueHours: 24, checklist: ['Payment received', 'Customer record updated'] },
    ],
  },
  {
    name: 'Purchase request',
    description: 'Ask, approve, order and receive. Above ₹10,000 an admin approves.',
    steps: [
      { key: 'ask', name: 'Fill in the request', assignee: starter, dueHours: 24,
        fields: [{ key: 'item', label: 'What is needed', type: 'longtext', required: true }, { key: 'cost', label: 'Estimated cost (₹)', type: 'number', required: true }, { key: 'quote', label: 'Quotation', type: 'file' }],
        approvals: [{ department: null, when: { field: 'cost', op: 'gt', value: '10000' }, approver: { type: 'admin' } }, { department: null, when: null, approver: { type: 'departmentHead' } }],
        next: [{ to: 'order' }] },
      { key: 'order', name: 'Place the order', assignee: head, dueHours: 48, fields: [{ key: 'vendor', label: 'Vendor', type: 'text', required: true }], next: [{ to: 'receive' }] },
      { key: 'receive', name: 'Receive and check', assignee: starter, dueHours: 168, fields: [{ key: 'bill', label: 'Bill', type: 'file', required: true }] },
    ],
  },
];
