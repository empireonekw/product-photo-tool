import { useEffect, useRef, useState } from 'react';
import { api, count, money } from './api.js';

const PLACES = { 'top-left': 'Top left', 'top-right': 'Top right', 'middle-center': 'Middle', 'bottom-left': 'Bottom left', 'bottom-right': 'Bottom right', repeat: 'Repeat all over' };

export default function Settings({ config, saved }) {
  const [s, setS] = useState(config.settings);
  const [preview, setPreview] = useState('');
  const [state, setState] = useState('');
  const [error, setError] = useState('');
  const [total, setTotal] = useState(config);
  const [logoBusy, setLogoBusy] = useState(false);
  const last = useRef('');
  useEffect(() => { api('/config').then(setTotal, () => {}); }, []);
  const wm = s.watermark, edges = s.edges;
  const change = (patch) => { setS((o) => ({ ...o, ...patch })); setState(''); };
  const setWm = (patch) => change({ watermark: { ...wm, ...patch } });
  const setEdges = (patch) => change({ edges: { ...edges, ...patch } });

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => api('/settings/preview', { method: 'POST', json: s, blob: true }).then((b) => {
      if (!live) return;
      URL.revokeObjectURL(last.current);
      last.current = URL.createObjectURL(b);
      setPreview(last.current);
    }, (e) => live && setError(e.message)), 200);
    return () => { live = false; clearTimeout(t); };
  }, [s]);
  useEffect(() => () => URL.revokeObjectURL(last.current), []);

  const save = async () => {
    setError('');
    setState('Saving…');
    try { const now = await api('/settings', { method: 'PUT', json: s }); setS(now); saved(now); setState('Saved'); } catch (e) { setError(e.message); setState(''); }
  };
  // Logo changes are saved at once, the other settings when you press Save.
  const logo = async (options) => {
    setError('');
    setLogoBusy(true);
    try {
      const { settings, note } = await api('/settings/logo', options);
      const { logo: file, logoSource, logoCut } = settings.watermark;
      saved(settings);
      setS((o) => ({ ...o, watermark: { ...o.watermark, logo: file, logoSource, logoCut } }));
      setError(note);
    } catch (e) { setError(e.message); }
    setLogoBusy(false);
  };
  const pickLogo = (file) => {
    if (!file) return;
    const form = new FormData();
    form.set('logo', file);
    logo({ method: 'POST', form });
  };

  return <main>
    <div className="head">
      <h1>Settings</h1>
      <div className="save"><span className="muted" role="status">{state}</span><button className="primary" onClick={save}>Save</button></div>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="work even">
      <figure className="preview">{preview && <img src={preview} alt="Preview of your watermark" />}</figure>
      <div className="stack">
        <section className="card panel">
          <label className="switch"><h2>Watermark</h2><input type="checkbox" role="switch" checked={wm.on} onChange={(e) => setWm({ on: e.target.checked })} /></label>
          {wm.on && <>
            <Pick name="type" value={wm.type} options={{ text: 'Text', logo: 'Logo' }} onChange={(type) => setWm({ type })} />
            {wm.type === 'text' ? <>
              <label className="field">Text<input value={wm.text} maxLength={60} placeholder="Your shop name" onChange={(e) => setWm({ text: e.target.value })} /></label>
              <Pick name="color" value={wm.color} options={{ white: 'White', black: 'Black' }} onChange={(color) => setWm({ color })} />
            </> : <div className="logo">
              {wm.logo && <img src={`/api/settings/logo.png?v=${wm.logo}`} alt="Your logo" />}
              <div className="stack">
                <label className="button file">{logoBusy ? 'Working…' : wm.logo ? 'Change logo' : 'Add logo'}<input type="file" accept="image/*" disabled={logoBusy} onChange={(e) => { pickLogo(e.target.files[0]); e.target.value = ''; }} /></label>
                {wm.logo && <a href={`/api/settings/logo.png?download=1&v=${wm.logo}`} download>Download as PNG</a>}
              </div>
              {wm.logo && <label className="field">Logo background<select value={wm.logoCut} disabled={logoBusy} onChange={(e) => logo({ method: 'PUT', json: { cut: e.target.value } })}>
                <option value="all">See-through</option><option value="around">See-through, only around the logo</option><option value="none">Keep as it is</option>
              </select></label>}
            </div>}
            <label className="field">Position<select value={wm.position} onChange={(e) => setWm({ position: e.target.value })}>{config.positions.map((p) => <option key={p} value={p}>{PLACES[p]}</option>)}</select></label>
            <Slide label="Size" value={wm.size} min={10} max={80} onChange={(size) => setWm({ size })} />
            <Slide label="Visibility" value={wm.opacity} min={5} max={100} onChange={(opacity) => setWm({ opacity })} />
          </>}
        </section>
        <section className="card panel">
          <h2>Pictures</h2>
          <label className="field">Background blur<select value={s.lens} onChange={(e) => change({ lens: e.target.value })}>
            <option value="off">Off</option><option value="light">Light, like a phone</option><option value="medium">Medium, like a camera</option><option value="strong">Strong, like a portrait lens</option>
          </select><small>For new pictures only, not in the preview.</small></label>
          <label className="field">Size<select value={s.resolution} onChange={(e) => change({ resolution: e.target.value })}>
            <option value="1K">Normal, 1000 pixels, {money(config.prices['1K'])} each</option><option value="2K">Large, 2000 pixels, {money(config.prices['2K'])} each</option>
          </select></label>
          <label className="switch">Add my real photos to the ZIP<input type="checkbox" role="switch" checked={s.originals} onChange={(e) => change({ originals: e.target.checked })} /></label>
          <details open={edges.on || undefined}>
            <summary>Extra edge blur <span className="muted">{edges.on ? 'on' : 'off'}</span></summary>
            <div className="stack">
              <label className="switch">Blur the picture edges<input type="checkbox" role="switch" checked={edges.on} onChange={(e) => setEdges({ on: e.target.checked })} /></label>
              {edges.on && <>
                <Slide label="Strength" value={edges.strength} min={0} max={100} onChange={(strength) => setEdges({ strength })} />
                <Slide label="Sharp area in the middle" value={edges.clear} min={10} max={90} onChange={(clear) => setEdges({ clear })} />
              </>}
              <p className="muted small">This can also soften the product.</p>
            </div>
          </details>
        </section>
        {config.teamCode && <p className="small">Team code for new accounts: <strong className="code">{config.teamCode}</strong></p>}
        <p className="muted small">Total so far: {count(total.made, 'picture')}, {money(total.spent)}</p>
      </div>
    </div>
  </main>;
}

function Slide({ label, value, onChange, ...range }) {
  return <label className="field"><span className="between">{label}<output>{value}%</output></span><input type="range" value={value} {...range} onChange={(e) => onChange(Number(e.target.value))} /></label>;
}
function Pick({ name, value, options, onChange }) {
  return <div className="chips" role="radiogroup" aria-label={name === 'type' ? 'Watermark type' : 'Text colour'}>{Object.entries(options).map(([v, label]) => <label className="chip" key={v}><input type="radio" name={name} checked={value === v} onChange={() => onChange(v)} />{label}</label>)}</div>;
}
