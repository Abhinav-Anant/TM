import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { LuCalendarCheck, LuPlus, LuCheck, LuX, LuBan } from 'react-icons/lu';
import DashboardLayout from '../components/layouts/DashboardLayout';
import BookingForm from '../components/BookingForm';
import { spanText } from '../utils/bookings';
import axiosInstance from '../utils/axiosInstance';
import { API_PATHS } from '../utils/apiPaths';
import { NotificationContext } from '../context/notificationContext';
import View3D from '../three/View3D';
import { floorPlan } from '../three/layouts';
import { formatDate } from '../utils/dates';

const STATUS_CHIP = {
  pending: ['chip-pending', 'Awaiting approval'],
  approved: ['chip-done', 'Confirmed'],
  rejected: ['chip-alert', 'Rejected'],
  cancelled: ['chip-mist', 'Cancelled'],
};

const TABS = [
  ['upcoming', 'Upcoming'],
  ['mine', 'My bookings'],
  ['approvals', 'Needs my approval'],
];

/**
 * Everyone's bookings page: book a resource, see what's coming up, follow your own requests and,
 * for approvers and admins, approve or reject what's waiting.
 */
const Bookings = () => {
  const { notifications } = useContext(NotificationContext) || {};
  const [tab, setTab] = useState('upcoming');
  const [bookings, setBookings] = useState([]);
  const [approvalCount, setApprovalCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [booking, setBooking] = useState(false);
  const [rejecting, setRejecting] = useState(null); // booking id with the note box open
  const [note, setNote] = useState('');

  // The floor plan shows every room's state now, whichever tab the list below is on.
  const [resources, setResources] = useState([]);
  const [upcoming, setUpcoming] = useState([]);
  const [picked, setPicked] = useState(undefined);
  const loadPlan = useCallback(() => Promise.all([
    axiosInstance.get(API_PATHS.RESOURCES.BASE),
    axiosInstance.get(API_PATHS.BOOKINGS.BASE, { params: { view: 'upcoming' } }),
  ]).then(([r, b]) => { setResources(r.data.resources || []); setUpcoming(b.data.bookings || []); })
    .catch(() => {}), []);
  const plan3d = useMemo(
    () => floorPlan(resources, upcoming, (at) => formatDate(at, { hour: 'numeric', minute: '2-digit' })),
    [resources, upcoming],
  );

  const load = useCallback(async () => {
    loadPlan();
    setLoading(true);
    try {
      const [list, count] = await Promise.all([
        axiosInstance.get(API_PATHS.BOOKINGS.BASE, { params: { view: tab } }),
        axiosInstance.get(API_PATHS.BOOKINGS.APPROVAL_COUNT),
      ]);
      setBookings(list.data.bookings || []);
      setApprovalCount(count.data.count || 0);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not load bookings');
    } finally {
      setLoading(false);
    }
  }, [tab, loadPlan]);

  // Reload on a new alert too: an approval or rejection lands while the page is open.
  const latest = notifications?.[0]?._id;
  useEffect(() => { load(); }, [load, latest]);

  const act = async (url, body, done) => {
    try {
      await axiosInstance.post(url, body);
      toast.success(done);
      setRejecting(null);
      setNote('');
      load();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not update the booking');
      load();
    }
  };

  return (
    <DashboardLayout activeMenu="Bookings">
      <div className="py-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2.5 font-display text-2xl text-beam"><LuCalendarCheck className="text-ice" /> Bookings</h2>
            <p className="text-sm text-mist mt-1.5">Meeting rooms, equipment and vehicles. A resource can only be booked once for any time.</p>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => { setPicked(undefined); setBooking(true); }}><LuPlus /> Book a resource</button>
        </div>

        <div className="mt-5">
          <View3D
            name="floorplan" title="Office plan" scene={plan3d} height={440} view={[0.15, 1.1, 1]}
            hint="One strip per location. Green is free now, red is in use, purple is awaiting approval. Click to book it."
            onPick={(resourceId) => { setPicked(resourceId); setBooking(true); }}
          />
        </div>

        <div className="flex p-1 rounded-xl panel-sunken w-fit mt-5" role="tablist" aria-label="Bookings">
          {TABS.map(([id, label]) => (
            <button
              key={id} type="button" role="tab" aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${tab === id ? 'bg-signal text-ink' : 'text-mist hover:text-beam'}`}
            >
              {label}{id === 'approvals' && approvalCount > 0 && <span className="ml-1.5 num">({approvalCount})</span>}
            </button>
          ))}
        </div>

        <ul className="mt-4 space-y-2.5">
          {!loading && bookings.length === 0 && (
            <li className="panel p-6 text-sm text-dusk">
              {tab === 'approvals' ? 'Nothing waiting for your approval.' : tab === 'mine' ? 'You have not booked anything yet.' : 'No upcoming bookings.'}
            </li>
          )}
          {bookings.map((b) => {
            const [chip, chipLabel] = STATUS_CHIP[b.status] || STATUS_CHIP.cancelled;
            return (
              <li key={b._id} className={`panel p-4 ${b.status === 'pending' ? 'border-dashed' : ''}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[15px] font-medium text-beam">
                      {b.resource?.name || 'Deleted resource'}
                      <span className="text-dusk font-normal"> · {spanText(b.start, b.end)}</span>
                    </p>
                    <p className="text-[13px] text-mist mt-1">{b.purpose}</p>
                    <p className="text-[11px] text-dusk mt-1.5">
                      Booked by {b.bookedBy?.name || 'someone'}
                      {b.resource?.location ? ` · ${b.resource.location}` : ''}
                      {b.decidedBy && b.status !== 'pending' ? ` · ${b.status} by ${b.decidedBy.name}` : ''}
                      {b.autoRejected ? ' · not approved in time' : ''}
                      {b.cancelledBy ? ` · cancelled by ${b.cancelledBy.name}` : ''}
                      {b.decisionNote ? ` · "${b.decisionNote}"` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`chip ${chip}`}>{chipLabel}</span>
                    {b.canDecide && (
                      <>
                        <button type="button" className="btn btn-sm btn-primary" onClick={() => act(API_PATHS.BOOKINGS.APPROVE(b._id), {}, 'Booking approved')}><LuCheck /> Approve</button>
                        <button type="button" className="btn btn-sm" onClick={() => { setRejecting(b._id); setNote(''); }}><LuX /> Reject</button>
                      </>
                    )}
                    {b.canCancel && !b.canDecide && (
                      <button type="button" className="btn btn-sm" onClick={() => act(API_PATHS.BOOKINGS.CANCEL(b._id), {}, 'Booking cancelled')}><LuBan /> Cancel</button>
                    )}
                  </div>
                </div>
                {rejecting === b._id && (
                  <form
                    className="flex flex-wrap gap-2 mt-3"
                    onSubmit={(e) => { e.preventDefault(); act(API_PATHS.BOOKINGS.REJECT(b._id), { note }, 'Booking rejected'); }}
                  >
                    <input className="field flex-1 min-w-48" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason (optional), e.g. Car is in service" maxLength={300} aria-label="Reason for rejecting" autoFocus />
                    <button type="submit" className="btn btn-sm btn-danger">Reject</button>
                    <button type="button" className="btn btn-sm" onClick={() => setRejecting(null)}>Back</button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <BookingForm isOpen={booking} resourceId={picked} onClose={() => setBooking(false)} onBooked={() => { setTab('mine'); load(); }} />
    </DashboardLayout>
  );
};

export default Bookings;
