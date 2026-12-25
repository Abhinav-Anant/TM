import React, { useContext, useEffect, useMemo, useState } from 'react';
import { UserContext } from '../context/userContext';
import toast from 'react-hot-toast';
import Modal from './layouts/Modal';
import axiosInstance from '../utils/axiosInstance';
import { API_PATHS } from '../utils/apiPaths';
import { addDays, dayKey, formatDate, isoToIstInput, istInputToIso, startOfDay, toDate } from '../utils/dates';
import { spanText } from '../utils/bookings';

const HOUR_MS = 36e5;

/** Default slot: the next full hour today, or 10:00 on a future day. */
const defaultSlot = (day) => {
  const now = Date.now();
  let start = day && dayKey(day) > dayKey(new Date()) ? toDate(day).getTime() + 10 * HOUR_MS : Math.ceil(now / HOUR_MS) * HOUR_MS;
  if (start < now) start = Math.ceil(now / HOUR_MS) * HOUR_MS;
  return { start: isoToIstInput(start), end: isoToIstInput(start + HOUR_MS) };
};

/**
 * Book a resource: pick it, the time and the purpose. Shows what already holds that resource on those days,
 * so people choose a free slot instead of finding out from an error.
 */
// `resourceId`: start with this one chosen (clicked on the office plan).
const BookingForm = ({ isOpen, onClose, onBooked, day, resourceId }) => {
  const [resources, setResources] = useState([]);
  const [form, setForm] = useState({ resource: '', start: '', end: '', purpose: '' });
  const [taken, setTaken] = useState([]);
  const [saving, setSaving] = useState(false);
  const { user } = useContext(UserContext);

  useEffect(() => {
    if (!isOpen) return;
    setForm((f) => ({ ...f, ...defaultSlot(day), purpose: '' }));
    axiosInstance.get(API_PATHS.RESOURCES.BASE)
      .then(({ data }) => {
        setResources(data.resources || []);
        // Keep the last choice; otherwise start on a room, the thing booked most.
        const first = data.resources.find((r) => r.type === 'Room') || data.resources[0];
        setForm((f) => {
          const wanted = [resourceId, f.resource].find((id) => id && data.resources.some((r) => r._id === id));
          return { ...f, resource: wanted || first?._id || '' };
        });
      })
      .catch(() => toast.error('Could not load resources'));
  }, [isOpen, day, resourceId]);

  const resource = resources.find((r) => r._id === form.resource);
  // Admins and the resource's own approver are confirmed at once.
  const needsApproval = resource?.requiresApproval && user?.role !== 'admin' && resource.approver?._id !== user?._id;
  // The whole days the requested span touches.
  const windowStart = form.start ? startOfDay(istInputToIso(form.start)) : null;
  const windowEnd = form.end && form.end > form.start ? addDays(startOfDay(istInputToIso(form.end)), 1) : windowStart && addDays(windowStart, 1);

  const windowKey = `${form.resource}|${windowStart?.getTime()}|${windowEnd?.getTime()}`;
  useEffect(() => {
    if (!isOpen || !form.resource || !windowStart) return setTaken([]);
    let cancelled = false;
    axiosInstance.get(API_PATHS.BOOKINGS.BASE, { params: { resource: form.resource, start: windowStart.toISOString(), end: windowEnd.toISOString() } })
      .then(({ data }) => { if (!cancelled) setTaken(data.bookings || []); })
      .catch(() => { if (!cancelled) setTaken([]); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, windowKey]);

  const startIso = istInputToIso(form.start);
  const endIso = istInputToIso(form.end);
  const clash = useMemo(
    () => (startIso && endIso ? taken.find((b) => new Date(b.start) < new Date(endIso) && new Date(startIso) < new Date(b.end)) : null),
    [taken, startIso, endIso],
  );

  const set = (key) => (event) => {
    const value = event.target.value;
    setForm((f) => {
      const next = { ...f, [key]: value };
      // Moving the start keeps the length, so a 1-hour slot stays 1 hour.
      if (key === 'start' && f.start && f.end && value) {
        const length = new Date(istInputToIso(f.end)) - new Date(istInputToIso(f.start));
        next.end = isoToIstInput(new Date(istInputToIso(value)).getTime() + Math.max(length, HOUR_MS / 2));
      }
      return next;
    });
  };

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const { data } = await axiosInstance.post(API_PATHS.BOOKINGS.BASE, { resource: form.resource, start: startIso, end: endIso, purpose: form.purpose });
      toast.success(data.booking.status === 'pending'
        ? `Request sent to ${resource?.approver?.name || 'the approver'}. The slot is held for you meanwhile.`
        : `${resource?.name} booked`);
      onBooked?.(data.booking);
      onClose();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not book');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Book a resource">
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="field-label" htmlFor="bk-resource">Resource</label>
          <select id="bk-resource" className="field w-full" value={form.resource} onChange={set('resource')} required>
            {resources.length === 0 && <option value="">No resources yet</option>}
            {resources.map((r) => <option key={r._id} value={r._id}>{r.name}{r.location ? ` · ${r.location}` : ''}</option>)}
          </select>
          {resource && (
            <p className="text-[11px] text-dusk mt-1.5">
              {resource.type}{resource.capacity != null ? ` · up to ${resource.capacity}` : ''} · {needsApproval ? `needs approval from ${resource.approver?.name || 'an admin'}` : 'confirmed at once'}
            </p>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="field-label" htmlFor="bk-start">From</label>
            <input id="bk-start" type="datetime-local" className="field w-full" value={form.start} onChange={set('start')} required />
          </div>
          <div>
            <label className="field-label" htmlFor="bk-end">To</label>
            <input id="bk-end" type="datetime-local" className="field w-full" value={form.end} min={form.start} onChange={set('end')} required />
          </div>
        </div>
        <div>
          <label className="field-label" htmlFor="bk-purpose">Purpose</label>
          <input id="bk-purpose" className="field w-full" value={form.purpose} onChange={set('purpose')} placeholder="e.g. Client demo with Acme" required maxLength={300} />
        </div>

        <div className="panel-sunken rounded-lg p-3">
          <p className="text-xs font-medium text-mist">
            {resource ? `${resource.name} on ${windowStart ? formatDate(windowStart, { day: 'numeric', month: 'short' }) : ''}${windowEnd && addDays(windowStart, 1) < windowEnd ? ` – ${formatDate(addDays(windowEnd, -1), { day: 'numeric', month: 'short' })}` : ''}` : 'Already booked'}
          </p>
          {taken.length === 0
            ? <p className="text-xs text-dusk mt-1">Free all day.</p>
            : (
              <ul className="mt-1.5 space-y-1">
                {taken.map((b) => (
                  <li key={b._id} className={`text-xs ${clash?._id === b._id ? 'text-alert' : 'text-dusk'}`}>
                    {spanText(b.start, b.end)} · {b.bookedBy?.name}{b.status === 'pending' ? ' (awaiting approval)' : ''}
                  </li>
                ))}
              </ul>
            )}
          {clash && <p className="text-xs text-alert mt-2" role="alert">Your time overlaps {clash.bookedBy?.name}'s booking. Pick a free slot.</p>}
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving || Boolean(clash) || !form.resource}>
            {saving ? 'Booking' : needsApproval ? 'Request booking' : 'Book'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default BookingForm;
