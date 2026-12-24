import React, { useState } from 'react';
import { LuCamera, LuX } from 'react-icons/lu';
import { sendImage } from './shared';

/** Up to six pictures of a piece or a job. `value` is the list of stored addresses. */
const Photos = ({ value = [], onChange }) => {
  const [busy, setBusy] = useState(false);
  const add = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    const data = await sendImage('/photos', file);
    setBusy(false);
    if (data) onChange([...value, data.url]);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {value.map((url) => (
        <span key={url} className="relative">
          <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="Piece" className="size-16 rounded-lg object-cover" /></a>
          <button type="button" aria-label="Remove photo" className="absolute -top-1 -right-1 rounded-full panel p-0.5 cursor-pointer" onClick={() => onChange(value.filter((u) => u !== url))}><LuX /></button>
        </span>
      ))}
      {value.length < 6 && (
        <label className="btn btn-sm cursor-pointer"><LuCamera /> {busy ? 'Uploading…' : 'Add photo'}
          <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={add} disabled={busy} />
        </label>
      )}
    </div>
  );
};

export default Photos;
