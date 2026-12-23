/**
 * The admin Settings page: company name, the company mailbox, the WhatsApp company sender, reminder timing
 * and company-wide alert defaults. AI switches stay on /api/ai/settings; the AI key never comes through here.
 */
const mongoose = require('mongoose');
const appSettings = require('../utils/appSettings.js');
const { companyTable } = require('../utils/notificationPrefs.js');
const { sendEmail, emailEnabled, isAuthError } = require('../utils/email.js');
const { whatsappEnabled } = require('../utils/whatsapp.js');
const ai = require('../utils/ai.js');
const User = require('../model/user.model.js');

const fail = (res, error) => {
    console.error(error);
    res.status(500).json({ message: 'Server error', error: error.message });
};

// Everyone who could be the company WhatsApp sender, and whether their phone is linked yet.
// The superadmin is offered to itself only.
const people = async (viewer) => (await User.find({ active: { $ne: false } }).select('name email role waPhone')
    .setOptions({ withSuperadmin: Boolean(viewer.superadmin) }).sort({ name: 1 }).lean())
    .map((u) => ({ _id: u._id, name: u.name, email: u.email, role: u.role, linked: Boolean(u.waPhone) }));

const reply = async (viewer, settings = appSettings.view()) => ({
    settings,
    alerts: companyTable(),
    ai: { configured: ai.configured() },
    whatsapp: { gateway: whatsappEnabled, people: await people(viewer) },
});

// GET /api/settings (admin)
const getSettings = async (req, res) => {
    try {
        await appSettings.load();
        res.json(await reply(req.user));
    } catch (error) { fail(res, error); }
};

// PUT /api/settings (admin) - any subset of the sections
const putSettings = async (req, res) => {
    try {
        const who = req.body?.whatsapp?.companyUser;
        // An unchanged sender needs no check, so saving the other fields never trips over the hidden account.
        if (who && String(who) !== String(appSettings.view().whatsapp?.companyUser || '')) {
            const person = mongoose.isValidObjectId(who) && await User.findOne({ _id: who, active: { $ne: false } }).select('_id').setOptions({ withSuperadmin: Boolean(req.user.superadmin) });
            if (!person) return res.status(400).json({ message: 'Pick an active person to send company WhatsApp messages' });
        }
        const { settings, error } = await appSettings.save(req.body);
        if (error) return res.status(400).json({ message: error });
        res.json(await reply(req.user, settings));
    } catch (error) { fail(res, error); }
};

// POST /api/settings/test-email (admin) - sends straight away (not queued) so the admin sees the result
const testEmail = async (req, res) => {
    try {
        if (!emailEnabled()) return res.status(400).json({ message: 'Add a mail server and a "from" address first' });
        const { companyName } = appSettings.current();
        try {
            await sendEmail({
                to: req.user.email,
                subject: `${companyName}: test email`,
                text: `Hi ${req.user.name},\n\nThis is a test from ${companyName}. The company mailbox is working.`,
            });
        } catch (error) {
            const message = isAuthError(error)
                ? 'The mail server refused the login. Check the login and password.'
                : `The email could not be sent: ${error.message}`;
            return res.status(400).json({ message });
        }
        res.json({ message: `Test email sent to ${req.user.email}` });
    } catch (error) { fail(res, error); }
};

// GET /api/branding (public) - what the header and sign-in page show
const getBranding = (req, res) => res.json({ companyName: appSettings.current().companyName });

module.exports = { getSettings, putSettings, testEmail, getBranding };
