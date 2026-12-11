import { type Profile } from '../../data/api';
import { PRICE_LIMITS } from '@taskdrop/rules';
import { type Theme } from '../../theme';
import { FeedRow } from '../HomeScreen';

export type Detail = {
  id?: string;
  who: string;
  rating: string;
  whoMeta: string;
  tag: 'SERVICES' | 'PRODUCTS' | 'LOCAL HELP';
  /** The category the list card shows; the eyebrow uses it when there is one (B179). */
  category?: string;
  title: string;
  body: string;
  amountMinor: number;
  by: string | null;
  hasMedia: boolean;
  glyph: '▶' | '▤' | '';
  mediaPath: string | null;
  mediaKind: 'image' | 'video' | null;
  mediaSeconds: number | null;
  dur: string | null;
  /** The poster's options, as short labels (Flash Drop, Crew 1 of 3...). */
  options?: string[];
  /** From the list that opened the page: what it is and who stands behind it (see FeedRow). */
  kind?: 'request' | 'service';
  posterId?: string;
  poster?: Profile | null;
  minutes?: number;
  lat?: number | null;
  lng?: number | null;
};

export const QUOTE_STEP_MINOR = 5000; // ₹50
export const MIN_QUOTE_MINOR = PRICE_LIMITS.MIN_MINOR; // ₹20, the smallest offer

export function tagInk(t: Theme, tag: Detail['tag']): string {
  if (tag === 'SERVICES') return t.colors.accentDeep;
  if (tag === 'PRODUCTS') return t.colors.ink;
  return t.colors.muted;
}

export function isFeedRow(v: unknown): v is FeedRow {
  return !!v && typeof v === 'object' && 'title' in v && 'amountMinor' in v;
}
