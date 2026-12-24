const mongoose = require('mongoose');

// A person can sit in several departments; `head` marks the ones they lead.
// Headship lives here rather than being derived from `role`, so joining a
// second department as a rep cannot make you its head.
const membershipSchema = new mongoose.Schema({
    department: { type: mongoose.Schema.Types.ObjectId, ref: "Department", required: true },
    head: { type: Boolean, default: false },
}, { _id: false });

const userSchema = new mongoose.Schema({
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    profileImageUrl: { type: String, default: null },
    // Bare international form, digits only (919876543210) - the shape the
    // WhatsApp gateway expects. Normalised on the way in by utils/phone.js so
    // the send path never has to guess. Null means alerts stay in-app only.
    phone: { type: String, default: null },
    // Bumped on logout and password change; a token carries the value it was issued under, so older ones stop working.
    tokenVersion: { type: Number, default: 0 },
    role: { type: String, enum: ["admin", "head", "member"], default: "member" },
    // The vendor's own account: an admin who sees everything and is left out of every listing (see below).
    superadmin: { type: Boolean, default: false },
    // Deactivated: cannot sign in, gets no alerts, hidden from pickers. History (tasks, leads) stays theirs.
    active: { type: Boolean, default: true },
    memberships: { type: [membershipSchema], default: [] },
    // Overrides only - see utils/notificationPrefs.js for the defaults and the shape.
    notificationPrefs: { type: mongoose.Schema.Types.Mixed, default: {} },
    // Expo push tokens, one per signed-in device.
    pushTokens: { type: [String], default: [] },
    // Their own WhatsApp linked through the gateway (utils/whatsapp.js): the gateway API key, encrypted,
    // and the number it is connected as. waPhone null = not linked, alerts fall back to the company number.
    waKey: { type: String, default: null, select: false },
    waPhone: { type: String, default: null },
    // Their own mailbox (utils/email.js): { address, host, port, secure, broken } and the password, sealed.
    // null = not connected, their alerts go from the company mailbox. broken = the login stopped working.
    mailbox: { type: mongoose.Schema.Types.Mixed, default: null },
    mailPass: { type: String, default: null, select: false },
},
{
    timestamps: true 
});


// Nearly every scoped query filters on this, so it is not optional.
userSchema.index({ 'memberships.department': 1 });

// The superadmin is left out of every query unless it opts in with .setOptions({ withSuperadmin: true }), so a new
// listing hides it without anyone remembering to. The exception is `find` naming its ids: that is what populate()
// does, and a record that already points at the account must still show its name ("System") rather than a hole.
// Such a result carries the name only: nothing that says whose account it is.
const namesIds = (id) => id != null && (Boolean(id.$in) || mongoose.isValidObjectId(id));
const PRIVATE = ['superadmin', 'email', 'phone', 'waPhone', 'profileImageUrl'];
userSchema.pre(['find', 'findOne', 'findOneAndUpdate', 'countDocuments', 'distinct'], function hideSuperadmin() {
    if (this.getOptions().withSuperadmin) return;
    if (this.op === 'find' && namesIds(this.getFilter()._id)) {
        // An inclusive projection ("name email") would leave out the flag the masking below reads.
        if (Object.values(this.projection() || {}).some((v) => v === 1 || v === true)) this.select('superadmin');
        return;
    }
    this.where({ superadmin: { $ne: true } });
});
userSchema.post('find', function maskSuperadmin(users) {
    if (this.getOptions().withSuperadmin) return;
    for (const user of users) {
        const fields = user._doc || user;
        if (fields.superadmin) for (const key of PRIVATE) delete fields[key];
    }
});

const User = mongoose.model("User", userSchema);

module.exports = User;