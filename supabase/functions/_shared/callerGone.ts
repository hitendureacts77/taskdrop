/**
 * A caller that hung up while its request body was still arriving (a phone that lost signal, a closed tab).
 *
 * Deno reports that as an exception from the body read, e.g. "Http: error reading a body from connection: end of
 * file before message length reached". It is not a fault of ours and nobody is left to answer, so the functions end
 * quietly with one info line instead of an error in Sentry (16 Dec 2026, TASKDROP-15 and TASKDROP-X).
 *
 * Ask only about an error thrown by reading the REQUEST body. The same words from a fetch to another service mean
 * that service dropped us, which is a real error and must stay loud; those come as a TypeError, which is not matched.
 *
 * No Deno imports on purpose, so the tests run from Node.
 */

/** The answer's status when the caller is gone (nginx's "client closed request"). Nobody reads it; it only marks the log. */
export const CALLER_GONE_STATUS = 499;

/** The line the functions log, at info. */
export const CALLER_GONE_LOG = "caller hung up before the request arrived";

/** Deno's own error classes for a connection that ended under us. */
const DROPPED = new Set(["ConnectionReset", "ConnectionAborted", "BrokenPipe", "UnexpectedEof"]);

/** Whether an error from reading the request body means the caller is gone. Anything else is a real error. */
export function callerGone(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  if (DROPPED.has(e.name)) return true;
  return e.name === "Http" && /^error reading a body from connection\b/i.test(e.message);
}

/** What `read` gives, or null when the caller hung up meanwhile. Any other error is thrown on. */
export async function unlessGone<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (e) {
    if (callerGone(e)) return null;
    throw e;
  }
}
