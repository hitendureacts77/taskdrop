/** A vehicle named in the request, with the words India uses ("two-wheeler", "auto", "tempo"). A bare "auto"
 *  counts only as "my auto", so "auto-pay" is not a vehicle. */
export const NAMED_VEHICLE =
  "car|bike|motorcycle|motorbike|scooter|activa|bullet|bicycle|cycle|e-bike|ebike|suv|jeep|sedan|hatchback|(?:two|three|four|2|3|4)[- ]?wheeler|(?:auto[- ]?)?rickshaw|(?:my|our) auto(?!-| (?:pay|debit|renew|reply|save|correct))|truck|lorry|van|tempo|tractor";

/** Hinglish and spelling variants, mapped onto the words the topics use. */
export const SYNONYMS: [RegExp, string][] = [
  [/\bscooty\b/g, 'scooter'],
  [/\b(gaadi|gadi)\b/g, 'vehicle'],
  [/\b(mistri|mechanik)\b/g, 'mechanic'],
  [/\b(bijli|light nahi|current nahi)\b/g, 'electric'],
  [/\b(nal|tonti)\b/g, 'tap'],
  [/\b(safai|saaf)\b/g, 'cleaning'],
  [/\b(jhadu pocha|jhaadu|pocha)\b/g, 'cleaning'],
  [/\b(dhobi|kapde dhona|kapde)\b/g, 'laundry clothes'],
  [/\b(press|istri)\b/g, 'ironing'],
  [/\b(darzi|darji)\b/g, 'tailor'],
  [/\b(khana|khaana|rasoi)\b/g, 'cook food'],
  [/\b(bawarchi|maharaj)\b/g, 'cook'],
  [/\b(kutta|kutte|doggy|puppy|pup)\b/g, 'dog'],
  [/\b(billi|kitten)\b/g, 'cat'],
  [/\b(bachcha|bachche|bacche|baccha|kid|kids|toddler|baby)\b/g, 'child'],
  [/\b(dadi|nani|dada|nana|buzurg|old parents|senior citizen|elderly)\b/g, 'elder'],
  [/\b(padhai|tuition|tution|tutions)\b/g, 'tutor'],
  [/\b(shaadi|shadi|vivah)\b/g, 'wedding'],
  [/\b(janamdin|bday|b'day)\b/g, 'birthday'],
  [/\b(dukaan|dukan)\b/g, 'shop'],
  [/\b(saman|samaan)\b/g, 'items'],
  [/\b(ghar)\b/g, 'home'],
  [/\b(paudhe|paudha|bagicha|bageecha)\b/g, 'garden plants'],
  [/\b(rangai|putai|whitewash)\b/g, 'painting'],
  [/\b(kakroach|cockroaches|termites|deemak|keede)\b/g, 'pest cockroach'],
  [/\b(jaldi|turant|fatafat)\b/g, 'urgent'],
  [/\b(abhi)\b/g, 'right now'],
  [/\b(roz|rozana|har din|daily basis)\b/g, 'daily'],
  [/\b(har hafte|weekly basis)\b/g, 'weekly'],
  [/\b(chahiye|karna hai|karwana hai|karwana)\b/g, 'need'],
  [/\b(sasta|kam daam)\b/g, 'cheap'],
  [/\bphotocopy|xerox\b/g, 'print'],
  [/\b(fridge|refrigerator)\b/g, 'fridge'],
  [/\b(a\/c|a c|aircon|air conditioner)\b/g, 'ac'],
  [/\b(mobile|cellphone|smartphone|iphone)\b/g, 'phone'],
  [/\b(pc|desktop|macbook|notebook computer)\b/g, 'laptop'],
  [/\b(wi-fi|wi fi|router)\b/g, 'wifi'],
  [/\b(cv|biodata)\b/g, 'resume'],
  [/\b(itr|income tax return)\b/g, 'tax return'],
  [/\b(aadhar)\b/g, 'aadhaar'],
];

export function normalise(text: string): string {
  let t = ' ' + text.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ') + ' ';
  for (const [re, to] of SYNONYMS) t = t.replace(re, to);
  return t;
}

export const URGENT = /\b(urgent|urgently|asap|emergency|immediately|right now|right away|today|tonight|within an hour|in \d+ (min|mins|minutes|hours?))\b/;
export const REGULAR = /\b(daily|every ?day|every (morning|evening|night|week|weekend|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|weekly|monthly|weekdays|weekends|every weekday|mon(day)? to (fri|sat)(day|urday)?|regular|regularly|on a regular basis|twice a (day|week)|thrice a week|\d+ days a week|per month|long[- ]term|full[- ]time|part[- ]time)\b/;
export const PLACE = /\b(at (my )?(home|house|flat|apartment|office|shop|place|college|hostel|pg)|my (home|house|flat|apartment|office|shop|place|hostel|pg|kitchen|bathroom|bedroom|room|balcony|terrace|garden|living room|hall)|near me|nearby|in [a-z]+ (area|sector|colony|nagar|layout|road)|sector \d+|remote|online|from home)\b/;
export const REMOTE_OK = /\b(online|remote|remotely|video call|zoom|google meet|over (the )?phone|from home)\b/;

// ----------------------------------------------------------------- topics ----

