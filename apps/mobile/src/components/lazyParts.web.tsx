import { lazyPart } from './lazyPart';

/** Website only: the sheets that open on a tap are fetched after the screen is drawn (see lazyPart.tsx). */
export const BidSheet = lazyPart(() => import('./BidSheet').then((m) => m.BidSheet));
export const NowSheet = lazyPart(() => import('./NowSheet').then((m) => m.NowSheet));
