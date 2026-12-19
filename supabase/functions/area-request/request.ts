/**
 * What a visitor may send from the website's "Request TaskDrop in your area" form, and how often (plan task 4.3).
 * No Deno imports, so the tests run from Node.
 */

export type AreaRequest = { area: string; interest: "hire" | "earn" | "both" };
export type Asked = { kind: "ok"; request: AreaRequest } | { kind: "robot" } | { kind: "bad"; error: string };

export const AREA_MAX = 80;
export const SAY_AREA = "Write the name of your city or area, for example Kondapur, Hyderabad.";
export const SAY_NO_CONTACT = "Write only the city or area. No phone numbers, emails or links.";
export const SAY_INTEREST = "Choose what you want to do.";

/** Letters of any language (with the two joiners Indian scripts use), digits and the few signs place names use. */
const PLACE = /^[\p{L}\p{M}\p{N}\u200c\u200d ,.'’()/&-]+$/u;
/** www., a slash after a dotted name (t.me/x), or a common web ending. "St.Mary's" is a place, not a link. */
const LINK = /www\.|\p{L}\.\p{L}{2,}\/|\.(com|in|org|net|io|co|me|ly|app|xyz|info)\b/iu;

/** The body, checked. `website` is a field people never see: only a robot fills it in, and it is told all went well. */
export function readRequest(body: unknown): Asked {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { kind: "bad", error: SAY_AREA };
  const b = body as Record<string, unknown>;
  if (b.website) return { kind: "robot" };
  const area = typeof b.area === "string" ? b.area.replace(/\s+/g, " ").trim() : "";
  if ([...area].length < 2 || area.length > AREA_MAX) return { kind: "bad", error: SAY_AREA };
  // Six digits are a PIN code; more are a phone number.
  const digits = (area.match(/\p{N}/gu) ?? []).length;
  if (!PLACE.test(area) || LINK.test(area) || digits > 6) return { kind: "bad", error: SAY_NO_CONTACT };
  if (!/\p{L}/u.test(area) && !/^\d{6}$/.test(area)) return { kind: "bad", error: SAY_AREA };
  if (b.interest !== "hire" && b.interest !== "earn" && b.interest !== "both") return { kind: "bad", error: SAY_INTEREST };
  return { kind: "ok", request: { area, interest: b.interest } };
}

/**
 * Requests a minute: one address, its wider network, and everyone together. The hourly ones keep one patient address or
 * network from using up the day's 1,000 (migration 440) and shutting the form for others. An hour is the longest window
 * the counter keeps.
 */
export const LIMITS = { address: 3, network: 10, everyone: 60, addressHour: 10, networkHour: 30 } as const;
export const EVERYONE_KEY = "00000000-0000-0000-0000-000000000000";

export type Counter = {
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

/**
 * May this visitor send now? Narrowest first, so one noisy network cannot spend everyone's share. A counter that fails
 * refuses: an outage of the limiter never leaves the form unguarded.
 */
export async function allowed(db: Counter, address: string, network: string): Promise<"ok" | "limited" | "busy"> {
  const hits: [string, string, number, "limited" | "busy", number?][] = [
    [address, "area_request", LIMITS.address, "limited"],
    [network, "area_request_net", LIMITS.network, "limited"],
    [address, "area_request_hour", LIMITS.addressHour, "limited", 3600],
    [network, "area_request_net_hour", LIMITS.networkHour, "limited", 3600],
    [EVERYONE_KEY, "area_request_all", LIMITS.everyone, "busy"],
  ];
  for (const [user, bucket, limit, refusal, seconds = 60] of hits) {
    const r = await db.rpc("api_rate_hit", { p_user: user, p_bucket: bucket, p_limit: limit, p_window_seconds: seconds });
    if (r.error || typeof r.data !== "boolean") return "busy";
    if (!r.data) return refusal;
  }
  return "ok";
}
