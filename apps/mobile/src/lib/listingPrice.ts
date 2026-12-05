import { PRICE_LIMITS, indianDigits } from '@taskdrop/rules';

const inr = (minor: number) => '₹' + indianDigits(Math.round(minor / 100));

/**
 * The plain-words problem with a service price typed in whole rupees, or null when it is fine.
 * 0 (empty) is allowed: people ask for a quote. Limits come from `PRICE_LIMITS`, never hard-coded.
 */
export function listingPriceIssue(rupees: number): string | null {
  if (!(rupees > 0)) return null;
  const minor = rupees * 100;
  if (minor < PRICE_LIMITS.MIN_MINOR) return `A price, if you set one, is at least ${inr(PRICE_LIMITS.MIN_MINOR)}. Or leave it empty`;
  if (minor > PRICE_LIMITS.MAX_MINOR) return `A price can be at most ${inr(PRICE_LIMITS.MAX_MINOR)}. Or leave it empty`;
  return null;
}
