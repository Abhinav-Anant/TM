/**
 * The check an admin sees before saving a design. Plain code, no AI: "fix" is something that stops the
 * process being saved, "look" is something that is allowed but is often a mistake.
 */
const blank = (v) => !String(v ?? '').trim();
const hours = (v) => Number(v) > 0 && Number(v) <= 8760;
const OPPOSITE = { eq: 'ne', ne: 'eq', gt: 'lte', lte: 'gt', gte: 'lt', lt: 'gte' };

/** True when, whatever is filled in, at least one of these conditions holds. */
const alwaysOneHolds = (conditions, fields) => conditions.some((a) => {
  const field = fields.get(a.field);
  if (!field?.required) return false;
  if (conditions.some((b) => b.field === a.field && b.op === OPPOSITE[a.op] && String(b.value) === String(a.value))) return true;
  const answers = field.type === 'yesno' ? ['yes', 'no'] : field.type === 'choice' ? field.options || [] : [];
  return answers.length > 0 && answers.every((answer) => conditions.some((b) => b.field === a.field && b.op === 'eq' && String(b.value) === String(answer).trim()));
});

/** `people` is the list of active members, or empty while it loads. Returns [{ level, step, text }]. */
export const checkProcess = (template, people = []) => {
  const found = [];
  const add = (level, step, text) => found.push({ level, step, text });
  const steps = template.steps || [];
  const fields = new Map(steps.flatMap((s) => (s.fields || []).map((f) => [f.key, f])));
  const known = new Set(people.map((p) => p._id));

  if (blank(template.name)) add('fix', null, 'Give the process a name.');
  if (!steps.length) add('fix', null, 'Add at least one step.');

  steps.forEach((s, index) => {
    const name = blank(s.name) ? `Step ${index + 1}` : `"${s.name.trim()}"`;
    const say = (level, text) => add(level, s.key, `${name}: ${text}`);
    const person = (who, role) => {
      if (who?.type !== 'user') return;
      if (!who.user) say('fix', `choose who ${role}.`);
      else if (known.size && !known.has(who.user)) say('look', `the person who ${role} is no longer an active member.`);
    };

    if (blank(s.name)) say('fix', 'give it a name.');
    person(s.assignee, 'does it');
    if (!hours(s.dueHours)) say('fix', 'set a time limit between 1 hour and a year.');
    if (!hours(s.escalateHours)) say('fix', 'say after how many more hours the admins are told.');
    for (const f of s.fields || []) {
      if (blank(f.label)) say('fix', 'a form field has no label.');
      if (f.type === 'choice' && (f.options || []).filter((o) => !blank(o)).length < 2) say('fix', `"${f.label || 'field'}" needs at least two choices.`);
    }
    for (const rule of s.approvals || []) person(rule.approver, 'approves it');

    const conditions = [...(s.next || []), ...(s.approvals || [])].map((x) => x.when).filter(Boolean);
    if (conditions.some((c) => blank(c.value))) say('fix', 'a condition needs a value.');
    const optional = [...new Set(conditions.map((c) => fields.get(c.field)).filter((f) => f && !f.required).map((f) => f.label || 'a field'))];
    for (const label of optional) say('look', `a condition uses "${label}", which can be left empty. Make it required.`);

    const next = s.next || [];
    if (next.length && next.every((e) => e.when) && !alwaysOneHolds(next.map((e) => e.when), fields)) {
      say('look', 'if no condition holds, nothing follows this step and that branch ends here.');
    }
    if (index > 0 && !steps.some((other) => (other.next || []).some((e) => e.to === s.key))) {
      say('look', 'no path leads to it, so it starts as soon as the process starts.');
    }
  });

  if (steps.length > 2 && steps.every((s) => s.assignee?.type === 'starter')) {
    add('look', null, 'Every step goes to whoever starts the process. Set who does each one if others are involved.');
  }
  return found;
};

/** What a step says, in a form two versions of it can be compared by. */
const meaning = (s) => JSON.stringify([
  s.name, s.description || '', s.assignee?.type, s.assignee?.user || '', s.assignee?.department || '',
  Number(s.dueHours), s.priority, s.checklist || [],
  (s.fields || []).map((f) => [f.label, f.type, Boolean(f.required), f.options || []]),
  (s.approvals || []).map((a) => [a.department || '', a.when?.field, a.when?.op, String(a.when?.value ?? ''), a.approver?.type, a.approver?.user || '', a.approver?.department || '']),
  (s.next || []).map((e) => [e.to, e.when?.field, e.when?.op, String(e.when?.value ?? ''), Boolean(e.otherwise)]).sort(),
]);

/** Which steps a change added, removed or altered, by name. */
export const diffSteps = (before, after) => {
  const was = new Map(before.map((s) => [s.key, s]));
  const now = new Set(after.map((s) => s.key));
  return {
    added: after.filter((s) => !was.has(s.key)).map((s) => s.name),
    removed: before.filter((s) => !now.has(s.key)).map((s) => s.name),
    changed: after.filter((s) => was.has(s.key) && meaning(was.get(s.key)) !== meaning(s)).map((s) => s.name),
  };
};
