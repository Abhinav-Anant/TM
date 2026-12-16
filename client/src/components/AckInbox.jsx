import React, { useCallback, useContext, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { LuCheck, LuMailCheck } from 'react-icons/lu';
import axiosInstance from '../utils/axiosInstance';
import { API_PATHS } from '../utils/apiPaths';
import { formatDate, DATE_TIME } from '../utils/dates';
import { NotificationContext } from '../context/notificationContext';
import { AckStatus } from './RecordMessages';

/** Where a message lives, as a link: the task or the lead. */
const recordLink = (message) => {
    // No link to a record the viewer cannot open: they get its name, not a page that refuses them.
    if (message.task) return { to: message.canOpen ? `/user/task-details/${message.task._id}` : null, label: `Task: ${message.task.title}` };
    if (message.lead) return { to: message.canOpen ? `/sales/leads/${message.lead._id}` : null, label: `Lead: ${message.lead.company}` };
    return { to: null, label: 'Deleted record' };
};

/**
 * "Needs your acknowledgement" (sent to me) and "Waiting on others" (sent by me) across every task and lead.
 * Renders nothing when both are empty, so My Work stays clean for people who never use messages.
 */
const AckInbox = () => {
    const { notifications } = useContext(NotificationContext) || {};
    const [pending, setPending] = useState([]);
    const [waiting, setWaiting] = useState([]);
    const [history, setHistory] = useState([]);
    const [tab, setTab] = useState('pending');
    const [acking, setAcking] = useState(null);
    const [note, setNote] = useState('');

    const load = useCallback(async () => {
        try {
            const [mine, theirs, all] = await Promise.all([
                axiosInstance.get(API_PATHS.MESSAGES.PENDING),
                axiosInstance.get(API_PATHS.MESSAGES.WAITING),
                axiosInstance.get(API_PATHS.MESSAGES.MINE),
            ]);
            setPending(mine.data.messages || []);
            setWaiting(theirs.data.messages || []);
            setHistory(all.data.messages || []);
        } catch {
            // Non-essential panel: stay quiet and show nothing.
        }
    }, []);

    // A new alert (a message, an acknowledgement) is the cue to refresh.
    useEffect(() => { load(); }, [load, notifications?.length]);

    useEffect(() => {
        if (tab === 'pending' && !pending.length) setTab(waiting.length ? 'waiting' : 'history');
    }, [tab, pending.length, waiting.length]);

    const acknowledge = async (id) => {
        try {
            await axiosInstance.post(API_PATHS.MESSAGES.ACK(id), { note: note.trim() });
            toast.success('Acknowledged');
            setAcking(null);
            setNote('');
            load();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to acknowledge');
            load();
        }
    };

    if (!history.length) return null;
    const list = tab === 'pending' ? pending : tab === 'waiting' ? waiting : history;

    return (
        <section id="acknowledgements" className="panel p-5 mt-5" aria-label="Acknowledgements">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-display text-beam flex items-center gap-2"><LuMailCheck /> Acknowledgements</h3>
                <div className="flex items-center gap-1 p-1 rounded-xl panel-sunken w-max" role="tablist">
                    {[['pending', 'Needs your acknowledgement', pending.length], ['waiting', 'Waiting on others', waiting.length], ['history', 'All messages', null]].map(([key, label, count]) => (
                        <button
                            key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
                            className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${tab === key ? 'bg-signal text-ink' : 'text-mist hover:text-beam'}`}
                        >
                            {label}
                            {count !== null && <span className={`num text-[11px] px-1.5 py-0.5 rounded ${tab === key ? 'bg-ink/20' : 'bg-white/8'}`}>{count}</span>}
                        </button>
                    ))}
                </div>
            </div>

            <div className="mt-4 space-y-3">
                {list.length === 0 && (
                    <p className="text-sm text-dusk">{tab === 'pending' ? 'Nothing waiting for you.' : tab === 'waiting' ? 'Everyone has acknowledged your messages.' : 'No messages yet.'}</p>
                )}
                {list.map((message) => {
                    const where = recordLink(message);
                    return (
                        <div key={message._id} className="panel-sunken rounded-lg px-3.5 py-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-[13px] text-beam">
                                    {tab === 'pending' ? <>From <b>{message.from?.name}</b></>
                                        : tab === 'waiting' ? <>To <b>{message.to?.name}</b></>
                                        : <><b>{message.from?.name}</b> to <b>{message.to?.name}</b></>}
                                    <span className="ml-2 text-[11px] text-dusk">{formatDate(message.createdAt, DATE_TIME)}</span>
                                </p>
                                {where.to
                                    ? <Link to={where.to} viewTransition className="text-xs text-ice hover:underline">{where.label}</Link>
                                    : <span className="text-xs text-dusk">{where.label}</span>}
                            </div>
                            <p className="text-[13px] text-mist mt-1 whitespace-pre-wrap break-words">{message.text}</p>
                            {tab === 'history' && <p className="text-[11px] mt-2"><AckStatus message={message} /></p>}
                            {tab === 'history' && message.ackNote && <p className="text-[12px] text-ice mt-1 whitespace-pre-wrap break-words">“{message.ackNote}”</p>}
                            {tab === 'pending' && (acking === message._id ? (
                                <div className="mt-2 flex flex-wrap items-center gap-2">
                                    <input
                                        className="field flex-1 min-w-40" maxLength={500} value={note} autoFocus
                                        placeholder="Optional reply" aria-label="Optional reply" onChange={(e) => setNote(e.target.value)}
                                    />
                                    <button className="btn btn-sm btn-primary" onClick={() => acknowledge(message._id)}><LuCheck /> Acknowledge</button>
                                    <button className="btn btn-sm" onClick={() => { setAcking(null); setNote(''); }}>Cancel</button>
                                </div>
                            ) : (
                                <button className="btn btn-sm btn-primary mt-2" onClick={() => { setAcking(message._id); setNote(''); }}>
                                    <LuCheck /> Acknowledge
                                </button>
                            ))}
                        </div>
                    );
                })}
            </div>
        </section>
    );
};

export default AckInbox;
