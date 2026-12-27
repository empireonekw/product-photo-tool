import { useEffect, useRef } from 'react';

export default function Dialog({ label, close, className = '', children }) {
  const ref = useRef(null);
  useEffect(() => { ref.current.showModal(); }, []);
  return <dialog ref={ref} className={className} aria-label={label} onClose={close} onClick={(e) => e.target === ref.current && ref.current.close()}>
    <button className="x" aria-label="Close" onClick={() => ref.current.close()}>×</button>
    {children}
  </dialog>;
}
