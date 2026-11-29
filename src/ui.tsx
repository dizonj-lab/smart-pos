import { createContext, useContext } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { DEFAULT_SETTINGS, db, onHandAll } from './db';

export interface ToastMsg { text: string; bad?: boolean }
export const ToastContext = createContext<(t: ToastMsg) => void>(() => undefined);
export const useToast = () => useContext(ToastContext);

export function Toast({ msg }: { msg: ToastMsg }) {
  return <div className={'toast' + (msg.bad ? ' bad' : '')} role="status">{msg.text}</div>;
}

export const useSettings = () => useLiveQuery(() => db.settings.get('main'), []) ?? DEFAULT_SETTINGS;
export const useItems = () => useLiveQuery(() => db.items.toArray(), []) ?? [];
export const useStock = () => useLiveQuery(() => onHandAll(), []) ?? new Map<number, number>();

const SWATCH: Record<string, string> = {
  'Rice meals': 'linear-gradient(135deg,#C98B4A,#8A4E22)', Sides: 'linear-gradient(135deg,#E9DCCB,#B9A68E)',
  Noodles: 'linear-gradient(135deg,#E3B35B,#A8742A)', Drinks: 'linear-gradient(135deg,#8FB8E8,#4A6FA8)', Snacks: 'linear-gradient(135deg,#D8A0A0,#9A5A5A)',
  // Kusinaku (Utak) categories
  Beef: 'linear-gradient(135deg,#B5654A,#6E2E1E)', Pork: 'linear-gradient(135deg,#D9906B,#93502F)', Chicken: 'linear-gradient(135deg,#E8B86A,#A87532)',
  Vegetables: 'linear-gradient(135deg,#8CC48A,#3F7A44)', Fish: 'linear-gradient(135deg,#86B9C9,#3C7184)', Seafood: 'linear-gradient(135deg,#7FA9D6,#3A5E92)',
  Silog: 'linear-gradient(135deg,#F0CF6A,#B48A22)', Rice: 'linear-gradient(135deg,#E9DCCB,#B9A68E)', Beverage: 'linear-gradient(135deg,#8FB8E8,#4A6FA8)',
  Coffee: 'linear-gradient(135deg,#A8805E,#5B3A22)', 'Coffee & Non Coffee': 'linear-gradient(135deg,#B89574,#6B4A30)',
  Chips: 'linear-gradient(135deg,#F2B45A,#C0702A)', 'Breads & Biscuits': 'linear-gradient(135deg,#DDB98A,#9C7444)', 'Candies & Sweets': 'linear-gradient(135deg,#E6A0C4,#A0567C)',
};
export const swatch = (cat: string) => SWATCH[cat] ?? 'linear-gradient(135deg,#9A9A9A,#5A5A5A)';

/** Parses "85" or "85.50" into centavos. Returns NaN when invalid. */
export function toCentavos(v: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(v.trim())) return NaN;
  return Math.round(parseFloat(v) * 100);
}
