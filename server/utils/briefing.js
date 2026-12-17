/**
 * The morning briefing as a message: once a day (Monday to Saturday) at the admin's chosen time, every
 * active manager gets their own briefing through the usual alert channels (in-app, WhatsApp, email, push,
 * as each person's notification preferences say). Off until an admin turns it on in AI settings.
 *
 * The reminder scan calls `scanBriefings` every few minutes; the first scan at or after the time claims
 * the day (one atomic update), so several app instances or a restart never send it twice.
 */
const AiSetting = require('../model/aiSetting.model.js');
const User = require('../model/user.model.js');
const { registerJob, enqueue } = require('./jobs.js');
const { notify } = require('./notify.js');
const ai = require('./ai.js');
const { briefingFacts } = require('./orgFacts.js');
const { istDayKey, IST_OFFSET, MINUTE } = require('./workTime.js');

/** Plain-text fallback when the AI can't write: the counted facts, so the message is still useful. */
const factsText = (facts) => {
    const c = facts.counts;
    const lines = [
        `${c.overdue} overdue, ${c.dueToday} due today, ${c.blocked} blocked, ${c.inReview} waiting for review.`,
        ...facts.slipping.slice(0, 3).map((t) => `- ${t.title}: ${t.reasons.join(', ')}`),
    ];
    return lines.join('\n');
};

registerJob('ai-briefing', async ({ userId, day }) => {
    const user = await User.findOne({ _id: userId, active: { $ne: false }, role: { $in: ['admin', 'head'] } });
    if (!user) return;
    const facts = await briefingFacts(user);
    // Same cache key as the dashboard card, so opening the app later shows these exact words at no extra cost.
    const { summary } = await ai.tryWrite({
        feature: 'briefing', user: null, task: require('../controller/ai.controller.js').BRIEFING_TASK,
        data: facts, cacheKey: `briefing:${user._id}:${day}`,
    });
    await notify({
        userIds: [user._id],
        type: 'briefing',
        title: 'Your morning briefing',
        message: summary?.text || factsText(facts),
    });
});

/** IST "HH:MM" and weekday (0 = Sunday) for `now`. */
const istClock = (now) => {
    const local = new Date(now.getTime() - IST_OFFSET * MINUTE);
    return { time: local.toISOString().slice(11, 16), weekday: local.getUTCDay() };
};

const scanBriefings = async (now = new Date()) => {
    const settings = await ai.getSettings();
    if (!settings.enabled || !settings.briefing || !settings.briefingMessage) return 0;
    const { time, weekday } = istClock(now);
    if (weekday === 0 || time < settings.briefingTime) return 0;
    const day = istDayKey(now);
    if (settings.briefingSentDay === day) return 0;

    // Claim today. Only the instance whose update matched goes on to queue the messages.
    const claim = await AiSetting.updateOne(
        { _id: 'ai', briefingSentDay: { $ne: day } },
        { $set: { briefingSentDay: day } },
        { upsert: false },
    );
    if (!claim.modifiedCount) return 0;

    const managers = await User.find({ role: { $in: ['admin', 'head'] }, active: { $ne: false } }).select('_id').lean();
    for (const m of managers) await enqueue('ai-briefing', { userId: String(m._id), day });
    return managers.length;
};

module.exports = { scanBriefings, factsText, istClock };
