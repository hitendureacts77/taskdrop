/**
 * Reading a request body without taking more than a function needs. No Deno imports, so the tests run from Node.
 */
import { callerGone } from "./callerGone.ts";

/** The largest body any function reads: the biggest real call is a few kilobytes. */
export const MAX_BODY_BYTES = 256 * 1024;

export type Body = { ok: true; text: string } | { ok: false; reason: "too_large" | "gone" };

/**
 * The request body as text, read no further than `max` bytes. A declared length
 * over the cap is refused without reading; a body that keeps coming past it is
 * cut off as soon as it crosses. A caller that hangs up while sending is `gone`; any other failure is thrown.
 */
export async function readBody(req: Request, max = MAX_BODY_BYTES): Promise<Body> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > max) return { ok: false, reason: "too_large" };
  if (!req.body) return { ok: true, text: "" };
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch (e) {
      if (callerGone(e)) return { ok: false, reason: "gone" };
      throw e;
    }
    const { done, value } = chunk;
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return { ok: false, reason: "too_large" };
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(all) };
}

/** The JSON object in the body, or null when it is not one, or is too big. */
export async function jsonObject(req: Request): Promise<Record<string, unknown> | null> {
  const read = await readBody(req);
  if (!read.ok) return null;
  const v = JSON.parse(read.text) as unknown;
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
