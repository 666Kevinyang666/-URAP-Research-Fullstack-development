import { NextResponse } from "next/server";
import { withSession, error } from "@/lib/api";
import { prisma } from "@/lib/db";
import { logEvent } from "@/lib/logEvent";
import { getTask } from "@/lib/config";
import { getFeatures } from "@/lib/features";
import { AI_MODEL, SUSTAINABLE_AI_USES_PLAN, buildSystemPrompt, callChatModel, type ChatMessage } from "@/lib/ai";
import { getPlan } from "@/lib/plans"; // [Nitin, week 7]
import { assertWithinTimeLimit } from "@/lib/timeLimit"; // [Nitin, week 7]

const MAX_MESSAGE_LENGTH = 4000;
const MAX_HISTORY_MESSAGES = 20;

// AI proxy. Body: { taskId, message }
// Logs ai_user_message before calling the model and ai_assistant_message (or ai_error)
// after, so the conversation can be replayed from the event log alone.
export const POST = withSession(async (s, body) => {
  // [Nitin, week 5] Neutral wording: error text must not mention study versions.
  if (!getFeatures(s.version).ai) return error(403, "This feature is not available.");
  if (typeof body.taskId !== "string") return error(400, "taskId is required");
  const task = getTask(body.taskId);
  if (!task) return error(400, "Unknown taskId");
  if (typeof body.message !== "string" || !body.message.trim()) {
    return error(400, "message is required");
  }
  const message = body.message.trim().slice(0, MAX_MESSAGE_LENGTH);
  // [Nitin, week 7] No AI requests after the work-time limit (409, like other edits).
  assertWithinTimeLimit(s);

  const [draft, priorEvents] = await Promise.all([
    prisma.draft.findUnique({ where: { sessionId_taskId: { sessionId: s.sessionId, taskId: task.id } } }),
    prisma.event.findMany({
      where: {
        sessionId: s.sessionId,
        taskId: task.id,
        eventType: { in: ["ai_user_message", "ai_assistant_message"] },
      },
      orderBy: { timestamp: "desc" },
      take: MAX_HISTORY_MESSAGES,
    }),
  ]);

  const history: ChatMessage[] = priorEvents
    .reverse()
    .map((e) => ({
      role: e.eventType === "ai_user_message" ? ("user" as const) : ("assistant" as const),
      content: String((e.payload as { text?: string } | null)?.text ?? ""),
    }))
    .filter((m) => m.content);

  await logEvent(s.sessionId, s.version, task.id, "ai_user_message", { text: message, model: AI_MODEL });

  // [Nitin, week 7] sustainableAiUsesPlan: the sustainable prompt gets the task's plan (null = none yet).
  const plan =
    s.version === "sustainable" && SUSTAINABLE_AI_USES_PLAN && getFeatures(s.version).taskPlan
      ? await getPlan(s.sessionId, task.id)
      : null;
  const systemPrompt = buildSystemPrompt(task, draft?.content ?? "", s.version, plan);

  try {
    const { text: reply, usage } = await callChatModel([
      { role: "system", content: systemPrompt },
      ...history,
      { role: "user", content: message },
    ]);

    await logEvent(s.sessionId, s.version, task.id, "ai_assistant_message", { text: reply, model: AI_MODEL, usage });
    return NextResponse.json({ reply, model: AI_MODEL });
  } catch (e) {
    await logEvent(s.sessionId, s.version, task.id, "ai_error", {
      message: (e as Error).message,
      model: AI_MODEL,
    });
    return error(502, "AI assistant is unavailable right now. Please try again.");
  }
});
