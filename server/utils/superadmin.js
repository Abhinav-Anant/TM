/**
 * Makes `email` the hidden superadmin, creating the account if it is missing. Safe on every boot: `hash` is used only
 * when the account is created, so a password changed later in the app is kept.
 */
const ensureSuperadmin = (User, { email, hash }) => User.updateOne(
    { email },
    { $set: { superadmin: true, role: "admin", active: true, name: "System", memberships: [] }, $setOnInsert: { password: hash } },
    { upsert: true }
);

module.exports = { ensureSuperadmin };
