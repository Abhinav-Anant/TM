import { useCallback, useContext, useEffect, useState } from 'react';
import axiosInstance from '../utils/axiosInstance';
import { API_PATHS } from '../utils/apiPaths';
import { UserContext } from '../context/userContext';

/** AI summaries are for managers only: admins and heads of department. */
export const isManager = (user) => user?.role === 'admin' || user?.role === 'head';

// Which AI cards to show: one request per page load, shared by every card on screen.
let statusRequest = null;
const loadStatus = () => {
  statusRequest = statusRequest || axiosInstance.get(API_PATHS.AI.STATUS)
    .then(({ data }) => data)
    .catch(() => { statusRequest = null; return { available: false, features: {} }; });
  return statusRequest;
};
/** Forget the cached status (after an admin changes AI settings). */
export const resetAiStatus = () => { statusRequest = null; };

/**
 * True when this manager's screens should show the AI card for `feature`: AI is set up on the server and an
 * admin has not switched it (or this feature) off. Null while still checking.
 */
export const useAiFeature = (feature) => {
  const { user } = useContext(UserContext);
  const manager = isManager(user);
  const [on, setOn] = useState(manager ? null : false);
  useEffect(() => {
    if (!manager) { setOn(false); return undefined; }
    let live = true;
    loadStatus().then((status) => { if (live) setOn(Boolean(status.features?.[feature])); });
    return () => { live = false; };
  }, [manager, feature]);
  return on;
};

/** Fetches one AI endpoint; `refresh()` asks for a new write. */
export const useAiEndpoint = (url, { enabled = true } = {}) => {
  const [state, setState] = useState({ loading: Boolean(enabled && url), data: null, error: '' });
  const load = useCallback(async (refresh = false) => {
    if (!url) return;
    setState((s) => ({ ...s, loading: true, error: '' }));
    try {
      const { data } = await axiosInstance.get(url, { params: refresh ? { refresh: 1 } : {} });
      setState({ loading: false, data, error: '' });
    } catch (error) {
      setState((s) => ({ ...s, loading: false, error: error.response?.data?.message || 'Could not load this.' }));
    }
  }, [url]);
  useEffect(() => { if (enabled && url) load(false); }, [enabled, url, load]);
  return { ...state, refresh: () => load(true) };
};

