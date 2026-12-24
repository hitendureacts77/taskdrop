// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { pinLink } from './hunt.ts';

/**
 * Where the hired worker has to go (owner, 24 Dec 2026). The map everywhere shows only the rounded area; the place the
 * customer set reaches the worker in the chat and on the task page, from the moment the work starts until it is
 * finished and paid. Who may see it is the database's rule (task_private, migrations 173 and 438): before and after
 * that the server sends neither the address nor the pin, and an online task has neither.
 */
export type ExactPlace = {
  /** The typed address, or the area when the customer only set a pin. */
  text: string;
  /** Only a pin was set: the words are just the area, the exact spot is in the link. */
  pinOnly: boolean;
  /** Opens the spot in the worker's own maps. */
  url: string;
  /** What Copy puts on the clipboard: the address, or the map link when there is no address. */
  copy: string;
};

export function exactPlace(p: {
  worker: boolean;
  address?: string | null;
  pin?: { lat: number; lng: number } | null;
  area?: string | null;
}): ExactPlace | null {
  const address = p.address?.trim() || null;
  const pin = p.pin && Number.isFinite(p.pin.lat) && Number.isFinite(p.pin.lng) ? p.pin : null;
  if (!p.worker || (!address && !pin)) return null;
  const url = pin ? pinLink(pin.lat, pin.lng) : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address!)}`;
  return { text: address ?? (p.area?.trim() || 'Marked on the map'), pinOnly: !address, url, copy: address ?? url };
}
