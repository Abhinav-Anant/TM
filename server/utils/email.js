// Email over plain SMTP (nodemailer). Opt-in like WhatsApp: without a mail server and a from-address nothing is
// sent and nothing breaks. Works with any provider that speaks SMTP (Mailgun, SES, Resend's SMTP, a mail server).
// The company mailbox is set on the admin Settings page, falling back to the .env:
//   SMTP_HOST, SMTP_PORT (default 587), SMTP_USER, SMTP_PASS, SMTP_SECURE=true (port 465), SMTP_FROM
const dns = require('dns').promises;
const net = require('net');
const nodemailer = require('nodemailer');
const User = require('../model/user.model.js');
const { open } = require('./secretBox.js');
const appSettings = require('./appSettings.js');

/** The company mailbox is set up (Settings page or .env). */
const emailEnabled = () => appSettings.emailReady();

// Personal mailboxes: each person can connect their own (My Profile) and the alerts they trigger go from it.
// Defaults suit Stackmail, where the company's mail lives. Only mail ports may be saved, so nobody can point
// the server at its own database or gateway.
const PERSONAL_DEFAULTS = {
    host: process.env.PERSONAL_SMTP_HOST || 'smtp.stackmail.com',
    port: Number(process.env.PERSONAL_SMTP_PORT) || 465,
    secure: (Number(process.env.PERSONAL_SMTP_PORT) || 465) === 465,
};
const PERSONAL_PORTS = (process.env.PERSONAL_SMTP_PORTS || '25,465,587,2525').split(',').map(Number).filter(Boolean);

const transportFor = ({ host, port, secure, user, pass }) => nodemailer.createTransport({
    host, port, secure,
    auth: user ? { user, pass } : undefined,
    connectionTimeout: 10000,
    socketTimeout: 15000,
});

// A person's "other server" must be a real mail provider on the internet: never this machine or the LAN (an open
// relay there would let anyone send as anyone, and probing it would map internal ports).
const BLOCKED = new net.BlockList();
[['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
    ['192.168.0.0', 16], ['224.0.0.0', 4], ['240.0.0.0', 4]].forEach(([ip, bits]) => BLOCKED.addSubnet(ip, bits, 'ipv4'));
[['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]].forEach(([ip, bits]) => BLOCKED.addSubnet(ip, bits, 'ipv6'));
// Test-only escapes (the e2e fake SMTP server is on loopback and speaks no STARTTLS). Never set these in production.
const ALLOW_HOSTS = (process.env.PERSONAL_SMTP_ALLOW_HOSTS || '').split(',').map((s) => s.trim()).filter(Boolean);
const REQUIRE_TLS = process.env.PERSONAL_SMTP_REQUIRE_TLS !== 'false';

/**
 * A transport for someone's own mailbox. Resolves the host once and connects to that address (no DNS rebinding),
 * refuses private networks (code EPRIVATE), always logs in (an open relay fails), never sends the password
 * without TLS, and gives up quickly so a dead mailbox cannot hold the job queue.
 */
const personalTransport = async ({ host, port, secure, address }, pass) => {
    const found = await dns.lookup(host, { all: true }).catch(() => []);
    if (!found.length) throw Object.assign(new Error(`${host} was not found`), { code: 'ENOTFOUND' });
    if (found.some((a) => !ALLOW_HOSTS.includes(a.address) && BLOCKED.check(a.address, a.family === 6 ? 'ipv6' : 'ipv4'))) {
        throw Object.assign(new Error(`${host} is on a private network`), { code: 'EPRIVATE' });
    }
    return nodemailer.createTransport({
        host: found[0].address, port, secure,
        requireTLS: !secure && REQUIRE_TLS,
        forceAuth: true,
        tls: net.isIP(host) ? undefined : { servername: host },
        auth: { user: address, pass },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
    });
};

/** The mailbox refused the address / password (as opposed to being unreachable). */
const isAuthError = (error) => error?.code === 'EAUTH' || error?.responseCode === 535;

// One transport per company-mailbox setup: rebuilt when an admin changes it on the Settings page.
let transport = null;
let transportFor_ = '';
const getTransport = () => {
    const { host, port, secure, user, pass } = appSettings.current().smtp;
    const key = JSON.stringify([host, port, secure, user, pass]);
    if (!transport || key !== transportFor_) {
        transport = transportFor({ host, port, secure, user, pass });
        transportFor_ = key;
    }
    return transport;
};

/**
 * Sends one plain-text email. THROWS on failure: the caller is a queue job, and the queue
 * retries with backoff. Returns false only when email is not configured.
 */
const sendEmail = async ({ to, subject, text, from }) => {
    if (!to || !subject) return false;
    if (from) return sendFromMailbox({ to, subject, text, from });
    if (!emailEnabled()) return false;
    await getTransport().sendMail({ from: appSettings.current().smtp.from, to, subject, text });
    return true;
};

/**
 * Sends from user `from`'s own mailbox. "not-connected" when they have no working one; "auth-failed" when its
 * login is refused, which also marks it broken so their profile asks them to reconnect. Other errors throw.
 */
const sendFromMailbox = async ({ to, subject, text, from }) => {
    const sender = await User.findById(from).select('+mailPass name mailbox').setOptions({ withSuperadmin: true }).lean();
    const box = sender?.mailbox;
    const pass = box && !box.broken && sender.mailPass && open(sender.mailPass);
    if (!pass) return 'not-connected';
    try {
        await (await personalTransport(box, pass))
            .sendMail({ from: { name: sender.name || box.address, address: box.address }, to, subject, text });
        return true;
    } catch (error) {
        if (!isAuthError(error)) throw error;
        await User.updateOne({ _id: from }, { $set: { 'mailbox.broken': true } });
        return 'auth-failed';
    }
};

module.exports = { sendEmail, emailEnabled, PERSONAL_DEFAULTS, PERSONAL_PORTS, personalTransport, isAuthError };
