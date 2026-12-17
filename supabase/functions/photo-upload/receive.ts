/**
 * What photo-upload does with one request, kept apart from index.ts so the unit test can run it (no Deno here).
 */
import { type Fetch, type ImageKitConfig, MAX_IMAGE_BYTES, storePicture, uploadPlace } from "../_shared/imagekit.ts";

/** The picture plus the form around it. */
const MAX_FORM_BYTES = MAX_IMAGE_BYTES + 64 * 1024;

const answer = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

/** The body, read no further than `max` bytes; null when it is bigger. */
async function bounded(req: Request, max: number): Promise<Uint8Array | null> {
  if (Number(req.headers.get("content-length") ?? "0") > max) return null;
  const reader = req.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.byteLength;
  }
  return all;
}

export async function receivePhoto(req: Request, cfg: ImageKitConfig | null, fetcher: Fetch, nowMs: number): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "content-type" } });
  }
  if (req.method !== "POST") return answer({ error: "Unknown request" }, 405);
  if (!cfg) return answer({ error: "Photo uploads are not available right now" }, 503);
  // Before a byte of the picture is read: is this an address createUpload made, for this exact place, still in time?
  const place = await uploadPlace(cfg, req.url, nowMs);
  if (!place) return answer({ error: "That upload can no longer be used" }, 403);

  const bytes = await bounded(req, MAX_FORM_BYTES);
  if (!bytes) return answer({ error: "That photo is too big" }, 413);
  // Only the picture is taken from the form. Where it goes comes from the address.
  const form = await new Response(bytes as BodyInit, { headers: { "Content-Type": req.headers.get("content-type") ?? "" } })
    .formData().catch(() => null);
  const file = form?.get("file");
  if (!file || typeof file === "string" || file.size === 0) return answer({ error: "No photo arrived" }, 400);
  if (file.size > MAX_IMAGE_BYTES) return answer({ error: "That photo is too big" }, 413);

  const fileId = await storePicture(cfg, fetcher, place, file);
  // The app then calls attachMedia, which checks with ImageKit that it is a picture before it can be used.
  return fileId ? answer({ fileId }, 200) : answer({ error: "Could not upload that photo. Please try again." }, 502);
}
