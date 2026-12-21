/**
 * The server's area rule must be the app's rule. Run from the repo root:
 *   node --experimental-strip-types --test supabase/functions/_shared/place.test.ts
 */
import assert from "node:assert/strict";
import test from "node:test";
import * as app from "../../../apps/mobile/src/lib/place.ts";
import * as server from "./place.ts";

const SAMPLES = [
  "Flat 402, Test Towers, Road 5, Near the park, Madhapur, Ward 104 Kondapur, Greater Hyderabad Municipal Corporation West Zone",
  "2222, Ward 104 Kondapur",
  "Road Number 8, Hyderabad, Telangana",
  "Madhapur, Hyderabad",
  "Remote",
  "12/3, 5th Cross, Indiranagar, Bengaluru, Karnataka 560038, India",
  "B-402, Casa Rouge, opposite the Reliance Fresh, 4th floor, Kondapur",
  "H 12, 402A, Sector 62, Noida",
  "",
  null,
];

test("the same address gets the same area from the app and the server", () => {
  for (const label of SAMPLES) assert.equal(server.roughPlace(label), app.roughPlace(label), String(label));
});

test("the door-level part is dropped, the area stays", () => {
  assert.equal(server.roughPlace("Flat 402, Sai Residency, Madhapur, Hyderabad"), "Madhapur, Hyderabad");
  assert.equal(server.roughPlace("2222, Ward 104 Kondapur"), "Kondapur");
});

test("the public label is the map's own name for the pin, and nothing that was typed", () => {
  assert.equal(server.publicArea("A-402, Casa Rouge, Kondapur", "Kondapur"), "Kondapur");
  assert.equal(server.publicArea("Casa Rouge Madhapur, Hyderabad", "Madhapur, Hyderabad"), "Madhapur, Hyderabad");
  assert.equal(server.publicArea("A-402, Casa Rouge", "17.4483, 78.3915"), null);
  assert.equal(server.publicArea("Flat 9, Sector 62, Noida", "Sector 62, Noida"), "Sector 62, Noida");
});

// supabase/tests/area_only_labels_415.test.sql runs the same lines through private.public_area (the database copy is a migration and keeps the older rule: it still shows the state; plan 1.42 follow-up).
test("a line sent alone gives its area, or nothing when that cannot be told", () => {
  const cases: [string, string | null][] = [
    ["Flat 402, Test Towers, Madhapur, Hyderabad", "Hyderabad"],
    ["Flat 402, Test Towers, Hyderabad, Telangana", "Hyderabad"],
    ["B-402, Casa Rouge, opposite the Reliance Fresh, Hyderabad, Telangana 500081, India", "Hyderabad"],
    ["A-402, Casa Rouge, Kondapur", "Kondapur"],
    ["A-402, Casa Rouge, opposite the Reliance Fresh", null],
    ["A-402, Casa Rouge", null],
    ["4th floor, Casa Rouge", null],
    ["2222, Ward 104 Kondapur", "Kondapur"],
    ["Flat 402, Test Towers, Madhapur, Ward 104 Kondapur, Greater Hyderabad Municipal Corporation West Zone", "Kondapur, Greater Hyderabad Municipal Corporation West Zone"],
    ["Madhapur, Hyderabad", "Madhapur, Hyderabad"],
    ["Sector 62, Noida", "Sector 62, Noida"],
    ["Kondapur", "Kondapur"],
    ["B-402", null],
    ["Remote", "Remote"],
    ["17.4483, 78.3915", null],
  ];
  for (const [line, area] of cases) assert.equal(server.publicArea(line), area, line);
});
