import React from 'react';
import { tilt } from '../../utils/tilt';
import { statusFill, statusText } from '../../utils/data';
import AvatarEditor from '../AvatarEditor';
import { useContext } from 'react';
import { UserContext } from '../../context/userContext';
import { DrillCount } from '../Drill';
import { tasksUrl } from '../../utils/drill';

const StatCell = ({ label, count, status, to }) => (
    <div className="flex-1 panel-sunken rounded-lg px-3 py-2.5">
        <div className="flex items-center gap-1.5">
            <span className={`w-1.5 h-1.5 rounded-full ${statusFill(status)}`} />
            <span className={`font-display text-lg ${statusText(status)}`}><DrillCount value={count} to={to} title={`Open: ${label}`} /></span>
        </div>
        <p className="text-[11px] text-dusk mt-0.5">{label}</p>
    </div>
);

// `whatsapp`: the number they linked, null if not linked, undefined to show nothing (non-admins).
// `email`: 'connected' | 'broken' | null for their own mailbox, undefined to show nothing.
// `onToggleActive`: admin only - shows the Deactivate / Reactivate button.
// `onResetPassword`: admin only - shows the Reset password button.
// `onPhotoChange`: admin only - lets the photo be changed from the card.
// `onRoleChange`: superadmin only - a role picker, the way an admin is appointed or removed.
const UserCard = ({ userInfo, whatsapp, email, onToggleActive, onResetPassword, onPhotoChange, onRoleChange }) => {
    const { user } = useContext(UserContext);
    const tasksOf = (status) => tasksUrl(user, { assignee: userInfo?._id, status, label: `${status} tasks for ${userInfo?.name}` });
    const inactive = userInfo?.active === false;
    const initial = (userInfo?.name || '?').trim().charAt(0).toUpperCase();

    return (
        <div className={`panel tilt relative overflow-hidden p-4 ${inactive ? 'opacity-60' : ''}`} {...tilt}>
            <span className="tilt-gloss" />

            <div className="relative tilt-layer">
                <div className="flex items-center gap-3">
                    {onPhotoChange ? (
                        <AvatarEditor person={userInfo} onChange={onPhotoChange} size="w-11 h-11 text-base" />
                    ) : userInfo?.profileImageUrl ? (
                        <img
                            src={userInfo.profileImageUrl}
                            alt=""
                            className="w-11 h-11 rounded-full object-cover border border-white/12"
                        />
                    ) : (
                        <div className="w-11 h-11 rounded-full grid place-items-center bg-deck border border-white/10 font-display text-ice">
                            {initial}
                        </div>
                    )}

                    <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-beam truncate">{userInfo?.name}</p>
                        <p className="text-xs text-dusk truncate">{userInfo?.email}</p>
                    </div>
                    {inactive && <span className="chip chip-alert shrink-0">Deactivated</span>}
                    {whatsapp !== undefined && (
                        <span className={`chip shrink-0 ${whatsapp ? 'chip-done' : ''}`} title={whatsapp ? `WhatsApp linked as +${whatsapp}` : 'WhatsApp not linked'}>
                            {whatsapp ? 'WhatsApp' : 'No WhatsApp'}
                        </span>
                    )}
                    {email !== undefined && (
                        <span
                            className={`chip shrink-0 ${email === 'connected' ? 'chip-done' : email === 'broken' ? 'chip-alert' : ''}`}
                            title={email === 'connected' ? 'Sends from their own mailbox' : email === 'broken' ? 'Their mailbox password stopped working' : 'Mailbox not connected'}
                        >
                            {email === 'connected' ? 'Email' : email === 'broken' ? 'Email: reconnect' : 'No email'}
                        </span>
                    )}
                </div>

                <div className="flex items-stretch gap-2 mt-4">
                    <StatCell label="To do" count={userInfo?.pendingTasks || 0} status="To Do" to={tasksOf('To Do')} />
                    <StatCell label="In progress" count={userInfo?.inProgressTasks || 0} status="In Progress" to={tasksOf('In Progress')} />
                    <StatCell label="Completed" count={userInfo?.completedTasks || 0} status="Completed" to={tasksOf('Completed')} />
                </div>

                {(onToggleActive || onResetPassword || onRoleChange) && (
                    <div className="flex justify-end items-center gap-2 mt-3">
                        {onRoleChange && (
                            <select value={userInfo?.role} onChange={(e) => onRoleChange(userInfo, e.target.value)}
                                aria-label={`Role of ${userInfo?.name}`} className="field py-1 text-xs w-auto mr-auto cursor-pointer">
                                <option value="member">Member</option>
                                <option value="head">Head</option>
                                <option value="admin">Admin</option>
                            </select>
                        )}
                        {onResetPassword && (
                            <button type="button" className="btn btn-sm" onClick={() => onResetPassword(userInfo)}>
                                Reset password
                            </button>
                        )}
                        {onToggleActive && (
                            <button type="button" className={`btn btn-sm ${inactive ? '' : 'btn-danger'}`} onClick={() => onToggleActive(userInfo)}>
                                {inactive ? 'Reactivate' : 'Deactivate'}
                            </button>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};

export default UserCard;
