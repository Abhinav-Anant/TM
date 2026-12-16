import React, { useContext, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LuMailCheck } from 'react-icons/lu';
import axiosInstance from '../../utils/axiosInstance';
import { API_PATHS } from '../../utils/apiPaths';
import { NotificationContext } from '../../context/notificationContext';

/** Top-bar shortcut to the messages waiting for your acknowledgement. Hidden when there are none. */
const AckBadge = () => {
    const { notifications } = useContext(NotificationContext) || {};
    const [pending, setPending] = useState(0);
    const navigate = useNavigate();

    useEffect(() => {
        axiosInstance.get(API_PATHS.MESSAGES.COUNTS)
            .then(({ data }) => setPending(data.pending || 0))
            .catch(() => setPending(0));
    }, [notifications?.length]);

    if (!pending) return null;
    return (
        <button
            type="button"
            onClick={() => navigate('/my-work#acknowledgements', { viewTransition: true })}
            aria-label={`${pending} message${pending === 1 ? '' : 's'} waiting for your acknowledgement`}
            title="Waiting for your acknowledgement"
            className="relative grid place-items-center w-10 h-10 rounded-lg text-mist hover:text-beam hover:bg-white/6 transition-colors cursor-pointer"
        >
            <LuMailCheck className="text-xl" />
            <span className="absolute top-1 right-1 min-w-[17px] h-[17px] px-1 grid place-items-center text-[10px] font-semibold text-ink bg-alert rounded-full num">
                {pending > 99 ? '99+' : pending}
            </span>
        </button>
    );
};

export default AckBadge;
