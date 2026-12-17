/**
 * The photo door. Run from the repo root:
 *   node --experimental-strip-types --test supabase/functions/photo-upload/receive.test.ts
 */
import assert from "node:assert/strict";
import test from "node:test";
import { type ImageKitConfig, MAX_IMAGE_BYTES, UPLOAD_URL, uploadAddress } from "../_shared/imagekit.ts";
import { receivePhoto } from "./receive.ts";

// Made-up keys for the test only; they open nothing.
const cfg: ImageKitConfig = { publicKey: "public_testkey", privateKey: "private_testkey", urlEndpoint: "https://ik.imagekit.io/demo", env: "local" };
const FOLDER = "/local/u/11111111-1111-4111-8111-111111111111";
const NAME = "55555555-5555-4555-8555-555555555555.jpg";
const PLACE = `${FOLDER}/${NAME}`;
const NOW = Date.UTC(2026, 11, 17, 10, 0, 0);
const BASE = "https://ref.supabase.co/functions/v1";

function imageKit(answer: { ok: boolean; body?: unknown } = { ok: true, body: { fileId: "f1" } }) {
  const calls: { url: string; auth?: string; form: FormData }[] = [];
  const fetcher = async (url: string, init?: { headers?: Record<string, string>; body?: FormData }) => {
    calls.push({ url, auth: init?.headers?.Authorization, form: init!.body! });
    return { ok: answer.ok, status: answer.ok ? 200 : 400, json: async () => answer.body ?? null };
  };
  return { calls, fetcher };
}

/** The form every installed version sends, with whatever folder and name it says. */
function form(folder = FOLDER, fileName = NAME, bytes = 10): FormData {
  const f = new FormData();
  f.append("file", new Blob([new Uint8Array(bytes)], { type: "image/jpeg" }), fileName);
  for (const [k, v] of Object.entries({ fileName, folder, publicKey: cfg.publicKey, token: "t", expire: "1", signature: "s", useUniqueFileName: "false", isPrivateFile: "true" })) f.append(k, v);
  return f;
}
const post = (url: string, body: FormData) => new Request(url, { method: "POST", body });

test("the form installed versions send is stored at the place in the address, private, never over another file", async () => {
  const { url } = await uploadAddress(cfg, BASE, PLACE, NOW);
  const ik = imageKit();
  const res = await receivePhoto(post(url, form("/local/u/elsewhere", "other.jpg")), cfg, ik.fetcher, NOW);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { fileId: "f1" });
  assert.equal(ik.calls.length, 1);
  assert.equal(ik.calls[0].url, UPLOAD_URL);
  assert.match(ik.calls[0].auth ?? "", /^Basic /);
  const sent = ik.calls[0].form;
  assert.equal(sent.get("folder"), FOLDER);
  assert.equal(sent.get("fileName"), NAME);
  assert.equal(sent.get("overwriteFile"), "false");
  assert.equal(sent.get("useUniqueFileName"), "false");
  assert.equal(sent.get("isPrivateFile"), "true");
  assert.equal((sent.get("file") as File).size, 10);
});

test("another place, another signature or a late upload is refused before anything is stored", async () => {
  const { url } = await uploadAddress(cfg, BASE, PLACE, NOW);
  const other = { ...cfg, privateKey: "private_other" };
  const bad: [string, number][] = [
    [url.replace("55555555-5555", "66666666-5555"), NOW],
    [url.replace("11111111-1111", "22222222-1111"), NOW],
    [url.replace(/e=\d+/, "e=9999999999"), NOW],
    [url.replace(/&s=.*/, ""), NOW],
    [url.replace(/&s=.*/, "&s="), NOW],
    [(await uploadAddress(other, BASE, PLACE, NOW)).url, NOW],
    [url, NOW + 6 * 60 * 1000],
    [`${BASE}/photo-upload`, NOW],
  ];
  for (const [address, now] of bad) {
    const ik = imageKit();
    const res = await receivePhoto(post(address, form()), cfg, ik.fetcher, now);
    assert.equal(res.status, 403, address);
    assert.equal(ik.calls.length, 0);
  }
});

test("no photo, too big, no keys, the wrong method and an ImageKit refusal each get a plain answer", async () => {
  const { url } = await uploadAddress(cfg, BASE, PLACE, NOW);
  const ik = imageKit();
  const run = (req: Request, c: ImageKitConfig | null = cfg) => receivePhoto(req, c, ik.fetcher, NOW);
  assert.equal((await run(post(url, new FormData()))).status, 400);
  assert.equal((await run(new Request(url, { method: "POST", body: "not a form" }))).status, 400);
  assert.equal((await run(post(url, form(FOLDER, NAME, MAX_IMAGE_BYTES + 1)))).status, 413);
  assert.equal((await run(post(url, form(FOLDER, NAME, MAX_IMAGE_BYTES + 100_000)))).status, 413);
  assert.equal((await run(post(url, form()), null)).status, 503);
  assert.equal((await run(new Request(url))).status, 405);
  assert.equal((await run(new Request(url, { method: "OPTIONS" }))).status, 204);
  assert.equal(ik.calls.length, 0);
  // A second picture for a place that has one: ImageKit says no, and so do we.
  const res = await receivePhoto(post(url, form()), cfg, imageKit({ ok: false }).fetcher, NOW);
  assert.equal(res.status, 502);
});
