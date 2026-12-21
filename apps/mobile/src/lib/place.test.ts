import test from 'node:test';
import assert from 'node:assert/strict';
import { deviceGeocodeLabel, pickedPlaceName, roughPlace, tidyLabel } from './place.ts';

const OSM = 'Madhapur,  Ward 104 Kondapur,  Greater Hyderabad Municipal Corporation West Zone';

test('B176: a label has one space after each comma and none doubled', () => {
  assert.equal(tidyLabel(OSM), 'Madhapur, Ward 104 Kondapur, Greater Hyderabad Municipal Corporation West Zone');
  assert.equal(tidyLabel('Sirur,  Raikode   mandal, '), 'Sirur, Raikode mandal');
  assert.equal(tidyLabel('Kondapur'), 'Kondapur');
});

test('B176: the header names the place that was picked', () => {
  assert.equal(pickedPlaceName(OSM), 'Madhapur');
  assert.equal(pickedPlaceName('Flat 402, Sai Residency, Madhapur, Hyderabad'), 'Madhapur');
  assert.equal(pickedPlaceName('2222, Ward 104 Kondapur'), 'Kondapur');
  assert.equal(pickedPlaceName('Remote'), 'Remote');
  assert.equal(pickedPlaceName('402, 560038'), null);
  assert.equal(pickedPlaceName(null), null);
  // The public area rule is unchanged.
  assert.equal(roughPlace(OSM), 'Kondapur, Greater Hyderabad Municipal Corporation West Zone');
});

test('12 Dec: a lone "The" is never the area name', () => {
  assert.equal(pickedPlaceName('The, Harlur, Bengaluru, Karnataka'), 'Harlur');
  assert.equal(roughPlace('The, Bengaluru, Karnataka'), 'Bengaluru');
  assert.equal(pickedPlaceName('The'), null);
  assert.equal(pickedPlaceName('The Prestige Lakeside, Harlur'), 'The Prestige Lakeside');
});

test('12 Dec: a device geocode named "The" falls back to the locality', () => {
  assert.equal(
    deviceGeocodeLabel({ name: 'The', district: 'Kasavanahalli', city: 'Bengaluru', region: 'Karnataka' }),
    'Kasavanahalli, Bengaluru, Karnataka',
  );
  assert.equal(deviceGeocodeLabel({ name: 'Harlur', city: 'Bengaluru', region: 'Karnataka' }), 'Harlur, Bengaluru, Karnataka');
  assert.equal(deviceGeocodeLabel(null), '');
});

test('plan 1.42: the area keeps the locality and the city, not the state', () => {
  assert.equal(roughPlace('Kondapur, Hyderabad, Telangana, 500084, India'), 'Kondapur, Hyderabad');
  assert.equal(roughPlace('Flat 402, Sai Residency, Madhapur, Hyderabad, Telangana'), 'Madhapur, Hyderabad');
  assert.equal(roughPlace('Hyderabad, Telangana'), 'Hyderabad');
  assert.equal(roughPlace('Telangana'), 'Telangana');
  assert.equal(roughPlace('Kondapur'), 'Kondapur');
});

// Nothing finer than the locality may come out, whatever the address looks like.
const FULL_ADDRESSES: { label: string; area: string; secrets: string[] }[] = [
  { label: 'Flat 402, Sai Residency, Road No 36, Jubilee Hills, Hyderabad, Telangana 500033, India', area: 'Jubilee Hills, Hyderabad', secrets: ['402', 'Sai', 'Residency', 'Road', '36', '500033'] },
  { label: '12/3, 5th Cross, Indiranagar, Bengaluru, Karnataka 560038, India', area: 'Indiranagar, Bengaluru', secrets: ['12', '5th', 'Cross', '560038'] },
  { label: 'H No 8-2-293/82, Plot 45, Madhapur, Hyderabad, Telangana, 500081', area: 'Madhapur, Hyderabad', secrets: ['8-2', '293', '45', '500081'] },
  { label: 'B-402, Casa Rouge, MG Road, Kondapur, Hyderabad', area: 'Kondapur, Hyderabad', secrets: ['402', 'Casa', 'Rouge', 'MG'] },
  { label: '402 Prestige Heights, Sector 62, Noida, Uttar Pradesh 201301', area: 'Sector 62, Noida', secrets: ['402', 'Prestige', '201301'] },
  { label: 'Sri Sai Nilayam Building, Near Metro Station, Ameerpet, Hyderabad', area: 'Ameerpet, Hyderabad', secrets: ['Nilayam', 'Metro', 'Building'] },
  { label: '17.44831, 78.39152, Kondapur, Hyderabad', area: 'Kondapur, Hyderabad', secrets: ['17.4', '78.3'] },
  { label: '9876543210, 4th floor, Whitefield, Bengaluru, Karnataka', area: 'Whitefield, Bengaluru', secrets: ['9876', 'floor'] },
  { label: '221B Lake View Road, Powai, Mumbai, Maharashtra 400076, India', area: 'Powai, Mumbai', secrets: ['221', 'Lake', 'Road', '400076'] },
];

test('plan 1.42: nothing finer than the locality leaks from a full Indian address', () => {
  for (const { label, area, secrets } of FULL_ADDRESSES) {
    const out = roughPlace(label);
    assert.equal(out, area, label);
    for (const s of secrets) assert.ok(!out!.includes(s), `${label} leaked "${s}" in "${out}"`);
    assert.doesNotMatch(out!, /\b\d{3,}\b|\d+\/|#/, `${label} -> ${out} has a door or PIN number`);
  }
});

test('plan 1.42: a pin with only coordinates gives no area', () => {
  assert.equal(roughPlace('17.4483, 78.3915'), null);
  assert.equal(roughPlace('500084'), null);
});

test('plan 1.42: a door number later in the piece is dropped too', () => {
  assert.equal(roughPlace('TEST flat 1, Kondapur'), 'Kondapur');
  assert.equal(roughPlace('Green Valley flat no. 12, Kondapur, Hyderabad'), 'Kondapur, Hyderabad');
  assert.equal(roughPlace('Lake View Block B-4, Madhapur, Hyderabad'), 'Madhapur, Hyderabad');
  assert.equal(roughPlace('Jayanagar 4th Block, Bengaluru'), 'Jayanagar 4th Block, Bengaluru');
});
