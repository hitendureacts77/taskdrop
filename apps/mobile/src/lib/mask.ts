/**
 * Contact details stay inside TaskDrop until someone is hired: a quote or a
 * proposal that carries a phone number, an email or a chat handle lets both
 * sides take the job off the platform, and with it the escrow that protects
 * them. So those are hidden as they are typed, not rejected after the fact.
 */

const HIDDEN = '•••';

// Digits written another way still make a phone number: Devanagari, Arabic-Indic or full-width digits,
// keycap emoji (9️⃣), or eight or more spelled-out digits in a row ("nine eight seven six ...").
// Found 2026-10-24 by the break-it test: all three got a phone number past the rule.
const DIGIT_BLOCKS = [0x0660, 0x06f0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0xff10];
const DIGIT_WORDS: Record<string, string> = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9' };

export function normalizeDigits(text: string): string {
  return text
    .replace(/(\d)️?⃣/g, '$1')
    .replace(/\p{Nd}/gu, (d) => {
      const cp = d.codePointAt(0) ?? 0;
      const start = DIGIT_BLOCKS.filter((b) => b <= cp).pop();
      return start === undefined || cp - start > 9 ? d : String(cp - start);
    })
    .replace(/\b(?:(?:zero|one|two|three|four|five|six|seven|eight|nine)\b[\s,.-]*){8,}/gi, (run) =>
      (run.match(/zero|one|two|three|four|five|six|seven|eight|nine/gi) ?? []).map((w) => DIGIT_WORDS[w.toLowerCase()]).join(' '),
    );
}

// T38 (17 Dec): numbers split by "_" or "/" or by characters that show nothing (zero-width spaces, soft hyphens,
// direction marks) are still one number. Dates, times, prices and a PIN code after a flat number are not phone numbers,
// so a run that needs "/" or "_" to reach nine digits is read after dates and a trailing PIN code are taken out of it.
// Every pattern here is bounded the same way as the others (contacts.test.ts times them on 20,000 characters).
const INVISIBLE = /[\u00ad\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;
const DATE = /(?<![\d/_])(?:(?:0?[1-9]|[12]\d|3[01])[/_](?:0?[1-9]|1[0-2])[/_](?:(?:19|20)\d{2}|\d{2})|(?:19|20)\d{2}[/_](?:0?[1-9]|1[0-2])[/_](?:0?[1-9]|[12]\d|3[01]))(?![\d/_])/g;
const PIN = /(?<=\s)[1-8]\d{2}\s?\d{3}(?![\d/_])/g;
const PLAIN_PHONE = /(?:\+?\d[\s\-.()]*){8,}\d/;
const SPLIT_PHONE = /(?:\+?\d[\s\-.()/_]*){8,}\d/;

/** Whether the text holds a phone number: nine or more digits in a run, however the run is split. Digits already normalised. */
export function holdsPhone(text: string): boolean {
  const t = text.replace(INVISIBLE, '');
  if (PLAIN_PHONE.test(t)) return true;
  if (!/[/_]/.test(t)) return false;
  return SPLIT_PHONE.test(t.replace(DATE, ' ').replace(PIN, ' '));
}

// Every pattern below takes time in step with the length of the text, whatever the text is (contacts.test.ts times
// them): the part before an @ is at most 64 characters, as in a real address, and no two runs of spaces may meet.
const EMAIL = /[A-Z0-9._%+-]{1,64}@[A-Z0-9.-]+\.[A-Z]{2,}/i;

const PHONE_AT = 4;

export const PATTERNS: RegExp[] = [
  // Emails.
  new RegExp(EMAIL.source, 'gi'),
  // An email written out to dodge the rule: "a (at) b (dot) com", "a at b dot com". Found by the plan 2.10 break-it run.
  /(?<![\w.+-])[\w.+-]+\s*[(\[{<]\s*at\s*[)\]}>]\s*[\w-]+(?:\s*(?:[(\[{<]\s*dot\s*[)\]}>]|\.)\s*[\w-]+)+|[\w.+-]{1,64}\s+at\s+[\w-]+\s+dot\s+[a-z]{2,}\b/gi,
  // Links and chat deep-links (wa.me, t.me, instagram.com/...).
  /\b(?:https?:\/\/|www\.)\S+/gi,
  /\b(?:wa\.me|t\.me|instagram\.com|facebook\.com|fb\.me|telegram\.me)\/\S*/gi,
  // Phone numbers: 8+ digits, allowing spaces, dashes, dots, brackets and a
  // leading +country code -- "+91 98765 43210", "98765-43210", "(080) 2345 6789".
  /(?:\+?\d[\s\-.()/_\u00ad\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]*){8,}\d/g,
  // Social handles written out: "@ravi_fixes", "insta: ravi", "whatsapp me on".
  /(?:^|\s)@[A-Za-z0-9_.]{3,}/g,
  /\b(?:whats\s?app|insta(?:gram)?|telegram|snapchat|call me on|ping me on)\b\s*[:\-]?\s*\S*/gi,
];

export function maskContacts(text: string): { text: string; masked: boolean } {
  // Digits in another script or spelled out are read as digits when they make a phone number.
  const plain = normalizeDigits(text);
  let out = plain !== text && holdsPhone(plain) ? plain : text;
  let masked = false;
  for (const re of PATTERNS) {
    out = out.replace(re, (m) => {
      // The phone pattern also takes "/" and "_": a date or a flat number with a PIN code is left as it is.
      if (re === PATTERNS[PHONE_AT] && !holdsPhone(m)) return m;
      masked = true;
      // Keep the leading space a handle pattern swallowed, so words don't run together.
      return (/^\s/.test(m) ? ' ' : '') + HIDDEN;
    });
  }
  return { text: out, masked };
}

// A door-level address: flat/house/plot/door numbers, "12/3 5th cross",
// "#45, 2nd main", a six-digit PIN code, or "my address is".
export const ADDRESS: RegExp[] = [
  /\b(?:flat|house|h\s?\.?\s?no|door|plot|apartment|apt|block|shop)\s*(?:(?:no\.?|number|#)\s*)?(?:[:#\-.]\s*)?\d+[a-z]?\b/i,
  /#\s?\d+[a-z]?\s*,/i,
  /\b\d+(?:\s*(?:st|nd|rd|th))?\s+(?:cross|main|street|lane|road|block|sector|phase)\b/i,
  /\b\d{1,4}\s*[/\-]\s*\d{1,4}\b[^.\n]{0,40}\b(?:street|st|road|rd|lane|cross|main|nagar|colony|layout|society)\b/i,
  // A PIN code, but not an amount: "₹200000", "Rs 250000", "150000 rupees".
  /(?<![₹\d,.]\s?|\brs\.?\s?|\binr\s?)\b[1-9]\d{2}\s?\d{3}\b(?![\s\-.]*\d)(?!\s*(?:rs\b|rupees|inr\b|\/-))/i,
  /\bmy\s+(?:home\s+)?address\s+is\b/i,
];

export type ContactIssue = 'phone' | 'email' | 'link' | 'handle' | 'address';

/**
 * What kind of contact detail a post contains, if any. Posts are public, so
 * unlike quotes (where details are hidden as typed) a post that carries one
 * is stopped before it can go out, with the reason.
 */
export function findContactIssue(text: string): ContactIssue | null {
  if (EMAIL.test(text) || new RegExp(PATTERNS[1].source, 'i').test(text)) return 'email';
  if (holdsPhone(normalizeDigits(text))) return 'phone';
  if (/\b(?:https?:\/\/|www\.)\S+/i.test(text) || /\b(?:wa\.me|t\.me|instagram\.com|facebook\.com|fb\.me|telegram\.me)\//i.test(text)) return 'link';
  if (/(?:^|\s)@[A-Za-z0-9_.]{3,}/.test(text) || /\b(?:whats\s?app|telegram|snapchat|call me on|ping me on)\b/i.test(text)) return 'handle';
  if (ADDRESS.some((re) => re.test(text))) return 'address';
  return null;
}

/**
 * The same rule for profiles, worded for them. A profile is public to everyone
 * who quotes or is quoted, so it carries basics only; contacts are exchanged
 * inside TaskDrop once a task is locked and under way.
 */
export function profileIssueMessage(issue: ContactIssue): string {
  switch (issue) {
    case 'phone':
      return 'You can’t put a phone number on your profile. It’s shared automatically once a task starts.';
    case 'email':
      return 'You can’t put an email address on your profile. Talk in TaskDrop chat once you’re hired.';
    case 'link':
      return 'Links aren’t allowed on your profile. Share them in chat once a task is booked.';
    case 'handle':
      return 'Social handles and chat apps aren’t allowed on your profile. Use TaskDrop chat instead.';
    case 'address':
      return 'Don’t share your address here. Your area is enough — the exact spot is only shared for a booked task.';
  }
}

/**
 * Names and usernames are shown to strangers, so they must not smuggle a
 * number out either: "@9876543210" is a phone number with an @ in front.
 */
export function nameCarriesContact(name: string): boolean {
  return /\d{7,}/.test(normalizeDigits(name).replace(/[\s\-._/\u00ad\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g, '')) || EMAIL.test(name);
}

/** The same rule for an offer's proposal (W2-2), worded for the worker sending it. */
export function offerIssueMessage(issue: ContactIssue): string {
  switch (issue) {
    case 'phone':
      return 'Remove the phone number. It’s shared automatically once you’re hired.';
    case 'email':
      return 'Remove the email address. Talk in TaskDrop chat once you’re hired.';
    case 'link':
      return 'Remove the link. Share it in chat once you’re hired.';
    case 'handle':
      return 'Remove the chat handle or app name. You’ll talk in TaskDrop chat once you’re hired.';
    case 'address':
      return 'Don’t share your address here. The exact spot is shared once the task is booked.';
  }
}

export function contactIssueMessage(issue: ContactIssue): string {
  switch (issue) {
    case 'phone':
      return 'Remove the phone number. You can share it in chat after you hire someone.';
    case 'email':
      return 'Remove the email address. You can share it in chat after you hire someone.';
    case 'link':
      return 'Remove the link. Share it in chat once you’ve hired someone.';
    case 'handle':
      return 'Remove the chat handle or app name. You’ll talk in TaskDrop chat once you hire.';
    case 'address':
      return 'Remove the house, flat or street number. Just the area is fine — you set the exact spot later, and only the person you hire sees it.';
  }
}
