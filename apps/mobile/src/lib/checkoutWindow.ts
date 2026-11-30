import { Linking, Platform } from 'react-native';

/**
 * Web only: the Plan B payment page opens in its own tab. Browsers block a tab opened after a wait, so the
 * tab is claimed inside the tap (before asking the server) and filled once the checkout is known.
 * Native builds use the in-app PaymentSheet instead, and these do nothing.
 */
export function claimCheckoutWindow(): Window | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  try {
    return window.open('', '_blank');
  } catch {
    return null;
  }
}

export async function fillCheckoutWindow(w: Window | null, checkout: { url?: string; html?: string }): Promise<void> {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  try {
    if (checkout.url) {
      if (w && !w.closed) w.location.href = checkout.url;
      else await Linking.openURL(checkout.url);
    } else if (checkout.html) {
      if (w && !w.closed) {
        w.document.open();
        w.document.write(checkout.html);
        w.document.close();
      } else {
        const blob = new Blob([checkout.html], { type: 'text/html' });
        await Linking.openURL(URL.createObjectURL(blob));
      }
    }
  } catch {
    /* the screen keeps waiting and offers "Open payment page again" */
  }
}

/**
 * Hire-and-pay in one tap (review A6): the hire screen claims the tab inside the confirm tap, then the
 * payment screen opens and fills it. The tab is handed over here, not through navigation params.
 */
let handed: Window | null = null;
export function handOffCheckoutWindow(w: Window | null): void {
  if (handed && handed !== w) dropCheckoutWindow(handed);
  handed = w;
}
export function takeHandedCheckoutWindow(): Window | null {
  const w = handed;
  handed = null;
  return w;
}

/**
 * The hire-and-pay hand-off runs once. Coming Back to the payment screen (web remounts it with the same params)
 * must not open the payment again by itself, so each hand-off carries a one-time token.
 */
let autoPaySeq = 0;
const spentAutoPay = new Set<string>();
export function newAutoPayToken(): string {
  autoPaySeq += 1;
  return `${Date.now()}-${autoPaySeq}`;
}
/** True the first time a token is seen, false on every later visit. */
export function spendAutoPayToken(token: unknown): boolean {
  if (typeof token !== 'string' || !token || spentAutoPay.has(token)) return false;
  spentAutoPay.add(token);
  return true;
}

export function dropCheckoutWindow(w: Window | null): void {
  try {
    if (w && !w.closed) w.close();
  } catch {
    /* already gone */
  }
}
