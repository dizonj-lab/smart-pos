import type { Item } from './db';

/**
 * Turns a camera or gallery photo into a small square JPEG (center-cropped, 320 px),
 * stored as text so it syncs to every tablet like any other item field. About 20–40 KB each.
 */
export async function squarePhoto(file: Blob, size = 320): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('That file is not a photo')); i.src = url; });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    c.getContext('2d')!.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    return c.toDataURL('image/jpeg', 0.8);
  } finally { URL.revokeObjectURL(url); }
}

/** "350 g per serving · 6 pcs", or '' when nothing is set. */
export function servingText(i: Pick<Item, 'servingSize' | 'servingUnit' | 'pieces'>, half = false): string {
  const parts: string[] = [];
  if (i.servingSize) parts.push(`${Math.round(i.servingSize / (half ? 2 : 1))} ${i.servingUnit ?? 'g'}`);
  if (i.pieces) parts.push(`${half ? Math.max(1, Math.floor(i.pieces / 2)) : i.pieces} pcs`);
  return parts.join(' · ');
}
