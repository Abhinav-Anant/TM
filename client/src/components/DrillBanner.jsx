import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { LuX } from 'react-icons/lu';
import { EMPTY_FILTERS } from './TaskFilters';

/** "Showing overdue tasks for Ravi" above a list opened from a dashboard number, with a way back to everything. */
const DrillBanner = ({ setFilters, setStatus }) => {
  const [searchParams, setSearchParams] = useSearchParams();
  if (![...searchParams.keys()].length) return null;

  const label = searchParams.get('label')
    || `${searchParams.get('due') === 'overdue' ? 'Overdue tasks' : searchParams.get('open') ? 'Open tasks' : 'Tasks'}${searchParams.get('name') ? ` for ${searchParams.get('name')}` : ''}`;

  return (
    <p className="chip chip-signal mt-4">
      Showing {label}
      <button
        type="button" className="ml-2 cursor-pointer" aria-label="Show all tasks"
        onClick={() => { setFilters({ ...EMPTY_FILTERS }); setStatus?.('All'); setSearchParams({}); }}
      >
        <LuX />
      </button>
    </p>
  );
};

export default DrillBanner;
