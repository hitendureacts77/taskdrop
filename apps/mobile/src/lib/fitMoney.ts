/**
 * Type sizes for the wallet's big money figures, so one is never broken in the middle or cut off: on a 390 px phone
 * the Hire wallet's two side by side figures split large amounts over two lines (1 Dec 2026). react-native-web cannot
 * shrink text to fit, so the size is worked out from the text. Pure, tested in Node (fitMoney.test.ts).
 */

// Widths in em of Plus Jakarta Sans extra-bold with tabular figures, measured in the web build (0.600 a digit, 0.687
// the ₹ sign, 0.386 a comma, 0.408 a point) and rounded up for a little room.
const DIGIT_EM = 0.62;
const RUPEE_EM = 0.71;
const POINT_EM = 0.42;

/** The space between the two columns: 16 px, a 1 px rule, 16 px. */
export const PAIR_GAP = 33;
/** Under this size two figures side by side read too small, so each gets a row of its own. */
export const PAIR_MIN_SIZE = 22;

/** How wide `text` is at size 1. */
export function moneyEm(text: string): number {
  let em = 0;
  for (const c of text) em += c === ',' || c === '.' ? POINT_EM : c === '₹' ? RUPEE_EM : DIGIT_EM;
  return em;
}

/** The largest whole size, at most `max`, at which `text` fits in `width` px. `fontScale`: the phone's text size. */
export function fitMoneySize(text: string, width: number, max: number, fontScale = 1): number {
  return Math.max(1, Math.min(max, Math.floor(width / (moneyEm(text) * fontScale))));
}

/** Two figures in a card `width` px wide: one size for both, side by side while that stays readable. */
export function fitMoneyPair(a: string, b: string, width: number, max: number, fontScale = 1): { stacked: boolean; size: number } {
  const both = (w: number) => Math.min(fitMoneySize(a, w, max, fontScale), fitMoneySize(b, w, max, fontScale));
  const side = both((width - PAIR_GAP) / 2);
  return side >= Math.min(PAIR_MIN_SIZE, max) ? { stacked: false, size: side } : { stacked: true, size: both(width) };
}
