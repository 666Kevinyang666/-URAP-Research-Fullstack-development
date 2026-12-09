import { NextResponse } from "next/server";
import { withSession } from "@/lib/api";
import { endWork, endWorkBlockedMessage, getIncompleteRequired } from "@/lib/drafts";
import { logEvent } from "@/lib/logEvent";
import { isPastTimeLimit } from "@/lib/timeLimit";

// "End work". Body: { taskId?, content?, notes?, reason?: "time_limit" }
// Only once every required task (config/tasks.json) is complete: otherwise 409
// { error, incompleteRequired } and an end_work_blocked event. Enforced here, so the disabled
// button in the browser can't be bypassed by calling this route directly.
// Exception: once the session clock has passed sessionMaxMinutes (checked here on the server,
// whatever the browser sends), the work period ends anyway, with endReason "time_limit" and a
// session_time_limit event listing the incomplete required tasks.
export const POST = withSession(
  async (s, body) => {
    const taskId = typeof body.taskId === "string" ? body.taskId : null;
    const content = typeof body.content === "string" ? body.content : undefined;
    const notes = typeof body.notes === "string" ? body.notes : undefined;
    const timeLimit = !s.endedAt && isPastTimeLimit(s);
    if (!s.endedAt && !timeLimit) {
      const incompleteRequired = await getIncompleteRequired(s.sessionId);
      if (incompleteRequired.length > 0) {
        await logEvent(s.sessionId, s.version, taskId, "end_work_blocked", { incompleteRequired });
        return NextResponse.json({ error: endWorkBlockedMessage(incompleteRequired), incompleteRequired }, { status: 409 });
      }
    }
    await endWork(s, taskId, content, { notes, timeLimit });
    return NextResponse.json({ ok: true, endReason: timeLimit ? "time_limit" : "completed" });
  },
  { allowEnded: true },
);
