/**
 * Sign-in with a texted code is not offered to people (owner, 5 Dec 2026: "We are not using any OTP features";
 * WhatsApp and Google only). The admin switch `signin_phone` stays the server's gate, and on staging it is on
 * because the automated tests sign in with the on-screen test code. So the number box shows only when that
 * switch is on AND the page is a test browser: one driven by automation (`navigator.webdriver`, Playwright), or
 * opened once with `?phone-door=1` (kept for the browser tab). The Android and iOS apps never show it.
 */
const KEY = 'td.phoneDoor';

export function phoneDoorOpen(env: { webdriver: boolean; search: string; remembered: boolean }): boolean {
  return env.webdriver || env.remembered || /(?:^|[?&])phone-door=1(?:&|$)/.test(env.search);
}

let cached: boolean | null = null;

function testBrowser(): boolean {
  if (cached !== null) return cached;
  // The phone apps have no `document`: never a test browser there.
  if (typeof window === 'undefined' || typeof document === 'undefined') return (cached = false);
  let remembered = false;
  try {
    remembered = window.sessionStorage.getItem(KEY) === '1';
  } catch {
    // Storage blocked: only the address can open it.
  }
  const open = phoneDoorOpen({
    webdriver: typeof navigator !== 'undefined' && navigator.webdriver === true,
    search: window.location?.search ?? '',
    remembered,
  });
  if (open && !remembered) {
    try {
      window.sessionStorage.setItem(KEY, '1');
    } catch {
      // Not kept: fine, this page still has it.
    }
  }
  return (cached = open);
}

/** Whether the number box and texted code are offered on this screen. */
export function phoneCodeOffered(signInPhone: boolean): boolean {
  return signInPhone && testBrowser();
}

// Read as the page loads: the web router tidies the address (dropping `?phone-door=1`) before any sheet opens.
testBrowser();
