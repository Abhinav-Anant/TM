import React from 'react';
import { RECURRENCE_NTHS, RECURRENCE_UNITS, RECURRENCE_WEEKDAYS, describeRecurrence, nextOccurrence } from '../utils/recurrence';
import { formatDate } from '../utils/dates';

/**
 * The "Custom…" repeat panel: every N days / weeks on chosen weekdays /
 * months on a day or on the nth weekday, with a plain-English preview.
 * `rule` always carries every field so switching units keeps earlier picks.
 */
const RecurrencePicker = ({ rule, onChange, dueDate }) => {
  const set = (patch) => onChange({ ...rule, ...patch });
  const toggleDay = (day) => {
    const has = rule.weekdays.includes(day);
    set({ weekdays: has ? rule.weekdays.filter((d) => d !== day) : [...rule.weekdays, day] });
  };

  const wording = describeRecurrence('custom', rule);
  // dueDate is the form's "YYYY-MM-DD"; the server stores it as that UTC midnight.
  const next = dueDate ? nextOccurrence(`${dueDate}T00:00:00Z`, rule) : null;

  return (
    <div className="panel-sunken rounded-xl p-4 space-y-4" role="group" aria-label="Custom repeat">
      <div className="flex flex-wrap items-center gap-2 text-sm text-beam">
        <label htmlFor="repeat-every">Every</label>
        <input
          id="repeat-every" type="number" min={1} max={99} className="field w-20"
          value={rule.every}
          onChange={({ target }) => set({ every: target.value === '' ? '' : Number(target.value) })}
        />
        <select aria-label="Repeat unit" className="field w-auto" value={rule.unit} onChange={({ target }) => set({ unit: target.value })}>
          {RECURRENCE_UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
        </select>
      </div>

      {rule.unit === 'week' && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="On these days">
          {RECURRENCE_WEEKDAYS.map((d) => {
            const on = rule.weekdays.includes(d.value);
            return (
              <button
                key={d.value} type="button" aria-pressed={on} aria-label={d.name}
                onClick={() => toggleDay(d.value)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${on ? 'bg-signal text-ink' : 'bg-white/6 text-mist hover:text-beam'}`}
              >
                {d.label}
              </button>
            );
          })}
        </div>
      )}

      {rule.unit === 'month' && (
        <div className="space-y-2 text-sm text-beam">
          <label className="flex flex-wrap items-center gap-2 cursor-pointer">
            <input type="radio" name="repeat-month-mode" checked={rule.monthMode === 'day'} onChange={() => set({ monthMode: 'day' })} />
            On day
            <input
              type="number" min={1} max={31} aria-label="Day of the month" className="field w-20"
              value={rule.monthDay}
              onFocus={() => set({ monthMode: 'day' })}
              onChange={({ target }) => set({ monthMode: 'day', monthDay: target.value === '' ? '' : Number(target.value) })}
            />
          </label>
          <label className="flex flex-wrap items-center gap-2 cursor-pointer">
            <input type="radio" name="repeat-month-mode" checked={rule.monthMode === 'weekday'} onChange={() => set({ monthMode: 'weekday' })} />
            On the
            <select aria-label="Week of the month" className="field w-auto" value={rule.nth}
              onChange={({ target }) => set({ monthMode: 'weekday', nth: Number(target.value) })}>
              {RECURRENCE_NTHS.map((n) => <option key={n.value} value={n.value}>{n.label}</option>)}
            </select>
            <select aria-label="Weekday" className="field w-auto" value={rule.weekday}
              onChange={({ target }) => set({ monthMode: 'weekday', weekday: Number(target.value) })}>
              {RECURRENCE_WEEKDAYS.map((d) => <option key={d.value} value={d.value}>{d.name}</option>)}
            </select>
          </label>
        </div>
      )}

      <p className="text-xs text-dusk" aria-live="polite">
        {wording
          ? <>{wording}.{' '}{next ? `After the due date, the next one is ${formatDate(next)}.` : 'Set a due date to see when the next one falls.'}</>
          : rule.unit === 'week' ? 'Pick at least one day.' : 'Enter a number from 1 to 99 (and a day from 1 to 31).'}
      </p>
    </div>
  );
};

export default RecurrencePicker;
