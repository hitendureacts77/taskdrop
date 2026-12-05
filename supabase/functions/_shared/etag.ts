// ETags for answers that rarely change (app-config, F19). No Deno imports, so it is tested from Node.

/** A weak tag of the answer's bytes: the same text always gives the same tag. */
export async function etagOf(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return `W/"${Array.from(bytes.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("")}"`;
}

/** Whether an If-None-Match header names this tag (a list is allowed; a weak and a strong form are the same). */
export function sameTag(header: string | null, tag: string): boolean {
  if (!header) return false;
  const bare = (t: string) => t.trim().replace(/^W\//, "");
  return header.split(",").some((t) => bare(t) === bare(tag) || t.trim() === "*");
}
