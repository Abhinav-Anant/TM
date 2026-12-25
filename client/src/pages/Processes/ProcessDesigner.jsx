import React, { useContext, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { LuArrowLeft, LuLayoutGrid, LuPlus, LuTrash2 } from 'react-icons/lu';
import DashboardLayout from '../../components/layouts/DashboardLayout';
import FlowCanvas, { autoLayout } from '../../components/FlowCanvas';
import axiosInstance from '../../utils/axiosInstance';
import { API_PATHS } from '../../utils/apiPaths';
import { FIELD_TYPES, OPS, hoursLabel, newId } from '../../utils/processes';
import { PROCESS_TEMPLATES } from '../../utils/processTemplates';
import { checkProcess } from '../../utils/processCheck';
import { useAiFeature } from '../../hooks/useAi';
import { UserContext } from '../../context/userContext';
import { hasModule } from '../../utils/roles';
import AiDraft from './AiDraft';
import ProcessCheck from './ProcessCheck';

const blankStep = () => ({
  key: newId('step'), name: '', description: '', position: { x: 0, y: 0 }, assignee: { type: 'starter' },
  dueHours: 24, escalateHours: 24, priority: 'Medium', checklist: [], fields: [], approvals: [], next: [],
});

const hydrate = (template) => {
  const steps = template.steps.map((s) => ({ ...blankStep(), ...s }));
  return {
    name: template.name || '', description: template.description || '', active: template.active !== false,
    steps: steps.every((s) => !s.position.x && !s.position.y) ? autoLayout(steps) : steps,
  };
};

/** Would a path from `from` to `to` send work backwards? */
const leadsTo = (steps, from, to, seen = new Set()) => {
  if (from === to) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  return (steps.find((s) => s.key === from)?.next || []).some((e) => leadsTo(steps, e.to, to, seen));
};

/** The fields a condition on `key` may ask about: this step's own and those of every step before it. */
const fieldsBefore = (steps, key) => steps.filter((s) => leadsTo(steps, s.key, key)).flatMap((s) => s.fields.filter((f) => f.type !== 'file'));

const Condition = ({ when, fields, onChange, idle }) => {
  const field = fields.find((f) => f.key === when?.field);
  const choices = field?.type === 'yesno' ? [['yes', 'Yes'], ['no', 'No']] : field?.type === 'choice' ? (field.options || []).filter(Boolean).map((o) => [o, o]) : null;
  return (
    <div className="grid grid-cols-2 gap-1.5">
      <select aria-label="Field" className="field py-1.5 text-xs col-span-2" value={when?.field || ''} onChange={(e) => onChange(e.target.value ? { field: e.target.value, op: 'eq', value: '' } : null)}>
        <option value="">{idle}</option>
        {fields.map((f) => <option key={f.key} value={f.key}>If {f.label || 'unnamed field'}</option>)}
      </select>
      {when && (
        <>
          <select aria-label="Comparison" className="field py-1.5 text-xs" value={when.op} onChange={(e) => onChange({ ...when, op: e.target.value })}>
            {OPS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
          {choices ? (
            <select aria-label="Value" className="field py-1.5 text-xs" value={when.value} onChange={(e) => onChange({ ...when, value: e.target.value })}>
              <option value="">Choose</option>
              {choices.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
          ) : (
            <input aria-label="Value" className="field py-1.5 text-xs" type={field?.type === 'number' ? 'number' : 'text'} value={when.value} onChange={(e) => onChange({ ...when, value: e.target.value })} />
          )}
        </>
      )}
    </div>
  );
};

/** Who: a person, a department head, the starter or (for approvals) any admin. */
const Person = ({ value, onChange, people, departments, types, label }) => (
  <div className="space-y-1.5">
    <select aria-label={label} className="field py-1.5 text-xs" value={value.type} onChange={(e) => onChange({ type: e.target.value })}>
      {types.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
    </select>
    {value.type === 'user' && (
      <select aria-label="Person" className="field py-1.5 text-xs" value={value.user || ''} onChange={(e) => onChange({ type: 'user', user: e.target.value })}>
        <option value="">Choose a person</option>
        {people.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
      </select>
    )}
    {value.type === 'departmentHead' && (
      <select aria-label="Which department" className="field py-1.5 text-xs" value={value.department || ''} onChange={(e) => onChange({ type: 'departmentHead', department: e.target.value || null })}>
        <option value="">Of the process's department</option>
        {departments.map((d) => <option key={d._id} value={d._id}>Of {d.name}</option>)}
      </select>
    )}
  </div>
);

const Section = ({ title, hint, children }) => (
  <fieldset className="pt-4 border-t border-white/8">
    <legend className="text-[11px] uppercase tracking-wide text-dusk pr-2">{title}</legend>
    {hint && <p className="text-[11px] text-dusk mb-2">{hint}</p>}
    <div className="space-y-2">{children}</div>
  </fieldset>
);

const RemoveButton = ({ label, onClick }) => (
  <button type="button" className="btn btn-sm px-2 shrink-0" aria-label={label} onClick={onClick}><LuTrash2 /></button>
);

/** The visual designer: steps on a canvas, joined by paths, with the chosen step's settings beside it. */
const ProcessDesigner = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const isNew = id === 'new';
  const { user } = useContext(UserContext);
  const aiOn = useAiFeature('processes');
  const [template, setTemplate] = useState(() => (isNew ? { name: '', description: '', active: true, steps: [{ ...blankStep(), position: { x: 16, y: 16 } }] } : null));
  const [selected, setSelected] = useState(null);
  const [people, setPeople] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isNew) {
      axiosInstance.get(API_PATHS.PROCESSES.TEMPLATE(id))
        .then(({ data }) => setTemplate(hydrate(data)))
        .catch((e) => toast.error(e.response?.data?.message || 'Could not load the process'));
    }
    axiosInstance.get(API_PATHS.USERS.GET_ALL_USERS)
      .then(({ data }) => setPeople((data || []).filter((u) => u.active !== false).sort((a, b) => a.name.localeCompare(b.name))))
      .catch(() => {});
    axiosInstance.get(API_PATHS.DEPARTMENTS.GET_ALL)
      .then(({ data }) => setDepartments(data.departments || data || []))
      .catch(() => {});
  }, [id, isNew]);

  if (!template) return <DashboardLayout activeMenu="Processes"><div className="skeleton h-72 mt-6" /></DashboardLayout>;

  const { steps } = template;
  const step = steps.find((s) => s.key === selected);
  const untouched = steps.length === 1 && !steps[0].name;
  // The ready-made designs are an internet provider's; a jewellery shop starts blank.
  const templates = isNew && untouched && !hasModule(user, 'jewellery') ? PROCESS_TEMPLATES : [];
  const open = (next) => { setTemplate(next); setSelected(null); };
  const setSteps = (change) => setTemplate((t) => ({ ...t, steps: change(t.steps) }));
  const patch = (key, changes) => setSteps((all) => all.map((s) => (s.key === key ? { ...s, ...changes } : s)));
  const edit = (changes) => patch(step.key, changes);
  const editItem = (list, index, changes) => edit({ [list]: step[list].map((item, i) => (i === index ? { ...item, ...changes } : item)) });
  const dropItem = (list, index) => edit({ [list]: step[list].filter((_, i) => i !== index) });

  const connect = (from, to) => {
    if (leadsTo(steps, to, from)) return toast.error('That would send the work round in a circle. Paths only go forwards.');
    setSteps((all) => all.map((s) => (s.key === from && !s.next.some((e) => e.to === to) ? { ...s, next: [...s.next, { to, when: null }] } : s)));
    setSelected(from);
  };

  // A new step follows the chosen one, so a straight run of steps is just "add, add, add".
  const addStep = () => {
    const after = step || steps[steps.length - 1];
    const added = blankStep();
    const x = after ? after.position.x + 272 : 16;
    let y = after ? after.position.y : 16;
    while (steps.some((s) => Math.abs(s.position.x - x) < 200 && Math.abs(s.position.y - y) < 68)) y += 96;
    added.position = { x, y };
    setSteps((all) => [...all.map((s) => (s.key === after?.key ? { ...s, next: [...s.next, { to: added.key, when: null }] } : s)), added]);
    setSelected(added.key);
  };

  const removeStep = () => {
    setSteps((all) => all.filter((s) => s.key !== step.key).map((s) => ({ ...s, next: s.next.filter((e) => e.to !== step.key) })));
    setSelected(null);
  };

  const save = async () => {
    setSaving(true);
    try {
      if (isNew) await axiosInstance.post(API_PATHS.PROCESSES.TEMPLATES, template);
      else await axiosInstance.put(API_PATHS.PROCESSES.TEMPLATE(id), template);
      toast.success('Process saved');
      navigate('/processes');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not save the process');
    } finally {
      setSaving(false);
    }
  };

  const nameOf = (key) => steps.find((s) => s.key === key)?.name || 'Unnamed step';
  const who = (s) => {
    if (s.assignee.type === 'user') return people.find((p) => p._id === s.assignee.user)?.name || 'Choose a person';
    return s.assignee.type === 'starter' ? 'Whoever starts it' : 'Department head';
  };
  const edgeLabel = (edge) => (edge.otherwise ? 'otherwise' : edge.when ? `${OPS.find(([v]) => v === edge.when.op)?.[1]} ${edge.when.value || '…'}` : '');

  return (
    <DashboardLayout activeMenu="Processes">
      <div className="py-6">
        <Link to="/processes" className="btn btn-sm"><LuArrowLeft /> All processes</Link>
        <div className="flex flex-wrap items-end gap-3 mt-4">
          <div className="grow min-w-56">
            <label className="field-label" htmlFor="tpl-name">Process name</label>
            <input id="tpl-name" className="field w-full" maxLength={120} value={template.name} placeholder="e.g. New internet connection" onChange={(e) => setTemplate({ ...template, name: e.target.value })} />
          </div>
          <div className="grow-[2] min-w-56">
            <label className="field-label" htmlFor="tpl-desc">Description (optional)</label>
            <input id="tpl-desc" className="field w-full" value={template.description} onChange={(e) => setTemplate({ ...template, description: e.target.value })} />
          </div>
          <label className="flex items-center gap-2 text-xs text-mist cursor-pointer pb-2.5">
            <input type="checkbox" checked={template.active} onChange={(e) => setTemplate({ ...template, active: e.target.checked })} /> Can be started
          </label>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving' : 'Save process'}</button>
        </div>

        {aiOn && (
          <AiDraft template={template} blank={untouched} onDraft={(draft) => open(hydrate({ ...draft, steps: autoLayout(draft.steps) }))} onUndo={open} />
        )}

        {templates.length > 0 && (
          <section className="mt-4" aria-labelledby="ready-made">
            <h3 id="ready-made" className="text-[11px] uppercase tracking-wide text-dusk">Or start from a ready-made one</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 mt-2">
              {templates.map((t) => (
                <button key={t.name} type="button" className="panel p-4 text-left cursor-pointer hover:bg-white/5"
                  onClick={() => open(hydrate({ ...t, steps: autoLayout(t.steps.map((s) => ({ ...blankStep(), ...s }))) }))}>
                  <span className="block text-sm font-medium text-beam">{t.name}</span>
                  <span className="block text-xs text-mist mt-1">{t.description}</span>
                  <span className="block text-[11px] text-dusk mt-2">{t.steps.length} steps</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {!(isNew && untouched && !template.name) && <ProcessCheck found={checkProcess(template, people)} onPick={setSelected} />}

        <div className="flex flex-wrap items-center gap-2 mt-4">
          <button type="button" className="btn btn-sm" onClick={addStep}><LuPlus /> Add step</button>
          <button type="button" className="btn btn-sm" onClick={() => setSteps(autoLayout)}><LuLayoutGrid /> Tidy up</button>
          <p className="text-xs text-dusk">Drag a step to move it. Drag its orange dot onto another step to join them.</p>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_380px] gap-4 mt-3 items-start">
          <FlowCanvas
            steps={steps} selected={selected} onSelect={setSelected}
            onMove={(key, position) => patch(key, { position })} onConnect={connect} edgeLabel={edgeLabel}
            subtitle={(s) => `${who(s)} · ${hoursLabel(Number(s.dueHours) || 0)}`}
          />

          <aside className="panel p-5 space-y-4 xl:sticky xl:top-[89px] xl:max-h-[calc(100dvh-105px)] xl:overflow-y-auto" aria-label="Step settings">
            {!step ? <p className="text-sm text-dusk">Choose a step to say who does it, how long they have, what they fill in and where it goes next.</p> : (
              <>
                <div className="flex items-end gap-2">
                  <div className="grow">
                    <label className="field-label" htmlFor="step-name">Step name</label>
                    <input id="step-name" className="field w-full" maxLength={120} value={step.name} onChange={(e) => edit({ name: e.target.value })} />
                  </div>
                  <RemoveButton label="Delete this step" onClick={removeStep} />
                </div>
                <div>
                  <label className="field-label" htmlFor="step-desc">Instructions (optional)</label>
                  <textarea id="step-desc" rows={2} className="field w-full" value={step.description} onChange={(e) => edit({ description: e.target.value })} />
                </div>
                <div>
                  <p className="field-label">Done by</p>
                  <Person label="Done by" value={step.assignee} onChange={(assignee) => edit({ assignee })} people={people} departments={departments}
                    types={[['starter', 'Whoever starts it'], ['departmentHead', 'Department head'], ['user', 'A person']]} />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <label className="text-[11px] text-dusk">Time limit (hours)
                    <input type="number" min="1" className="field w-full mt-1" value={step.dueHours} onChange={(e) => edit({ dueHours: e.target.value })} />
                  </label>
                  <label className="text-[11px] text-dusk">Tell admins after (more hours)
                    <input type="number" min="1" className="field w-full mt-1" value={step.escalateHours} onChange={(e) => edit({ escalateHours: e.target.value })} />
                  </label>
                  <label className="text-[11px] text-dusk">Priority
                    <select className="field w-full mt-1" value={step.priority} onChange={(e) => edit({ priority: e.target.value })}>
                      {['Low', 'Medium', 'High', 'Urgent'].map((p) => <option key={p}>{p}</option>)}
                    </select>
                  </label>
                </div>
                <p className="text-[11px] text-dusk">A late step first alerts the department head of the person on it.</p>

                <Section title="Checklist" hint="Every item must be ticked before the step can be finished.">
                  {step.checklist.map((item, i) => (
                    <div key={i} className="flex gap-1.5">
                      <input aria-label={`Checklist item ${i + 1}`} className="field py-1.5 text-xs grow" value={item} onChange={(e) => edit({ checklist: step.checklist.map((c, j) => (j === i ? e.target.value : c)) })} />
                      <RemoveButton label="Remove item" onClick={() => dropItem('checklist', i)} />
                    </div>
                  ))}
                  <button type="button" className="btn btn-sm" onClick={() => edit({ checklist: [...step.checklist, ''] })}><LuPlus /> Item</button>
                </Section>

                <Section title="Form" hint="What has to be recorded on this step.">
                  {step.fields.map((f, i) => (
                    <div key={f.key} className="panel-sunken rounded-lg p-2 space-y-1.5">
                      <div className="flex gap-1.5">
                        <input aria-label="Field label" className="field py-1.5 text-xs grow" placeholder="Label" value={f.label} onChange={(e) => editItem('fields', i, { label: e.target.value })} />
                        <RemoveButton label="Remove field" onClick={() => dropItem('fields', i)} />
                      </div>
                      <div className="flex items-center gap-2">
                        <select aria-label="Field type" className="field py-1.5 text-xs grow" value={f.type} onChange={(e) => editItem('fields', i, { type: e.target.value })}>
                          {FIELD_TYPES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                        </select>
                        <label className="flex items-center gap-1.5 text-xs text-mist"><input type="checkbox" checked={Boolean(f.required)} onChange={(e) => editItem('fields', i, { required: e.target.checked })} /> Required</label>
                      </div>
                      {f.type === 'choice' && (
                        <input aria-label="Choices, separated by commas" className="field py-1.5 text-xs w-full" placeholder="Choices, separated by commas" value={(f.options || []).join(',')} onChange={(e) => editItem('fields', i, { options: e.target.value.split(',') })} />
                      )}
                    </div>
                  ))}
                  <button type="button" className="btn btn-sm" onClick={() => edit({ fields: [...step.fields, { key: newId('field'), label: '', type: 'text', required: false, options: [] }] })}><LuPlus /> Field</button>
                </Section>

                <Section title="Approval" hint="The first rule that fits decides who must approve. No rule fits: no approval needed.">
                  {step.approvals.map((rule, i) => (
                    <div key={i} className="panel-sunken rounded-lg p-2 space-y-1.5">
                      <div className="flex gap-1.5">
                        <select aria-label="For which department" className="field py-1.5 text-xs grow" value={rule.department || ''} onChange={(e) => editItem('approvals', i, { department: e.target.value || null })}>
                          <option value="">Any department</option>
                          {departments.map((d) => <option key={d._id} value={d._id}>Only {d.name}</option>)}
                        </select>
                        <RemoveButton label="Remove rule" onClick={() => dropItem('approvals', i)} />
                      </div>
                      <Condition idle="Always" when={rule.when} fields={fieldsBefore(steps, step.key)} onChange={(when) => editItem('approvals', i, { when })} />
                      <Person label="Approved by" value={rule.approver} onChange={(approver) => editItem('approvals', i, { approver })} people={people} departments={departments}
                        types={[['departmentHead', 'Approved by the department head'], ['admin', 'Approved by an admin'], ['user', 'Approved by a person']]} />
                    </div>
                  ))}
                  <button type="button" className="btn btn-sm" onClick={() => edit({ approvals: [...step.approvals, { department: null, when: null, approver: { type: 'departmentHead' } }] })}><LuPlus /> Approval rule</button>
                </Section>

                <Section title="Then" hint="Several paths that apply run side by side. A step that paths join waits for all of them.">
                  {step.next.map((edge, i) => (
                    <div key={edge.to} className="panel-sunken rounded-lg p-2 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs text-beam truncate">Go to {nameOf(edge.to)}</p>
                        <RemoveButton label="Remove path" onClick={() => dropItem('next', i)} />
                      </div>
                      {!edge.otherwise && <Condition idle="Always" when={edge.when} fields={fieldsBefore(steps, step.key)} onChange={(when) => editItem('next', i, { when })} />}
                      {!edge.when && (
                        <label className="flex items-center gap-1.5 text-xs text-mist"><input type="checkbox" checked={Boolean(edge.otherwise)} onChange={(e) => editItem('next', i, { otherwise: e.target.checked })} /> Only if no condition on the other paths holds</label>
                      )}
                    </div>
                  ))}
                  <select aria-label="Add a path" className="field py-1.5 text-xs w-full" value="" onChange={(e) => e.target.value && connect(step.key, e.target.value)}>
                    <option value="">Add a path to…</option>
                    {steps.filter((s) => s.key !== step.key && !step.next.some((e) => e.to === s.key) && !leadsTo(steps, s.key, step.key)).map((s) => <option key={s.key} value={s.key}>{s.name || 'Unnamed step'}</option>)}
                  </select>
                </Section>
              </>
            )}
          </aside>
        </div>
      </div>
    </DashboardLayout>
  );
};

export default ProcessDesigner;
