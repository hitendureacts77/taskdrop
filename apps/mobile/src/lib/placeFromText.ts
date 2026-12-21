/**
 * A place the request names after "in", "at" or "near" ("... tomorrow at 6 pm in Kondapur"), for a small hint on the
 * Place step that asks the person to check the area. No lookup is made, so nothing here is paid for or sent anywhere;
 * it only reads the words. Null when no place is named.
 */
const NOT_A_PLACE = new Set(
  ('the a an my our your his her their this that these those it me us home house flat room kitchen bathroom bedroom hall balcony garden terrace ' +
    'office shop store school college hospital morning evening afternoon night noon midnight today tonight tomorrow weekend week day days hour hours ' +
    'minute minutes time once least most any all some one two three four five six seven eight nine ten budget rs inr rupees rupee price cost around ' +
    'general person people need needs want wants about next first last half full great good best case front back side place area city town village ' +
    'person working order writing english hindi telugu urgent urgency advance cash upi the same short long').split(' '),
);

/** A word that ends a place's name ("Hitec City") though it names nothing alone. */
const PLACE_ENDING = /^(city|town|garden|village)$/i;

export function placeNamedInText(text: string | null | undefined): string | null {
  if (!text) return null;
  const re = /\b(?:in|at|near)\s+([A-Za-z][A-Za-z.'-]{2,}(?:\s+[A-Z][A-Za-z.'-]+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const words = m[1].split(/\s+/);
    if (NOT_A_PLACE.has(words[0].toLowerCase())) continue;
    // "at 6 pm" never gets here (a digit is not a letter), and "in" inside a word is skipped by \b.
    const name = words.filter((w, i) => i === 0 || PLACE_ENDING.test(w) || !NOT_A_PLACE.has(w.toLowerCase())).join(' ').replace(/[.'-]+$/, '');
    if (name.length >= 3) return name;
  }
  return null;
}
