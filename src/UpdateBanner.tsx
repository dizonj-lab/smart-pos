import { useEffect, useState } from 'react';
import { applyUpdate, describeBuild, watchForUpdates, type Remote } from './version';

/**
 * Shows when the server has a newer build than the one running on this tablet.
 * On the lock screen (nobody mid-order) it updates by itself; while someone works it asks first.
 */
export default function UpdateBanner({ idle }: { idle: boolean }) {
  const [remote, setRemote] = useState<Remote | null>(null);
  useEffect(() => watchForUpdates(setRemote), []);
  useEffect(() => { if (remote && idle) { const t = setTimeout(applyUpdate, 3000); return () => clearTimeout(t); } }, [remote, idle]);
  if (!remote) return null;
  return (
    <div role="status" className="glass" style={{ position: 'fixed', top: 12, left: '50%', transform: 'translateX(-50%)', zIndex: 30, padding: '10px 12px 10px 16px', borderRadius: 16, display: 'flex', gap: 12, alignItems: 'center', maxWidth: 'calc(100vw - 32px)' }}>
      <span className="grow">
        <strong>New version ready</strong>
        <span className="muted small" style={{ display: 'block' }}>{describeBuild(remote)}{idle ? ' · updating now…' : ''}</span>
      </span>
      {!idle && <button className="btn primary" style={{ height: 44 }} onClick={applyUpdate}>Update now</button>}
    </div>
  );
}
