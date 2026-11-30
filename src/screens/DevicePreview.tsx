import { useEffect, useMemo, useRef, useState } from 'react';
import { describeBuild } from '../version';

/**
 * Built-in device preview: shows the real app inside tablet and phone frames at their true screen
 * sizes, so it can be checked or demoed from a laptop. Open with #preview (Settings › About has a link).
 * The frames load the same app from this server, with the same data and sync.
 */
interface Device { id: string; name: string; w: number; h: number; kind: 'tablet' | 'phone' }
export const DEVICES: Device[] = [
  { id: 'ipad11', name: 'iPad Pro 11"', w: 1194, h: 834, kind: 'tablet' },
  { id: 'ipad10', name: 'iPad (10th gen)', w: 1180, h: 820, kind: 'tablet' },
  { id: 'tab10', name: 'Android tablet 10" (Galaxy Tab A8)', w: 1280, h: 800, kind: 'tablet' },
  { id: 'tab8', name: 'Android tablet 8"', w: 1024, h: 640, kind: 'tablet' },
  { id: 'iphone', name: 'iPhone 15', w: 852, h: 393, kind: 'phone' },
  { id: 'android', name: 'Android phone', w: 915, h: 412, kind: 'phone' },
];
const STARTS = [
  { id: '', label: 'Sign-in' },
  { id: '#attendance', label: 'Attendance' },
];
const BEZEL = 18;

/** Largest scale (up to 1) that fits a w×h device, plus bezel, into the space available. */
export function fitScale(w: number, h: number, availW: number, availH: number) {
  const s = Math.min((availW - 8) / (w + BEZEL * 2), (availH - 8) / (h + BEZEL * 2), 1);
  return Math.max(0.2, Math.floor(s * 100) / 100);
}

function Frame({ d, portrait, start, zoom, availW, availH, reloadKey }: { d: Device; portrait: boolean; start: string; zoom: number | 'fit'; availW: number; availH: number; reloadKey: number }) {
  const w = portrait ? Math.min(d.w, d.h) : Math.max(d.w, d.h);
  const h = portrait ? Math.max(d.w, d.h) : Math.min(d.w, d.h);
  const scale = zoom === 'fit' ? fitScale(w, h, availW, availH) : zoom;
  const outerW = (w + BEZEL * 2) * scale, outerH = (h + BEZEL * 2) * scale;
  return (
    <figure style={{ margin: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
      <div style={{ width: outerW, height: outerH, flex: 'none' }}>
        <div style={{ width: w + BEZEL * 2, height: h + BEZEL * 2, transform: `scale(${scale})`, transformOrigin: 'top left', borderRadius: d.kind === 'phone' ? 46 : 34, background: '#0b0b0d', boxShadow: '0 0 0 2px #2a2a30, 0 30px 80px rgba(0,0,0,.55)', padding: BEZEL, boxSizing: 'border-box', position: 'relative' }}>
          <span aria-hidden="true" style={{ position: 'absolute', top: portrait ? 7 : '50%', left: portrait ? '50%' : 7, width: 6, height: 6, borderRadius: '50%', background: '#2c2c34', transform: 'translate(-50%,-50%)' }} />
          <iframe key={reloadKey} title={`App on ${d.name}`} src={'./?embed=preview' + start} style={{ width: w, height: h, border: 0, borderRadius: d.kind === 'phone' ? 30 : 18, background: '#111', display: 'block' }} />
        </div>
      </div>
      <figcaption className="muted small">{d.name} · {w} × {h} · {Math.round(scale * 100)}%</figcaption>
    </figure>
  );
}

export default function DevicePreview() {
  const [deviceId, setDeviceId] = useState('ipad11');
  const [second, setSecond] = useState<string>('');
  const [portrait, setPortrait] = useState(false);
  const [start, setStart] = useState('');
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [reloadKey, setReloadKey] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState({ w: 1200, h: 800 });
  useEffect(() => {
    const el = stage.current; if (!el) return;
    const ro = new ResizeObserver(() => setAvail({ w: el.clientWidth, h: el.clientHeight - 28 }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const d = DEVICES.find((x) => x.id === deviceId)!;
  const d2 = DEVICES.find((x) => x.id === second);
  // Side by side: one shared scale so both frames fit across the stage together.
  const dims = (x: Device) => portrait ? [Math.min(x.w, x.h), Math.max(x.w, x.h)] : [Math.max(x.w, x.h), Math.min(x.w, x.h)];
  const pairZoom = (() => {
    if (!d2 || zoom !== 'fit') return zoom;
    const [w1, h1] = dims(d), [w2, h2] = dims(d2);
    const s = Math.min((avail.w - 40) / (w1 + w2 + BEZEL * 4), (avail.h - 8) / (Math.max(h1, h2) + BEZEL * 2), 1);
    return Math.max(0.2, Math.floor(s * 100) / 100);
  })();
  const perW = avail.w;
  const appUrl = useMemo(() => location.href.split('#')[0].split('?')[0] + start, [start]);

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: 12, padding: 14, boxSizing: 'border-box' }}>
      <div className="glass row" style={{ padding: '10px 12px', flexWrap: 'wrap', gap: 10, borderRadius: 20 }}>
        <div className="grow" style={{ minWidth: 200 }}>
          <div className="muted small">Smart-PoS · {describeBuild()}</div>
          <h1 style={{ fontSize: 22 }}>Device preview</h1>
        </div>
        <label className="f">Device
          <select className="fld" style={{ height: 44, width: 250 }} value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
            {DEVICES.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
        <label className="f">Side by side with
          <select className="fld" style={{ height: 44, width: 190 }} value={second} onChange={(e) => setSecond(e.target.value)}>
            <option value="">Nothing</option>
            {DEVICES.filter((x) => x.id !== deviceId).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
        <label className="f">Start on
          <select className="fld" style={{ height: 44, width: 140 }} value={start} onChange={(e) => setStart(e.target.value)}>
            {STARTS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
        </label>
        <div role="group" aria-label="Orientation" className="row" style={{ gap: 4, alignSelf: 'flex-end' }}>
          <button className={'pill' + (!portrait ? ' on' : '')} aria-pressed={!portrait} onClick={() => setPortrait(false)}>Landscape</button>
          <button className={'pill' + (portrait ? ' on' : '')} aria-pressed={portrait} onClick={() => setPortrait(true)}>Portrait</button>
        </div>
        <div role="group" aria-label="Zoom" className="row" style={{ gap: 4, alignSelf: 'flex-end' }}>
          {(['fit', 0.5, 0.75, 1] as const).map((z) => <button key={String(z)} className={'pill' + (zoom === z ? ' on' : '')} aria-pressed={zoom === z} onClick={() => setZoom(z)}>{z === 'fit' ? 'Fit' : `${z * 100}%`}</button>)}
        </div>
        <div className="row" style={{ gap: 6, alignSelf: 'flex-end' }}>
          <button className="btn" style={{ height: 44 }} onClick={() => setReloadKey((k) => k + 1)}>Reload</button>
          <a className="btn" style={{ height: 44, display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }} href={appUrl} target="_blank" rel="noreferrer">Open full screen</a>
          <a className="btn primary" style={{ height: 44, display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }} href="./">Back to the app</a>
        </div>
      </div>
      <div ref={stage} className="scroll" style={{ flex: 1, display: 'flex', gap: 24, alignItems: 'flex-start', justifyContent: 'center' }}>
        <Frame d={d} portrait={portrait} start={start} zoom={pairZoom} availW={perW} availH={avail.h} reloadKey={reloadKey} />
        {d2 && <Frame d={d2} portrait={portrait} start={start} zoom={pairZoom} availW={perW} availH={avail.h} reloadKey={reloadKey} />}
      </div>
      <p className="muted small" style={{ margin: 0 }}>The frames run the real app from this server at each device's true screen size, with the same data and sync. Touch is simulated with the mouse. Camera and offline mode need the HTTPS address.</p>
    </div>
  );
}
