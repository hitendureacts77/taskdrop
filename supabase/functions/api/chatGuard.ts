/**
 * The payment-dodge check on one saved chat message (plan F.19, owner 3 Dec 2026): code rules first, AI on top.
 *
 *   1. The rules (offPlatform.ts) decide at once and for free. A hit is filed for staff (flag_chat_message,
 *      source 'rules'). The app shows its own warnings from the same rules; nothing here reaches the person.
 *   2. The AI is asked only when the rules hit (to agree or doubt) or the message talks about money (moneyHint).
 *      Each call is counted first by take_ai_check('chat'): the admin switches, its own daily cap and the shared free
 *      allowance. Its verdict is written on the rules' report, or files a new one (source 'ai') when it says
 *      "outside" with medium or high confidence. A low-confidence "outside" on a message the rules did not catch is
 *      not filed: staff time is worth more than a guess.
 *
 * Never throws: every failure is logged and the send it follows has already succeeded.
 */
import { KIND_LABEL, findOffPlatform, moneyHint } from "../_shared/offPlatform.ts";
import { askProvider, chatCheckMessages, chatCheckText, parseChatVerdict } from "../_shared/aiCheck.ts";
import type { Provider } from "../_shared/aiHelper.ts";
import { providerRefused } from "../_shared/aiHelper.ts";
import { looksLikeInjection } from "../_shared/aiGuard.ts";
import { checkAiSpend } from "../_shared/aiSpend.ts";

export type GuardDeps = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
  provider: () => Promise<Provider | null>;
  log: (level: "info" | "warn" | "error", message: string, attrs?: Record<string, unknown>) => void;
  fetcher?: typeof fetch;
  /** Tells Sentry when the shared AI day total reaches 70% (_shared/aiSpend.ts). Optional: without it, no check. */
  spendAlert?: (message: string, used: number, cap: number) => unknown;
};

/** How long the AI may take. The person is not waiting (this runs after the answer), but the function instance is. */
export const CHAT_AI_TIMEOUT_MS = 6000;

export async function guardChatMessage(deps: GuardDeps, messageId: string, body: string, senderId?: string): Promise<"none" | "rules" | "ai" | "ai_doubts"> {
  const hit = findOffPlatform(body);
  let outcome: "none" | "rules" | "ai" | "ai_doubts" = "none";
  try {
    if (hit) {
      const { error } = await deps.rpc("flag_chat_message", {
        p_message: messageId,
        p_source: "rules",
        p_reason: `Rules: ${KIND_LABEL[hit.kind]} ("${hit.match}")`,
      });
      if (error) deps.log("error", "chat check: could not file a rules flag", { error: error.message });
      else outcome = "rules";
    }
    if (!hit && !moneyHint(body)) return outcome;

    const p = await deps.provider();
    if (!p) return outcome;
    const { data: take, error: takeErr } = await deps.rpc("take_ai_check", { p_kind: "chat", p_user: senderId ?? null });
    if (takeErr) {
      deps.log("warn", "chat check: AI counter unavailable", { error: takeErr.message });
      return outcome;
    }
    if ((take as { result?: unknown } | null)?.result !== "ok") return outcome;
    if (deps.spendAlert) void checkAiSpend(deps.rpc, deps.spendAlert);

    const text = chatCheckText(body);
    if (!text) return outcome;
    const answer = await askProvider(p, chatCheckMessages(text, hit ? KIND_LABEL[hit.kind] : null), { timeoutMs: CHAT_AI_TIMEOUT_MS, maxTokens: 80 }, deps.fetcher);
    if (answer.content === null) {
      if (providerRefused(answer.lastStatus)) await deps.rpc("note_ai_provider_refused", { p_status: answer.lastStatus });
      deps.log("info", "chat check: no AI answer", { http_status: answer.lastStatus });
      return outcome;
    }
    const verdict = parseChatVerdict(answer.content);
    if (!verdict) {
      deps.log("info", "chat check: AI answer not usable");
      return outcome;
    }
    const why = verdict.why ? `: ${verdict.why}` : "";
    if (hit) {
      // The AI's word goes on the rules' report, either way.
      // It is only a note: the AI can add a flag, never clear, lower or close what the rules filed. A message that
      // tries to give the checker orders does not get to plant a "doubts" note: staff see that it tried instead.
      const injected = !verdict.outside && looksLikeInjection(body);
      const note = verdict.outside
        ? `AI agrees (${verdict.confidence})${why}`
        : injected ? "AI ignored: the message tries to give the AI checker orders" : `AI doubts${why}`;
      const { error } = await deps.rpc("flag_chat_message", { p_message: messageId, p_source: "ai", p_reason: note });
      if (error) deps.log("error", "chat check: could not write the AI note", { error: error.message });
      return verdict.outside || injected ? "rules" : "ai_doubts";
    }
    if (verdict.outside && verdict.confidence !== "low") {
      const { error } = await deps.rpc("flag_chat_message", {
        p_message: messageId,
        p_source: "ai",
        p_reason: `AI check (${verdict.confidence}): may ask to pay or deal outside TaskDrop${why}`,
      });
      if (error) deps.log("error", "chat check: could not file an AI flag", { error: error.message });
      else outcome = "ai";
    }
  } catch (e) {
    deps.log("error", "chat check failed", { error: e instanceof Error ? e.message : "unknown" });
  }
  return outcome;
}
