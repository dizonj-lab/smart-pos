/**
 * The sign-in background: the outlet's own photo when one is set in Settings > This tablet, darkened so the
 * glass panels and white text stay readable. Without a photo, the app's usual background shows.
 */
export function Backdrop({ photo }: { photo?: string }) {
  if (!photo) return null;
  return (
    <div aria-hidden="true" style={{ position: 'absolute', inset: 0, zIndex: 0, overflow: 'hidden' }}>
      <img src={photo} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(100deg, rgba(10,8,6,.78) 0%, rgba(10,8,6,.55) 45%, rgba(10,8,6,.35) 100%)' }} />
    </div>
  );
}
