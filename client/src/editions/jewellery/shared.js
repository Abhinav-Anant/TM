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
export const MODES = ['Cash', 'UPI', 'Card', 'Bank transfer'];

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

/** Uploads a picture to `path` (field "image"). Resolves to the reply, or null. */
export const sendImage = async (path, file) => {
  const form = new FormData();
  form.append('image', file);
  try {
    return (await axiosInstance.post(api(path), form, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 90000 })).data;
  } catch (error) {
    failed(error);
    return null;
  }
};

/** Saves a report file the server builds. */
export const download = async (path, params, filename) => {
  try {
    const res = await axiosInstance.get(api(path), { params, responseType: 'blob' });
    const url = URL.createObjectURL(res.data);
    const link = Object.assign(document.createElement('a'), { href: url, download: filename });
    link.click();
    URL.revokeObjectURL(url);
  } catch {
    toast.error('Could not make that file.');
  }
};
