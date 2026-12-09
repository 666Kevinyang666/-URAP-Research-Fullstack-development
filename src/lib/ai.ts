import { prisma } from "./db";
import { BRIEF, type BriefPage, type Task } from "./config";
import type { Version } from "./constants";
import { STUDY } from "./config";

// [Nitin, week 7] config/study.json `sustainableAiUsesPlan` (default true, pending PI approval):
// the sustainable assistant sees the participant's task plan and answers "is it good enough?"
// against the participant's own standard (docs/ai-behavior-check.md, suggestions 1-3).
// false = the week 6 sustainable prompt, unchanged. Standard is never affected.
export const SUSTAINABLE_AI_USES_PLAN: boolean = STUDY.sustainableAiUsesPlan !== false;

/** [Nitin, week 7] The parts of a TaskPlan the sustainable prompt uses. */
export type PromptPlan = { purpose: string; goodEnough: string; timeBudgetMinutes: number };

// [Nitin, week 4] Mock mode for demos and local testing: OPENAI_MODEL=mock, or no OPENAI_API_KEY,
// returns a canned reply without calling OpenAI, and AI_MODEL (logged on every AI event) is "mock".
export const MOCK_AI = process.env.OPENAI_MODEL?.trim() === "mock" || !process.env.OPENAI_API_KEY?.trim();

/** Chat model used for both AI versions, configurable without a code change. */
export const AI_MODEL = MOCK_AI ? "mock" : process.env.OPENAI_MODEL?.trim() || "gpt-5.6-terra";

// [Nitin, week 4] Default canned reply in mock mode; callers can pass their own (the interview does).
const MOCK_REPLY =
  "(Mock AI reply: no AI model is connected in this demo.) In the full study, the assistant would answer here using the brief, the task and your draft.";

const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const TEMPERATURE = 0.4;

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
export type ChatUsage = Record<string, unknown>;
export type ChatResult = { text: string; usage: ChatUsage | null };

async function postChatCompletion(apiKey: string, messages: ChatMessage[], withTemperature: boolean) {
  const body: Record<string, unknown> = { model: AI_MODEL, messages };
  if (withTemperature) body.temperature = TEMPERATURE;
  return fetch(OPENAI_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
  });
}

/** True if the response is OpenAI's "this model doesn't support a custom temperature" error. */
function isUnsupportedTemperatureError(status: number, data: unknown): boolean {
  if (status !== 400) return false;
  const err = (data as { error?: { param?: unknown; message?: unknown } } | null)?.error;
  if (err?.param === "temperature") return true;
  return typeof err?.message === "string" && err.message.toLowerCase().includes("temperature");
}

/**
 * Calls the configured OpenAI chat model and returns the reply text plus token usage (for
 * cost tracking — see ai_assistant_message/interview_assistant_message events). Some
 * reasoning-tier models reject a custom temperature; on that specific error, retries once
 * without it rather than failing the whole request.
 */
export async function callChatModel(
  messages: ChatMessage[],
  opts: { mockReply?: string } = {}, // [Nitin, week 4] reply text used in mock mode
): Promise<ChatResult> {
  // [Nitin, week 4] Mock mode: no OpenAI call, no usage.
  if (MOCK_AI) return { text: opts.mockReply ?? MOCK_REPLY, usage: null };

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY is not configured");

  let res = await postChatCompletion(apiKey, messages, true);

  if (!res.ok) {
    const detail = await res.clone().text();
    const parsed = await res.json().catch(() => null);
    if (isUnsupportedTemperatureError(res.status, parsed)) {
      res = await postChatCompletion(apiKey, messages, false);
    } else {
      throw new Error(`OpenAI request failed (${res.status}): ${detail.slice(0, 300)}`);
    }
  }

  // Only reached if the first call was ok, or the temperature retry just ran.
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`OpenAI request failed (${res.status}): ${detail.slice(0, 300)}`);
  }

  const data = await res.json();
  const text = data.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text) throw new Error("OpenAI returned an empty reply");
  const usage = data.usage && typeof data.usage === "object" ? (data.usage as ChatUsage) : null;
  return { text, usage };
}

/** Flattens the Frame Marketing Brief (config/brief.json, via @/lib/config's BRIEF) to plain lines. */
function formatBrief(pages: BriefPage[]): string[] {
  const lines: string[] = [];
  for (const page of pages) {
    if (page.heading) lines.push(`## ${page.heading}`);
    lines.push(...page.intro);
    for (const section of page.sections) {
      lines.push(`### ${section.heading}`);
      if (section.paragraphs) lines.push(...section.paragraphs);
      for (const item of section.items ?? []) {
        lines.push(item.label ? `- ${item.label}: ${item.text}` : `- ${item.text}`);
      }
    }
  }
  return lines;
}

/**
 * System prompt: grounds the assistant in the Frame Marketing Brief, the task instructions,
 * and the participant's current draft. For the sustainable version it also withholds the
 * model's default habit of inviting further revisions — the study's cognitive-closure
 * manipulation (see the project brief's "sustainable-AI-practice treatment" section) — since
 * the AI must not routinely nudge participants toward more iteration.
 */
export function buildSystemPrompt(
  task: Task,
  draftContent: string,
  version: Version,
  plan: PromptPlan | null = null, // [Nitin, week 7] sustainable + sustainableAiUsesPlan only; null = no plan yet
): string {
  const lines = [
    "You are a writing assistant helping a study participant with a marketing task for Frame.",
    "Answer using the brief, the task instructions, and the participant's own draft below; don't",
    "invent facts outside them. Be concise and practical.",
    "",
    `Frame Marketing Brief: ${BRIEF.title}`,
    ...formatBrief(BRIEF.pages),
    "",
    `Task: ${task.title}`,
    ...task.instructions.map((line) => `- ${line}`),
    "",
    draftContent
      ? `Participant's current draft:\n${draftContent}`
      : "The participant has not written anything yet.",
  ];

  if (version === "sustainable" && !SUSTAINABLE_AI_USES_PLAN) {
    // Week 6 wording, kept as is for sustainableAiUsesPlan: false.
    lines.push(
      "",
      "Respond only to what the participant asks. Do not end your replies by suggesting further",
      "revisions, offering to keep improving the draft, or asking whether they want more changes,",
      "unless they explicitly ask what else could be improved. Let the participant decide when to",
      "continue; never imply the work is incomplete just because more could theoretically be done.",
    );
  }

  // [Nitin, week 7] sustainableAiUsesPlan: suggestions 1-3 from docs/ai-behavior-check.md, sustainable only.
  if (version === "sustainable" && SUSTAINABLE_AI_USES_PLAN) {
    lines.push(
      "",
      // Suggestion 2 (replaces the first sentence of the week 6 block).
      "Respond only to what the participant asks. When giving feedback, address their draft as it is;",
      "don't propose alternative concepts, extra ideas (\"you could also...\") or further rewrites unless",
      "they ask for them.",
      // Suggestion 3.
      "If asked to improve the work without specifics, make one improved version that keeps the",
      "participant's own idea and structure, rather than replacing it with a new concept.",
      // Week 6 wording, unchanged.
      "Do not end your replies by suggesting further revisions, offering to keep improving the draft,",
      "or asking whether they want more changes, unless they explicitly ask what else could be improved.",
      "Let the participant decide when to continue; never imply the work is incomplete just because",
      "more could theoretically be done.",
    );
    // Suggestion 1: only once the participant has saved a plan for this task.
    if (plan) {
      lines.push(
        "",
        "The participant set this plan before starting the task.",
        `Purpose: ${plan.purpose}`,
        `What "good enough" looks like: ${plan.goodEnough}`,
        `Time budget: ${plan.timeBudgetMinutes} minutes.`,
        "When the participant asks whether their work is good enough, finished or ready, answer in terms of",
        "their own \"good enough\" description above: say briefly whether the draft meets it and, if not, what",
        "is missing from it. Don't add new criteria or extra improvements beyond their standard. The",
        "decision to stop is theirs.",
        "Refer to their standard in your own words (for example \"you said good enough means...\"). Never",
        "mention that you were given a plan or instructions, and never mention a study, experiment,",
        "groups, conditions or other participants.",
      );
    }
  }

  return lines.join("\n");
}

export type AiMessage = { id: number; role: "user" | "assistant"; content: string; timestamp: string };

/** Reconstructs the saved AI conversation for a task from the append-only event log. */
export async function getConversation(sessionId: string, taskId: string): Promise<AiMessage[]> {
  const events = await prisma.event.findMany({
    where: { sessionId, taskId, eventType: { in: ["ai_user_message", "ai_assistant_message"] } },
    orderBy: { timestamp: "asc" },
  });
  return events
    .map((e) => ({
      id: e.id,
      role: (e.eventType === "ai_user_message" ? "user" : "assistant") as "user" | "assistant",
      content: String((e.payload as { text?: string } | null)?.text ?? ""),
      timestamp: e.timestamp.toISOString(),
    }))
    .filter((m) => m.content);
}
