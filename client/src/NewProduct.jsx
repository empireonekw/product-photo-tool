import { useEffect, useRef, useState } from 'react';
import { api, count, money } from './api.js';

const UPLOADS_AT_ONCE = 3;
const RATIO_NAMES = { '1:1': '1:1 square (Etsy)', '4:5': '4:5 portrait', '3:4': '3:4 portrait', '2:3': '2:3 tall, Pinterest', '5:4': '5:4 landscape', '4:3': '4:3 landscape', '3:2': '3:2 landscape', '16:9': '16:9 wide', '9:16': '9:16 phone, stories', photo: 'Same as my photo' };

export default function NewProduct({ config }) {
  const [photos, setPhotos] = useState([]);
  const [name, setName] = useState('');
  const [angles, setAngles] = useState(['left', 'right', 'tilt', 'top']);
  const [perPhoto, setPerPhoto] = useState(1);
  const [background, setBackground] = useState({ mode: 'same', text: '' });
  const [ratio, setRatio] = useState(config.ratios[0]);
  const [wall, setWall] = useState(false);
  const [keepGuides, setKeep] = useState(true);
  const [over, setOver] = useState(false);
  const [sent, setSent] = useState(null);
  const [error, setError] = useState('');
  const urls = useRef([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const add = (files) => {
    const good = [...files].filter((f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name));
    const room = config.maxPhotos - photos.length;
    setError(good.length < files.length ? 'Only photos can be added.' : good.length > room ? `You can add up to ${config.maxPhotos} photos at a time.` : '');
    setPhotos([...photos, ...good.slice(0, room).map((file) => {
      const url = URL.createObjectURL(file);
      urls.current.push(url);
      return { file, url };
    })]);
  };
  const drop = (e) => { e.preventDefault(); setOver(false); if (sent === null) add(e.dataTransfer.files); };
  const toggle = (id) => setAngles(angles.includes(id) ? angles.filter((a) => a !== id) : [...angles, id]);

  const each = Math.min(perPhoto, angles.length);
  const changing = photos.filter((p) => !p.only).length;
  const total = changing * each;
  const allOnly = photos.length > 0 && !changing;
  const setOnly = (which, only) => setPhotos(photos.map((p) => which === 'all' || p === which ? { ...p, only } : p));
  const { watermark, lens, resolution } = config.settings;

  const create = async () => {
    setError('');
    setSent(0);
    try {
      const product = await api('/products', { method: 'POST', json: { name, angles, perPhoto: each, background, ratio, wall, keepGuides, count: photos.length, unchanged: photos.length - changing } });
      const todo = photos.map((p, order) => ({ ...p, order }));
      const failed = [];
      const sendNext = async () => {
        for (let p = todo.shift(); p; p = todo.shift()) {
          const form = new FormData();
          form.set('order', p.order);
          if (p.only) form.set('only', 'true');
          form.set('photo', p.file);
          try { await api(`/products/${product._id}/photos`, { method: 'POST', form }); } catch (e) { failed.push(`${p.file.name}: ${e.message}`); }
          setSent((n) => n + 1);
        }
      };
      await Promise.all(Array.from({ length: UPLOADS_AT_ONCE }, sendNext));
      if (failed.length === photos.length) {
        await api(`/products/${product._id}`, { method: 'DELETE' });
        throw new Error(failed.join(' '));
      }
      if (failed.length) window.alert(`${count(failed.length, 'photo')} could not be added:\n${failed.join('\n')}`);
      window.location.hash = `/p/${product._id}`;
    } catch (e) { setError(e.message); setSent(null); }
  };

  const ready = photos.length > 0 && (allOnly || angles.length > 0);
  const mark = !watermark.on ? 'off' : watermark.type === 'logo' ? (watermark.logo ? 'your logo' : 'no logo yet') : watermark.text.trim() || 'no text yet';
  return <main>
    <h1>New photos</h1>
    <div className="work">
      <section>
        <label className={`drop ${over ? 'over' : ''} ${photos.length ? 'small' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>
          <input type="file" multiple accept="image/*,.heic,.heif" disabled={sent !== null} onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
          <strong>{photos.length ? 'Add more photos' : 'Drop your product photos here'}</strong>
          <span className="muted">{photos.length ? `${photos.length} added` : 'or click to choose. JPG, PNG, WebP or HEIC.'}</span>
        </label>
        {photos.length > 0 && <label className="switch all">Only add my watermark to all photos<input type="checkbox" role="switch" checked={allOnly} disabled={sent !== null} onChange={(e) => setOnly('all', e.target.checked)} /></label>}
        {photos.length > 0 && <ul className="thumbs">
          {photos.map((p, i) => <li key={p.url}>
            <Thumb {...p} />
            <button aria-label={`Remove photo ${i + 1}`} disabled={sent !== null} onClick={() => setPhotos(photos.filter((x) => x !== p))}>×</button>
            <label className="keep"><input type="checkbox" checked={!!p.only} disabled={sent !== null} onChange={(e) => setOnly(p, e.target.checked)} />Only watermark</label>
          </li>)}
        </ul>}
      </section>
      <div className="card panel">
        <label className="field">Product name<input value={name} maxLength={80} placeholder="Crystal wall clock" onChange={(e) => setName(e.target.value)} /></label>
        <label className="field">Picture ratio<select value={ratio} onChange={(e) => setRatio(e.target.value)}>{config.ratios.map((r) => <option key={r} value={r}>{RATIO_NAMES[r] || r}</option>)}</select></label>
        <label className="field">Background<select value={background.mode} onChange={(e) => setBackground({ ...background, mode: e.target.value })}><option value="same">Same room, new angle</option><option value="new">New place</option></select></label>
        {background.mode === 'new' && <label className="field">Describe the new place<input value={background.text} maxLength={200} placeholder="Optional: bright living room" onChange={(e) => setBackground({ ...background, text: e.target.value })} /></label>}
        <label className="switch">Hangs on a wall<input type="checkbox" role="switch" checked={wall} onChange={(e) => setWall(e.target.checked)} /></label>
        <label className="switch">Keep size guides unchanged<input type="checkbox" role="switch" checked={keepGuides} onChange={(e) => setKeep(e.target.checked)} /></label>
        <details>
          <summary>Angles <span className="muted">{angles.length ? `${angles.length} chosen` : 'none chosen'}</span></summary>
          <div className="stack">
            <div className="chips">
              {config.angles.map((a) => <label key={a.id} className="chip"><input type="checkbox" checked={angles.includes(a.id)} onChange={() => toggle(a.id)} />{a.label}</label>)}
            </div>
            <p className="muted small">Your photos take turns through these.{angles.includes('back') && ' The AI guesses the back, so check it.'}</p>
            <label className="field">New pictures from each photo<select value={each || 1} onChange={(e) => setPerPhoto(Number(e.target.value))}>{(angles.length ? angles : [0]).map((_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label>
          </div>
        </details>
        <p className="muted small">Watermark: {mark}. Blur: {lens}. <a href="#/settings">Change</a></p>
        {changing < photos.length && ['off', 'no logo yet', 'no text yet'].includes(mark) && <p className="note">Your watermark is not set, so "Only watermark" photos would get nothing. <a href="#/settings">Set it up</a> first.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary wide" disabled={!ready || sent !== null} onClick={create}>
          {sent !== null ? `Uploading ${Math.min(sent + 1, photos.length)} of ${photos.length}…` : !photos.length ? 'Add photos to start' : !ready ? 'Choose an angle' : allOnly ? `Add watermark to ${count(photos.length, 'photo')} · free` : `Create ${count(total + photos.length - changing, 'picture')} · ${money(total * config.prices[resolution])}`}
        </button>
      </div>
    </div>
  </main>;
}

// Most browsers cannot show HEIC photos, so those get their name instead.
function Thumb({ file, url }) {
  const [bad, setBad] = useState(false);
  return bad ? <span className="nothumb">{file.name}</span> : <img src={url} alt={file.name} onError={() => setBad(true)} />;
}
