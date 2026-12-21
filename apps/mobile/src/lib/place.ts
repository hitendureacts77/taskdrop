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
  '^(andhra pradesh|arunachal pradesh|assam|bihar|chhattisgarh|goa|gujarat|haryana|himachal pradesh|jharkhand|karnataka|kerala|' +
    'madhya pradesh|maharashtra|manipur|meghalaya|mizoram|nagaland|odisha|punjab|rajasthan|sikkim|tamil nadu|telangana|tripura|' +
    'uttar pradesh|uttarakhand|west bengal|delhi|new delhi|chandigarh|puducherry|jammu and kashmir|ladakh)$',
  'i',
);

/**
 * One place label, tidy: each part trimmed, empty parts dropped, joined with ", " and no run of spaces
 * (B176: "Madhapur,  Ward 104 Kondapur,  Greater ..." carried a double space after every comma).
 */
export function tidyLabel(label: string): string {
  return label
    .split(',')
    .map((x) => x.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(', ');
}

/**
 * The name of the place someone picked, for their own header: the first part that is an area, not a door
 * number ("Madhapur, Ward 104 Kondapur, Greater ..." is Madhapur, not Kondapur, B176). Null when none is.
 */
export function pickedPlaceName(label: string | null | undefined): string | null {
  if (!label) return null;
  for (const part of tidyLabel(label).split(', ')) {
    const name = roughPlace(part);
    if (name) return name;
  }
  return null;
}

/**
 * The first line of a device reverse-geocode, tidy. Some phones return a feature name that is only an
 * article ("The", from "The Prestige ..."): that is dropped and the locality (district) stands in, so the
 * area never reads "The".
 */
export function deviceGeocodeLabel(p: {
  name?: string | null;
  street?: string | null;
  district?: string | null;
  city?: string | null;
  subregion?: string | null;
  region?: string | null;
} | null | undefined): string {
  if (!p) return '';
  const lead = (p.name ?? p.street ?? '').trim();
  const lone = /^(the|a|an)$/i.test(lead);
  const first = lone ? (p.district ?? p.street ?? '') : lead;
  return [first, p.city ?? p.subregion, p.region]
    .map((x) => (x ?? '').trim())
    .filter(Boolean)
    .join(', ');
}

/**
 * The map's own name for a picked place, sent beside its label so the server never has to guess which part of a
 * typed address is the area. Undefined when only the typed line is known (an address saved by an older app).
 */
export function areaOfPlace(place: { label: string; area?: string; details?: unknown } | null | undefined): string | undefined {
  return place ? (place.area ?? (place.details ? undefined : place.label)) : undefined;
}
