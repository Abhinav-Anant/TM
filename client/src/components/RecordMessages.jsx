import React, { useCallback, useContext, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { LuSend, LuMail, LuCheck, LuClock } from 'react-icons/lu';
import axiosInstance from '../utils/axiosInstance';
import { API_PATHS } from '../utils/apiPaths';
import { formatDate, DATE_TIME } from '../utils/dates';
import { UserContext } from '../context/userContext';
import { NotificationContext } from '../context/notificationContext';

/** Status line under a message: who has to do what, or when it was done. */
export const AckStatus = ({ message }) => {
    if (!message.requireAck) return <span className="text-dusk">For information</span>;
    if (message.ackAt) {
        return (
            <span className="inline-flex items-center gap-1 text-done">
                <LuCheck /> Acknowledged by {message.to?.name || 'recipient'} · {formatDate(message.ackAt, DATE_TIME)}
            </span>
        );
    }
    return (
        <span className="inline-flex items-center gap-1 text-signal">
            <LuClock /> Waiting for {message.to?.name || 'recipient'} to acknowledge
        </span>
    );
};

/**
 * The messages on one task or lead: a permanent, read-only history anyone who can open the
 * record sees, plus a composer to send one person a message (optionally asking them to acknowledge).
 * `kind` is "task" or "lead"; `id` is that record's id.
 */
const RecordMessages = ({ kind, id, className = '' }) => {
    const { user } = useContext(UserContext);
    const { notifications } = useContext(NotificationContext) || {};
    const [messages, setMessages] = useState([]);
    const [people, setPeople] = useState([]);
    const [to, setTo] = useState('');
    const [text, setText] = useState('');
    const [requireAck, setRequireAck] = useState(true);
    const [sending, setSending] = useState(false);
    const [acking, setAcking] = useState(null);
    const [note, setNote] = useState('');

    const params = { [kind]: id };

    const load = useCallback(async () => {
        try {
            const { data } = await axiosInstance.get(API_PATHS.MESSAGES.THREAD, { params: { [kind]: id } });
            setMessages(data.messages || []);
        } catch {
            // The record page shows its own error; an empty thread is the honest fallback.
        }
    }, [kind, id]);

    useEffect(() => { load(); }, [load, notifications?.length]);

    useEffect(() => {
        axiosInstance.get(API_PATHS.MESSAGES.RECIPIENTS, { params: { [kind]: id } })
            .then(({ data }) => setPeople(data.people || []))
            .catch(() => setPeople([]));
    }, [kind, id]);

    const send = async (event) => {
        event.preventDefault();
        if (!to || !text.trim() || sending) return;
        setSending(true);
        try {
            await axiosInstance.post(API_PATHS.MESSAGES.SEND, { ...params, to, text: text.trim(), requireAck });
            setText('');
            setRequireAck(true);
            toast.success('Message sent');
            load();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to send the message');
        } finally {
            setSending(false);
        }
    };

    const acknowledge = async (messageId) => {
        try {
            await axiosInstance.post(API_PATHS.MESSAGES.ACK(messageId), { note: note.trim() });
            setAcking(null);
            setNote('');
            toast.success('Acknowledged');
            load();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to acknowledge');
            load();
        }
    };

    return (
        <div className={className}>
            <label className="flex items-center gap-2 text-xs font-medium text-mist">
                <LuMail /> Messages ({messages.length})
            </label>

            <div className="mt-3 space-y-3">
                {messages.length === 0 && (
                    <p className="text-sm text-dusk">No messages yet. Send someone on this {kind} a message, and ask them to acknowledge it.</p>
                )}
                {messages.map((message) => {
                    const mine = message.to?._id === user?._id;
                    const needsMe = mine && message.requireAck && !message.ackAt;
                    return (
                        <div key={message._id} className={`panel-sunken rounded-lg px-3.5 py-2.5 ${needsMe ? 'ring-1 ring-signal/50' : ''}`}>
                            <p className="text-[13px] font-medium text-beam">
                                {message.from?.name || 'Unknown'} <span className="text-dusk font-normal">to</span> {message.to?.name || 'Unknown'}
                                <span className="ml-2 text-[11px] font-normal text-dusk">{formatDate(message.createdAt, DATE_TIME)}</span>
                            </p>
                            <p className="text-[13px] text-mist mt-1 whitespace-pre-wrap break-words leading-relaxed">{message.text}</p>
                            <p className="text-[11px] mt-2"><AckStatus message={message} /></p>
                            {message.ackNote && (
                                <p className="text-[12px] text-ice mt-1 whitespace-pre-wrap break-words">“{message.ackNote}”</p>
                            )}
                            {needsMe && (acking === message._id ? (
                                <div className="mt-2 flex flex-wrap items-center gap-2">
                                    <input
                                        className="field flex-1 min-w-40" maxLength={500} value={note} autoFocus
                                        placeholder="Optional reply" aria-label="Optional reply"
                                        onChange={(e) => setNote(e.target.value)}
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

            {people.length > 0 ? (
                <form className="mt-4 flex flex-col gap-2" onSubmit={send} aria-label={`Send a message on this ${kind}`}>
                    <div className="flex flex-wrap items-center gap-2">
                        <select className="field w-auto" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Send to">
                            <option value="">Send to…</option>
                            {people.map((p) => (
                                <option key={p._id} value={p._id}>
                                    {p.name} ({p.role}){p.canOpen === false ? ` · sees the message only` : ''}
                                </option>
                            ))}
                        </select>
                        <label className="flex items-center gap-2 text-xs text-mist cursor-pointer">
                            <input type="checkbox" checked={requireAck} onChange={(e) => setRequireAck(e.target.checked)} />
                            Ask them to acknowledge
                        </label>
                    </div>
                    {people.find((p) => p._id === to)?.canOpen === false && (
                        <p className="text-[11px] text-dusk">
                            They can't open this {kind}, so they'll see your message and its name only, not the {kind} or its other messages.
                        </p>
                    )}
                    <div className="flex items-end gap-2">
                        <textarea
                            rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)}
                            placeholder="Write a message" aria-label="Write a message" className="field flex-1 resize-y"
                        />
                        <button type="submit" className="btn btn-primary shrink-0" disabled={sending || !to || !text.trim()}>
                            <LuSend /> {sending ? 'Sending' : 'Send'}
                        </button>
                    </div>
                </form>
            ) : (
                <p className="text-xs text-dusk mt-3">Nobody else can open this {kind} yet, so there is no one to message.</p>
            )}
        </div>
    );
};

export default RecordMessages;
