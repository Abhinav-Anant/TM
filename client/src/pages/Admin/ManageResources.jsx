import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { LuPlus, LuPencil, LuTrash2, LuMapPin, LuUsers, LuShieldCheck } from 'react-icons/lu';
import DashboardLayout from '../../components/layouts/DashboardLayout';
import Modal from '../../components/layouts/Modal';
import DeleteAlert from '../../customcomponent/DeleteAlert';
import axiosInstance from '../../utils/axiosInstance';
import { API_PATHS } from '../../utils/apiPaths';

const EMPTY = { name: '', type: 'Room', location: '', capacity: '', notes: '', requiresApproval: false, approver: '', active: true };

/**
 * Admin: the list of things people can book (rooms, equipment, vehicles) and, for each,
 * whether a booking needs someone's approval and whose.
 */
const ManageResources = () => {
  const [resources, setResources] = useState([]);
  const [types, setTypes] = useState(['Room', 'Equipment', 'Vehicle', 'Other']);
  const [people, setPeople] = useState([]);
  const [form, setForm] = useState(null); // null = closed; { ...fields, _id? }
  const [saving, setSaving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState(null);

  const load = async () => {
    try {
      const { data } = await axiosInstance.get(API_PATHS.RESOURCES.BASE, { params: { all: 1 } });
      setResources(data.resources || []);
      if (data.types) setTypes(data.types);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not load resources');
    }
  };

  useEffect(() => {
    load();
    axiosInstance.get(API_PATHS.USERS.GET_ALL_USERS)
      .then(({ data }) => setPeople((data || []).filter((u) => u.active !== false).sort((a, b) => a.name.localeCompare(b.name))))
      .catch(() => {});
  }, []);

  const set = (key) => (event) => {
    const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
    setForm((f) => ({ ...f, [key]: value }));
  };

  const openEdit = (r) => setForm({
    _id: r._id, name: r.name, type: r.type, location: r.location || '', capacity: r.capacity ?? '',
    notes: r.notes || '', requiresApproval: r.requiresApproval, approver: r.approver?._id || '', active: r.active,
  });

  const save = async (event) => {
    event.preventDefault();
    if (form.requiresApproval && !form.approver) return toast.error('Choose who approves bookings');
    setSaving(true);
    const body = {
      name: form.name, type: form.type, location: form.location, notes: form.notes,
      capacity: form.capacity === '' ? null : Number(form.capacity),
      requiresApproval: form.requiresApproval, approver: form.requiresApproval ? form.approver : null, active: form.active,
    };
    try {
      if (form._id) await axiosInstance.put(API_PATHS.RESOURCES.ONE(form._id), body);
      else await axiosInstance.post(API_PATHS.RESOURCES.BASE, body);
      toast.success(form._id ? 'Resource saved' : 'Resource added');
      setForm(null);
      load();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not save the resource');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (r) => {
    try {
      await axiosInstance.put(API_PATHS.RESOURCES.ONE(r._id), { active: !r.active });
      toast.success(r.active ? `${r.name} switched off for booking` : `${r.name} can be booked again`);
      load();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not update the resource');
    }
  };

  const remove = async () => {
    try {
      await axiosInstance.delete(API_PATHS.RESOURCES.ONE(pendingDelete._id));
      toast.success('Resource deleted');
      load();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not delete the resource');
    } finally {
      setPendingDelete(null);
    }
  };

  return (
    <DashboardLayout activeMenu="Resources">
      <div className="py-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl text-beam">Resources</h2>
            <p className="text-sm text-mist mt-1.5">Rooms, equipment and vehicles people can book. Choose who approves each one, if anyone.</p>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => setForm({ ...EMPTY })}><LuPlus /> Add resource</button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 mt-6">
          {resources.map((r) => (
            <article key={r._id} className={`panel p-5 ${r.active ? '' : 'opacity-60'}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-display text-base text-beam truncate">{r.name}</h3>
                  <p className="text-xs text-dusk mt-0.5">{r.type}{r.active ? '' : ' · switched off'}</p>
                </div>
                <div className="flex gap-1 shrink-0">
                  <button type="button" className="btn btn-sm px-2.5" aria-label={`Edit ${r.name}`} onClick={() => openEdit(r)}><LuPencil /></button>
                  <button type="button" className="btn btn-sm px-2.5" aria-label={`Delete ${r.name}`} onClick={() => setPendingDelete(r)}><LuTrash2 /></button>
                </div>
              </div>
              <ul className="mt-3 space-y-1.5 text-[13px] text-mist">
                {r.location && <li className="flex items-center gap-2"><LuMapPin className="text-dusk" /> {r.location}</li>}
                {r.capacity != null && <li className="flex items-center gap-2"><LuUsers className="text-dusk" /> Up to {r.capacity}</li>}
                <li className="flex items-center gap-2">
                  <LuShieldCheck className="text-dusk" />
                  {r.requiresApproval
                    ? <span>Needs approval from <strong className="text-beam font-medium">{r.approver?.name || 'an admin'}</strong>{r.approver && r.approver.active === false ? ' (deactivated, admins decide)' : ''}</span>
                    : 'No approval needed'}
                </li>
              </ul>
              {r.notes && <p className="text-xs text-dusk mt-3 line-clamp-2">{r.notes}</p>}
              <label className="flex items-center gap-2 mt-4 text-xs text-mist cursor-pointer">
                <input type="checkbox" checked={r.active} onChange={() => toggleActive(r)} className="accent-[#7fc7ff] cursor-pointer" />
                Open for booking
              </label>
            </article>
          ))}
          {resources.length === 0 && <p className="text-sm text-dusk">No resources yet. Add the first one.</p>}
        </div>
      </div>

      <Modal isOpen={Boolean(form)} onClose={() => setForm(null)} title={form?._id ? 'Edit resource' : 'Add resource'}>
        {form && (
          <form onSubmit={save} className="space-y-4">
            <div>
              <label className="field-label" htmlFor="res-name">Name</label>
              <input id="res-name" className="field w-full" value={form.name} onChange={set('name')} placeholder="e.g. Board Room, Projector 2, Innova MH12 AB 1234" required maxLength={80} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="field-label" htmlFor="res-type">Type</label>
                <select id="res-type" className="field w-full" value={form.type} onChange={set('type')}>
                  {types.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div>
                <label className="field-label" htmlFor="res-capacity">Capacity (optional)</label>
                <input id="res-capacity" type="number" min="0" className="field w-full" value={form.capacity} onChange={set('capacity')} placeholder="Seats" />
              </div>
            </div>
            <div>
              <label className="field-label" htmlFor="res-location">Location (optional)</label>
              <input id="res-location" className="field w-full" value={form.location} onChange={set('location')} placeholder="e.g. 2nd floor, Pune office" maxLength={120} />
            </div>
            <div>
              <label className="field-label" htmlFor="res-notes">Notes (optional)</label>
              <textarea id="res-notes" rows={2} className="field w-full" value={form.notes} onChange={set('notes')} placeholder="e.g. Keys with reception" maxLength={500} />
            </div>
            <label className="flex items-center gap-2 text-sm text-beam cursor-pointer">
              <input type="checkbox" checked={form.requiresApproval} onChange={set('requiresApproval')} className="accent-[#7fc7ff] cursor-pointer" />
              Bookings need approval
            </label>
            {form.requiresApproval && (
              <div>
                <label className="field-label" htmlFor="res-approver">Approved by</label>
                <select id="res-approver" className="field w-full" value={form.approver} onChange={set('approver')} required>
                  <option value="">Choose a person</option>
                  {people.map((p) => <option key={p._id} value={p._id}>{p.name}{p.role !== 'member' ? ` (${p.role})` : ''}</option>)}
                </select>
                <p className="text-[11px] text-dusk mt-1.5">Admins can approve too. Requests not decided within 24 hours are rejected automatically.</p>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" className="btn" onClick={() => setForm(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving' : form._id ? 'Save' : 'Add resource'}</button>
            </div>
          </form>
        )}
      </Modal>

      <Modal isOpen={Boolean(pendingDelete)} onClose={() => setPendingDelete(null)} title="Delete resource">
        <DeleteAlert
          content={`Delete ${pendingDelete?.name}? A resource that has been booked can't be deleted; switch it off instead.`}
          onDelete={remove}
        />
      </Modal>
    </DashboardLayout>
  );
};

export default ManageResources;
