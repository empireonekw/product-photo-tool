import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import NewProduct from './NewProduct.jsx';
import Products from './Products.jsx';
import Product from './Product.jsx';
import Settings from './Settings.jsx';

const route = () => window.location.hash.slice(2);

export default function App() {
  const [page, setPage] = useState(route);
  const [me, setMe] = useState(null);
  const [config, setConfig] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const who = await api('/me');
      setMe(who);
      setConfig(who.email ? await api('/config') : null);
    } catch (e) { setError(e.message); }
  }, []);

  useEffect(() => {
    load();
    const move = () => { setPage(route()); window.scrollTo(0, 0); };
    const out = () => setMe((m) => m && { ...m, email: null });
    window.addEventListener('hashchange', move);
    window.addEventListener('signed-out', out);
    return () => { window.removeEventListener('hashchange', move); window.removeEventListener('signed-out', out); };
  }, [load]);

  if (error) return <main className="narrow"><p className="error" role="alert">{error}</p><button onClick={load}>Try again</button></main>;
  if (me && !me.email) return <Account needCode={me.needCode} done={load} />;
  if (!config) return <main><p className="muted">Loading…</p></main>;

  const logout = async () => {
    try { await api('/logout', { method: 'POST' }); window.location.hash = '/'; setConfig(null); await load(); } catch (e) { setError(e.message); }
  };
  const [name, id] = page.split('/');
  const tab = (href, label, on) => <a href={href} aria-current={on ? 'page' : undefined}>{label}</a>;
  return <>
    <header>
      <a className="brand" href="#/"><img src="/icon.svg" alt="" />Product Photo Tool</a>
      <nav aria-label="Main">
        {tab('#/', 'New', !name)}
        {tab('#/products', 'Recent', name === 'products' || name === 'p')}
        {tab('#/settings', 'Settings', name === 'settings')}
        <button className="link" title={me.email} onClick={logout}>Log out</button>
      </nav>
    </header>
    {name === 'products' ? <Products config={config} />
      : name === 'p' ? <Product key={id} id={id} config={config} />
      : name === 'settings' ? <Settings config={config} saved={(settings) => setConfig((c) => ({ ...c, settings }))} />
      : <NewProduct config={config} />}
  </>;
}

function Account({ needCode, done }) {
  const [isNew, setNew] = useState(false);
  const [form, setForm] = useState({ email: '', password: '', code: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (name) => (e) => setForm({ ...form, [name]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try { await api(isNew ? '/signup' : '/login', { method: 'POST', json: form }); await done(); } catch (x) { setError(x.message); setBusy(false); }
  };
  return <main className="narrow">
    <div className="brand"><img src="/icon.svg" alt="" />Product Photo Tool</div>
    <form className="card panel" onSubmit={submit}>
      <h1>{isNew ? 'Create your account' : 'Log in'}</h1>
      <label className="field">Email<input type="email" name="email" autoComplete="email" required autoFocus value={form.email} onChange={set('email')} /></label>
      <label className="field">Password<input type="password" name="password" required minLength={isNew ? 8 : undefined} autoComplete={isNew ? 'new-password' : 'current-password'} value={form.password} onChange={set('password')} />{isNew && <small>At least 8 characters.</small>}</label>
      {isNew && needCode && <label className="field">Team code<input value={form.code} required onChange={set('code')} /></label>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary wide" disabled={busy}>{isNew ? 'Sign up' : 'Log in'}</button>
      <p className="muted">{isNew ? 'Already have an account?' : 'New here?'} <button type="button" className="link" onClick={() => { setNew(!isNew); setError(''); }}>{isNew ? 'Log in' : 'Sign up'}</button></p>
    </form>
  </main>;
}
