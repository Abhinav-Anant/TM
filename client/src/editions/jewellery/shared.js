import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import axiosInstance from '../../utils/axiosInstance';
import { formatDate } from '../../utils/dates';

export const api = (path) => `/api/jewellery${path}`;
export const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
export const grams = (n) => `${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 })} g`;
export const day = (key) => (key ? formatDate(`${key}T00:00:00+05:30`, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
export const todayKey = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
export const failed = (error) => toast.error(error.response?.data?.message || 'That did not work. Try again.');

/** GETs a jewellery endpoint; `reload` fetches it again. `path` null = nothing to fetch. */
export const useData = (path, params) => {
  const [data, setData] = useState(null);
  const query = JSON.stringify(params || {});
  const reload = useCallback(() => {
    if (!path) return;
    axiosInstance.get(api(path), { params: JSON.parse(query) }).then((res) => setData(res.data)).catch(failed);
  }, [path, query]);
  useEffect(() => { reload(); }, [reload]);
  return [data, reload];
};

/** POST/PUT that toasts the outcome. Resolves to the reply, or null if it failed. */
export const send = async (method, path, body, done) => {
  try {
    const res = await axiosInstance[method](api(path), body);
    if (done) toast.success(done);
    return res.data;
  } catch (error) {
    failed(error);
    return null;
  }
};
