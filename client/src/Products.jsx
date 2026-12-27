import { useEffect, useState } from 'react';
import { api, count, timeLeft } from './api.js';

export default function Products({ config }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api('/products').then(setList, (e) => setError(e.message)); }, []);

  return <main>
    <div className="head"><div><h1>Recent</h1><p className="muted">Photos are not kept. They are deleted {config.keepHours} hours after you add them.</p></div><a className="button" href="#/">New photos</a></div>
    {error && <p className="error" role="alert">{error}</p>}
    {list?.length === 0 && <p className="muted">Nothing here yet.</p>}
    <ul className="grid">
      {list?.filter((p) => p.photos.length).map((p) => <li key={p._id} className="card tile">
        <a href={`#/p/${p._id}`}>
          <img src={`/api/products/${p._id}/photos/${p.photos[0]._id}`} alt="" loading="lazy" />
          <strong>{p.name}</strong>
          <span className="muted">{p.waiting ? `Making ${count(p.waiting, 'picture')}…` : `${count(p.done, 'picture')}, ${timeLeft(p.createdAt, config.keepHours)} left`}{p.failed ? `, ${p.failed} failed` : ''}</span>
        </a>
      </li>)}
    </ul>
  </main>;
}
