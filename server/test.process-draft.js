// An AI answer (utils/processDraft.js) must become a process that saves, whatever it gets wrong.
const assert = require('assert');
const draft = require('./utils/processDraft.js');

const people = [{ _id: 'a'.repeat(24), name: 'Ravi Kumar', role: 'member' }, { _id: 'b'.repeat(24), name: 'Asha Rao', role: 'admin' }];
const departments = [{ _id: 'd'.repeat(24), name: 'Field' }];
const names = { people, departments };
const none = { field: '', op: '', value: '' };
const step = (key, extra = {}) => ({
    key, name: key, instructions: '', assignee: { type: 'starter', person: '', department: '' }, dueHours: 24,
    priority: 'Medium', checklist: [], fields: [], approvals: [], next: [], ...extra,
});
const to = (key, extra = {}) => ({ to: key, ...none, otherwise: false, ...extra });

const good = draft.fromDraft({
    name: 'Install', description: '', notes: ['Guessed the time limits'],
    steps: [
        step('Survey', {
            assignee: { type: 'user', person: 'ravi', department: '' },
            fields: [{ key: 'cost', label: 'Cost', type: 'number', required: true, options: [] }],
            approvals: [{ field: 'cost', op: 'gt', value: '10000', onlyDepartment: '', approver: 'admin', person: '' }],
            next: [to('cable')],
        }),
        step('cable', { assignee: { type: 'departmentHead', person: '', department: 'field' } }),
    ],
}, names);
assert.ok(good.template, good.error);
const [survey, cable] = good.template.steps;
assert.strictEqual(survey.assignee.user, people[0]._id);
assert.strictEqual(survey.next[0].to, 'cable');
assert.strictEqual(survey.approvals[0].when.value, '10000');
assert.strictEqual(cable.assignee.department, departments[0]._id);
assert.strictEqual(good.template.active, false, 'a new draft is not startable until the admin says so');
assert.deepStrictEqual(good.notes, ['Guessed the time limits']);

// Wrong names, a loop, a path to nowhere, a condition on nothing and a one-choice list are all repaired.
const messy = draft.fromDraft({
    name: '', description: '', notes: [],
    steps: [
        step('a', {
            assignee: { type: 'user', person: 'Nobody', department: '' }, dueHours: -5,
            fields: [{ key: 'kind', label: 'Kind', type: 'choice', required: true, options: ['one'] }],
            next: [to('b', { field: 'missing', op: 'eq', value: '1' }), to('zzz')],
        }),
        step('b', { next: [to('a')] }),
        step('a', { approvals: [{ ...none, onlyDepartment: 'Nowhere', approver: 'user', person: 'x' }] }),
    ],
}, names);
assert.ok(messy.template, messy.error);
const [a, b, again] = messy.template.steps;
assert.strictEqual(a.assignee.type, 'starter');
assert.strictEqual(a.dueHours, 1);
assert.strictEqual(a.fields[0].type, 'text');
assert.deepStrictEqual(a.next, [{ to: 'b', when: null, otherwise: false }]);
assert.deepStrictEqual(b.next, []);
assert.strictEqual(again.key, 'a-2');
assert.strictEqual(again.approvals[0].approver.type, 'admin');
assert.strictEqual(messy.notes.length, 5, messy.notes.join(' | '));

assert.match(draft.fromDraft({ name: 'x', steps: [], notes: [] }, names).error, /No steps/);

// Changing a process: what the AI was not told about survives, and names go out in place of ids.
const current = { ...good.template, active: true, steps: good.template.steps.map((s) => ({ ...s, escalateHours: 6 })) };
const shape = draft.toShape(current, names);
assert.strictEqual(shape.steps[0].assignee.person, 'Ravi Kumar');
assert.ok(!JSON.stringify(shape).includes(people[0]._id), 'no ids are sent');
const changed = draft.fromDraft({ ...shape, notes: [] }, { ...names, current });
assert.deepStrictEqual(changed.template, current);

console.log('process drafts: all checks passed');
