import React, { useState, useEffect, useCallback, useContext, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import DashboardLayout from '../../components/layouts/DashboardLayout';
import axiosInstance from '../../utils/axiosInstance';
import { API_PATHS } from '../../utils/apiPaths';
import { STAGES, stageChip, formatRupees } from '../../utils/leadFormat';
import LeadFields from '../../components/LeadFields';
import { BLANK_LEAD, toLeadPayload, leadFormError } from '../../utils/leadForm';
import { UserContext } from '../../context/userContext';
import { useProducts, ProductFilter } from '../../components/ProductPicker';
import toast from 'react-hot-toast';
import { DATE_TIME, formatDate, istInputToIso, isoToIstInput } from '../../utils/dates';
import { LuPlus, LuInbox, LuX } from 'react-icons/lu';
import { tilt } from '../../utils/tilt';
import View3D from '../../three/View3D';
import { leadMap } from '../../three/layouts';

const Leads = () => {
  const navigate = useNavigate();
  const { user } = useContext(UserContext);
  const [people, setPeople] = useState([]);
  const [leads, setLeads] = useState([]);
  // The dashboard's who-has-what links here with ?owner=&name=&stage=&from=&to= for one person's leads.
  const [searchParams, setSearchParams] = useSearchParams();
  const owner = searchParams.get('owner') || '';
  const from = searchParams.get('from') || '';
  const to = searchParams.get('to') || '';
  const openOnly = searchParams.get('open') === '1'; // still in the pipeline (dashboard's Pipeline value)
  const by = searchParams.get('by') || ''; // 'closed': from/to is the day won or lost
  const label = searchParams.get('label') || '';
  const [filters, setFilters] = useState({ stage: searchParams.get('stage') || 'All', productId: '', q: '' });
  const { products } = useProducts();
  const [form, setForm] = useState(BLANK_LEAD);
  const [showForm, setShowForm] = useState(false);
  // When to first call: a datetime-local value in IST. Empty means the server's default (in a day).
  const [firstFollowUp, setFirstFollowUp] = useState('');
  const [loading, setLoading] = useState(true);

  const loadLeads = useCallback(async () => {
    try {
      const params = {};
      if (filters.stage !== 'All') params.stage = filters.stage;
      if (filters.productId) params.productId = filters.productId;
      if (filters.q.trim()) params.q = filters.q.trim();
      if (owner) params.owner = owner;
      if (from) params.from = from;
      if (to) params.to = to;
      if (openOnly) params.open = '1';
      if (by) params.by = by;

      const { data } = await axiosInstance.get(API_PATHS.LEADS.GET_ALL, { params });
      setLeads(data?.leads || []);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to load leads');
    } finally {
      setLoading(false);
    }
  }, [filters, owner, from, to, openOnly, by]);

  // Debounced, so typing in the search box does not fire a request per keystroke.
  useEffect(() => {
    const timer = setTimeout(loadLeads, 250);
    return () => clearTimeout(timer);
  }, [loadLeads]);

  const map3d = useMemo(() => leadMap(leads, (n) => `₹${formatRupees(n)}`), [leads]);
  const [place, setPlace] = useState(null);

  // The API returns exactly the people the caller may assign a lead to.
  useEffect(() => {
    if (!showForm || people.length) return;
    axiosInstance.get(API_PATHS.LEADS.ASSIGNEES).then(({ data }) => setPeople(data || [])).catch(() => {});
  }, [showForm, people.length]);

  const createLead = async (event) => {
    event.preventDefault();
    const problem = leadFormError(form);
    if (problem) return toast.error(problem);

    try {
      const { data } = await axiosInstance.post(API_PATHS.LEADS.CREATE, {
        ...toLeadPayload(form), firstFollowUp: istInputToIso(firstFollowUp) || undefined,
      });
      // Every lead gets a first follow-up. Say so - the rep needs to know the
      // task is already sitting in their list.
      toast.success(`Lead added - follow up by ${formatDate(data.task.dueDate, DATE_TIME)}`);
      setForm(BLANK_LEAD);
      setFirstFollowUp('');
      setShowForm(false);
      loadLeads();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to add the lead');
    }
  };

  return (
    <DashboardLayout activeMenu="Leads">
      <div className="py-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl text-beam">Leads</h2>
            <p className="text-sm text-mist mt-1.5">
              Every lead carries a next action, so nothing goes quiet.
            </p>
          </div>
          <button onClick={() => setShowForm((open) => !open)} className="btn btn-primary shrink-0">
            {showForm ? 'Cancel' : <><LuPlus /> Add lead</>}
          </button>
        </div>

        {showForm && (
          <form onSubmit={createLead} className="panel p-4 mt-5 grid grid-cols-1 md:grid-cols-3 gap-3">
            <LeadFields form={form} setForm={setForm} owners={people} currentUserId={user?._id} />
            <div>
              <label className="field-label" htmlFor="lead-first-follow-up">First follow-up (date and time to call)</label>
              <input
                id="lead-first-follow-up" type="datetime-local" className="field mt-1.5"
                min={isoToIstInput(Date.now())} value={firstFollowUp} onChange={(event) => setFirstFollowUp(event.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary md:col-start-3">Save lead</button>
          </form>
        )}

        {(owner || openOnly || label) && (
          <p className="chip chip-signal mt-5">
            Showing {label || <>leads of {searchParams.get('name') || 'one person'}</>}
            {from && to && <> {by === 'closed' ? 'closed' : 'created'} {formatDate(from)} – {formatDate(to)}</>}
            <button
              type="button" className="ml-2 cursor-pointer" aria-label="Show all leads"
              onClick={() => { setSearchParams({}); setFilters((f) => ({ ...f, stage: 'All' })); }}
            >
              <LuX />
            </button>
          </p>
        )}

        <div className="flex flex-wrap gap-3 mt-5">
          <div className="select-wrap">
            <select
              value={filters.stage}
              onChange={(event) => setFilters({ ...filters, stage: event.target.value })}
              className="field cursor-pointer"
              aria-label="Filter by stage"
            >
              <option value="All">All stages</option>
              {STAGES.map((stage) => <option key={stage} value={stage}>{stage}</option>)}
            </select>
          </div>
          <ProductFilter products={products} value={filters.productId} onChange={(productId) => setFilters({ ...filters, productId })} />
          <input
            value={filters.q}
            onChange={(event) => setFilters({ ...filters, q: event.target.value })}
            placeholder="Search company or contact"
            aria-label="Search leads"
            className="field flex-1 min-w-[200px]"
          />
        </div>

        {leads.length > map3d.unplaced && (
          <div className="mt-6">
            <View3D
              name="leadmap" title="Lead map" scene={map3d} height={460} view={[0, 1, 0.75]}
              hint="One pin per city, taller for more value. Amber is still open, green won, red lost. Click a pin to list its leads."
              onPick={(p) => setPlace(p.key)}
            >
              {map3d.unplaced > 0 && <p className="text-xs text-dusk mt-2">{map3d.unplaced} without a state are not on the map.</p>}
              {map3d.items.find((i) => i.id === place) && (
                <ul className="mt-3 flex flex-wrap gap-2">
                  {map3d.items.find((i) => i.id === place).click.leads.map((l) => (
                    <li key={l._id}>
                      <button type="button" className="btn btn-sm" onClick={() => navigate(`/sales/leads/${l._id}`, { viewTransition: true })}>
                        {l.company} · ₹{formatRupees(l.value)}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </View3D>
          </div>
        )}

        {leads.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 mt-6">
            {leads.map((lead) => (
              <button
                key={lead._id}
                onClick={() => navigate(`/sales/leads/${lead._id}`, { viewTransition: true })}
                className="panel tilt relative overflow-hidden p-4 text-left cursor-pointer"
                {...tilt}
              >
                <span className="tilt-gloss" />

                <div className="relative tilt-layer">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="font-display text-beam">{lead.company}</h3>
                    <span className={`chip ${stageChip(lead.stage)} shrink-0`}>{lead.stage}</span>
                  </div>

                  <p className="text-xs text-mist mt-2">
                    {lead.contactName || 'No contact yet'} · {lead.product}
                  </p>

                  <div className="flex items-baseline justify-between gap-3 mt-4">
                    <p className="text-lg text-ice">
                      ₹<span className="num tabular">{formatRupees(lead.value)}</span>
                    </p>
                    <p className="text-xs text-dusk">{lead.owner?.name || 'Unassigned'}</p>
                  </div>
                </div>
              </button>
            ))}
          </div>
        ) : (
          !loading && (
            <div className="panel p-10 mt-6 grid place-items-center text-center">
              <LuInbox className="text-3xl text-dusk" />
              <p className="text-sm text-mist mt-3">No leads match these filters.</p>
            </div>
          )
        )}
      </div>
    </DashboardLayout>
  );
};

export default Leads;
