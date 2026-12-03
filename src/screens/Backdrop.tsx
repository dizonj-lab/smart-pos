/**
 * The sign-in background: the outlet's own photo when one is set in Settings, otherwise a drawn food spread
 * (a buffet table seen from above: rice, adobo, pancit, vegetables, chafing dishes, cutlery), darkened so the
 * glass panels and white text stay readable.
 */
export function Backdrop({ photo }: { photo?: string }) {
  return (
    <div aria-hidden="true" style={{ position: 'absolute', inset: 0, zIndex: 0, overflow: 'hidden', background: '#1a1410' }}>
      {photo
        ? <img src={photo} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', filter: 'saturate(1.05)' }} />
        : <FoodSpread />}
      <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(100deg, rgba(10,8,6,.78) 0%, rgba(10,8,6,.55) 45%, rgba(10,8,6,.35) 100%)' }} />
    </div>
  );
}

// Dishes on the table: x, y (in a 1600×1000 view), radius, sauce colour, topping colour.
const DISHES: [number, number, number, string, string][] = [
  [1180, 230, 150, '#7a3b1c', '#a5562b'], // adobo
  [1460, 520, 130, '#d9a63e', '#efc65d'], // pancit
  [930, 600, 120, '#3f7d3a', '#6aa84f'], // pinakbet
  [1250, 800, 140, '#c9472b', '#e0703f'], // kaldereta
  [640, 230, 105, '#f3efe6', '#ffffff'], // rice
  [700, 880, 95, '#8c5a2b', '#b77a3e'], // tapa
  [1540, 130, 85, '#e8c27a', '#f4dca6'], // turon
  [380, 620, 80, '#f3efe6', '#ffffff'], // rice
];

function FoodSpread() {
  return (
    <svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice" style={{ width: '100%', height: '100%', display: 'block' }}>
      <defs>
        <radialGradient id="bd-table" cx="65%" cy="45%" r="75%"><stop offset="0" stopColor="#6b4a2f" /><stop offset=".6" stopColor="#3d2a1b" /><stop offset="1" stopColor="#1f160f" /></radialGradient>
        <radialGradient id="bd-plate" cx="40%" cy="35%" r="70%"><stop offset="0" stopColor="#ffffff" /><stop offset="1" stopColor="#d8d2c6" /></radialGradient>
        <radialGradient id="bd-steel" cx="35%" cy="30%" r="80%"><stop offset="0" stopColor="#e9edf0" /><stop offset=".55" stopColor="#9aa3aa" /><stop offset="1" stopColor="#5d656b" /></radialGradient>
        <filter id="bd-soft"><feGaussianBlur stdDeviation="2" /></filter>
        <filter id="bd-shadow" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="10" dy="16" stdDeviation="14" floodColor="#000" floodOpacity=".45" /></filter>
        <pattern id="bd-grain" width="18" height="18" patternUnits="userSpaceOnUse" patternTransform="rotate(8)"><path d="M0 9h18" stroke="rgba(255,255,255,.035)" strokeWidth="3" /></pattern>
      </defs>
      <rect width="1600" height="1000" fill="url(#bd-table)" />
      <rect width="1600" height="1000" fill="url(#bd-grain)" />
      {/* Banana leaf runner */}
      <path d="M820 -40 C 900 300, 1000 650, 1120 1060 L 1420 1060 C 1300 650, 1180 300, 1080 -40 Z" fill="#2f6b34" opacity=".55" />
      <path d="M950 -40 C 1030 300, 1120 650, 1270 1060" stroke="#8fc27a" strokeWidth="4" fill="none" opacity=".35" />
      {/* Chafing dishes */}
      {[[260, 300, 210, 130], [330, 860, 190, 120]].map(([x, y, w, h], i) => (
        <g key={'c' + i} filter="url(#bd-shadow)">
          <rect x={x - w} y={y - h} width={w * 2} height={h * 2} rx="40" fill="url(#bd-steel)" />
          <rect x={x - w + 24} y={y - h + 24} width={w * 2 - 48} height={h * 2 - 48} rx="26" fill={i ? '#b8762f' : '#8e3f22'} />
          <rect x={x - w + 24} y={y - h + 24} width={w * 2 - 48} height={h * 2 - 48} rx="26" fill="url(#bd-grain)" />
          <rect x={x - 40} y={y - h - 26} width="80" height="22" rx="11" fill="#c7cdd2" />
        </g>
      ))}
      {/* Plates and bowls with food */}
      {DISHES.map(([x, y, r, a, b], i) => (
        <g key={i} filter="url(#bd-shadow)">
          <circle cx={x} cy={y} r={r} fill="url(#bd-plate)" />
          <circle cx={x} cy={y} r={r * 0.78} fill={a} />
          {Array.from({ length: 9 }, (_, k) => {
            const ang = (k / 9) * Math.PI * 2 + i, d = r * (0.18 + ((k * 37) % 40) / 100);
            return <ellipse key={k} cx={x + Math.cos(ang) * d} cy={y + Math.sin(ang) * d} rx={r * 0.16} ry={r * 0.11} transform={`rotate(${k * 40 + i * 13} ${x + Math.cos(ang) * d} ${y + Math.sin(ang) * d})`} fill={b} opacity=".9" />;
          })}
          {k3(i).map(([dx, dy], k) => <circle key={'g' + k} cx={x + dx * r} cy={y + dy * r} r={r * 0.05} fill="#7cc36a" />)}
          <circle cx={x - r * 0.35} cy={y - r * 0.4} r={r * 0.22} fill="#fff" opacity=".12" filter="url(#bd-soft)" />
        </g>
      ))}
      {/* Cutlery */}
      <g stroke="#c9cfd4" strokeWidth="12" strokeLinecap="round" opacity=".85" filter="url(#bd-shadow)">
        <path d="M520 420 L 560 600" /><path d="M590 410 L 630 590" />
        <path d="M1010 120 L 1060 330" /><path d="M1080 110 L 1130 320" />
      </g>
      {/* Steam */}
      <g fill="none" stroke="#fff" strokeWidth="6" strokeLinecap="round" opacity=".12">
        <path d="M1150 60 c -30 -40, 30 -60, 0 -110" /><path d="M1210 70 c -30 -40, 30 -60, 0 -110" />
        <path d="M250 150 c -30 -40, 30 -60, 0 -110" /><path d="M300 160 c -30 -40, 30 -60, 0 -110" />
      </g>
    </svg>
  );
}
const k3 = (i: number): [number, number][] => [[-0.3 + i * 0.02, 0.1], [0.25, -0.2], [0.05, 0.35]];
