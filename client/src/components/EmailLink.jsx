import React, { useCallback, useEffect, useState } from 'react';
import { LuMailCheck, LuUnlink } from 'react-icons/lu';
import toast from 'react-hot-toast';
import axiosInstance from '../utils/axiosInstance';
import { API_PATHS } from '../utils/apiPaths';

const errorText = (error, fallback) => error?.response?.data?.message || fallback;

/**
 * Connects the person's own mailbox so the email alerts they trigger go out from their address. The server
 * sends a test email before saving, so a card that turns green is a mailbox that really works.
 */
const EmailLink = ({ defaultAddress }) => {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ address: defaultAddress || '', password: '', host: '', port: '', secure: true });
  const [custom, setCustom] = useState(false);

  const fill = useCallback((data) => {
    const box = data.mailbox;
    setForm((f) => ({
      address: box?.address || f.address || defaultAddress || '',
      password: '',
      host: box?.host || data.defaults.host,
      port: String(box?.port || data.defaults.port),
      secure: box ? box.secure : data.defaults.secure,
    }));
    setCustom(Boolean(box && box.host !== data.defaults.host));
  }, [defaultAddress]);

  useEffect(() => {
    axiosInstance.get(API_PATHS.EMAIL.ME)
      .then(({ data }) => { setState(data); fill(data); })
      .catch(() => setState(null));
  }, [fill]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const body = { address: form.address, password: form.password };
      if (custom) Object.assign(body, { host: form.host, port: Number(form.port), secure: form.secure });
      // The server's test send can take up to ~35s against a slow mail server: outwait it so its answer is shown.
      const { data } = await axiosInstance.put(API_PATHS.EMAIL.ME, body, { timeout: 45000 });
      setState(data);
      fill(data);
      toast.success('Mailbox connected. A test email is in your inbox.');
    } catch (error) {
      toast.error(errorText(error, 'Could not connect the mailbox'));
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    try {
      const { data } = await axiosInstance.delete(API_PATHS.EMAIL.ME);
      setState(data);
      fill(data);
      toast.success('Mailbox disconnected');
    } catch (error) {
      toast.error(errorText(error, 'Could not disconnect'));
    } finally {
      setBusy(false);
    }
  };

  if (!state) return null;
  const status = state.mailbox?.status;
  const connected = status === 'connected';

  return (
    <section className="panel p-6 mt-5" aria-labelledby="mail-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="mail-heading" className="font-display text-lg text-beam">Your email</h3>
        <span className={`chip ${connected ? 'chip-done' : status === 'broken' ? 'chip-alert' : 'chip-pending'}`}>
          {connected ? `Sending as ${state.mailbox.address}` : status === 'broken' ? 'Needs reconnecting' : 'Not connected'}
        </span>
      </div>
      <p className="text-sm text-mist mt-1">
        Connect your mailbox and the email alerts you trigger go out from your own address: your work to your head,
        a head&apos;s updates to the admins. Others get them from the company mailbox.
      </p>

      {status === 'broken' && (
        <p className="text-sm text-mist mt-3" role="alert">
          Your mailbox stopped accepting the password. Enter it again to keep sending from your address.
        </p>
      )}

      {connected ? (
        <div className="flex justify-end mt-5">
          <button type="button" className="btn btn-danger" onClick={disconnect} disabled={busy}>
            <LuUnlink /> Disconnect
          </button>
        </div>
      ) : (
        <form className="mt-5 grid gap-4 sm:grid-cols-2" onSubmit={save}>
          <div>
            <label className="field-label" htmlFor="mail-address">Email address</label>
            <input id="mail-address" type="email" className="field" autoComplete="email"
              value={form.address} onChange={set('address')} required />
          </div>
          <div>
            <label className="field-label" htmlFor="mail-password">Mailbox password</label>
            <input id="mail-password" type="password" className="field" autoComplete="new-password"
              value={form.password} onChange={set('password')} required />
          </div>

          <div className="sm:col-span-2">
            <label className="text-sm text-mist inline-flex items-center gap-2">
              <input type="checkbox" checked={custom} onChange={(e) => setCustom(e.target.checked)} />
              Other mail server (default: {state.defaults.host})
            </label>
          </div>
          {custom && (
            <>
              <div>
                <label className="field-label" htmlFor="mail-host">Mail server (SMTP)</label>
                <input id="mail-host" className="field" value={form.host} onChange={set('host')} required />
              </div>
              <div className="flex gap-4 items-end">
                <div className="flex-1">
                  <label className="field-label" htmlFor="mail-port">Port</label>
                  <input id="mail-port" type="number" className="field num" value={form.port} onChange={set('port')} required />
                </div>
                <label className="text-sm text-mist inline-flex items-center gap-2 pb-2">
                  <input type="checkbox" checked={form.secure} onChange={set('secure')} />
                  Use TLS (port 465)
                </label>
              </div>
            </>
          )}

          <div className="sm:col-span-2 flex justify-end">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              <LuMailCheck /> {busy ? 'Testing…' : 'Save & test'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
};

export default EmailLink;
