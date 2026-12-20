/**
 * What each person wants to hear about, and where. Stored on the user as OVERRIDES only
 * (`notificationPrefs`), so a new event or a changed default reaches everyone who never touched it.
 *
 *   channels: { whatsapp, email, push }       master switches (false = never, regardless of events)
 *   events:   { <event>: { inApp, whatsapp, email, push } }
 */
const CHANNELS = ['inApp', 'whatsapp', 'email', 'push'];
const SWITCHABLE = ['whatsapp', 'email', 'push']; // in-app has no master switch: it is the inbox

const on = (inApp, whatsapp, email, push) => ({ inApp, whatsapp, email, push });

// group 'main' = the ten things the spec calls out; 'other' = everything else the app already says.
const EVENTS = {
    assigned:     { label: 'Task assigned',        group: 'main',  defaults: on(true, true, false, true) },
    reassigned:   { label: 'Task reassigned',      group: 'main',  defaults: on(true, true, false, true) },
    mention:      { label: 'Mentioned',            group: 'main',  defaults: on(true, false, false, true) },
    due_tomorrow: { label: 'Due tomorrow',         group: 'main',  defaults: on(true, true, false, false) },
    due_today:    { label: 'Due today',            group: 'main',  defaults: on(true, true, true, true) },
    overdue:      { label: 'Overdue',              group: 'main',  defaults: on(true, true, true, true) },
    completed:    { label: 'Task completed',       group: 'main',  defaults: on(true, true, false, false) },
    review:       { label: 'Sent for review',      group: 'main',  defaults: on(true, true, false, true) },
    approved:     { label: 'Task approved',        group: 'main',  defaults: on(true, true, false, true) },
    blocked:      { label: 'Task blocked',         group: 'main',  defaults: on(true, true, false, true) },
    updated:      { label: 'Task updated',         group: 'other', defaults: on(true, true, false, false) },
    status:       { label: 'Status changed',       group: 'other', defaults: on(true, true, false, false) },
    comment:      { label: 'New comment',          group: 'other', defaults: on(true, true, false, false) },
    escalation:   { label: 'Escalations',          group: 'other', defaults: on(true, true, true, true) },
    message:      { label: 'Message for you',      group: 'other',  defaults: on(true, true, false, true) },
    acknowledged: { label: 'Message acknowledged', group: 'other',  defaults: on(true, false, false, true) },
    ack_reminder: { label: 'Acknowledgement reminder', group: 'other', defaults: on(true, true, false, true) },
    booking_request:   { label: 'Booking needs your approval', group: 'other', defaults: on(true, true, false, true) },
    booking_approved:  { label: 'Booking approved',            group: 'other', defaults: on(true, true, false, true) },
    booking_rejected:  { label: 'Booking rejected',            group: 'other', defaults: on(true, true, false, true) },
    booking_cancelled: { label: 'Booking cancelled',           group: 'other', defaults: on(true, true, false, true) },
    booking_reminder:  { label: 'Booking starts soon',         group: 'other', defaults: on(true, true, false, true) },
    expense_request:   { label: 'Expense claim needs your approval', group: 'other', defaults: on(true, true, false, true) },
    expense_decided:   { label: 'Your expense claim was decided',    group: 'other', defaults: on(true, true, false, true) },
    expense_paid:      { label: 'Your expense claim was paid',       group: 'other', defaults: on(true, true, false, true) },
    // Only managers get it, and only once an admin turns the morning message on in AI settings.
    briefing:          { label: 'Morning briefing', group: 'other', managerOnly: true, defaults: on(true, true, false, true) },
    // Everyone's own morning summary: due today, overdue, waiting for them (utils/digest.js).
    digest:            { label: 'Daily digest', group: 'other', defaults: on(true, true, true, false) },
};

// Notification.type -> preference event, when the caller does not name one.
const TYPE_EVENT = {
    assigned: 'assigned', reassigned: 'reassigned', mention: 'mention', completed: 'completed',
    approved: 'approved', blocked: 'blocked', review: 'review', overdue: 'overdue',
    deadline: 'due_tomorrow', updated: 'updated', status: 'status', comment: 'comment', escalation: 'escalation',
    message: 'message', acknowledged: 'acknowledged', ack_reminder: 'ack_reminder',
    booking_request: 'booking_request', booking_approved: 'booking_approved', booking_rejected: 'booking_rejected',
    booking_cancelled: 'booking_cancelled', booking_reminder: 'booking_reminder', briefing: 'briefing', digest: 'digest',
    expense_submitted: 'expense_request', expense_reminder: 'expense_request', expense_escalated: 'expense_request',
    expense_withdrawn: 'expense_request', expense_approved: 'expense_decided', expense_rejected: 'expense_decided',
    expense_paid: 'expense_paid',
};

const eventFor = (type, event) => (EVENTS[event] ? event : (TYPE_EVENT[type] || null));

/** Does `user` want `event` on `channel`? Unknown events default to on (never silently drop an alert). */
const wants = (user, event, channel) => {
    const prefs = user?.notificationPrefs || {};
    if (SWITCHABLE.includes(channel) && prefs.channels?.[channel] === false) return false;
    const override = prefs.events?.[event]?.[channel];
    if (typeof override === 'boolean') return override;
    return companyDefault(event, channel);
};

/** The default before anyone chooses: the admin's company-wide table (Settings), else the built-in one. */
const companyDefault = (event, channel) => {
    const chosen = require('./appSettings.js').current().notificationDefaults?.[event]?.[channel];
    if (typeof chosen === 'boolean') return chosen;
    return EVENTS[event]?.defaults[channel] ?? true;
};

/** The company-wide table for the Settings page: every event, with its built-in and current default. */
const companyTable = () => Object.entries(EVENTS).map(([key, meta]) => ({
    key, label: meta.label, group: meta.group, managerOnly: Boolean(meta.managerOnly),
    builtIn: meta.defaults,
    ...Object.fromEntries(CHANNELS.map((c) => [c, companyDefault(key, c)])),
}));

/** The full effective table for the settings screen. */
const describe = (user) => ({
    channels: Object.fromEntries(SWITCHABLE.map((c) => [c, user?.notificationPrefs?.channels?.[c] !== false])),
    // Manager-only events (the morning briefing) are left off a member's table: they never get them.
    events: Object.entries(EVENTS).filter(([, meta]) => !meta.managerOnly || ['admin', 'head'].includes(user?.role)).map(([key, meta]) => ({
        key, label: meta.label, group: meta.group,
        ...Object.fromEntries(CHANNELS.map((c) => [c, wants({ notificationPrefs: { ...user?.notificationPrefs, channels: {} } }, key, c)])),
    })),
});

/**
 * Validates an update body and merges it into the stored overrides.
 * Returns { prefs } or { error }.
 */
const mergePrefs = (current = {}, body = {}) => {
    const next = { channels: { ...(current.channels || {}) }, events: { ...(current.events || {}) } };

    if (body.channels !== undefined) {
        if (typeof body.channels !== 'object' || body.channels === null) return { error: 'channels must be an object' };
        for (const [channel, value] of Object.entries(body.channels)) {
            if (!SWITCHABLE.includes(channel)) return { error: `unknown channel "${channel}"` };
            if (typeof value !== 'boolean') return { error: `channels.${channel} must be true or false` };
            next.channels[channel] = value;
        }
    }
    if (body.events !== undefined) {
        if (typeof body.events !== 'object' || body.events === null) return { error: 'events must be an object' };
        for (const [event, channels] of Object.entries(body.events)) {
            if (!EVENTS[event]) return { error: `unknown event "${event}"` };
            if (typeof channels !== 'object' || channels === null) return { error: `events.${event} must be an object` };
            next.events[event] = { ...(next.events[event] || {}) };
            for (const [channel, value] of Object.entries(channels)) {
                if (!CHANNELS.includes(channel)) return { error: `unknown channel "${channel}"` };
                if (typeof value !== 'boolean') return { error: `events.${event}.${channel} must be true or false` };
                next.events[event][channel] = value;
            }
        }
    }
    return { prefs: next };
};

module.exports = { EVENTS, CHANNELS, eventFor, wants, describe, mergePrefs, companyTable };
