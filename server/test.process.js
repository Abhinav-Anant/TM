// The rules of a process (utils/processFlow.js): which way it goes, what waits for what, what is refused.
const assert = require('assert');
const flow = require('./utils/processFlow.js');

const connection = {
    name: 'New connection',
    steps: [
        { key: 'survey', name: 'Site survey', fields: [{ label: 'Feasible', type: 'yesno', required: true }, { label: 'Metres of fibre', type: 'number' }],
            next: [
                { to: 'fibre', when: { field: 'feasible', op: 'eq', value: 'yes' } },
                { to: 'router', when: { field: 'feasible', op: 'eq', value: 'yes' } },
                { to: 'sorry', otherwise: true },
            ],
            approvals: [{ when: { field: 'metres-of-fibre', op: 'gt', value: 500 }, approver: { type: 'admin' } }] },
        { key: 'fibre', name: 'Lay fibre', next: [{ to: 'activate' }] },
        { key: 'router', name: 'Install router', next: [{ to: 'activate' }] },
        { key: 'activate', name: 'Activate', next: [{ to: 'bill' }] },
        { key: 'sorry', name: 'Tell the customer', next: [{ to: 'bill' }] },
        { key: 'bill', name: 'Billing' },
    ],
};

const cleaned = flow.cleanTemplate(connection);
assert.ok(cleaned.template, cleaned.error);
const fresh = () => cleaned.template.steps.map((s) => ({ ...s, state: 'waiting', taken: [], values: {} }));
const keys = (steps) => steps.map((s) => s.key);
const finish = (steps, key, values = {}) => {
    const step = steps.find((s) => s.key === key);
    assert.strictEqual(step.state, 'active', `${key} is not active`);
    step.values = values;
    step.state = 'done';
    step.taken = flow.chooseNext(step, flow.allValues(steps));
    return keys(flow.settle(steps));
};

// Feasible: two steps run side by side and activation waits for both.
let steps = fresh();
assert.deepStrictEqual(keys(flow.settle(steps)), ['survey']);
assert.deepStrictEqual(finish(steps, 'survey', { feasible: 'yes' }), ['fibre', 'router']);
assert.strictEqual(steps.find((s) => s.key === 'sorry').state, 'skipped');
assert.deepStrictEqual(finish(steps, 'fibre'), []);
assert.deepStrictEqual(finish(steps, 'router'), ['activate']);
assert.deepStrictEqual(finish(steps, 'activate'), ['bill']);
assert.strictEqual(flow.finished(steps), false);
finish(steps, 'bill');
assert.strictEqual(flow.finished(steps), true);

// Not feasible: the other path, and the skipped one does not hold up what joins after it.
steps = fresh();
flow.settle(steps);
assert.deepStrictEqual(finish(steps, 'survey', { feasible: 'no' }), ['sorry']);
assert.strictEqual(steps.find((s) => s.key === 'activate').state, 'skipped');
assert.deepStrictEqual(finish(steps, 'sorry'), ['bill']);

// Approval rules.
const survey = cleaned.template.steps[0];
assert.strictEqual(flow.approvalRule(survey, { 'metres-of-fibre': 400 }, null), null);
assert.strictEqual(flow.approvalRule(survey, { 'metres-of-fibre': '900' }, null).approver.type, 'admin');
assert.strictEqual(flow.approvalRule({ approvals: [{ department: 'a', approver: {} }] }, {}, 'b'), null);

assert.strictEqual(flow.matches({ field: 'x', op: 'eq', value: 'Yes' }, { x: 'yes' }), true);
assert.strictEqual(flow.matches({ field: 'x', op: 'lt', value: '10' }, {}), false);

// Forms.
assert.deepStrictEqual(flow.missingFields(survey, {}), ['Feasible']);
assert.strictEqual(flow.cleanValues(survey, { 'metres-of-fibre': 'lots' }).error, 'Metres of fibre must be a number');
assert.deepStrictEqual(flow.cleanValues(survey, { 'metres-of-fibre': '12', unknown: 1 }).values, { 'metres-of-fibre': 12 });

// What a template may not be.
const bad = (steps, pattern) => assert.match(flow.cleanTemplate({ name: 'x', steps }).error || '', pattern);
bad([], /at least one step/);
bad([{ name: 'a', next: [{ to: 'b' }] }, { name: 'b', next: [{ to: 'a' }] }], /loop/);
bad([{ name: 'a', next: [{ to: 'zzz' }] }], /leads nowhere/);
bad([{ name: 'a', assignee: { type: 'user' } }], /pick a person/);
bad([{ name: 'a' }, { name: 'a' }], /share the id/);
// A condition cannot ask about something recorded later.
bad([{ name: 'a', next: [{ to: 'b', when: { field: 'late', op: 'eq', value: '1' } }] }, { name: 'b', fields: [{ label: 'late', type: 'text' }] }], /earlier one/);

console.log('process rules: all checks passed');
