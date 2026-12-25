/**
 * The daily digest: once a day (Monday to Saturday) at DIGEST_TIME (IST, default 08:00), every active person
 * who has something to report gets one alert with their day on it:
 *   - Due today         their open tasks due today
 *   - Overdue           their open tasks due before today
 *   - Waiting for you   tasks in review they can sign off, booking requests they can decide,
 *                       messages they still have to acknowledge
 * It goes through `notify` under the "digest" preference event, so each person's channel settings apply.
 * DIGEST_ENABLED=false turns it off for the company.
 *
 * The reminder scan calls `scanDigests` every few minutes; the first scan at or after the time claims the day
 * (a shared lock named for the day), so several app instances or a restart never send it twice.
 */
const Task = require('../model/task.model.js');
const User = require('../model/user.model.js');
const Resource = require('../model/resource.model.js');
const Booking = require('../model/booking.model.js');
const Message = require('../model/message.model.js');
const { CLOSED } = require('./taskStatus.js');
const { canReview, departmentMemberIds, headedDepartmentIds } = require('./scope.js');
const { registerJob, enqueue, acquireLock } = require('./jobs.js');
const { notify } = require('./notify.js');
const { dayBounds, formatDate, formatDateTime, istDayKey, IST_OFFSET, MINUTE } = require('./workTime.js');

const SHOWN = 5; // items per section before "+N more"
const DAY = 24 * 60 * MINUTE;
const CLIENT_URL = process.env.CLIENT_URL || "";

// Submitted work (In Review) is waiting on the reviewer, not the assignee: it is left off their own lists.
const NOT_MINE_TO_DO = { $nin: [...CLOSED, 'In Review'] };

/** Everything that goes into `user`'s digest for the IST day of `now`. */
const digestFor = async (user, now = new Date()) => {
    const { start, end } = dayBounds(IST_OFFSET, now);
    const mine = { assignedTo: user._id, status: NOT_MINE_TO_DO };

    // Review candidates: anything for an admin; otherwise tasks they created or that their own people are on.
    const isAdmin = user.role === 'admin';
    const people = isAdmin ? [] : await departmentMemberIds(headedDepartmentIds(user));
    const candidates = await Task.find({
        status: 'In Review',
        ...(isAdmin ? {} : { $or: [{ createdBy: user._id }, { assignedTo: { $in: people } }, { 'flow.approvers': user._id }] }),
    }).select('title assignedTo createdBy dueDate flow').sort({ dueDate: 1 }).lean();
    const reviews = [];
    for (const task of candidates) if (await canReview(user, task)) reviews.push(task);

    const bookingFilter = { status: 'pending', start: { $gt: now } };
    if (!isAdmin) bookingFilter.resource = { $in: await Resource.find({ approver: user._id }).distinct('_id') };

    const [dueToday, overdue, bookings, acks] = await Promise.all([
        Task.find({ ...mine, dueDate: { $gte: start, $lt: end } }).select('title dueDate').sort({ dueDate: 1 }).lean(),
        Task.find({ ...mine, dueDate: { $lt: start } }).select('title dueDate').sort({ dueDate: 1 }).lean(),
        Booking.find(bookingFilter).sort({ start: 1 }).populate('resource', 'name').populate('bookedBy', 'name').lean(),
        Message.find({ to: user._id, requireAck: true, ackAt: null }).sort({ createdAt: 1 }).populate('from', 'name').lean(),
    ]);
    return { dueToday, overdue, reviews, bookings, acks };
};

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const clip = (text, max = 120) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

const section = (heading, lines) => {
    if (!lines.length) return null;
    const shown = lines.slice(0, SHOWN).map((line) => `- ${line}`);
    if (lines.length > SHOWN) shown.push(`+${lines.length - SHOWN} more`);
    return `${heading} (${lines.length}):\n${shown.join('\n')}`;
};

/** The digest as an alert: { title, message }, or null when there is nothing to say. */
const digestText = (user, digest) => {
    const waiting = [
        ...digest.reviews.map((t) => `Review: ${t.title}`),
        ...digest.bookings.map((b) => `Booking request: ${b.resource?.name || 'a resource'}, ${formatDateTime(b.start)}, from ${b.bookedBy?.name || 'someone'}`),
        ...digest.acks.map((m) => `Acknowledge ${m.from?.name || 'a colleague'}'s message: "${clip(m.text)}"`),
    ];
    const counts = [
        digest.dueToday.length && `${digest.dueToday.length} due today`,
        digest.overdue.length && `${digest.overdue.length} overdue`,
        waiting.length && `${waiting.length} waiting for you`,
    ].filter(Boolean);
    if (!counts.length) return null;

    const message = [
        section('Due today', digest.dueToday.map((t) => t.title)),
        section('Overdue', digest.overdue.map((t) => `${t.title} (due ${formatDate(t.dueDate)})`)),
        section('Waiting for you', waiting),
    ].filter(Boolean).join('\n\n');
    return { title: `Your day: ${counts.join(', ')}`, message };
};

registerJob('digest', async ({ userId, at }) => {
    const user = await User.findOne({ _id: userId, active: { $ne: false } }).select('name role memberships').lean();
    if (!user) return;
    const text = digestText(user, await digestFor(user, at ? new Date(at) : new Date()));
    if (!text) return;
    await notify({ userIds: [user._id], type: 'digest', ...text, link: CLIENT_URL ? `${CLIENT_URL}/my-work` : undefined });
});

/** "HH:MM" from DIGEST_TIME, or 08:00 when it is unset or not a time. */
const digestTime = () => {
    const raw = String(process.env.DIGEST_TIME ?? '').trim();
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(raw) ? raw : '08:00';
};

/** Queues today's digest for every active person, once per IST day. Returns how many were queued. */
const scanDigests = async (now = new Date()) => {
    if (String(process.env.DIGEST_ENABLED ?? '').trim().toLowerCase() === 'false') return 0;
    const local = new Date(now.getTime() - IST_OFFSET * MINUTE);
    // Offices rest on Sunday; a showroom (an edition that says so) does not.
    if ((local.getUTCDay() === 0 && !require('../editions').current().openSunday) || local.toISOString().slice(11, 16) < digestTime()) return 0;

    // Claim the day. Held two days, so it can never lapse and let a later scan the same day in.
    const claim = await acquireLock(`digest:${istDayKey(now)}`, 2 * DAY);
    if (!claim.ok) return 0;

    const people = await User.find({ active: { $ne: false } }).select('_id').lean();
    for (const p of people) await enqueue('digest', { userId: String(p._id), at: now.toISOString() });
    return people.length;
};

module.exports = { digestFor, digestText, scanDigests, digestTime };
