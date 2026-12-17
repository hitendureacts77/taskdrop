import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2.116.0";
import { MAX_BODY_BYTES, readBody } from "../api/http.ts";
import { background, captureServerError, guarded, logServer } from "../_shared/monitoring.ts";
import { checkAiSpend } from "../_shared/aiSpend.ts";
import { withinRate } from "../_shared/rateLimit.ts";
import { secret } from "../_shared/secrets.ts";
import { STANDING_REFUSAL, mustRefuse, standingOf } from "../_shared/standing.ts";
import {
  type Ask,
  type NoReason,
  type Provider,
  chatBody,
  jobsMessages,
  parsePost,
  parseTerms,
  postMessages,
  providerFrom,
  providerRefused,
  readAsk,
  refusalFor,
  replyText,
} from "../_shared/aiHelper.ts";

/**
 * The free AI helper (plan F.18, migration 266). Two asks from a signed-in person:
 *   { kind: "post", prompt, answers, style }  ->  { ai: true, title, description, left }
 *   { kind: "jobs", text }                    ->  { ai: true, terms, left }
 * and for every "no":                              { ai: false, reason, left? }
 * The app treats a "no" (and an error, and a slow answer) the same way: it uses its own rules, as it did before
 * this function existed. So nothing here may ever be the only way to post a task or find work.
 *
 * Cost stays zero (owner rule, 30 Nov 2026):
 *   - the key is a free-plan key with no billing behind it: AI_HELPER_API_KEY, with AI_HELPER_BASE_URL and
 *     AI_HELPER_MODEL (any OpenAI-style chat endpoint; the model may be a list of up to three, tried in order). With any of the three missing the answer is "not_set";
 *   - public.take_ai_use() is asked right before the first provider call: the admin switch, the people staff stopped,
 *     a daily limit per person and a daily total kept at or below the provider's free allowance. Only "ok" calls
 *     the provider. Each further model tried is counted in that total too (take_ai_extra_call, migration 434). Past the total the AI is off until midnight (India time) and the owner gets an alert;
 *   - if the counter cannot be reached, no call is made;
 *   - 20 requests a minute per person at most (the shared limiter), so refused requests cannot be used as a flood.
 * Nothing but the person's text goes to the provider, with contact details hidden and the length capped
 * (_shared/aiHelper.ts); the reply is checked the same way before it is shown.
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-region",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const no = (reason: NoReason, left?: number) => json(left === undefined ? { ai: false, reason } : { ai: false, reason, left });

/** The provider has 4.5 seconds for search words; the app waits 5 and then carries on with its own rules. */
const PROVIDER_TIMEOUT_MS = 4500;
/** A post is longer and the person waits on purpose (Enhance button): 6.5 seconds; the app waits 8 (owner, 2 Dec: fail fast). */
const POST_PROVIDER_TIMEOUT_MS = 6500;
/** Not worth starting another model with less time than this left. */
const MIN_ATTEMPT_MS = 700;

/** Far above what the app sends (one call per post or search), far below a flood. */
const REQUESTS_PER_MINUTE = 20;


async function provider(): Promise<Provider | null> {
  const [key, base, model] = await Promise.all([secret("AI_HELPER_API_KEY"), secret("AI_HELPER_BASE_URL"), secret("AI_HELPER_MODEL")]);
  return providerFrom(key, base, model);
}

const leftOf = (take: unknown): number | undefined => {
  const n = (take as { left?: unknown } | null)?.left;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined;
};

Deno.serve(guarded("ai-helper", async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  // A guest (the public key with nobody behind it) never reaches the AI: no lookup, no count, no call.
  const sentJwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!sentJwt || sentJwt === anonKey) return no("sign_in");
  const asCaller = createClient(url, anonKey, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { persistSession: false },
  });
  const { data: who } = await asCaller.auth.getUser();
  if (!who?.user) return no("sign_in");
  const userId = who.user.id;

  // A suspended or deleted person's token still checks out for up to an hour: refuse it here as the api does.
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const standing = await standingOf(admin, userId);
  if (mustRefuse(standing)) {
    await logServer("warn", "ai-helper", "refused: " + standing + " account", { user_id: userId });
    return json({ error: STANDING_REFUSAL, code: "UNAUTHENTICATED" }, 401);
  }
  // Standing unknown: the AI is an extra, so it waits rather than guess (the app writes with its own rules).
  if (standing === null) {
    await logServer("warn", "ai-helper", "account standing unavailable", { user_id: userId });
    return no("busy");
  }

  const within = await withinRate(admin, userId, "ai-helper", REQUESTS_PER_MINUTE, (message) =>
    void logServer("warn", "ai-helper", "rate limiter unavailable", { error: message }));
  if (!within) return no("busy");

  let body: unknown;
  try {
    const raw = await readBody(req, MAX_BODY_BYTES);
    if (!raw.ok) return json({ error: "Bad request" }, raw.reason === "too_large" ? 413 : 400);
    body = JSON.parse(raw.text);
  } catch {
    return json({ error: "Bad request" }, 400);
  }
  const ask: Ask | null = readAsk(body);
  if (!ask) return json({ error: "Bad request" }, 400);

  const p = await provider();
  if (!p) return no("not_set");

  // Counted right before the call. Anything but exactly "ok" (the counter being unreachable included) sends nothing.
  const { data: take, error: takeErr } = await admin.rpc("take_ai_use", { p_user: userId });
  if (takeErr) {
    await logServer("error", "ai-helper", "AI counter unavailable", { error: takeErr.message });
    await captureServerError(new Error(takeErr.message), { fn: "ai-helper", step: "take_ai_use" });
    return no("busy");
  }
  const refusal = refusalFor((take as { result?: unknown } | null)?.result);
  if (refusal) return no(refusal, leftOf(take));
  const left = leftOf(take) ?? 0;
  // Sentry hears once a day when the shared AI total passes 70% (the admin Alerts page already shows 80% and 100%).
  background(checkAiSpend((fn, args) => admin.rpc(fn, args), (message, used, cap) =>
    captureServerError(new Error(message), { fn: "ai-helper", step: "ai_spend_70", used: String(used), cap: String(cap) })));

  // The provider failed, so the person gets their use back. The day's total keeps the call: it was sent.
  const giveBack = async () => {
    const { error } = await admin.rpc("give_back_ai_use", { p_user: userId });
    if (error) await logServer("warn", "ai-helper", "could not give a use back", { error: error.message });
  };

  // One model after another, inside one time budget: a free model that is busy, or has used up its own daily
  // allowance, hands over to the next one on the list (AI_HELPER_MODEL may name up to three, best first).
  const messages = ask.kind === "post" ? postMessages(ask) : jobsMessages(ask);
  // Only the Enhance button (it sends the draft) waits longer; an older app that asks without one still gives up at 5 s.
  const deadline = Date.now() + (ask.kind === "post" && ask.draft ? POST_PROVIDER_TIMEOUT_MS : PROVIDER_TIMEOUT_MS);
  let content: string | null = null;
  let lastStatus = 0; // 0 = no answer at all (too slow, or the network)
  for (const [i, model] of p.models.entries()) {
    if (deadline - Date.now() < MIN_ATTEMPT_MS) break;
    // The use counted the first call. Each further one counts in the day's total (never as another use of this
    // person's), and with the total used up, or the counter unreachable, it is not made.
    if (i > 0) {
      const { data: counted, error } = await admin.rpc("take_ai_extra_call");
      if (error) await logServer("warn", "ai-helper", "AI counter unavailable for the next model", { error: error.message });
      if (counted !== true) break;
    }
    const budget = deadline - Date.now();
    if (budget < MIN_ATTEMPT_MS) break;
    try {
      const res = await fetch(p.url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${p.key}` },
        body: JSON.stringify(chatBody(model, messages, ask.kind)),
        signal: AbortSignal.timeout(budget),
      });
      lastStatus = res.status;
      if (res.ok) {
        content = replyText(await res.json());
        if (content !== null) break;
        // An empty answer is the provider's doing (for example a model that spent its whole answer thinking).
        await logServer("warn", "ai-helper", "the AI provider sent an empty answer", { kind: ask.kind, model });
      } else {
        await res.body?.cancel();
        const expected = providerRefused(res.status) || res.status === 503;
        await logServer(expected ? "warn" : "error", "ai-helper", "the AI provider refused the call", { http_status: res.status, kind: ask.kind, model });
      }
    } catch (e) {
      lastStatus = 0;
      await logServer("warn", "ai-helper", "the AI provider did not answer", { error: e instanceof Error ? e.name : "unknown", kind: ask.kind, model });
    }
  }
  if (content === null) {
    // Every model said no. If the last word was "limit reached", the owner is told (once a day).
    if (providerRefused(lastStatus)) {
      const { error } = await admin.rpc("note_ai_provider_refused", { p_status: lastStatus });
      if (error) await logServer("warn", "ai-helper", "could not record the provider refusal", { error: error.message });
    }
    await giveBack();
    return no("busy", left + 1);
  }

  // A reply that is not usable is not given back: someone feeding the model text that breaks its answer must not
  // get unlimited tries.
  if (ask.kind === "post") {
    // With the ask, so a rupee amount the person never wrote is refused (the AI may not set a price).
    const post = parsePost(content, ask);
    if (!post) {
      await logServer("warn", "ai-helper", "AI reply not usable", { kind: "post" });
      return no("unsafe", left);
    }
    return json({ ai: true, title: post.title, description: post.description, left });
  }
  const terms = parseTerms(content);
  if (!terms) {
    await logServer("info", "ai-helper", "AI reply had no search words", { kind: "jobs" });
    return no("unsafe", left);
  }
  return json({ ai: true, terms, left });
}));
