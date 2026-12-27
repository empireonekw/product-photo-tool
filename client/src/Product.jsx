import { useCallback, useEffect, useState } from 'react';
import { api, count, money, timeLeft } from './api.js';
import Dialog from './Dialog.jsx';

const KEEP = 'keep';
const waiting = (s) => s.status === 'queued' || s.status === 'working';

export default function Product({ id, config }) {
  const [product, setProduct] = useState(null);
  const [error, setError] = useState('');
  const [zipping, setZipping] = useState(false);
  const [report, setReport] = useState(null);
  const [open, setOpen] = useState(null);

  const load = useCallback(() => api(`/products/${id}`).then(setProduct, (e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  const left = product?.shots.filter(waiting).length || 0;
  const busy = left > 0;
  useEffect(() => {
    if (!busy) return undefined;
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [busy, load]);

  const act = async (path, options) => {
    setError('');
    try { await api(path, options); await load(); return true; } catch (e) { setError(e.message); return false; }
  };
  if (!product) return <main>{error ? <p className="error" role="alert">{error}</p> : <p className="muted">Loading…</p>}</main>;

  // One card per new picture, in the order the photos were added.
  const cards = product.photos.flatMap((photo, i) => product.shots.filter((s) => s.photo === photo._id).map((s) => ({
    ...s, number: i + 1,
    title: s.angle === KEEP ? 'Only watermark' : config.angles.find((a) => a.id === s.angle)?.label || s.angle,
    src: `/api/shots/${s._id}/image?v=${hash(s.angle + s.file + JSON.stringify(config.settings))}`,
    before: `/api/products/${id}/photos/${photo._id}`,
  })));
  const ready = cards.filter((s) => s.status === 'done');
  const kept = ready.filter((s) => s.keep);
  const spent = cards.reduce((n, s) => n + s.cost, 0);
  const at = cards.findIndex((s) => s._id === open);

  const zip = async () => {
    setZipping(true);
    setError('');
    try {
      const url = URL.createObjectURL(await api(`/products/${id}/zip`, { blob: true }));
      Object.assign(document.createElement('a'), { href: url, download: `${product.name}-photos.zip` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      setReport(await api(`/products/${id}/removed`));
    } catch (e) { setError(e.message); }
    setZipping(false);
  };
  const keep = (s, value) => act(`/shots/${s._id}`, { method: 'PATCH', json: { keep: value } });
  const removeAll = async () => {
    if (!window.confirm(`Delete "${product.name}" and all its pictures? This cannot be undone.`)) return;
    try { await api(`/products/${id}`, { method: 'DELETE' }); window.location.hash = '/products'; } catch (e) { setError(e.message); }
  };

  return <main>
    <div className="head">
      <div>
        <h1>{product.name}</h1>
        <p className="muted" role="status">{busy ? `Making ${count(left, 'picture')}, about 30 seconds…` : `${count(ready.length, 'picture')} ready`}{spent >= 0.001 && ` · ${money(spent)}`}</p>
      </div>
      <button className="primary" disabled={!kept.length || zipping} onClick={zip}>{zipping ? 'Preparing ZIP…' : `Download ZIP (${kept.length})`}</button>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    <ul className="grid">
      {cards.map((s) => <li key={s._id} className={`card shot ${s.status === 'done' && !s.keep ? 'out' : ''}`}>
        <button className="frame" disabled={waiting(s)} aria-label={`Open photo ${s.number}, ${s.title}`} onClick={() => setOpen(s._id)}>
          {s.status === 'done' ? <img src={s.src} alt="" loading="lazy" />
            : s.status === 'failed' ? <span className="failed">{s.error}</span>
            : <span className="making"><span className="spin" />{s.status === 'working' ? 'Making…' : 'Waiting…'}</span>}
        </button>
        <div className="row">
          <span><strong>{s.number}</strong> {s.title}</span>
          {s.status === 'done' && <label className="keep"><input type="checkbox" checked={s.keep} onChange={(e) => keep(s, e.target.checked)} />ZIP</label>}
        </div>
      </li>)}
    </ul>
    <div className="foot">
      <p className="muted">Click a picture to compare or change it. Everything here is deleted in {timeLeft(product.createdAt, config.keepHours)}, so download your ZIP.</p>
      <button className="link danger" onClick={removeAll}>Delete now</button>
    </div>
    {at >= 0 && <Compare key={open} shot={cards[at]} config={config} product={product} act={act} keep={keep} error={error} close={() => setOpen(null)}
      previous={at > 0 ? () => setOpen(cards[at - 1]._id) : null} next={at < cards.length - 1 ? () => setOpen(cards[at + 1]._id) : null} />}
    {report && <Removed report={report} close={() => setReport(null)} />}
  </main>;
}

function Compare({ shot: s, config, product, act, keep, error, close, previous, next }) {
  const [angle, setAngle] = useState(s.angle);
  const [wall, setWall] = useState(product.wall);
  const price = money(config.prices[config.settings.resolution]);
  const redo = () => act(`/shots/${s._id}/redo`, { method: 'POST', json: { angle, wall } });
  return <Dialog label={`Photo ${s.number}`} className="compare" close={close}>
    <h2>Photo {s.number} · {s.title}</h2>
    <div className="pair">
      <figure><img src={s.before} alt="Your photo" /><figcaption>Your photo</figcaption></figure>
      <figure>
        {s.status === 'done' ? <img src={s.src} alt={s.title} />
          : s.status === 'failed' ? <p className="failed">{s.error}</p>
          : <span className="making"><span className="spin" />Making…</span>}
        <figcaption>New picture</figcaption>
      </figure>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="tools">
      <label className="inline">Angle <select value={angle} onChange={(e) => setAngle(e.target.value)}>
        {config.angles.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}<option value={KEEP}>Unchanged, only watermark</option>
      </select></label>
      {angle !== KEEP && <label className="keep"><input type="checkbox" checked={wall} onChange={(e) => setWall(e.target.checked)} />Hangs on a wall</label>}
      {(angle !== KEEP || s.angle !== KEEP) && <button disabled={waiting(s)} onClick={redo}>{angle === KEEP ? 'Apply (free)' : `Make again (${price})`}</button>}
    </div>
    <div className="tools">
      {s.status === 'done' && <label className="keep"><input type="checkbox" checked={s.keep} onChange={(e) => keep(s, e.target.checked)} />Include in ZIP</label>}
      {s.status === 'done' && <a href={`/api/shots/${s._id}/image?download=1`} download>Download this one</a>}
      <span className="steps"><button disabled={!previous} onClick={previous || undefined}>Previous</button><button disabled={!next} onClick={next || undefined}>Next</button></span>
    </div>
  </Dialog>;
}

function Removed({ report, close }) {
  return <Dialog label="ZIP downloaded" className="report" close={close}>
    <h2>ZIP downloaded</h2>
    <p>{count(report.files, 'file')} checked. No metadata or AI tags are left in {report.files === 1 ? 'it' : 'them'}.</p>
    <ul>
      {report.removed.map((r) => <li key={r.kind} className={r.count ? 'was' : ''}>
        <span>{r.label}</span><span>{r.count ? `Removed from ${r.count}` : report.unknown ? 'Cleared' : 'None found'}</span>
      </li>)}
    </ul>
    {report.unknown > 0 && <p className="muted small">{count(report.unknown, 'photo')} {report.unknown === 1 ? 'was' : 'were'} cleaned when added, before the tool kept a list of what it found.</p>}
    {report.removed.some((r) => r.kind === 'ai' && r.count > 0) && <p className="muted small">Only hidden data is removed. The pictures are still made with AI, so follow the rules of the shop you list on.</p>}
    <button className="primary" onClick={(e) => e.target.closest('dialog').close()}>Done</button>
  </Dialog>;
}

// A new address whenever the picture or the settings change, so the browser never shows an old version.
function hash(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
