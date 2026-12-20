/**
 * The company settings an admin manages on the Settings page, resolved as: saved in the app > server .env >
 * built-in default. Kept in memory so senders (email, WhatsApp, reminders, alert defaults) can read them
 * synchronously; reloaded after every save and every 30 seconds, so a second server instance catches up.
 *
 * Secrets: the company mailbox password is sealed with secretBox, used here, and never sent to the browser
 * (`view()` only says whether one is set). The AI key and model are not settings at all: they stay in the .env.
 */
const mongoose = require('mongoose');
const { open: openSealed, seal } = require('./secretBox.js');

const DEFAULT_NAME = 'Task Manager';
const REFRESH_MS = 30 * 1000;

const text = (v) => (v === undefined || v === null ? '' : String(v));
const has = (v) => v !== undefined && v !== null;

// The same readings of the .env the senders used before this page existed.
const envReminders = (env) => {
    const escalateRaw = text(env.ESCALATE_AFTER_DAYS).trim();
    const escalate = Number(escalateRaw);
    const ackRaw = text(env.ACK_REMIND_HOURS).trim();
    const ack = Number(ackRaw);
    return {
        windowHours: Number(env.REMINDER_WINDOW_HOURS) || 24,
        escalateAfterDays: escalateRaw !== '' && Number.isFinite(escalate) && escalate >= 0 ? escalate : 2,
        ackRemindHours: ackRaw !== '' && Number.isFinite(ack) && ack >= 0 ? ack : 24,
    };
};

/** Effective settings from the saved document (or null), the environment and a way to open the sealed password. */
const resolve = (saved, env = process.env, open = openSealed) => {
    const s = saved || {};
    const smtpSaved = s.smtp || {};
    const savedPass = smtpSaved.passSealed ? open(smtpSaved.passSealed) : null;
    const fromEnv = envReminders(env);
    const rem = s.reminders || {};
    return {
        companyName: s.companyName || DEFAULT_NAME,
        smtp: {
            host: smtpSaved.host || text(env.SMTP_HOST),
            port: smtpSaved.port || Number(env.SMTP_PORT) || 587,
            secure: has(smtpSaved.secure) ? Boolean(smtpSaved.secure) : env.SMTP_SECURE === 'true',
            user: has(smtpSaved.user) ? smtpSaved.user : text(env.SMTP_USER),
            pass: savedPass || text(env.SMTP_PASS),
            from: smtpSaved.from || text(env.SMTP_FROM),
        },
        whatsapp: {
            companyUser: s.whatsapp?.companyUser ? String(s.whatsapp.companyUser) : null,
            companyEmail: text(env.WHATSAPP_COMPANY_EMAIL).trim().toLowerCase(),
        },
        reminders: {
            windowHours: has(rem.windowHours) ? rem.windowHours : fromEnv.windowHours,
            escalateAfterDays: has(rem.escalateAfterDays) ? rem.escalateAfterDays : fromEnv.escalateAfterDays,
            ackRemindHours: has(rem.ackRemindHours) ? rem.ackRemindHours : fromEnv.ackRemindHours,
        },
        notificationDefaults: s.notificationDefaults || {},
        sources: {
            companyName: s.companyName ? 'app' : 'default',
            smtp: smtpSaved.host ? 'app' : env.SMTP_HOST ? 'env' : 'none',
            password: savedPass ? 'app' : env.SMTP_PASS ? 'env' : 'none',
            reminders: Object.keys(rem).some((k) => has(rem[k])) ? 'app' : 'env',
        },
    };
};

let cache = resolve(null);

/** Replaces the in-memory settings. Used after loading from the database, and by tests. */
const apply = (saved, env = process.env, open = openSealed) => {
    cache = resolve(saved, env, open);
    return cache;
};

/** The effective settings, for the server's own use (holds the mailbox password). */
const current = () => cache;

/** What the Settings page may see: no password, sealed or not. */
const view = () => {
    const { smtp, sources, ...rest } = cache;
    const { pass, ...smtpShown } = smtp;
    return {
        ...rest,
        smtp: { ...smtpShown, passwordSet: Boolean(pass), passwordSource: sources.password },
        sources,
        emailReady: emailReady(),
    };
};

/** The company mailbox can send (a host and a from-address). */
const emailReady = () => Boolean(cache.smtp.host && cache.smtp.from);

// ---- validation ----------------------------------------------------------------------------------
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i;
const ADDRESS = /[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+/;
const SECTIONS = ['companyName', 'smtp', 'whatsapp', 'reminders', 'notificationDefaults'];
const REMINDER_LIMITS = {
    windowHours: [1, 168, 'The "due soon" window must be 1 to 168 hours'],
    escalateAfterDays: [1, 30, 'Escalation must be 1 to 30 days overdue'],
    ackRemindHours: [1, 168, 'The acknowledgement reminder must be 1 to 168 hours'],
};

/**
 * Checks a partial update from the Settings page. Returns { set, unset, password, error }:
 * `set`/`unset` are Mongo paths; `password` is the new mailbox password (sealed by the caller, never stored as text).
 */
const validate = (body = {}) => {
    const set = {};
    const unset = [];
    let password;
    const fail = (error) => ({ error });
    if (typeof body !== 'object' || body === null) return fail('Nothing to save');
    const unknown = Object.keys(body).find((k) => !SECTIONS.includes(k));
    if (unknown) return fail(`"${unknown}" is not a setting that can be changed here`);

    if (body.companyName !== undefined) {
        if (typeof body.companyName !== 'string') return fail('The company name must be text');
        const name = body.companyName.trim();
        if (name.length > 60) return fail('The company name can be up to 60 characters');
        if (name) set.companyName = name; else unset.push('companyName');
    }

    if (body.smtp !== undefined) {
        const smtp = body.smtp;
        if (typeof smtp !== 'object' || smtp === null) return fail('Email settings are missing');
        if (smtp.reset === true) {
            unset.push('smtp');
        } else {
            if (smtp.host !== undefined) {
                const host = text(smtp.host).trim();
                if (host && (host.length > 253 || !HOST.test(host))) return fail('The mail server must be a host name, like smtp.example.com');
                set['smtp.host'] = host;
            }
            if (smtp.port !== undefined) {
                const port = Number(smtp.port);
                if (!Number.isInteger(port) || port < 1 || port > 65535) return fail('The port must be a number from 1 to 65535');
                set['smtp.port'] = port;
            }
            if (smtp.secure !== undefined) set['smtp.secure'] = Boolean(smtp.secure);
            if (smtp.user !== undefined) {
                const user = text(smtp.user).trim();
                if (user.length > 254) return fail('The login is too long');
                set['smtp.user'] = user;
            }
            if (smtp.from !== undefined) {
                const from = text(smtp.from).trim();
                if (from && (from.length > 254 || !ADDRESS.test(from))) return fail('The "from" must contain an email address, like Tasks <tasks@example.com>');
                set['smtp.from'] = from;
            }
            if (smtp.clearPassword === true) {
                unset.push('smtp.passSealed');
            } else if (smtp.pass !== undefined && smtp.pass !== '') {
                if (typeof smtp.pass !== 'string' || smtp.pass.length > 200) return fail('The password is not valid');
                password = smtp.pass;
            }
        }
    }

    if (body.whatsapp !== undefined) {
        const who = body.whatsapp?.companyUser;
        if (who === null || who === '') unset.push('whatsapp.companyUser');
        else if (who !== undefined) {
            if (!mongoose.isValidObjectId(who)) return fail('Pick a person to send company WhatsApp messages');
            set['whatsapp.companyUser'] = String(who);
        }
    }

    if (body.reminders !== undefined) {
        if (typeof body.reminders !== 'object' || body.reminders === null) return fail('Reminder settings are missing');
        for (const [key, [min, max, message]] of Object.entries(REMINDER_LIMITS)) {
            const raw = body.reminders[key];
            if (raw === undefined) continue;
            if (raw === null || raw === '') { unset.push(`reminders.${key}`); continue; }
            const n = Number(raw);
            if (!Number.isFinite(n) || n < min || n > max) return fail(message);
            set[`reminders.${key}`] = n;
        }
    }

    if (body.notificationDefaults !== undefined) {
        const { EVENTS, CHANNELS } = require('./notificationPrefs.js');
        const table = body.notificationDefaults;
        if (typeof table !== 'object' || table === null || Array.isArray(table)) return fail('Alert defaults are missing');
        const clean = {};
        for (const [event, channels] of Object.entries(table)) {
            if (!EVENTS[event]) return fail(`Unknown alert: ${event}`);
            if (typeof channels !== 'object' || channels === null) return fail(`Alert ${event} needs channels`);
            for (const [channel, value] of Object.entries(channels)) {
                if (!CHANNELS.includes(channel)) return fail(`Unknown channel: ${channel}`);
                if (typeof value !== 'boolean') return fail('Each alert channel is on or off');
                (clean[event] ||= {})[channel] = value;
            }
        }
        set.notificationDefaults = clean;
    }

    return { set, unset, password };
};

// ---- database ----------------------------------------------------------------------------------
const model = () => require('../model/appSetting.model.js');

/** Reads the saved settings into memory. A database hiccup keeps the last good copy. */
const load = async () => {
    try {
        const saved = await model().findById('app').select('+smtp.passSealed').lean();
        return apply(saved);
    } catch (error) {
        console.error('Could not load settings:', error.message);
        return cache;
    }
};

/** Validates, saves and reloads. Returns { settings } (the browser view) or { error }. */
const save = async (body) => {
    const { set, unset, password, error } = validate(body);
    if (error) return { error };
    if (password) set['smtp.passSealed'] = seal(password);
    // A reset of a whole section wins over its fields in the same request.
    for (const path of unset) for (const key of Object.keys(set)) if (key.startsWith(`${path}.`)) delete set[key];
    const update = {};
    if (Object.keys(set).length) update.$set = set;
    if (unset.length) update.$unset = Object.fromEntries(unset.map((p) => [p, '']));
    if (Object.keys(update).length) await model().updateOne({ _id: 'app' }, update, { upsert: true, runValidators: true });
    await load();
    return { settings: view(), changed: [...new Set([...Object.keys(set), ...unset].map((p) => p.split('.')[0]))] };
};

let timer = null;
const startRefresh = () => {
    if (timer) return;
    timer = setInterval(load, REFRESH_MS);
    timer.unref?.();
};

module.exports = { resolve, validate, apply, current, view, emailReady, load, save, startRefresh, DEFAULT_NAME };
