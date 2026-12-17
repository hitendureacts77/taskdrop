/**
 * Payment-dodge check for chat (plan F.19, owner 3 Dec 2026): "handle it in code first, then AI on top".
 *
 * APP COPY of supabase/functions/_shared/offPlatform.ts (the way mask.ts mirrors contacts.ts).
 * supabase/functions/_shared/offPlatform.test.ts fails if the two drift apart: change both together.
 *
 * Layer 1, the rules (this file): a chat message that asks to pay, be paid or deal outside TaskDrop (cash, UPI,
 * bank transfer, cancel the task and do it privately, skip the fee) is caught here, at once and for free. The app
 * warns the sender before it goes and shows a note under it to the other person; the api files it for staff.
 * Nothing is refused: a warning that is sometimes wrong is fine, a chat that will not send is not.
 *
 * Layer 2, the AI (api/index.ts chatGuard): a second opinion on what the rules caught, and a look at messages the
 * rules did not catch but that talk about money (moneyHint). Its verdict only goes to staff, never to the person.
 *
 * Contact details (phones, emails, links) are a separate rule (contacts.ts), refused until the work starts.
 */

/** How much of a message one pass of the rules reads. Payment talk fits easily; it keeps every regex fast on any input. */
export const READ_MAX = 1000;
/** T39: a long message is read whole, in overlapping pieces of READ_MAX that start STEP apart (200 characters shared), up to this ceiling. */
export const SCAN_MAX = 12000;
const STEP = 800;
const clip = (t: string): string => t.slice(0, READ_MAX).replace(/\s+/g, " ");

export type OffPlatformKind = "pay_outside" | "upi" | "skip_app";

/** UPI ids: name@bank handle. An email has a dot after the @, a UPI id does not. */
export const UPI_ID = /(?<![\w.-])[\w.-]{2,64}@(?:ok\w{2,10}|ybl|ibl|axl|apl|yapl|paytm|upi|axisbank|icici|sbi|hdfcbank|kotak|yesbank|fbl|jupiteraxis|slc|pt(?:hdfc|sbi|yes|axis)|waicici|waaxis|wahdfcbank|wasbi|abfspay|freecharge|airtel|jio|ikwik|indus|idfcbank|federal|rbl|barodampay|unionbank|pnb|cnrb|boi|mahb|kbl|dbs|hsbc|citi|sc)\b(?!\.)/i;

/** Each rule: what it means, and the words that show it. English, then Hindi and Telugu written in English letters. */
export const RULES: { kind: OffPlatformKind; re: RegExp }[] = [
  // Paying or being paid some other way.
  { kind: "pay_outside", re: /\bpay(?:ing|ment)?\s+(?:me\s+|you\s+|him\s+|her\s+|us\s+|the\s+(?:rest|balance|remaining)\s+)?(?:directly|direct|personally|separately|offline|outside|in\s+cash|by\s+cash|cash|on\s+g\s?pay|by\s+g\s?pay|via\s+g\s?pay|on\s+phone\s?pe|on\s+paytm|via\s+upi|by\s+upi|on\s+upi|through\s+upi|by\s+bank|to\s+my\s+(?:account|bank|upi|number))\b/i },
  { kind: "pay_outside", re: /\b(?:cash\s+(?:only|payment|in\s+hand|on\s+delivery)|only\s+cash|direct\s+payment|offline\s+payment|hand\s+cash|give\s+(?:me\s+)?(?:the\s+)?cash)\b/i },
  { kind: "pay_outside", re: /\b(?:send|transfer|give)\s+(?:the\s+)?(?:money|amount|payment|balance|advance|rest)\s+(?:to|on|in|via|through)\s+(?:my\s+)?(?:g\s?pay|phone\s?pe|paytm|upi|bank|account|number)\b/i },
  { kind: "upi", re: /\b(?:my\s+upi|upi\s+id|upi\s+number|g\s?pay\s+(?:number|no|me)|phone\s?pe\s+(?:number|no|me)|paytm\s+(?:number|no|me)|scan\s+(?:my\s+)?qr|send\s+(?:me\s+)?(?:a\s+)?qr)\b/i },
  { kind: "upi", re: UPI_ID },
  // Leaving TaskDrop for this job or the next one.
  { kind: "skip_app", re: /\b(?:outside|without|off)\s+(?:the\s+|this\s+)?(?:app|taskdrop|platform)\b/i },
  { kind: "skip_app", re: /\bcancel\s{1,3}(?:the\s|this\s|it\s)?(?:task|job|booking|order|request)?\s{0,3}(?:on|in|from)\s+(?:the\s+)?(?:app|taskdrop)\b|\bcancel\s+(?:it|the\s+task|this\s+task|the\s+job|this)\s+and\s+(?:i|we|pay|call|do)\b/i },
  { kind: "skip_app", re: /\b(?:save|avoid|skip|no)\s+(?:the\s+|any\s+)?(?:app\s+)?(?:fee|fees|commission|charges|platform\s+fee|service\s+fee)\b/i },
  { kind: "skip_app", re: /\b(?:book|hire|call|contact|message)\s+me\s+directly\b|\bnext\s+time\s+(?:call|contact|book|message|whatsapp)\s+me\b|\bdeal\s+directly\b/i },
  // Hindi in English letters.
  { kind: "skip_app", re: /\bapp\s+(?:ke\s+)?(?:bahar|baahar|bina)\b|\btaskdrop\s+(?:ke\s+)?(?:bahar|bina)\b|\bcommission\s+(?:bachao|bachaao|bachega|bach\s+jayega|nahi\s+(?:dena|lagega))\b|\bapp\s+(?:se|me|mein)\s+cancel\b/i },
  { kind: "pay_outside", re: /\b(?:seedha|sidha|direct)\s+(?:paisa|paise|payment|pay|de\s+(?:do|dena|dijiye)|bhej\s*(?:do|dena|dijiye)?)\b|\b(?:cash|nakad|naqad)\s+(?:de\s*(?:do|dena|dijiye)|dedo|dena|mein|me\s+(?:de|dena|pay))\b|\bpaise?\s+(?:cash|haath)\s+(?:me|mein)\b/i },
  // Telugu in English letters.
  { kind: "skip_app", re: /\bapp\s+(?:bayata|bayataa|lekunda|lēkunda)\b|\bcommission\s+(?:ledu|lekunda|save\s+avthundi)\b/i },
  { kind: "pay_outside", re: /\b(?:direct\s*ga|cash\s*ga|nerugaa?|naaku\s+direct)\s+(?:pay|ivvandi|ivvu|iste|icchey|ichey|cheyandi|cheyyandi|pampandi|veyandi)\b/i },
];

/**
 * What a chat message asks for outside TaskDrop, or null. The text is read as written and once more with spaced
 * letters joined ("c a s h" becomes "cash"), which is how people slip words past a filter.
 */
export function findOffPlatform(raw: string): { kind: OffPlatformKind; match: string } | null {
  if (!raw || raw.startsWith("::media::")) return null;
  // Runs of spaces are made one first (padding cannot push words out of reach), then the text is read in overlapping
  // pieces up to SCAN_MAX, so the work stays bounded for any input (security review, T39).
  const flat = raw.slice(0, SCAN_MAX).replace(/\s+/g, " ");
  for (let from = 0; from < flat.length; from += STEP) {
    const text = flat.slice(from, from + READ_MAX);
    const joined = text.replace(/\b(?:\w\s){2,}\w\b/g, (run) => run.replace(/\s/g, ""));
    for (const candidate of joined === text ? [text] : [text, joined]) {
      for (const rule of RULES) {
        const m = rule.re.exec(candidate);
        if (m) return { kind: rule.kind, match: m[0].slice(0, 60) };
      }
    }
    if (from + READ_MAX >= flat.length) break;
  }
  return null;
}

/**
 * Whether a message the rules did not catch still talks about money or leaving the app, so the AI is worth asking.
 * Wide on purpose; the AI's own daily cap keeps the cost at zero.
 */
export function moneyHint(raw: string): boolean {
  if (!raw || raw.length < 8 || raw.startsWith("::media::")) return false;
  const text = clip(raw);
  return /₹|\brs\.?\s?\d|\d\s?(?:rs|inr)\b|\b(?:rupees?|pay|paid|paying|payment|paisa|paise|cash|upi|g\s?pay|phone\s?pe|paytm|bank|account|transfer|commission|fees?|charges|cancel|directly|outside|bahar|seedha|sidha|bayata|nakad|qr)\b/i.test(text);
}

/** The plain words the app shows; the same wording for the sender (before it goes) and under the bubble. */
export const SENDER_WARNING =
  "Paying outside TaskDrop isn’t protected: no refund and no help if something goes wrong. Keep the payment in the app.";
export const RECEIVER_NOTE = "Pay only through TaskDrop. Cash, UPI or bank payments outside the app aren’t protected.";

/** What staff read in the reports list, for each kind. */
export const KIND_LABEL: Record<OffPlatformKind, string> = {
  pay_outside: "asks to pay outside TaskDrop",
  upi: "shares a UPI id or asks for UPI",
  skip_app: "asks to deal outside the app or skip the fee",
};

/** App only: whether sending this draft first shows the payment warning (caught by the rules, this exact text not yet confirmed). */
export function needsOffPlatformWarning(text: string, confirmedText: string | null, caught: boolean): boolean {
  return caught && confirmedText !== text;
}

/** Whether a note goes under this bubble: only the other person's text messages, never photos or my own. */
export function showReceiverNote(m: { who: 'me' | 'them'; kind?: string }, caught: boolean): boolean {
  return caught && m.who === 'them' && m.kind !== 'image';
}
