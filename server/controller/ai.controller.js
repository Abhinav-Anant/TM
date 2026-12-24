/**
 * AI for management: the morning briefing, department / project health and "Explain this report",
 * plus the admin's AI settings. Managers only (admins and heads), each within their own scope.
 *
 * Every endpoint returns the facts the app counted even when the AI can't write (switched off, not set
 * up, over the monthly limit): `summary` is then null and `unavailable` says why.
 */
const mongoose = require('mongoose');
const ai = require('../utils/ai.js');
const { briefingFacts, departmentFacts, projectFacts, reportFacts, EXPLAINABLE } = require('../utils/orgFacts.js');
const assistant = require('../utils/assistant.js');
const { MAX_QUESTION } = require('../utils/chat.js');
const { parseRange, IST_OFFSET, istDayKey } = require('../utils/workTime.js');

const fail = (res, error) => {
    console.error(error);
    res.status(500).json({ message: 'Server error', error: error.message });
};
const today = () => istDayKey(new Date());
const wantsRefresh = (req) => req.query.refresh === '1' || req.body?.refresh === true;

// ---- prompts: what to write, kept short; the shared rules are in utils/ai.js ------------------------
const BRIEFING_TASK = 'Write this manager\'s morning briefing: 3 to 5 bullet lines, under 90 words in all. '
    + 'Start with the single most important thing to act on today. Mention tasks likely to slip by title with their main reason, '
    + 'anyone who is stretched, and whether last 7 days look better or worse than the 7 before (completed and missed deadlines). '
    + 'Mention unacknowledged messages and bookings waiting for approval only if there are any.';
const DEPARTMENT_TASK = 'Write a short health check of this department: 2 to 4 bullet lines, under 70 words. '
    + 'Say how it is doing overall, what is at risk and why (by task or project name), and who is stretched, if anyone.';
const PROJECT_TASK = 'Write a short health check of this project: 2 to 4 bullet lines, under 70 words. '
    + 'Say whether it looks on track for its due date given progress and days left, what is at risk and why, and the next thing to unblock.';
const REPORT_TASK = 'Explain this report to a busy manager: 3 to 5 bullet lines, under 90 words. '
    + 'Say what stands out, what changed against the previous period if one is given (with both numbers), and where the problems are. '
    + 'If some rows were left out, only talk about the rows given and the totals.';

const send = async (res, facts, options) => {
    const { summary, unavailable } = await ai.tryWrite({ ...options, data: facts });
    res.json({ facts, summary, unavailable });
};

// GET /api/ai/briefing?refresh=1
const getBriefing = async (req, res) => {
    try {
        const facts = await briefingFacts(req.user);
        await send(res, facts, {
            feature: 'briefing', user: req.user, task: BRIEFING_TASK,
            cacheKey: `briefing:${req.user._id}:${today()}`, refresh: wantsRefresh(req),
        });
    } catch (error) { fail(res, error); }
};

// GET /api/ai/departments/:id/health?refresh=1
const getDepartmentHealth = async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Department not found' });
        const facts = await departmentFacts(req.user, req.params.id);
        if (!facts) return res.status(404).json({ message: 'Department not found' });
        await send(res, facts, {
            feature: 'health', user: req.user, task: DEPARTMENT_TASK,
            cacheKey: `department:${req.params.id}:${req.user._id}:${today()}`, refresh: wantsRefresh(req),
        });
    } catch (error) { fail(res, error); }
};

// GET /api/ai/projects/:id/health?refresh=1
const getProjectHealth = async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Project not found' });
        const facts = await projectFacts(req.user, req.params.id);
        if (!facts) return res.status(404).json({ message: 'Project not found' });
        await send(res, facts, {
            feature: 'health', user: req.user, task: PROJECT_TASK,
            cacheKey: `project:${req.params.id}:${req.user._id}:${today()}`, refresh: wantsRefresh(req),
        });
    } catch (error) { fail(res, error); }
};

/** The cache key for a report summary, shared with the Excel export so the file carries the same words. */
const reportKey = (user, kind, range) => `report:${kind}:${user._id}:${istDayKey(range.from)}:${istDayKey(range.to)}:${today()}`;

// POST /api/ai/reports/:kind/explain { from, to, refresh? }
const explainReport = async (req, res) => {
    try {
        const { kind } = req.params;
        if (!EXPLAINABLE.includes(kind)) return res.status(400).json({ message: `Explain works on these reports: ${EXPLAINABLE.join(', ')}` });
        const range = parseRange(req.body || {}, IST_OFFSET);
        if (range.error) return res.status(400).json({ message: range.error });
        range.tzOffset = IST_OFFSET;

        const facts = await reportFacts(req.user, kind, range);
        if (facts.error) return res.status(400).json({ message: facts.error });
        const { summary, unavailable } = await ai.tryWrite({
            feature: 'reports', user: req.user, task: REPORT_TASK, data: facts,
            cacheKey: reportKey(req.user, kind, range), refresh: wantsRefresh(req),
        });
        // The report itself is already on screen; only the words go back.
        res.json({ summary, unavailable });
    } catch (error) { fail(res, error); }
};

// ---- "Ask your AI a question" -------------------------------------------------------------------------
/** "2026-12-24 (Thursday)", India time. */
const longToday = () => `${today()} (${new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'long' })})`;

/** 404 for a person whose admin switched the chat off, with the reason the panel shows. */
const chatOff = async () => {
    const blocked = await ai.blockedReason('chat');
    return blocked && { unavailable: { reason: blocked.reason, message: blocked.message } };
};

// POST /api/ai/brief { path }
const getPageBrief = async (req, res) => {
    try {
        const off = await chatOff();
        if (off?.unavailable.reason === 'off' || off?.unavailable.reason === 'not_configured') return res.json(off);
        res.json(await assistant.brief({ user: req.user, path: String(req.body?.path || '') }));
    } catch (error) { fail(res, error); }
};

// POST /api/ai/chat { question, history: [{ role, text }], path }
const postChat = async (req, res) => {
    try {
        const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
        if (!question) return res.status(400).json({ message: 'Type a question' });
        if (question.length > MAX_QUESTION) return res.status(400).json({ message: `Keep the question under ${MAX_QUESTION} characters` });
        res.json(await assistant.ask({
            user: req.user, question, history: req.body.history, path: String(req.body.path || ''), today: longToday(),
        }));
    } catch (error) {
        if (error instanceof ai.AiUnavailable) return res.json({ unavailable: { reason: error.reason, message: error.message } });
        fail(res, error);
    }
};

// GET /api/ai/status - which AI cards a manager's screens should show. No model or key details.
const getStatus = async (req, res) => {
    try {
        const settings = await ai.getSettings();
        const on = ai.configured() && settings.enabled;
        res.json({
            available: on,
            features: Object.fromEntries(ai.FEATURES.map((f) => [f, on && settings[f] !== false])),
        });
    } catch (error) { fail(res, error); }
};

// GET /api/ai/settings (admin)
const getSettings = async (req, res) => {
    try {
        const [settings, usage] = await Promise.all([ai.getSettings(), ai.monthUsage()]);
        const { briefingSentDay, ...shown } = settings;
        res.json({ settings: shown, configured: ai.configured(), usage, lastBriefingSent: briefingSentDay });
    } catch (error) { fail(res, error); }
};

// PUT /api/ai/settings (admin)
const putSettings = async (req, res) => {
    try {
        const { settings, error } = await ai.updateSettings(req.body);
        if (error) return res.status(400).json({ message: error });
        const { briefingSentDay, ...shown } = settings;
        res.json({ settings: shown });
    } catch (error) { fail(res, error); }
};

module.exports = { getPageBrief, postChat, getBriefing, getDepartmentHealth, getProjectHealth, explainReport, getStatus, getSettings, putSettings, reportKey, BRIEFING_TASK };
