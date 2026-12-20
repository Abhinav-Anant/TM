import React, { useContext, useRef, useState } from 'react';
import { timeAgo } from '../utils/dates';
import toast from 'react-hot-toast';
import { LuSend, LuTrash2, LuMessageSquare, LuPaperclip, LuX, LuFileText } from 'react-icons/lu';
import axiosInstance from '../utils/axiosInstance';
import { API_PATHS } from '../utils/apiPaths';
import { UserContext } from '../context/userContext';

const initials = (name = "?") => name.trim().charAt(0).toUpperCase();

// Same limits and types as task attachments (server/middleware/uploadMiddleware.js).
const MAX_FILES = 5;
const MAX_SIZE_MB = 15;
const ACCEPT = "image/jpeg,image/png,image/gif,image/webp,application/pdf,.txt,.csv,.zip,.doc,.docx,.xls,.xlsx,.ppt,.pptx";
// Only these are shown inline by the file route; anything else downloads.
const INLINE_IMAGES = ["image/jpeg", "image/png", "image/gif", "image/webp"];

const formatSize = (bytes = 0) =>
    bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const CommentFiles = ({ files }) => {
    const images = files.filter((f) => INLINE_IMAGES.includes(f.mimeType));
    const others = files.filter((f) => !INLINE_IMAGES.includes(f.mimeType));
    return (
        <div className="mt-2 space-y-2">
            {images.length > 0 && (
                <div className="flex flex-wrap gap-2">
                    {images.map((f) => (
                        <a key={f.url} href={f.url} target="_blank" rel="noopener noreferrer" title={f.name} className="block">
                            <img src={f.url} alt={f.name} loading="lazy" className="w-24 h-24 object-cover rounded-md border border-white/10 bg-deck hover:opacity-90" />
                        </a>
                    ))}
                </div>
            )}
            {others.map((f) => (
                <a key={f.url} href={f.url} download={f.name} className="flex items-center gap-2 max-w-full w-fit rounded-md border border-white/10 bg-deck px-2.5 py-1.5 text-[12px] text-beam hover:text-signal">
                    <LuFileText className="shrink-0 text-dusk" />
                    <span className="truncate">{f.name}</span>
                    <span className="shrink-0 text-dusk">{formatSize(f.size)}</span>
                </a>
            ))}
        </div>
    );
};

const TaskComments = ({ taskId, comments = [], people = [], onChange }) => {
    const { user } = useContext(UserContext);
    const [text, setText] = useState("");
    const [posting, setPosting] = useState(false);
    const [files, setFiles] = useState([]);
    const fileInputRef = useRef(null);

    const addFiles = (event) => {
        const picked = Array.from(event.target.files || []);
        event.target.value = ""; // let the same file be picked again
        const oversized = picked.find((f) => f.size > MAX_SIZE_MB * 1024 * 1024);
        if (oversized) return toast.error(`${oversized.name} is larger than ${MAX_SIZE_MB} MB`);
        const next = [...files, ...picked];
        if (next.length > MAX_FILES) toast.error(`A comment can hold up to ${MAX_FILES} files`);
        setFiles(next.slice(0, MAX_FILES));
    };

    // "@Xe" at the end of the box offers the people on the task whose names start that way.
    const partial = /(?:^|\s)@([\w-]*)$/.exec(text);
    const suggestions = partial
        ? people.filter((p) => p._id !== user?._id && p.name.toLowerCase().startsWith(partial[1].toLowerCase())).slice(0, 5)
        : [];
    const pick = (person) => setText(text.replace(/@([\w-]*)$/, `@${person.name} `));

    const submit = async (e) => {
        e.preventDefault();
        const trimmed = text.trim();
        if ((!trimmed && files.length === 0) || posting) return;

        setPosting(true);
        try {
            let attachments = [];
            if (files.length) {
                const form = new FormData();
                files.forEach((f) => form.append("files", f));
                const { data } = await axiosInstance.post(API_PATHS.TASKS.UPLOAD_ATTACHMENTS, form, {
                    headers: { "Content-Type": "multipart/form-data" },
                    timeout: 120000, // the instance default (10s) is far too short for a 15 MB upload
                });
                attachments = data.urls || [];
            }
            // Only names actually written in the comment count as mentions.
            const mentions = people.filter((p) => trimmed.includes(`@${p.name}`)).map((p) => p._id);
            const { data } = await axiosInstance.post(API_PATHS.TASKS.ADD_COMMENT(taskId), { text: trimmed, mentions, attachments });
            onChange(data.comments || []);
            setText("");
            setFiles([]);
        } catch (error) {
            toast.error(error.response?.data?.message || "Failed to post comment");
        } finally {
            setPosting(false);
        }
    };

    const remove = async (commentId) => {
        try {
            const { data } = await axiosInstance.delete(API_PATHS.TASKS.DELETE_COMMENT(taskId, commentId));
            onChange(data.comments || []);
        } catch (error) {
            toast.error(error.response?.data?.message || "Failed to delete comment");
        }
    };

    const canDelete = (comment) =>
        user?.role === "admin" || comment.user?._id === user?._id;

    return (
        <div className="mt-8 pt-6 border-t border-white/8">
            <label className="flex items-center gap-2 text-xs font-medium text-mist">
                <LuMessageSquare /> Comments ({comments.length})
            </label>

            <div className="mt-3 space-y-3">
                {comments.length === 0 && (
                    <p className="text-sm text-dusk">No comments yet. Start the conversation.</p>
                )}

                {comments.map((comment) => (
                    <div key={comment._id} className="flex gap-3 group">
                        {comment.user?.profileImageUrl ? (
                            <img
                                src={comment.user.profileImageUrl}
                                alt=""
                                className="w-8 h-8 rounded-full object-cover shrink-0 bg-deck border border-white/10"
                            />
                        ) : (
                            <div className="w-8 h-8 rounded-full bg-deck border border-white/10 text-ice text-xs font-semibold grid place-items-center shrink-0">
                                {initials(comment.user?.name)}
                            </div>
                        )}

                        <div className="flex-1 panel-sunken rounded-lg px-3.5 py-2.5">
                            <div className="flex items-center justify-between gap-2">
                                <p className="text-[13px] font-medium text-beam">
                                    {comment.user?.name || "Unknown"}
                                    <span className="ml-2 text-[11px] font-normal text-dusk">
                                        {timeAgo(comment.createdAt)}
                                    </span>
                                </p>
                                {canDelete(comment) && (
                                    <button
                                        className="text-dusk hover:text-alert opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
                                        aria-label="Delete comment"
                                        onClick={() => remove(comment._id)}
                                    >
                                        <LuTrash2 className="text-sm" />
                                    </button>
                                )}
                            </div>
                            {comment.text && (
                                <p className="text-[13px] text-mist mt-1 whitespace-pre-wrap break-words leading-relaxed">
                                    {comment.text}
                                </p>
                            )}
                            {comment.attachments?.length > 0 && <CommentFiles files={comment.attachments} />}
                        </div>
                    </div>
                ))}
            </div>

            {files.length > 0 && (
                <ul className="flex flex-wrap gap-2 mt-4" aria-label="Files to attach">
                    {files.map((f, i) => (
                        <li key={`${f.name}-${i}`} className="flex items-center gap-1.5 rounded-md border border-white/10 bg-deck pl-2.5 pr-1 py-1 text-[12px] text-beam max-w-64">
                            <LuPaperclip className="shrink-0 text-dusk" />
                            <span className="truncate">{f.name}</span>
                            <span className="shrink-0 text-dusk">{formatSize(f.size)}</span>
                            <button type="button" aria-label={`Remove ${f.name}`} className="p-0.5 text-dusk hover:text-alert cursor-pointer" onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                                <LuX />
                            </button>
                        </li>
                    ))}
                </ul>
            )}

            <form className={`flex items-end gap-2 relative ${files.length ? "mt-2" : "mt-4"}`} onSubmit={submit}>
                {suggestions.length > 0 && (
                    <ul role="listbox" aria-label="Mention someone" className="absolute bottom-full left-0 mb-1 bg-deck border border-white/12 shadow-xl rounded-lg py-1 min-w-48 z-10">
                        {suggestions.map((p) => (
                            <li key={p._id}>
                                <button type="button" role="option" className="w-full text-left text-sm text-beam px-3 py-1.5 hover:bg-white/8 cursor-pointer" onMouseDown={(e) => { e.preventDefault(); pick(p); }}>
                                    @{p.name}
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
                <textarea
                    rows={2}
                    value={text}
                    maxLength={2000}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="Write a comment... type @ to mention someone"
                    aria-label="Write a comment"
                    className="field flex-1 resize-y"
                />
                <input ref={fileInputRef} type="file" multiple accept={ACCEPT} className="hidden" onChange={addFiles} aria-label="Files for this comment" />
                <button
                    type="button"
                    className="btn shrink-0"
                    aria-label="Attach photos or files"
                    title={`Attach photos or files (up to ${MAX_FILES}, ${MAX_SIZE_MB} MB each)`}
                    disabled={posting || files.length >= MAX_FILES}
                    onClick={() => fileInputRef.current?.click()}
                >
                    <LuPaperclip />
                </button>
                <button
                    type="submit"
                    disabled={posting || (!text.trim() && files.length === 0)}
                    className="btn btn-primary shrink-0"
                >
                    <LuSend /> {posting ? "Posting" : "Post"}
                </button>
            </form>
        </div>
    );
};

export default TaskComments;
