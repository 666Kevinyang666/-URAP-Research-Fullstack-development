import { prisma } from "./db";
import type { CurrentSession } from "./session";
import { SESSION_MAX_MS, elapsedSince } from "./timing";
import { TimeLimitError } from "./errors";

// Session time limit, server side (see the "Session time limit" section of @/lib/timing).
// Once the session clock passes sessionMaxMinutes, edits are refused (409, TimeLimitError) and
// POST /api/session/end ends the work period even if required tasks are incomplete.

/** True once the work period has run past the time limit (false before Start work or with the limit off). */
export function isPastTimeLimit(s: Pick<CurrentSession, "workStartedAt">, now: Date = new Date()): boolean {
  if (SESSION_MAX_MS === null || !s.workStartedAt) return false;
  return elapsedSince(s.workStartedAt, now) >= SESSION_MAX_MS;
}

export const TIME_LIMIT_EDIT_MESSAGE = "Work time is over. Your work has been saved.";

/** Throws TimeLimitError (409) if the work time is over. Call before any edit. */
export function assertWithinTimeLimit(s: Pick<CurrentSession, "workStartedAt" | "endedAt">) {
  if (!s.endedAt && isPastTimeLimit(s)) throw new TimeLimitError(TIME_LIMIT_EDIT_MESSAGE);
}

/** How a session ended, from its event log: completed (End work), time_limit, withdrawn, declined, or null. */
export type EndReason = "completed" | "time_limit" | "withdrawn" | "declined";

export async function getEndReason(sessionId: string): Promise<EndReason | null> {
  const events = await prisma.event.findMany({
    where: { sessionId, eventType: { in: ["consent_declined", "withdrawn", "session_time_limit", "session_end"] } },
    select: { eventType: true },
  });
  return endReasonFrom(events.map((e) => e.eventType));
}

export function endReasonFrom(eventTypes: string[]): EndReason | null {
  if (eventTypes.includes("consent_declined")) return "declined";
  if (eventTypes.includes("withdrawn")) return "withdrawn";
  if (eventTypes.includes("session_time_limit")) return "time_limit";
  if (eventTypes.includes("session_end")) return "completed";
  return null;
}
