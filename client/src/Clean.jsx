import { useEffect, useState } from 'react';
import { api, count, timeLeft } from './api.js';

const UPLOADS_AT_ONCE = 3;
const isVideo = (f) => f.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv)$/i.test(f.name);
const isPhoto = (f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name);
const megabytes = (n) => `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
let lastKey = 0;

export default function Clean({ config }) {
  const { watermark } = config.settings;
  const isSet = watermark.type === 'logo' ? !!watermark.logo : !!watermark.text.trim();
  const [files, setFiles] = useState(null);
  const [waiting, setWaiting] = useState([]);
  const [mark, setMark] = useState(isSet && watermark.on);
  const [over, setOver] = useState(false);
  const [errors, setErrors] = useState([]);
  const problem = (text) => setErrors((all) => [...all, text]);
  useEffect(() => { api('/clean').then(setFiles, (e) => problem(e.message)); }, []);
  const working = files?.some((f) => f.status === 'working');
  useEffect(() => { // videos are finished in the background
    if (!working) return undefined;
    const t = setInterval(() => api('/clean').then(setFiles, () => {}), 2000);
    return () => clearInterval(t);
  }, [working]);

  const add = async (list) => {
    setErrors([]);
    const good = [...list].filter((f) => {
      const say = !isVideo(f) && !isPhoto(f) ? 'is not a photo or video.' : isVideo(f) && f.size > config.maxVideoMb * 1024 * 1024 ? `is bigger than ${config.maxVideoMb} MB.` : '';
      if (say) problem(`${f.name} ${say}`);
      return !say;
    }).map((file) => ({ file, key: ++lastKey }));
    setWaiting((w) => [...w, ...good]);
    const todo = [...good];
    const sendNext = async () => {
      for (let next = todo.shift(); next; next = todo.shift()) {
        const { file, key } = next, form = new FormData();
        form.set('watermark', mark);
        form.set(isVideo(file) ? 'video' : 'photo', file);
        try {
          const done = await api(isVideo(file) ? '/clean/videos' : '/clean/photos', { method: 'POST', form });
          setFiles((all) => [done, ...(all || []).filter((x) => x._id !== done._id)]);
        } catch (e) { problem(`${file.name}: ${e.message}`); }
        setWaiting((w) => w.filter((x) => x.key !== key));
      }
    };
    await Promise.all(Array.from({ length: UPLOADS_AT_ONCE }, sendNext));
  };
  const drop = (e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); };
  const remove = async (f) => {
    try { await api(`/clean/${f._id}`, { method: 'DELETE' }); setFiles((all) => all.filter((x) => x._id !== f._id)); } catch (e) { setErrors([e.message]); }
  };
  const removeAll = async () => {
    if (!window.confirm('Delete all files on this page? This cannot be undone.')) return;
    try { await api('/clean', { method: 'DELETE' }); setFiles([]); } catch (e) { setErrors([e.message]); }
  };

  const oldest = files?.at(-1);
  const ready = files?.filter((f) => f.status === 'done').length || 0;
  const busy = waiting.length + (files?.filter((f) => f.status === 'working').length || 0);
  return <main>
    <div className="head">
      <div>
        <h1>Watermark & clean</h1>
        <p className="muted">Your own photos and videos, without AI. Hidden data like GPS, phone model and date is removed. Free.</p>
      </div>
      {ready > 0 && !busy && <a className="button primary" href="/api/clean/zip" download>Download ZIP ({ready})</a>}
    </div>
    <section>
      <label className="switch all">Add my watermark<input type="checkbox" role="switch" checked={mark} disabled={!isSet} onChange={(e) => setMark(e.target.checked)} /></label>
      {isSet ? <p className="muted small">Watermark: {watermark.type === 'logo' ? 'your logo' : watermark.text.trim()}. <a href="#/settings">Change</a>. {mark ? 'Videos are saved again in high quality to add it, so long ones take a few minutes.' : 'Videos keep exactly the same picture and sound.'}</p>
        : <p className="note">To add a watermark, <a href="#/settings">set it up in Settings</a> first. Without it, only hidden data is removed.</p>}
      <label className={`drop ${over ? 'over' : ''} ${files?.length || waiting.length ? 'small' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>
        <input type="file" multiple accept="image/*,video/*,.heic,.heif,.mov,.m4v,.mkv" onChange={(e) => { add([...e.target.files]); e.target.value = ''; }} />
        <strong>Drop photos or videos here</strong>
        <span className="muted">or click to choose. Photos up to 25 MB, videos (MP4, MOV, WebM, MKV) up to {config.maxVideoMb} MB.</span>
      </label>
    </section>
    {errors.length > 0 && <div className="error" role="alert">{errors.map((e, i) => <p key={i}>{e}</p>)}</div>}
    <p className="hide" role="status">{busy ? `Working on ${count(busy, 'file')}` : ready ? `${count(ready, 'file')} ready` : ''}</p>
    <ul className="grid">
      {waiting.map(({ key, file }) => <li key={key} className="card">
        <div className="frame"><span className="making"><span className="spin" />Uploading…</span></div>
        <div className="about"><strong>{file.name}</strong></div>
      </li>)}
      {files?.map((f) => <li key={f._id} className="card">
        <div className="frame">{f.status === 'working' ? <span className="making"><span className="spin" />{f.marked ? 'Adding watermark…' : 'Removing hidden data…'}</span>
          : f.status === 'failed' ? <span className="failed">{f.error}</span>
          : f.type === 'video'
          ? <video src={`/api/clean/${f._id}/file`} controls muted playsInline preload="metadata" aria-label={f.name} />
          : <img src={`/api/clean/${f._id}/thumb`} alt={f.name} loading="lazy" />}</div>
        <div className="about">
          <strong>{f.name}</strong>
          {f.status === 'done' && <>
            <span className="muted small">{megabytes(f.size)}{f.marked && ' · watermark added'}</span>
            <span className="small">{f.removed.length ? `Removed: ${f.removed.join(', ')}` : 'No hidden data was found'}</span>
          </>}
          <div className="between">{f.status === 'done' ? <a href={`/api/clean/${f._id}/file?download=1`} download>Download</a> : <span />}<button className="link danger" aria-label={`Delete ${f.name}`} onClick={() => remove(f)}>Delete</button></div>
        </div>
      </li>)}
    </ul>
    {files?.some((f) => f.ai) && <p className="muted small">Only hidden data is removed. A file made with AI is still made with AI, so follow the rules of the shop you list on.</p>}
    {oldest && <div className="foot">
      <p className="muted">Files are deleted {config.keepHours} hours after you add them. The oldest one has {timeLeft(oldest.createdAt, config.keepHours)} left.</p>
      <button className="link danger" onClick={removeAll}>Delete all now</button>
    </div>}
  </main>;
}
