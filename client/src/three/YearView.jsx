import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import axiosInstance from '../utils/axiosInstance';
import { API_PATHS } from '../utils/apiPaths';
import { addDays, dayKey, toDate } from '../utils/dates';
import View3D from './View3D';
import { yearGrid } from './layouts';

const CHUNK = 61; // the calendar API answers at most 62 days at once

/** A whole year of due tasks and project deadlines: height is how many fall on a day. */
const YearView = ({ year, onPick }) => {
  const days = useMemo(() => {
    const all = [];
    for (let d = toDate(`${year}-01-01`); dayKey(d).startsWith(String(year)); d = addDays(d, 1)) all.push(dayKey(d));
    return all;
  }, [year]);
  const [counts, setCounts] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setCounts(null);
    const starts = days.filter((_, i) => i % CHUNK === 0);
    Promise.all(starts.map((first) => axiosInstance.get(API_PATHS.CALENDAR, {
      params: { start: toDate(first).toISOString(), end: new Date(Math.min(addDays(first, CHUNK), addDays(days[days.length - 1], 1)) - 1).toISOString() },
    }))).then((replies) => {
      if (cancelled) return;
      const next = {};
      for (const { data } of replies) {
        for (const item of [...data.tasks, ...data.projects]) next[dayKey(item.dueDate)] = (next[dayKey(item.dueDate)] || 0) + 1;
      }
      setCounts(next);
    }).catch(() => { if (!cancelled) toast.error('Could not load the year.'); });
    return () => { cancelled = true; };
  }, [days]);

  const scene = useMemo(() => (counts ? yearGrid(days, counts, dayKey()) : { items: [], links: [] }), [days, counts]);

  if (!counts) return <div className="skeleton h-96 mt-4" />;
  return (
    <div className="mt-4">
      <View3D always name="year" title={`${year} at a glance`} scene={scene} height={440} view={[0, 1.3, 1]}
        hint="One block per day; taller has more due. Amber is today. Click a day to open it." onPick={onPick} />
    </div>
  );
};

export default YearView;
