import React, { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { LuUpload, LuRotateCcw } from 'react-icons/lu';
import axiosInstance from '../utils/axiosInstance';
import { API_PATHS } from '../utils/apiPaths';
import Logo, { LOGO_CHANGED } from './Logo';
import { IMAGE_ACCEPT } from './AvatarEditor';

/** Admin-only: replace the company logo shown in the header and on the sign-in page. */
const LogoSettings = () => {
    const inputRef = useRef(null);
    const [busy, setBusy] = useState(false);

    const save = async (file) => {
        setBusy(true);
        try {
            if (file) {
                const form = new FormData();
                form.append('image', file);
                await axiosInstance.put(API_PATHS.BRANDING.LOGO, form, { headers: { 'Content-Type': 'multipart/form-data' } });
            } else {
                await axiosInstance.delete(API_PATHS.BRANDING.LOGO);
            }
            window.dispatchEvent(new Event(LOGO_CHANGED));
            toast.success(file ? 'Logo updated' : 'Default logo restored');
        } catch (error) {
            toast.error(error?.response?.data?.message || 'Could not update the logo');
        } finally {
            setBusy(false);
            if (inputRef.current) inputRef.current.value = '';
        }
    };

    return (
        <section className="panel p-6 mt-5">
            <h3 className="font-display text-lg text-beam">Company logo</h3>
            <p className="text-sm text-mist mt-1 mb-5">
                Shown in the header, on the sign-in page and in the browser tab. JPG, PNG, WebP or GIF, up to 5 MB.
            </p>
            <div className="flex flex-wrap items-center gap-4">
                <Logo className="h-16" />
                <input type="file" accept={IMAGE_ACCEPT} ref={inputRef} className="hidden"
                    onChange={(e) => e.target.files?.[0] && save(e.target.files[0])} />
                <div className="flex gap-2 ml-auto">
                    <button type="button" className="btn" disabled={busy} onClick={() => save(null)}>
                        <LuRotateCcw /> Use default
                    </button>
                    <button type="button" className="btn btn-primary" disabled={busy} onClick={() => inputRef.current?.click()}>
                        <LuUpload /> {busy ? 'Saving' : 'Upload logo'}
                    </button>
                </div>
            </div>
        </section>
    );
};

export default LogoSettings;
