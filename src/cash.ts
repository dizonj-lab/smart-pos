/** Bills and coins the customer hands over, for the adding buttons at checkout (centavos). */
export const BILLS = [2000, 5000, 10000, 20000, 50000, 100000];

/** Adds a bill to what has been typed or tapped so far. Text in, text out (pesos with 2 decimals). */
export function addBill(typed: string, bill: number): string {
  const cur = /^\d+(\.\d{1,2})?$/.test(typed.trim()) ? Math.round(parseFloat(typed) * 100) : 0;
  return ((cur + bill) / 100).toFixed(2);
}

/** Reads an image file, shrinks it to fit maxPx, and returns a PNG data URL small enough to sync. */
export async function shrinkImage(file: File, maxPx = 512): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
    const k = Math.min(1, maxPx / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    const g = c.getContext('2d')!;
    g.imageSmoothingEnabled = false; // keep QR squares sharp
    g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  } finally { URL.revokeObjectURL(url); }
}
