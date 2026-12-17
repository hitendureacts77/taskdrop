/**
 * The free AI helper (plan F.18, migration 266): everything the ai-helper function decides that does not need a
 * database or a network, so it can be tested from Node. No Deno imports on purpose.
 *
 * Two jobs: write the title and description of a post, and turn what a worker typed into job-search words.
 * What goes to the AI provider is the person's text with contact details hidden and its length capped; no name,
 * phone number, place or user id is ever sent. What comes back is treated as untrusted text: it must be the exact
 * JSON shape asked for, inside the length limits, and free of contact details, or it is thrown away and the app
 * writes with its own rules.
 */

import { findContactIssue, maskContacts } from "./contacts.ts";
import { dataBlock, dataRule, rupeeAmounts, shownTextProblem, stripInvisible } from "./aiGuard.ts";

export const PROMPT_MAX = 600;
export const ANSWER_MAX = 200;
export const ANSWERS_MAX = 8;
export const JOBS_TEXT_MAX = 200;
export const TITLE_MAX = 80;
export const DESCRIPTION_MAX = 1500;
export const TERMS_MAX = 4;
export const TERM_MAX = 30;

export const STYLES = ["professional", "casual", "short", "detailed"] as const;
export type Style = (typeof STYLES)[number];

/** Why the AI did not answer. The app treats every one of them the same way: it uses its own rules. */
export type NoReason = "off" | "not_set" | "sign_in" | "blocked" | "limit_you" | "limit_all" | "busy" | "unsafe";

export type PostAsk = {
  kind: "post";
  prompt: string;
  answers: { question: string; answer: string }[];
  style: Style;
  /** The post the app already wrote; present when the person tapped "Enhance my post with AI". */
  draft?: { title: string; description: string };
};
export type JobsAsk = { kind: "jobs"; text: string };
export type Ask = PostAsk | JobsAsk;

export type ChatMessage = { role: "system" | "user"; content: string };

/** One line of plain text: control characters out, contact details hidden, spaces squeezed, length capped. */
export function cleanForAi(raw: unknown, max: number): string {
  // Hidden characters out first, so they cannot split a word past the contact mask or carry text nobody sees.
  // Only a few times what is kept is read (spaces are squeezed below), as chatCheckText does.
  const text = typeof raw === "string" ? stripInvisible(raw.slice(0, 4 * max)) : "";
  // deno-lint-ignore no-control-regex
  const flat = text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/[<>]/g, " ");
  return maskContacts(flat).text.replace(/\s+/g, " ").trim().slice(0, max);
}

/** The request the app sent, cleaned, or null when it is not one of the two asks. */
export function readAsk(body: unknown): Ask | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (b.kind === "post") {
    const prompt = cleanForAi(b.prompt, PROMPT_MAX);
    if (prompt.length < 3) return null;
    const answers = (Array.isArray(b.answers) ? b.answers : [])
      .slice(0, ANSWERS_MAX)
      .map((a) => {
        const row = (a ?? {}) as Record<string, unknown>;
        return { question: cleanForAi(row.question, ANSWER_MAX), answer: cleanForAi(row.answer, ANSWER_MAX) };
      })
      .filter((a) => a.question && a.answer);
    const style = (STYLES as readonly string[]).includes(String(b.style)) ? (b.style as Style) : "professional";
    const ask: PostAsk = { kind: "post", prompt, answers, style };
    if (b.draft && typeof b.draft === "object") {
      const d = b.draft as Record<string, unknown>;
      const title = cleanForAi(d.title, TITLE_MAX);
      const description = cleanForAi(d.description, DESCRIPTION_MAX);
      if (description.length >= 10) ask.draft = { title, description };
    }
    return ask;
  }
  if (b.kind === "jobs") {
    const text = cleanForAi(b.text, JOBS_TEXT_MAX);
    if (text.length < 3) return null;
    return { kind: "jobs", text };
  }
  return null;
}

const TONE: Record<Style, string> = {
  professional: "clear and polite, like a short work request",
  casual: "friendly and relaxed, like a message to a neighbour",
  short: "as short as possible, only the facts",
  detailed: "complete, with every fact that was given, in short lines",
};

const GUARD = dataRule(["request"]);

const POST_GUARD = dataRule(["request", "draft_title", "draft", "answers"]);

/** What is sent to the model to write a post, or, with a draft, to improve the one the person already has. */
export function postMessages(ask: PostAsk): ChatMessage[] {
  const facts = ask.answers.map((a) => `- ${a.question}: ${a.answer}`).join("\n");
  const draft = ask.draft;
  const job = draft
    ? "The person already has a draft post. Improve its wording, grammar and order so helpers understand it quickly. " +
      "EVERY fact, number, time, place and detail in the draft and in the answers must still be in the result: leave nothing out and invent nothing. "
    : "Turn the person's request into a clear post. Every answer the person gave must appear in the description: leave nothing out. ";
  return [
    {
      role: "system",
      content:
        "You write task posts for TaskDrop, an app in India where people post small jobs and helpers nearby or online do them. " +
        job +
        "Rules: use only the facts given; never invent a price, date, name, " +
        "address, phone number, email or link; write in plain, simple English even if the request is in another language; " +
        "no emojis, no hashtags, no markdown. " +
        POST_GUARD +
        ' Answer with JSON only, in this exact shape: {"title": "...", "description": "..."}. ' +
        "title: at most 70 characters, starts with a verb, no full stop. " +
        "description: one or two short opening sentences, then each detail on its own line starting with \"• \"; " +
        "at most 1200 characters. Tone: " + TONE[ask.style] + ".",
    },
    {
      role: "user",
      content:
        dataBlock("request", ask.prompt) +
        (draft ? "\n" + dataBlock("draft_title", draft.title) + "\n" + dataBlock("draft", draft.description) : "") +
        // The questions travel from the app too, so they sit inside the block with the answers.
        (facts ? "\nAnswers the person gave:\n" + dataBlock("answers", facts) : ""),
    },
  ];
}

/** What is sent to the model to turn a worker's sentence into search words. */
export function jobsMessages(ask: JobsAsk): ChatMessage[] {
  return [
    {
      role: "system",
      content:
        "A worker on TaskDrop, a small-jobs app in India, typed what work they can do or are looking for, in any language. " +
        "Give 1 to 4 short English search phrases (1 to 3 words each) for the kinds of jobs that fit, the best match first, " +
        'for example "carpentry", "furniture repair", "door fitting". Only job types: no places, names, prices or numbers. ' +
        GUARD +
        ' Answer with JSON only, in this exact shape: {"terms": ["...", "..."]}. If the text is not about work, answer {"terms": []}.',
    },
    { role: "user", content: dataBlock("request", ask.text) },
  ];
}

/** The first JSON object inside a model's reply (models sometimes wrap it in a code fence or a sentence). */
function jsonIn(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "string") return null;
  const from = raw.indexOf("{");
  const to = raw.lastIndexOf("}");
  if (from < 0 || to <= from) return null;
  try {
    const v = JSON.parse(raw.slice(from, to + 1));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
// deno-lint-ignore no-control-regex
const tidyBlock = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();

/**
 * A post the app can show, or null when the reply is not usable: wrong shape, too long, or it carries a contact, a
 * link (plain, markdown or HTML), a UPI id, an official-looking notice or words that give orders. With the ask, a
 * rupee amount the person never wrote is refused too: the AI may not set or change a price.
 */
export function parsePost(raw: unknown, ask?: PostAsk): { title: string; description: string } | null {
  const v = jsonIn(raw);
  if (!v || typeof v.title !== "string" || typeof v.description !== "string") return null;
  const title = oneLine(v.title).replace(/[.。]+$/, "");
  const description = tidyBlock(v.description);
  if (title.length < 5 || title.length > TITLE_MAX) return null;
  if (description.length < 20 || description.length > DESCRIPTION_MAX) return null;
  if (/[<>{}]|```/.test(title + description)) return null;
  if (findContactIssue(title) || findContactIssue(description)) return null;
  if (shownTextProblem(title) || shownTextProblem(description)) return null;
  if (ask) {
    const given = new Set(rupeeAmounts(askText(ask)));
    if (rupeeAmounts(title + "\n" + description).some((n) => !given.has(n))) return null;
  }
  return { title, description };
}

/** Everything the person gave for one post, as one text (for the checks on the answer). */
function askText(ask: PostAsk): string {
  return [ask.prompt, ask.draft?.title ?? "", ask.draft?.description ?? "", ...ask.answers.map((a) => `${a.question} ${a.answer}`)].join("\n");
}

/** Search phrases the app can show as chips, or null when there are none worth showing. */
export function parseTerms(raw: unknown): string[] | null {
  const v = jsonIn(raw);
  if (!v || !Array.isArray(v.terms)) return null;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of v.terms) {
    if (typeof t !== "string") continue;
    const term = oneLine(t).toLowerCase();
    // Letters, spaces, "&" and "-" only: nothing that could be a number, a link or a handle.
    if (term.length < 3 || term.length > TERM_MAX || !/^[a-z][a-z &-]*[a-z]$/.test(term)) continue;
    if (term.split(" ").length > 4 || seen.has(term)) continue;
    seen.add(term);
    out.push(term.charAt(0).toUpperCase() + term.slice(1));
    if (out.length === TERMS_MAX) break;
  }
  return out.length ? out : null;
}

/** take_ai_use's answer as the reason given to the app. Only exactly "ok" lets a provider call go out. */
export function refusalFor(result: unknown): NoReason | null {
  if (result === "ok") return null;
  if (result === "off") return "off";
  if (result === "blocked") return "blocked";
  if (result === "user_cap") return "limit_you";
  if (result === "total_cap") return "limit_all";
  return "busy";
}

export type Provider = { url: string; key: string; models: string[] };

/**
 * Where the AI calls go, or null when the helper is not set up. All three values must be present, and the address
 * must be https: a half-configured helper stays off rather than guessing a provider or a model.
 * The model may be a list ("model-a, model-b"): up to three names, tried in that order when one is busy or has
 * used up its own free allowance.
 */
export function providerFrom(key: string, baseUrl: string, model: string): Provider | null {
  const k = key.trim();
  const base = baseUrl.trim().replace(/\/+$/, "");
  const names = model.split(",").map((m) => m.trim()).filter((m) => /^\w[\w./:-]{0,79}$/.test(m));
  const models = [...new Set(names)].slice(0, 3);
  if (!k || !models.length || !/^https:\/\/[a-z0-9.-]+(\/[\w./-]*)?$/i.test(base)) return null;
  return { url: base + "/chat/completions", key: k, models };
}

/** The provider said "no more" (its own limit, no credit, or the key was refused), not "something broke". */
export const providerRefused = (status: number): boolean => status === 429 || status === 402 || status === 401 || status === 403;

/** The body of an OpenAI-style chat request. Small on purpose: short answers keep each call cheap and fast. */
export function chatBody(model: string, messages: ChatMessage[], kind: Ask["kind"]): Record<string, unknown> {
  return {
    model,
    messages,
    temperature: kind === "post" ? 0.4 : 0.1,
    max_tokens: kind === "post" ? 700 : 80,
    response_format: { type: "json_object" },
  };
}

/** The text of the first choice of an OpenAI-style answer, or null. */
export function replyText(answer: unknown): string | null {
  const choices = (answer as { choices?: { message?: { content?: unknown } }[] } | null)?.choices;
  const content = Array.isArray(choices) ? choices[0]?.message?.content : null;
  return typeof content === "string" && content.trim() ? content : null;
}
