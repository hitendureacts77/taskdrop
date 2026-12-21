// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { MAX_PRICE_INR, MIN_PRICE_INR } from './limits.ts';

/**
 * A price the person already typed in their request ("... budget 450 rupees", "for Rs. 1,500", "₹2k"), in rupees.
 * Used only when the budget is still empty. It reads a number only when something marks it as money (a rupee
 * sign, Rs, INR, "rupees", or the word "budget"), so "2 BHK", "3 hours", "6 pm" and phone numbers are never a price.
 * Null when there is none, or when it falls outside the allowed range.
 */
const NUM = String.raw`(\d{1,3}(?:,\d{2,3})+|\d+)(\.\d{1,2})?`;
const K = String.raw`(?:\s?(k|thousand)(?![a-z]))?`;
// What a bare number after "budget" may not be followed by: it is a time, a size or a count, not money.
const NOT_MONEY = String.raw`(?!\s*(?:am|pm|a\.m|p\.m|bhk|rk|hrs?|hours?|mins?|minutes?|days?|weeks?|km|kms|kg|ml|l\b|people|persons?|rooms?|sq|sft|ft|x\b|:|/|-\d))`;

const PATTERNS: RegExp[] = [
  // Rs 450, Rs. 450, INR 450, ₹450
  new RegExp(String.raw`(?:₹|\brs\.?|\binr)\s*${NUM}${K}`, 'i'),
  // 450 rupees, 450 rs, 450 inr, 2k rupees
  new RegExp(String.raw`(?<![\d.,])${NUM}${K}\s*(?:rupees?|rs\b\.?|inr\b|₹)`, 'i'),
  // budget 450, budget of 450, budget is 450, budget: 450
  new RegExp(String.raw`\bbudget\s*(?:of|is|:|-)?\s*${NUM}${K}${NOT_MONEY}`, 'i'),
];

export function priceFromText(text: string | null | undefined): number | null {
  if (!text) return null;
  for (const re of PATTERNS) {
    const m = re.exec(text);
    if (!m) continue;
    const digits = m[1].replace(/,/g, '');
    // A phone number or any long run of digits is not a price.
    if (digits.length >= 8) continue;
    let value = Number(digits + (m[2] ?? ''));
    if (m[3]) value *= 1000;
    value = Math.round(value);
    if (Number.isFinite(value) && value >= MIN_PRICE_INR && value <= MAX_PRICE_INR) return value;
  }
  return null;
}
