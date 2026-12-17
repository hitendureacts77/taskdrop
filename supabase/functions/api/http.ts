/**
 * The gateway's own front-door rules, checked before any operation runs: how big
 * a request may be, which id it is traced under, and the headers every answer
 * carries.
 *
 * No Deno imports on purpose, so the tests run from Node.
 */

/** Sent by the app with every call and returned on every answer, so one failing call can be found in the logs. */
export const REQUEST_ID_HEADER = "x-request-id";

const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** The app's id for this call when it sent a usable one, otherwise a new one. Never trusted for anything but logs. */
export function requestIdFrom(headers: Headers, make: () => string = () => crypto.randomUUID()): string {
  const sent = headers.get(REQUEST_ID_HEADER);
  return sent && REQUEST_ID.test(sent) ? sent : make();
}

/** On every answer: nothing may be cached (each answer is one person's data), and the type is what it says. */
export const RESPONSE_HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

/** The same answer with the trace id and the headers above added. */
export function withGatewayHeaders(res: Response, requestId: string): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(RESPONSE_HEADERS)) headers.set(k, v);
  headers.set(REQUEST_ID_HEADER, requestId);
  // A browser page may read the id only when it is listed here.
  headers.set("Access-Control-Expose-Headers", REQUEST_ID_HEADER);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export { type Body, MAX_BODY_BYTES, readBody } from "../_shared/body.ts";
