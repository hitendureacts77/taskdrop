/**
 * roughPlace is the SERVER COPY of apps/mobile/src/lib/place.ts. The app hides the door-level part of an address as it draws it;
 * the api function keeps that part out of the public label (and stores it privately), because the server
 * decides. place.test.ts fails if the two drift apart: change both together.
 */
/**
 * The rough area of an address, for anyone who isn't on the job yet.
 *
 * Addresses in TaskDrop are door-level ("2222, Ward 104 Kondapur", "Flat
 * 402, Sai Residency, Madhapur, Hyderabad"). Before someone is hired, only
 * the neighbourhood is shown -- "Kondapur", "Madhapur, Hyderabad" -- never
 * the house, flat or plot number, a PIN code or raw coordinates. The state is
 * dropped, so a post reads "Kondapur, Hyderabad". The exact address is shared
 * with the person hired once they accept (the door part is kept owner-only).
 */
export function roughPlace(label: string | null | undefined): string | null {
  if (!label) return null;
  if (/^remote$/i.test(label.trim())) return 'Remote';
  const parts = label
    .split(',')
    // A PIN code can sit inside a part ("Karnataka 560038"); it is never shown.
    .map((x) => x.replace(/\b\d{6}\b/g, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    // Country, PIN codes, bare numbers and coordinates say nothing to a person.
    .filter((x) => !/^india$/i.test(x))
    // A lone article ("The") is a cut-off building name, not a place (12 Dec phone check).
    .filter((x) => !/^(the|a|an)$/i.test(x))
    .filter((x) => !/^[\d\s./#-]+$/.test(x))
    // Door-level pieces: house, flat, plot, door, block numbers, "#45", "12/3".
    .filter((x) => !/^(flat|house|h\.?\s?no|door|plot|apt|apartment|block|shop|floor|wing|room|unit)\b|^#|\bfloor\b/i.test(x))
    // The same, later in the piece: "Green Valley flat 12", "Lake View Block B-4".
    .filter((x) => !/\b(flat|house|h\.?\s?no|door|plot|apt|apartment|block|shop|wing|room|unit)\b\.?\s*(no\b\.?|number\b)?\s*#?\s*[a-z]?\s*-?\s*\d/i.test(x))
    // "12/3", and a bare door code: "B-402", "402A", "H 12".
    .filter((x) => !/^\d+[a-z]?\s*[/-]|^[a-z]{0,3}\s*[-/]?\s*\d+\s*[-/]?\s*[a-z]?$/i.test(x))
    // A landmark points at the door as well as a number does.
    .filter((x) => !/^(near|opp|opposite|behind|beside|next to|in front of)\b/i.test(x))
    // "Ward 104 Kondapur" -> "Kondapur"; "5th Cross, ..." is a street, not an area.
    .map((x) => x.replace(/^ward\s*\d+\s*/i, '').trim())
    .filter((x) => x && !/^\d+(st|nd|rd|th)?\s+(cross|main|street|lane|road)\b/i.test(x))
    // "402 Sai Nagar" -> "Sai Nagar": a leading house number is not part of the name.
    .map((x) => x.replace(/^#?\d+[a-z]?(?:[/-]\d+[a-z]?)*\s+(?=[a-z])/i, '').trim())
    // A street, not an area: "Road No 36", "Jubilee Hills Road", "MG Road".
    .filter((x) => x && !/^(road|rd)\.?\s*(no\.?|number)?\s*\d*$/i.test(x) && !/\b(road|rd|street|st|lane|cross|main|avenue|ave|highway|marg|path)\.?$/i.test(x))
    // A building or society name followed by the area: keep the area.
    .filter((x) => !/\b(residency|residences|apartments?|towers?|enclave|society|heights|villas?|nivas|complex|building|plaza|arcade|chambers|bhavan|mansion|hostel)\b/i.test(x));
  // The state says nothing a neighbour needs: "Kondapur, Hyderabad, Telangana" is "Kondapur, Hyderabad".
  const noState = parts.filter((x) => !STATE.test(x));
  const shown = noState.length > 0 ? noState : parts;
  if (shown.length === 0) return null;
  return shown.slice(-2).join(', ');
}

const STATE = new RegExp(
  "^(andhra pradesh|arunachal pradesh|assam|bihar|chhattisgarh|goa|gujarat|haryana|himachal pradesh|jharkhand|karnataka|kerala|" +
    "madhya pradesh|maharashtra|manipur|meghalaya|mizoram|nagaland|odisha|punjab|rajasthan|sikkim|tamil nadu|telangana|tripura|" +
    "uttar pradesh|uttarakhand|west bengal|delhi|new delhi|chandigarh|puducherry|jammu and kashmir|ladakh)$",
  "i",
);

/**
 * The public label of a place: the area only.
 *
 * `area` is what the map called the pin, which the app sends next to the whole line; nothing typed is in it, so it
 * is the label. An app from before that sends the line alone. When such a line starts with a door, the parts after
 * it were typed too and cannot be told from an area by their words, so only its end is used: the last part, with the
 * city before it when the line ends in a state (or from a map's "Ward 104 ..." on), and nothing at all when just one unknown part follows the door.
 *
 * private.public_area (migration 415) is the same rule for one line, used once on the rows already stored.
 */
export function publicArea(line: string | null | undefined, area?: string | null): string | null {
  if (area?.trim()) return roughPlace(area);
  if (!line) return null;
  const parts = line.split(",").map((x) => x.trim()).filter(Boolean);
  while (parts.length > 1 && /^(india|[\d\s-]+)$/i.test(parts[parts.length - 1])) parts.pop();
  if (parts.length < 2 || roughPlace(parts[0]) !== null) return roughPlace(line);
  const tail = parts.slice(1);
  const last = tail[tail.length - 1];
  // "Ward 104 ..." is written by maps only: from there on it is the area.
  const ward = tail.findIndex((x) => /^ward\s*\d/i.test(x));
  if (ward >= 0) return roughPlace(tail.slice(ward).join(", "));
  if (STATE.test(last.replace(/[\d\s]+$/, ""))) return roughPlace(tail.slice(-2).join(", "));
  return tail.length > 1 ? roughPlace(last) : null;
}
