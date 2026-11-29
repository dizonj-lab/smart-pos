/** Who is signed in on this tablet. No imports, so db.ts can stamp records without a circular import. */
export type Role = 'owner' | 'supervisor' | 'cashier' | 'kitchen' | 'auditor';
export interface Actor { uid: string; name: string; role: Role }

let actor: Actor | null = null;
const listeners = new Set<(a: Actor | null) => void>();

export const getActor = () => actor;
export function setActor(a: Actor | null) {
  actor = a;
  for (const l of listeners) l(a);
}
export function onActor(l: (a: Actor | null) => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
/** Short record of who did something, kept on sales, voids and shifts. */
export const stamp = () => (actor ? { uid: actor.uid, name: actor.name } : undefined);
