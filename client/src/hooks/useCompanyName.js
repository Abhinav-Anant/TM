import { useEffect, useState } from 'react';
import axiosInstance from '../utils/axiosInstance';
import { API_PATHS } from '../utils/apiPaths';

export const DEFAULT_COMPANY_NAME = 'Task Manager';
export const NAME_CHANGED = 'branding:name';

// One request per page load, shared by the header, the sign-in page and the browser tab.
let cached = null;
let pending = null;
const fetchName = () => {
  if (!pending) {
    pending = axiosInstance.get(API_PATHS.BRANDING.INFO)
      .then(({ data }) => (cached = data?.companyName || DEFAULT_COMPANY_NAME))
      .catch(() => DEFAULT_COMPANY_NAME);
  }
  return pending;
};

/** Tells every screen the admin just renamed the company on the Settings page. */
export const announceCompanyName = (name) => {
  cached = name || DEFAULT_COMPANY_NAME;
  pending = Promise.resolve(cached);
  window.dispatchEvent(new Event(NAME_CHANGED));
};

/** The company name the admin set on the Settings page (or "Task Manager"). Also keeps the browser tab title. */
const useCompanyName = () => {
  const [name, setName] = useState(cached || DEFAULT_COMPANY_NAME);
  useEffect(() => {
    let alive = true;
    const update = () => fetchName().then((n) => { if (alive) setName(n); });
    update();
    window.addEventListener(NAME_CHANGED, update);
    return () => { alive = false; window.removeEventListener(NAME_CHANGED, update); };
  }, []);
  useEffect(() => { document.title = name; }, [name]);
  return name;
};

export default useCompanyName;
