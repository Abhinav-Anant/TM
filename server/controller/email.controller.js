const User = require('../model/user.model.js');
const { emailEnabled, PERSONAL_DEFAULTS, PERSONAL_PORTS, personalTransport, isAuthError } = require('../utils/email.js');
const { seal } = require('../utils/secretBox.js');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const status = (mailbox) => (mailbox ? (mailbox.broken ? "broken" : "connected") : null);
// What the browser may see of a mailbox: never the password.
const view = (mailbox) => (mailbox
    ? { address: mailbox.address, host: mailbox.host, port: mailbox.port, secure: mailbox.secure, status: status(mailbox) }
    : null);
const reply = (mailbox) => ({ companyMailbox: emailEnabled(), defaults: PERSONAL_DEFAULTS, mailbox: view(mailbox) });

// GET /api/email/me
const getMyMailbox = async (req, res) => {
    const me = await User.findById(req.user._id).select("mailbox").setOptions({ withSuperadmin: true }).lean();
    res.json(reply(me?.mailbox));
};

// PUT /api/email/me { address, password, host?, port?, secure? } - saved only if a test email goes through.
const saveMyMailbox = async (req, res) => {
    const body = req.body || {};
    const address = String(body.address || "").trim().toLowerCase();
    const password = typeof body.password === "string" ? body.password : "";
    const host = String(body.host ?? PERSONAL_DEFAULTS.host).trim();
    const port = body.port === undefined ? PERSONAL_DEFAULTS.port : Number(body.port);
    const secure = body.secure === undefined ? PERSONAL_DEFAULTS.secure : body.secure;

    if (!EMAIL_RE.test(address) || address.length > 254) return res.status(400).json({ message: "Enter a valid email address." });
    if (!password || password.length > 200) return res.status(400).json({ message: "Enter the mailbox password." });
    if (!host || host.length > 253 || /\s/.test(host)) return res.status(400).json({ message: "Enter the mail server name." });
    if (!Number.isInteger(port) || !PERSONAL_PORTS.includes(port)) {
        return res.status(400).json({ message: `The port must be one of ${PERSONAL_PORTS.join(", ")}.` });
    }
    if (typeof secure !== "boolean") return res.status(400).json({ message: "secure must be true or false." });

    try {
        await (await personalTransport({ host, port, secure, address }, password)).sendMail({
            from: { name: req.user.name || address, address },
            to: address,
            subject: "Task Manager: your mailbox is connected",
            text: "Alerts you trigger in Task Manager will now be sent from this address.",
        });
    } catch (error) {
        console.error(`Mailbox test for ${address} failed:`, error.code || "", error.message);
        if (error.code === "EPRIVATE") return res.status(400).json({ message: "That mail server is on a private network. Use your provider's public SMTP server." });
        if (isAuthError(error)) return res.status(400).json({ message: "The mailbox rejected that address or password." });
        return res.status(400).json({ message: `Could not reach ${host}:${port}. Check the server settings.` });
    }

    const mailbox = { address, host, port, secure, broken: false };
    await User.updateOne({ _id: req.user._id }, { $set: { mailbox, mailPass: seal(password) } });
    res.json(reply(mailbox));
};

// DELETE /api/email/me
const disconnectMyMailbox = async (req, res) => {
    await User.updateOne({ _id: req.user._id }, { $set: { mailbox: null, mailPass: null } });
    res.json(reply(null));
};

// GET /api/email/accounts (admin) - who has connected a mailbox.
const listMailboxes = async (req, res) => {
    const users = await User.find().select("mailbox").lean();
    res.json({ users: users.map((u) => ({ _id: u._id, mailbox: status(u.mailbox) })) });
};

module.exports = { getMyMailbox, saveMyMailbox, disconnectMyMailbox, listMailboxes };
