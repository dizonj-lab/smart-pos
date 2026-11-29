import { createContext, useContext } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { DEFAULT_SETTINGS, db, onHandAll, type User } from './db';

export interface ToastMsg { text: string; bad?: boolean }
export const ToastContext = createContext<(t: ToastMsg) => void>(() => undefined);
export const useToast = () => useContext(ToastContext);

/** The person signed in on this tablet. */
export const UserContext = createContext<User | null>(null);
export const useUser = () => useContext(UserContext);

export function Toast({ msg }: { msg: ToastMsg }) {
  return <div className={'toast' + (msg.bad ? ' bad' : '')} role="status">{msg.text}</div>;
}

export const useSettings = () => useLiveQuery(() => db.settings.get('main'), []) ?? DEFAULT_SETTINGS;
export const useItems = () => useLiveQuery(() => db.items.toArray(), []) ?? [];
export const useStock = () => useLiveQuery(() => onHandAll(), []) ?? new Map<number, number>();

const SWATCH: Record<string, string> = {
  'Rice meals': 'linear-gradient(135deg,#C98B4A,#8A4E22)', Sides: 'linear-gradient(135deg,#E9DCCB,#B9A68E)',
  Noodles: 'linear-gradient(135deg,#E3B35B,#A8742A)', Drinks: 'linear-gradient(135deg,#8FB8E8,#4A6FA8)', Snacks: 'linear-gradient(135deg,#D8A0A0,#9A5A5A)',
  Beef: 'linear-gradient(135deg,#B5643C,#6E2E16)', Pork: 'linear-gradient(135deg,#C98B4A,#8A4E22)', Chicken: 'linear-gradient(135deg,#E3B35B,#A8742A)', Vegetables: 'linear-gradient(135deg,#8FBF6A,#4E7A2E)', Fish: 'linear-gradient(135deg,#7FB3C8,#3E6E86)', Seafood: 'linear-gradient(135deg,#E89A7A,#A8523A)', Silog: 'linear-gradient(135deg,#F2D27A,#B8922A)', Rice: 'linear-gradient(135deg,#E9DCCB,#B9A68E)', Beverage: 'linear-gradient(135deg,#8FB8E8,#4A6FA8)', CHIPS: 'linear-gradient(135deg,#F0C060,#B07820)', 'Candies & Sweets': 'linear-gradient(135deg,#E8A0C8,#A85088)', 'Breads & Biscuits': 'linear-gradient(135deg,#D8B48A,#946A3E)', Coffee: 'linear-gradient(135deg,#A07850,#5A3A22)',
};
export const swatch = (cat: string) => SWATCH[cat] ?? 'linear-gradient(135deg,#9A9A9A,#5A5A5A)';

/** Parses "85" or "85.50" into centavos. Returns NaN when invalid. */
export function toCentavos(v: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(v.trim())) return NaN;
  return Math.round(parseFloat(v) * 100);
}
