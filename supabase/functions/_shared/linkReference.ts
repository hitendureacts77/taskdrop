/**
 * The reference_id for a legacy Razorpay Payment Link (full app review F11, 3 Dec 2026).
 *
 * It used to end in Date.now(), so a second tap, or a retry after a slow answer, made a second link that could be
 * paid as well. Now it is a hash of who pays, for what, how much, and the current minute: the same request within
 * the minute gives the same reference, Razorpay refuses a second link with it, and the razorpay function hands back
 * the link it already made. A new minute (or anything different) gives a new reference.
 *
 * Razorpay allows 40 characters; this is at most 34 ("promotion-" + 24 hex). Nothing personal can be read from it.
 * No Deno imports, so the unit tests run it under Node.
 */
export type LinkFor = {
  userId: string;
  purpose: "escrow" | "topup" | "promotion";
  taskId: string | null;
  promotionId: string | null;
  amountMinor: number;
  /** When the request came; only its minute is used. */
  at: Date;
};

export async function linkReference(l: LinkFor): Promise<string> {
  const minute = Math.floor(l.at.getTime() / 60_000);
  const text = [l.userId, l.purpose, l.taskId ?? "", l.promotionId ?? "", String(Math.round(l.amountMinor)), String(minute)].join("|");
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return `${l.purpose}-${[...d].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 24)}`;
}

/** True when Razorpay refused a new link because one with this reference_id already exists. */
export function isDuplicateReference(status: number, body: unknown): boolean {
  if (status !== 400 || !body || typeof body !== "object") return false;
  const err = (body as { error?: { description?: unknown; field?: unknown } }).error ?? {};
  return err.field === "reference_id" || /reference[_ ]id.*(already|exist|unique)|already exists.*reference/i.test(String(err.description ?? ""));
}
