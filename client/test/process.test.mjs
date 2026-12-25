// node client/test/process.test.mjs - the ready-made designs and the check shown before saving.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { PROCESS_TEMPLATES } from '../src/utils/processTemplates.js';
import { checkProcess, diffSteps } from '../src/utils/processCheck.js';

const flow = createRequire(import.meta.url)('../../server/utils/processFlow.js');

// Every ready-made design saves as it is, and the check has nothing to say about it.
for (const template of PROCESS_TEMPLATES) {
  const { template: saved, error } = flow.cleanTemplate(template);
  assert.ok(saved, `${template.name}: ${error}`);
  const found = checkProcess(saved);
  assert.deepEqual(found, [], `${template.name}: ${JSON.stringify(found)}`);
}

const step = (key, extra = {}) => ({ key, name: key, assignee: { type: 'departmentHead' }, dueHours: 24, escalateHours: 24, fields: [], approvals: [], next: [], checklist: [], ...extra });
const texts = (template, people) => checkProcess(template, people).map((f) => `${f.level} ${f.text}`).join('\n');

let out = texts({ name: '', steps: [step('a', { assignee: { type: 'user' }, dueHours: '' }), step('b')] });
assert.match(out, /fix Give the process a name/);
assert.match(out, /fix "a": choose who does it/);
assert.match(out, /fix "a": set a time limit/);
assert.match(out, /look "b": no path leads to it/);

const choice = { key: 'c', label: 'Kind', type: 'choice', required: true, options: ['x', 'y'] };
const branch = (...values) => ({ name: 'p', steps: [step('a', { fields: [choice], next: values.map((v, i) => ({ to: `s${i}`, when: { field: 'c', op: 'eq', value: v } })) }), ...values.map((_, i) => step(`s${i}`))] });
assert.match(texts(branch('x')), /nothing follows/);
assert.equal(texts(branch('x', 'y')), '');
assert.match(texts({ name: 'p', steps: [step('a', { assignee: { type: 'user', user: 'gone' } })] }, [{ _id: 'here' }]), /no longer an active member/);

assert.deepEqual(diffSteps([step('a'), step('b')], [step('a', { dueHours: '24' }), step('c')]), { added: ['c'], removed: ['b'], changed: [] });
assert.deepEqual(diffSteps([step('a')], [step('a', { dueHours: 72 })]).changed, ['a']);

console.log('process designs and check: all passed');
