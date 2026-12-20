import React, { useContext, useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { timeAgo } from '../../utils/dates';
import {
    LuBell, LuCheckCheck, LuX, LuCircleAlert, LuClock,
    LuMessageSquare, LuUserPlus, LuRefreshCw, LuCircleCheck, LuAtSign, LuBan, LuClipboardCheck, LuTriangleAlert, LuMail, LuMailCheck,
} from 'react-icons/lu';
import { NotificationContext } from '../../context/notificationContext';

const TYPE_STYLE = {
    assigned: { icon: LuUserPlus, color: 'text-ice bg-ice/10 border-ice/25' },
    updated: { icon: LuRefreshCw, color: 'text-signal bg-signal/10 border-signal/25' },
    status: { icon: LuCircleCheck, color: 'text-done bg-done/10 border-done/25' },
    comment: { icon: LuMessageSquare, color: 'text-pending bg-pending/10 border-pending/25' },
    deadline: { icon: LuClock, color: 'text-signal bg-signal/10 border-signal/25' },
    overdue: { icon: LuCircleAlert, color: 'text-alert bg-alert/10 border-alert/25' },
    mention: { icon: LuAtSign, color: 'text-ice bg-ice/10 border-ice/25' },
    reassigned: { icon: LuRefreshCw, color: 'text-ice bg-ice/10 border-ice/25' },
    review: { icon: LuClipboardCheck, color: 'text-signal bg-signal/10 border-signal/25' },
    approved: { icon: LuCircleCheck, color: 'text-done bg-done/10 border-done/25' },
    completed: { icon: LuCircleCheck, color: 'text-done bg-done/10 border-done/25' },
    blocked: { icon: LuBan, color: 'text-alert bg-alert/10 border-alert/25' },
    escalation: { icon: LuTriangleAlert, color: 'text-alert bg-alert/10 border-alert/25' },
    message: { icon: LuMail, color: 'text-ice bg-ice/10 border-ice/25' },
    acknowledged: { icon: LuMailCheck, color: 'text-done bg-done/10 border-done/25' },
    ack_reminder: { icon: LuMail, color: 'text-signal bg-signal/10 border-signal/25' },
};

const NotificationBell = () => {
    const { notifications, unreadCount, connected, markAsRead, markAllAsRead, removeNotification } =
        useContext(NotificationContext);
    const [open, setOpen] = useState(false);
    const panelId = useId();
    const panelRef = useRef(null);
    const navigate = useNavigate();

    // A popover: the browser closes it on an outside click or Escape and sets
    // the button's expanded state. This only mirrors open/closed for rendering.
    useEffect(() => {
        const panel = panelRef.current;
        const onToggle = (e) => setOpen(e.newState === 'open');
        panel.addEventListener('toggle', onToggle);
        return () => panel.removeEventListener('toggle', onToggle);
    }, []);

    const handleOpenTask = (notification) => {
        if (!notification.read) markAsRead(notification._id);
        panelRef.current?.hidePopover();
        const taskId = notification.task?._id || notification.task;
        const leadId = notification.lead?._id || notification.lead;
        if (taskId) navigate(`/user/task-details/${taskId}`, { viewTransition: true });
        else if (leadId) navigate(`/sales/leads/${leadId}`, { viewTransition: true });
        else if (notification.booking) navigate('/bookings', { viewTransition: true });
        else if (notification.expense) navigate('/expenses', { viewTransition: true });
        else if (notification.type === 'digest') navigate('/my-work', { viewTransition: true });
    };

    return (
        <>
            <button
                type="button"
                popoverTarget={panelId}
                aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ''}`}
                className="relative grid place-items-center w-10 h-10 rounded-lg text-mist hover:text-beam hover:bg-white/6 transition-colors cursor-pointer"
            >
                <LuBell className="text-xl" />

                {unreadCount > 0 && (
                    <span className="absolute top-1 right-1 min-w-[17px] h-[17px] px-1 grid place-items-center text-[10px] font-semibold text-ink bg-signal rounded-full num shadow-[0_0_10px_1px_rgba(255,176,32,0.6)]">
                        {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                )}

                {/* Live-connection state, shown as a small steady light. */}
                <span
                    className={`absolute bottom-1.5 right-1.5 w-1.5 h-1.5 rounded-full ${
                        connected ? 'bg-done shadow-[0_0_6px_1px_rgba(52,211,153,0.8)]' : 'bg-dusk'
                    }`}
                    title={connected ? 'Live updates connected' : 'Reconnecting'}
                />
            </button>

            <div
                id={panelId}
                ref={panelRef}
                popover="auto"
                className="anchored enter-drop w-[min(92vw,380px)] panel panel-raised panel-blur bg-hull overflow-hidden"
            >
              {/* Rendered only while open, so "5 minutes ago" is fresh each time. */}
              {open && (
                <>
                    <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/8">
                        <h4 className="font-display text-sm text-beam">Notifications</h4>
                        {unreadCount > 0 && (
                            <button
                                className="flex items-center gap-1.5 text-xs text-ice hover:text-signal transition-colors cursor-pointer"
                                onClick={markAllAsRead}
                            >
                                <LuCheckCheck /> Mark all read
                            </button>
                        )}
                    </div>

                    <div className="max-h-[420px] overflow-y-auto">
                        {notifications.length === 0 ? (
                            <p className="px-4 py-12 text-center text-sm text-dusk">
                                Nothing new. You are up to date.
                            </p>
                        ) : (
                            notifications.map((item) => {
                                const style = TYPE_STYLE[item.type] || TYPE_STYLE.updated;
                                const Icon = style.icon;
                                return (
                                    <div
                                        key={item._id}
                                        role="button"
                                        tabIndex={0}
                                        className={`group flex gap-3 px-4 py-3 border-b border-white/5 cursor-pointer transition-colors hover:bg-white/5 ${
                                            item.read ? '' : 'bg-signal/6'
                                        }`}
                                        onClick={() => handleOpenTask(item)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') handleOpenTask(item);
                                        }}
                                    >
                                        <span className={`w-8 h-8 shrink-0 rounded-lg grid place-items-center border ${style.color}`}>
                                            <Icon className="text-sm" />
                                        </span>

                                        <div className="flex-1 min-w-0">
                                            <p className="text-[13px] font-medium text-beam truncate">{item.title}</p>
                                            {item.message && (
                                                <p className="text-xs text-mist line-clamp-2 mt-0.5">{item.message}</p>
                                            )}
                                            <p className="text-[11px] text-dusk mt-1">{timeAgo(item.createdAt)}</p>
                                        </div>

                                        <button
                                            className="text-dusk hover:text-alert opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer self-start"
                                            aria-label="Dismiss notification"
                                            onClick={(e) => { e.stopPropagation(); removeNotification(item._id); }}
                                        >
                                            <LuX />
                                        </button>
                                    </div>
                                );
                            })
                        )}
                    </div>
                </>
              )}
            </div>
        </>
    );
};

export default NotificationBell;
