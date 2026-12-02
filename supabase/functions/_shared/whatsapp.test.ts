/**
 * WhatsApp sign-in helpers (plan S.6). Run from the repo root:
 *   node --experimental-strip-types --test supabase/functions/_shared/whatsapp.test.ts
 * (Deno runs it too: `deno test supabase/functions/_shared/whatsapp.test.ts`.)
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import {
  REF_ALPHABET,
  WA_NO_TITLE,
  WA_YES_TITLE,
  buttonId,
  buttonReplies,
  confirmText,
  deviceLabel,
  parseButtonId,
  checkSignature,
  cleanRef,
  cleanSecret,
  makeRef,
  makeSecret,
  parseRef,
  phoneFromWa,
  safeEqual,
  sha256Hex,
  signInText,
  textMessages,
  waLink,
} from "./whatsapp.ts";

test("a ref is 8 letters from the alphabet without 0 O 1 I L", () => {
  assert.equal(REF_ALPHABET.length, 31);
  for (const c of "0O1IL") assert.ok(!REF_ALPHABET.includes(c), c);
  const seen = new Set<string>();
  for (let i = 0; i < 500; i++) {
    const ref = makeRef();
    assert.match(ref, /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);
    seen.add(ref);
  }
  assert.equal(seen.size, 500, "refs repeat");
});

test("cleanRef takes our refs in any case and refuses anything else", () => {
  assert.equal(cleanRef("7k3qx9ma"), "7K3QX9MA");
  assert.equal(cleanRef(" 7K3QX9MA "), "7K3QX9MA");
  assert.equal(cleanRef("7K3QX9M"), null);
  assert.equal(cleanRef("7K3QX9MA1"), null);
  assert.equal(cleanRef("7K3QX0MA"), null, "0 is not in the alphabet");
  assert.equal(cleanRef("7K3QXIMA"), null, "I is not in the alphabet");
  assert.equal(cleanRef(undefined), null);
  assert.equal(cleanRef("'; drop--"), null);
});

test("the secret is 32 random bytes as base64url, and its hash is sha256 hex", async () => {
  const s = makeSecret();
  assert.match(s, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(s, makeSecret());
  assert.equal(cleanSecret(s), s);
  assert.equal(cleanSecret(s + "x"), null);
  assert.equal(cleanSecret(123), null);
  assert.equal(await sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("safeEqual compares whole strings", () => {
  assert.equal(safeEqual("abc", "abc"), true);
  assert.equal(safeEqual("abc", "abd"), false);
  assert.equal(safeEqual("abc", "abcd"), false);
  assert.equal(safeEqual("", ""), true);
});

test("the message text and the wa.me link", () => {
  const text = signInText("7K3QX9MA");
  assert.equal(text, "Sign me in to TaskDrop: TD-7K3QX9MA");
  assert.equal(waLink("91 98765-43210", text), "https://wa.me/919876543210?text=Sign%20me%20in%20to%20TaskDrop%3A%20TD-7K3QX9MA");
});

test("parseRef finds TD-XXXXXXXX anywhere, in any case", () => {
  assert.equal(parseRef("Sign me in to TaskDrop: TD-7K3QX9MA"), "7K3QX9MA");
  assert.equal(parseRef("td-7k3qx9ma"), "7K3QX9MA");
  assert.equal(parseRef("hi\nTD-7K3QX9MA thanks"), "7K3QX9MA");
  assert.equal(parseRef("Sign me in to TaskDrop"), null);
  assert.equal(parseRef("TD-7K3QX9M"), null, "too short");
  assert.equal(parseRef("TD-7K3QX9MAB"), null, "too long");
  assert.equal(parseRef("XTD-7K3QX9MA"), null, "part of another word");
  assert.equal(parseRef(undefined), null);
});

test("checkSignature takes Meta's sha256= HMAC of the exact bytes and nothing else", async () => {
  const body = '{"object":"whatsapp_business_account","entry":[]}';
  const sig = "sha256=" + createHmac("sha256", "app-secret").update(body).digest("hex");
  assert.equal(await checkSignature(body, sig, "app-secret"), true);
  assert.equal(await checkSignature(new TextEncoder().encode(body), sig.toUpperCase().replace("SHA256=", "sha256="), "app-secret"), true);
  assert.equal(await checkSignature(body + " ", sig, "app-secret"), false, "body changed");
  assert.equal(await checkSignature(body, sig, "other-secret"), false, "wrong secret");
  assert.equal(await checkSignature(body, null, "app-secret"), false, "no header");
  assert.equal(await checkSignature(body, sig.slice(7), "app-secret"), false, "no sha256= prefix");
  assert.equal(await checkSignature(body, sig, ""), false, "no secret set");
});

test("phoneFromWa takes 91 + an Indian mobile number only", () => {
  assert.equal(phoneFromWa("919876543210"), "9876543210");
  assert.equal(phoneFromWa("9876543210"), null, "no country code");
  assert.equal(phoneFromWa("+919876543210"), null);
  assert.equal(phoneFromWa("14155550123"), null, "not India");
  assert.equal(phoneFromWa("915876543210"), null, "Indian mobiles start with 6-9");
  assert.equal(phoneFromWa("919999999999"), null, "one digit repeated");
  assert.equal(phoneFromWa("9198765432101"), null);
  assert.equal(phoneFromWa(undefined), null);
});

test("textMessages reads text messages out of a Cloud API delivery and skips the rest", () => {
  const payload = {
    object: "whatsapp_business_account",
    entry: [{
      changes: [{
        value: {
          messages: [
            { id: "wamid.1", from: "919876543210", type: "text", text: { body: "Sign me in to TaskDrop: TD-7K3QX9MA" } },
            { id: "wamid.2", from: "919876543210", type: "image", image: { id: "x" } },
            { id: "wamid.3", from: "919876543210", type: "text", text: {} },
          ],
          statuses: [{ id: "wamid.0", status: "read" }],
        },
      }],
    }, { changes: [{ value: {} }] }],
  };
  assert.deepEqual(textMessages(payload), [
    { id: "wamid.1", from: "919876543210", body: "Sign me in to TaskDrop: TD-7K3QX9MA" },
  ]);
  assert.deepEqual(textMessages(null), []);
  assert.deepEqual(textMessages({ entry: "nope" }), []);
});

test("buttonReplies reads Yes/No taps and skips everything else", () => {
  const payload = {
    entry: [{
      changes: [{
        value: {
          messages: [
            { id: "wamid.9", from: "919876543210", type: "interactive", interactive: { type: "button_reply", button_reply: { id: "yes:7K3QX9MA", title: "Yes" } } },
            { id: "wamid.8", from: "919876543210", type: "interactive", interactive: { type: "list_reply", list_reply: { id: "x" } } },
            { id: "wamid.7", from: "919876543210", type: "text", text: { body: "yes:7K3QX9MA" } },
          ],
        },
      }],
    }],
  };
  assert.deepEqual(buttonReplies(payload), [{ id: "wamid.9", from: "919876543210", buttonId: "yes:7K3QX9MA" }]);
  assert.deepEqual(buttonReplies(null), []);
});

test("button ids carry the answer and the ref, and only ours parse", () => {
  assert.equal(buttonId("yes", "7K3QX9MA"), "yes:7K3QX9MA");
  assert.deepEqual(parseButtonId("yes:7K3QX9MA"), { answer: "yes", ref: "7K3QX9MA" });
  assert.deepEqual(parseButtonId("no:7k3qx9ma"), { answer: "no", ref: "7K3QX9MA" });
  assert.equal(parseButtonId("maybe:7K3QX9MA"), null);
  assert.equal(parseButtonId("yes:7K3QX9M0"), null, "0 is not a ref letter");
  assert.equal(parseButtonId("yes:7K3QX9MA:extra"), null);
  assert.equal(parseButtonId(undefined), null);
  // Cloud API limit: a button title is at most 20 characters.
  assert.ok(WA_YES_TITLE.length <= 20 && WA_NO_TITLE.length <= 20);
});

test("the confirmation names the device and the time in India, and warns about the scam", () => {
  const text = confirmText("Chrome on Windows", new Date("2026-12-02T09:35:00Z"));
  assert.match(text, /Chrome on Windows/);
  assert.match(text, /3:05\s?pm/i);
  assert.match(text, /never ask you to send a code or tap Yes for someone else/);
  assert.match(confirmText("", new Date()), /a new device/);
  assert.ok(text.length <= 1024, "Cloud API body limit");
});

test("deviceLabel gives a short plain name from a User-Agent", () => {
  const win = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
  assert.equal(deviceLabel(win), "Chrome on Windows");
  assert.equal(deviceLabel(win + " Edg/142.0.0.0"), "Edge on Windows");
  assert.equal(
    deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"),
    "Safari on iPhone",
  );
  assert.equal(deviceLabel("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/142.0 Mobile Safari/537.36"), "Chrome on Android");
  assert.equal(deviceLabel("okhttp/4.12.0"), "the TaskDrop app on Android");
  assert.equal(deviceLabel("TaskDrop/1 CFNetwork/1568 Darwin/24.0.0"), "the TaskDrop app on iPhone");
  assert.equal(deviceLabel(""), "a new device");
  assert.equal(deviceLabel(null), "a new device");
  assert.ok(deviceLabel("x".repeat(5000)).length <= 60);
});
