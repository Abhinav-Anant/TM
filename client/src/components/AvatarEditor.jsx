import React, { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { LuCamera, LuTrash } from 'react-icons/lu';
import axiosInstance from '../utils/axiosInstance';
import { API_PATHS } from '../utils/apiPaths';

export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';

/**
 * A person's photo with upload / remove controls. Saves straight away, then
 * calls onChange(newUrl). Used on My Profile (yourself) and Manage Users (admin).
 */
const AvatarEditor = ({ person, onChange, size = 'w-20 h-20 text-2xl' }) => {
    const inputRef = useRef(null);
    const [busy, setBusy] = useState(false);
    const url = person?.profileImageUrl;

    const save = async (file) => {
        setBusy(true);
        try {
            const path = API_PATHS.USERS.AVATAR(person._id);
            let res;
            if (file) {
                const form = new FormData();
                form.append('image', file);
                res = await axiosInstance.put(path, form, { headers: { 'Content-Type': 'multipart/form-data' } });
            } else {
                res = await axiosInstance.delete(path);
            }
            onChange?.(res.data.profileImageUrl);
            toast.success(file ? 'Photo updated' : 'Photo removed');
        } catch (error) {
            toast.error(error?.response?.data?.message || 'Could not update the photo');
        } finally {
            setBusy(false);
            if (inputRef.current) inputRef.current.value = '';
        }
    };

    const btn = 'absolute w-7 h-7 grid place-items-center rounded-full cursor-pointer transition-colors text-sm disabled:opacity-50';

    return (
        <div className="relative shrink-0">
            <input
                type="file"
                accept={IMAGE_ACCEPT}
                ref={inputRef}
                className="hidden"
                onChange={(e) => e.target.files?.[0] && save(e.target.files[0])}
            />
            {url ? (
                <img src={url} alt={person?.name || ''} className={`${size} rounded-full object-cover border border-white/15`} />
            ) : (
                <div className={`${size} rounded-full grid place-items-center bg-deck border border-white/10 font-display text-ice`}>
                    {(person?.name || '?').trim().charAt(0).toUpperCase()}
                </div>
            )}
            <button
                type="button"
                disabled={busy}
                onClick={() => inputRef.current?.click()}
                aria-label={`Upload a photo for ${person?.name || 'this person'}`}
                title="Upload photo (JPG, PNG, WebP or GIF, up to 5 MB)"
                className={`${btn} -bottom-1 -right-1 bg-signal text-ink hover:brightness-110`}
            >
                <LuCamera />
            </button>
            {url && (
                <button
                    type="button"
                    disabled={busy}
                    onClick={() => save(null)}
                    aria-label={`Remove ${person?.name || 'this person'}'s photo`}
                    title="Remove photo"
                    className={`${btn} -top-1 -right-1 bg-alert/20 text-alert border border-alert/40 hover:bg-alert/30`}
                >
                    <LuTrash />
                </button>
            )}
        </div>
    );
};

export default AvatarEditor;
