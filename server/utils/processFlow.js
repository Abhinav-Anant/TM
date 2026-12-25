/**
 * The rules of a process, with no database: what makes a template valid, which way a finished step leads,
 * what runs next and who has to approve. A process is a graph without loops; "sent back" is handled by the
 * task's own review step, not by an edge that goes backwards.
 */
const FIELD_TYPES = ['text', 'longtext', 'number', 'date', 'choice', 'yesno', 'file'];
const OPS = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte'];
const ASSIGNEE_TYPES = ['user', 'departmentHead', 'starter'];
const APPROVER_TYPES = ['user', 'departmentHead', 'admin'];
const PRIORITIES = ['Low', 'Medium', 'High', 'Urgent'];
const MAX_STEPS = 40;
const MAX_FIELDS = 20;
const MAX_FILES = 10;

const isId = (v) => /^[0-9a-f]{24}$/i.test(String(v || ''));
const text = (v, max) => String(v ?? '').trim().slice(0, max);
const slug = (v) => text(v, 60).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const num = (v) => (v === '' || v === null || v === undefined ? NaN : Number(v));
const isBlank = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/** True when `values[when.field]` passes the comparison. A blank value passes nothing but "is not". */
const matches = (when, values = {}) => {
    const actual = values[when.field];
    if (isBlank(actual)) return when.op === 'ne';
    const a = num(actual);
    const b = num(when.value);
    const numeric = !Number.isNaN(a) && !Number.isNaN(b);
    const left = numeric ? a : String(actual).trim().toLowerCase();
    const right = numeric ? b : String(when.value ?? '').trim().toLowerCase();
    if (when.op === 'eq') return left === right;
    if (when.op === 'ne') return left !== right;
    if (when.op === 'gt') return left > right;
    if (when.op === 'gte') return left >= right;
    if (when.op === 'lt') return left < right;
    if (when.op === 'lte') return left <= right;
    return false;
};

/**
 * The steps a finished step leads to: every unconditional path, every path whose condition holds, and the
 * "otherwise" paths only when no condition held.
 */
const chooseNext = (step, values) => {
    const next = step.next || [];
    const matched = next.filter((e) => e.when && matches(e.when, values));
    return next
        .filter((e) => (e.when ? matched.includes(e) : e.otherwise ? matched.length === 0 : true))
        .map((e) => e.to);
};

/**
 * Moves every waiting step on as far as it can go. A step starts once all the steps leading to it are finished
 * or skipped and at least one of them actually leads here; with none it is skipped (and so are its own dead ends).
 * Mutates step.state; returns the steps that have just become active.
 */
const settle = (steps) => {
    const started = [];
    let moved = true;
    while (moved) {
        moved = false;
        for (const step of steps) {
            if (step.state !== 'waiting') continue;
            const incoming = steps.filter((s) => (s.next || []).some((e) => e.to === step.key));
            if (incoming.some((s) => s.state === 'waiting' || s.state === 'active')) continue;
            const reached = !incoming.length || incoming.some((s) => s.state === 'done' && (s.taken || []).includes(step.key));
            step.state = reached ? 'active' : 'skipped';
            if (reached) started.push(step);
            moved = true;
        }
    }
    return started;
};

const finished = (steps) => steps.every((s) => s.state === 'done' || s.state === 'skipped');

/** Every answer given so far in the run, by field key (keys are unique across a template). */
const allValues = (steps) => Object.assign({}, ...steps.map((s) => s.values || {}));

/** The first approval rule that applies to this step, or null when nobody has to approve. */
const approvalRule = (step, values, departmentId) => (step.approvals || []).find((rule) =>
    (!rule.department || String(rule.department) === String(departmentId || '')) && (!rule.when || matches(rule.when, values))) || null;

/** Required form fields still empty, as labels. */
const missingFields = (step, values = {}) => (step.fields || []).filter((f) => f.required && isBlank(values[f.key])).map((f) => f.label);

/**
 * Checks and tidies form answers for a step (file fields are checked by the caller, which knows the uploads).
 * Returns { values } holding only the fields sent, or { error }.
 */
const cleanValues = (step, input = {}) => {
    const values = {};
    for (const field of step.fields || []) {
        if (!(field.key in input) || field.type === 'file') continue;
        const raw = input[field.key];
        if (isBlank(raw)) { values[field.key] = ''; continue; }
        if (field.type === 'number') {
            if (Number.isNaN(num(raw))) return { error: `${field.label} must be a number` };
            values[field.key] = num(raw);
        } else if (field.type === 'date') {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(String(raw))) return { error: `${field.label} must be a date` };
            values[field.key] = String(raw);
        } else if (field.type === 'choice') {
            if (!field.options.includes(String(raw))) return { error: `${field.label} must be one of ${field.options.join(', ')}` };
            values[field.key] = String(raw);
        } else if (field.type === 'yesno') {
            if (!['yes', 'no'].includes(String(raw))) return { error: `${field.label} must be yes or no` };
            values[field.key] = String(raw);
        } else values[field.key] = text(raw, field.type === 'longtext' ? 5000 : 300);
    }
    return { values };
};

const cleanCondition = (when, fields, where) => {
    if (!when || !when.field) return { when: null };
    const field = fields.get(when.field);
    if (!field) return { error: `${where}: the condition uses a field that is not on this step or an earlier one` };
    if (field.type === 'file') return { error: `${where}: a file field cannot be used in a condition` };
    if (!OPS.includes(when.op)) return { error: `${where}: pick how to compare` };
    const value = text(when.value, 300);
    if (value === '') return { error: `${where}: the condition needs a value` };
    if (['gt', 'gte', 'lt', 'lte'].includes(when.op) && Number.isNaN(num(value))) return { error: `${where}: "more than" and "less than" need a number` };
    return { when: { field: field.key, op: when.op, value } };
};

const cleanPerson = (input, types, fallback, where) => {
    const type = input?.type || fallback;
    if (!types.includes(type)) return { error: `${where}: pick who does it` };
    if (type === 'user') {
        if (!isId(input.user)) return { error: `${where}: pick a person` };
        return { person: { type, user: String(input.user), department: null } };
    }
    const department = type === 'departmentHead' && isId(input?.department) ? String(input.department) : null;
    return { person: { type, user: null, department } };
};

/** Keys of every step that leads (directly or not) to `key`. */
const ancestorsOf = (steps, key, seen = new Set()) => {
    for (const s of steps) {
        if (seen.has(s.key) || !(s.next || []).some((e) => e.to === key)) continue;
        seen.add(s.key);
        ancestorsOf(steps, s.key, seen);
    }
    return seen;
};

const hasLoop = (steps) => steps.some((s) => ancestorsOf(steps, s.key).has(s.key));

/** Returns { template: { name, description, active, steps } } with everything normalised, or { error }. */
const cleanTemplate = (body = {}) => {
    const name = text(body.name, 120);
    if (!name) return { error: 'Give the process a name' };
    if (!Array.isArray(body.steps) || !body.steps.length) return { error: 'Add at least one step' };
    if (body.steps.length > MAX_STEPS) return { error: `A process can have up to ${MAX_STEPS} steps` };

    const keys = new Set();
    const fieldKeys = new Set();
    const steps = [];
    for (const input of body.steps) {
        const stepName = text(input?.name, 120);
        if (!stepName) return { error: 'Every step needs a name' };
        const key = slug(input.key) || slug(stepName);
        if (!key || keys.has(key)) return { error: `Two steps share the id "${key}"` };
        keys.add(key);
        const where = `Step "${stepName}"`;

        const assignee = cleanPerson(input.assignee, ASSIGNEE_TYPES, 'starter', where);
        if (assignee.error) return assignee;

        const dueHours = num(input.dueHours ?? 24);
        const escalateHours = num(input.escalateHours ?? 24);
        if (!(dueHours > 0 && dueHours <= 8760)) return { error: `${where}: the time limit must be between 1 hour and a year` };
        if (!(escalateHours > 0 && escalateHours <= 8760)) return { error: `${where}: the hours before admins are told must be more than 0` };

        const fields = [];
        for (const f of (Array.isArray(input.fields) ? input.fields : [])) {
            const label = text(f?.label, 80);
            if (!label) return { error: `${where}: every form field needs a label` };
            const fieldKey = slug(f.key) || slug(label);
            if (!fieldKey || fieldKeys.has(fieldKey)) return { error: `${where}: another field is already called "${label}". Field names must differ across the process.` };
            fieldKeys.add(fieldKey);
            if (!FIELD_TYPES.includes(f.type)) return { error: `${where}: field "${label}" has no type` };
            const options = f.type === 'choice' ? [...new Set((f.options || []).map((o) => text(o, 80)).filter(Boolean))] : [];
            if (f.type === 'choice' && options.length < 2) return { error: `${where}: field "${label}" needs at least two choices` };
            fields.push({ key: fieldKey, label, type: f.type, required: Boolean(f.required), options });
        }
        if (fields.length > MAX_FIELDS) return { error: `${where}: up to ${MAX_FIELDS} fields` };

        steps.push({
            key, name: stepName, description: text(input.description, 2000),
            position: { x: Math.max(0, Math.round(num(input.position?.x) || 0)), y: Math.max(0, Math.round(num(input.position?.y) || 0)) },
            assignee: assignee.person, dueHours, escalateHours,
            priority: PRIORITIES.includes(input.priority) ? input.priority : 'Medium',
            checklist: (Array.isArray(input.checklist) ? input.checklist : []).map((c) => text(c, 200)).filter(Boolean).slice(0, 30),
            fields,
            approvals: Array.isArray(input.approvals) ? input.approvals.slice(0, 10) : [],
            next: Array.isArray(input.next) ? input.next.slice(0, MAX_STEPS) : [],
        });
    }

    for (const step of steps) {
        const seen = new Set();
        for (const edge of step.next) {
            if (!keys.has(edge?.to) || edge.to === step.key || seen.has(edge.to)) return { error: `Step "${step.name}": a path leads nowhere or is repeated` };
            seen.add(edge.to);
        }
    }
    if (hasLoop(steps)) return { error: 'The paths form a loop. A process has to move forwards; use an approval step to send work back.' };

    // Conditions may only ask about what is known when the step finishes.
    for (const step of steps) {
        const known = ancestorsOf(steps, step.key);
        known.add(step.key);
        const fields = new Map(steps.filter((s) => known.has(s.key)).flatMap((s) => s.fields.map((f) => [f.key, f])));
        const next = [];
        for (const edge of step.next) {
            const { when, error } = cleanCondition(edge.when, fields, `Step "${step.name}"`);
            if (error) return { error };
            next.push({ to: edge.to, when, otherwise: !when && Boolean(edge.otherwise) });
        }
        step.next = next;
        const approvals = [];
        for (const rule of step.approvals) {
            const where = `Step "${step.name}" approval`;
            const { when, error } = cleanCondition(rule?.when, fields, where);
            if (error) return { error };
            const approver = cleanPerson(rule.approver, APPROVER_TYPES, 'departmentHead', where);
            if (approver.error) return approver;
            approvals.push({ when, department: isId(rule.department) ? String(rule.department) : null, approver: approver.person });
        }
        step.approvals = approvals;
    }

    return { template: { name, description: text(body.description, 2000), active: body.active !== false, steps } };
};

module.exports = {
    FIELD_TYPES, OPS, MAX_FILES, matches, chooseNext, settle, finished, allValues, approvalRule, missingFields,
    cleanValues, cleanTemplate, ancestorsOf,
};
