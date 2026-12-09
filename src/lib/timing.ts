import { STUDY } from "./config";

// Session-clock timings from config/study.json, in ms. Safe to import from browser code.
// The session clock runs from Session.workStartedAt ("Start work") and includes paused
// time, per the treatment prompts document. Server code can use getSessionClock() in
// @/lib/sessionClock; browser code gets the same clock from useWorkspace().sessionElapsedMs().

/**
 * Multiplier applied to every session-clock timing, for demos and testing. 1 = real time;
 * 1/60 (≈ 0.0167) turns 60 minutes into 60 seconds. Doesn't affect task time budgets,
 * which are compared against active task time, not the session clock.
 *
 * The DEMO_TIME_SCALE environment variable overrides demoTimeScale in config/study.json, so a
 * demo can speed up the clock without editing committed config (`npm run demo` sets 0.05).
 * next.config.ts inlines it into server and browser code when the app is built or `next dev`
 * starts, so change it by restarting (the demo script rebuilds every run).
 */
const ENV_TIME_SCALE = Number(process.env.DEMO_TIME_SCALE);
export const DEMO_TIME_SCALE: number =
  ENV_TIME_SCALE > 0
    ? ENV_TIME_SCALE
    : typeof STUDY.demoTimeScale === "number" && STUDY.demoTimeScale > 0
      ? STUDY.demoTimeScale
      : 1;

/** Converts configured session-clock minutes to (scaled) ms. */
export function sessionMinutesToMs(minutes: number): number {
  return Math.round(minutes * 60_000 * DEMO_TIME_SCALE);
}

/** Break prompt times (default 60:00 and 120:00). */
export const BREAK_PROMPT_TIMES_MS: number[] = (STUDY.breakPromptMinutes ?? []).map(sessionMinutesToMs);

/** Break length (default 5:00) after which the pause screen says the break is over. */
export const BREAK_LENGTH_MS = sessionMinutesToMs(STUDY.breakLengthMinutes ?? 5);

/** Peer check-in invitation time (default 90:00). For Kevin's peer check-in trigger. */
export const PEER_CHECKIN_MS = sessionMinutesToMs(STUDY.peerCheckinMinutes ?? 90);

/** Elapsed session-clock ms since Start work, including paused time. */
export function elapsedSince(workStartedAt: Date | number, now: Date | number = Date.now()): number {
  return Math.max(0, Number(now) - Number(workStartedAt));
}

// ---- Session time limit (every version) ----
// The study session is 3 hours. Work ends automatically at sessionMaxMinutes on the session
// clock (default 165:00, leaving about 15 minutes for the end survey and interview), even if
// required tasks are incomplete. Neutral notices at sessionWarningMinutes (default 150:00 and
// 160:00). Scaled by demoTimeScale / DEMO_TIME_SCALE like the other session-clock timings.
// Enforced on the server too (@/lib/timeLimit).

const rawMax: unknown = STUDY.sessionMaxMinutes;
/** Configured work-time limit in (unscaled) minutes, or null if the limit is off. */
export const SESSION_MAX_MINUTES: number | null = typeof rawMax === "number" && rawMax > 0 ? rawMax : null;

/** Work-time limit in (scaled) ms, or null if off. */
export const SESSION_MAX_MS: number | null = SESSION_MAX_MINUTES === null ? null : sessionMinutesToMs(SESSION_MAX_MINUTES);

/** Warning times, ascending, with the (unscaled) minutes of work time left at each. */
export const SESSION_WARNINGS: { atMs: number; minutesLeft: number }[] =
  SESSION_MAX_MINUTES === null
    ? []
    : ((STUDY.sessionWarningMinutes ?? []) as number[])
        .filter((m) => typeof m === "number" && m > 0 && m < SESSION_MAX_MINUTES!)
        .sort((a, b) => a - b)
        .map((m) => ({ atMs: sessionMinutesToMs(m), minutesLeft: Math.round(SESSION_MAX_MINUTES! - m) }));

/** Neutral notice shown at each warning time (every version). */
export function timeWarningMessage(minutesLeft: number): string {
  return `About ${minutesLeft} minute${minutesLeft === 1 ? "" : "s"} of work time remain. Please make sure your required tasks are complete.`;
}

export const TIME_LIMIT_MESSAGE = "Work time is over. Your work has been saved.";

// ---- Idle cutoff (every version; off by default) ----
// With idleCutoffMinutes set, active task time stops after that many minutes with no keyboard,
// mouse, touch or scroll input on the task page, and resumes on the next input (idle_start /
// idle_end). Measured in real minutes, like active time and the task time budget (not scaled by
// demoTimeScale). null = off: active time counts whenever the page is open, visible and unpaused.
const rawIdle: unknown = STUDY.idleCutoffMinutes;
export const IDLE_CUTOFF_MS: number | null =
  typeof rawIdle === "number" && rawIdle > 0 ? Math.round(rawIdle * 60_000) : null;
