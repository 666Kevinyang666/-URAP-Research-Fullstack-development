import { prisma } from "./db";
import { TASKS } from "./config";
import { isVersion, type Version } from "./constants";
import { getJourneyStage, type JourneyStage } from "./journey";
import { logEvent } from "./logEvent";
import { checkBasicAuth } from "./basicAuth";
import { usageCostUsd, usageTokens, PRICING_AS_OF } from "./cost";
import { endReasonFrom, type EndReason } from "./timeLimit";
import { SESSION_MAX_MS, elapsedSince } from "./timing";

// Researcher admin (/admin): session links, the sessions table and data export.
// Not part of the participant flow; protected by ADMIN_PASSWORD (src/proxy.ts, and again here).

/** Defense in depth for /admin route handlers, in case the proxy matcher ever changes. */
export function adminAuthorized(req: Request): boolean {
  return checkBasicAuth("admin", req.headers.get("authorization")) === "ok";
}

export type LinkSpec = { sid: string; version: Version; peer?: string };

/** Participant link path for a session (prefix with the public origin to share it). */
export function startPath({ sid, version, peer }: LinkSpec): string {
  const params = new URLSearchParams({ sid, version });
  if (peer) params.set("peer", peer);
  return `/start?${params.toString()}`;
}

export function newSid(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`;
}

export class LinkError extends Error {}

const SID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Whether a sid is already used by a session or an earlier created link. */
async function sidTaken(sid: string): Promise<boolean> {
  const [session, link] = await Promise.all([
    prisma.session.findUnique({ where: { sessionId: sid } }),
    prisma.event.findFirst({ where: { sessionId: sid, eventType: "admin_link_created" } }),
  ]);
  return session !== null || link !== null;
}

/**
 * Records links (an admin_link_created event per sid), so they appear in the sessions table
 * before the participant opens them. Creating a link doesn't create the session; /start does.
 */
export async function createLinks(specs: LinkSpec[]): Promise<LinkSpec[]> {
  for (const spec of specs) {
    if (!SID_PATTERN.test(spec.sid)) throw new LinkError("A sid can use letters, numbers, - and _ (up to 64).");
    if (await sidTaken(spec.sid)) throw new LinkError(`The sid "${spec.sid}" is already in use.`);
  }
  for (const spec of specs) {
    await logEvent(spec.sid, spec.version, null, "admin_link_created", { path: startPath(spec), peer: spec.peer ?? null });
  }
  return specs;
}

/**
 * One none link, one standard link, and a sustainable pair paired with each other. Sids are
 * neutral ("demo-<random>"): participants can see theirs (e.g. on the survey placeholder).
 */
export function demoSetSpecs(): LinkSpec[] {
  const a = newSid("demo");
  const b = newSid("demo");
  return [
    { sid: newSid("demo"), version: "none" },
    { sid: newSid("demo"), version: "standard" },
    { sid: a, version: "sustainable", peer: b },
    { sid: b, version: "sustainable", peer: a },
  ];
}

export type SessionRow = {
  sid: string;
  version: string;
  link: string;
  peer: string | null;
  linkCreatedAt: string | null;
  createdAt: string | null;
  workStartedAt: string | null;
  endedAt: string | null;
  stage: JourneyStage | "not_opened";
  /** How the session ended (completed = End work, time_limit, withdrawn, declined), or null while it hasn't. */
  endReason: EndReason | null;
  /** Work time left on the session clock (scaled ms) for a session still working, else null. */
  workTimeLeftMs: number | null;
  tasks: { id: string; title: string; status: string }[];
  metrics: SessionMetrics;
};

/** Per-session counts from the event log, for /admin and sessions.csv. */
export type SessionMetrics = {
  /** Withdraw from study (`withdrawn` event), or null. */
  withdrawnAt: string | null;
  /** Focus mode: away episodes (focus_returned events) and their total length. */
  focusAwayCount: number;
  focusAwayMs: number;
  /** Pastes into the editor or notes (every version); large = largePasteChars or more. */
  pasteCount: number;
  largePasteCount: number;
  /** Refused End work requests (end_work_blocked). */
  endWorkBlockedCount: number;
  /** Work-time limit: when it ended the session (session_time_limit), and the required tasks still incomplete then. */
  timeLimitAt: string | null;
  incompleteAtTimeLimit: string[];
  /** Work-time notices shown (time_warning). */
  timeWarnings: number;
  /** idleCutoffMinutes: idle stretches past the cutoff (idle_end) and their total length. */
  idleCount: number;
  idleMs: number;
  /** Event types that decide the end reason. */
  endEvents: string[];
  /** AI replies with logged usage (task assistant + interview follow-ups) and their estimated cost (config/pricing.json). */
  aiCalls: number;
  aiCostUsd: number;
};

/** Events whose payload carries OpenAI usage (one per model reply). */
const AI_USAGE_EVENTS = ["ai_assistant_message", "interview_assistant_message"];

const METRIC_EVENTS = [
  "withdrawn",
  "focus_returned",
  "paste",
  "large_paste",
  "end_work_blocked",
  "session_time_limit",
  "time_warning",
  "idle_end",
  "session_end",
  "consent_declined",
];

function emptyMetrics(): SessionMetrics {
  return {
    withdrawnAt: null,
    focusAwayCount: 0,
    focusAwayMs: 0,
    pasteCount: 0,
    largePasteCount: 0,
    endWorkBlockedCount: 0,
    timeLimitAt: null,
    incompleteAtTimeLimit: [],
    timeWarnings: 0,
    idleCount: 0,
    idleMs: 0,
    endEvents: [],
    aiCalls: 0,
    aiCostUsd: 0,
  };
}

/** Every session plus every created link that hasn't been opened yet, newest first. */
export async function listSessions(): Promise<SessionRow[]> {
  const [sessions, linkEvents, peerEvents, drafts, metricEvents, aiEvents] = await Promise.all([
    prisma.session.findMany({ orderBy: { createdAt: "desc" } }),
    prisma.event.findMany({ where: { eventType: "admin_link_created" }, orderBy: { id: "asc" } }),
    prisma.event.findMany({ where: { eventType: "peer_paired" }, orderBy: { id: "asc" } }),
    prisma.draft.findMany({ select: { sessionId: true, taskId: true, status: true } }),
    prisma.event.findMany({
      where: { eventType: { in: METRIC_EVENTS } },
      select: { sessionId: true, eventType: true, payload: true, timestamp: true },
    }),
    prisma.event.findMany({ where: { eventType: { in: AI_USAGE_EVENTS } }, select: { sessionId: true, payload: true } }),
  ]);
  const metricsBySid = new Map<string, SessionMetrics>();
  for (const e of metricEvents) {
    let m = metricsBySid.get(e.sessionId);
    if (!m) metricsBySid.set(e.sessionId, (m = emptyMetrics()));
    if (e.eventType === "withdrawn") m.withdrawnAt ??= e.timestamp.toISOString();
    else if (e.eventType === "focus_returned") {
      m.focusAwayCount++;
      const awayMs = (e.payload as { awayMs?: unknown } | null)?.awayMs;
      if (typeof awayMs === "number" && awayMs > 0) m.focusAwayMs += Math.round(awayMs);
    } else if (e.eventType === "paste") m.pasteCount++;
    else if (e.eventType === "large_paste") m.largePasteCount++;
    else if (e.eventType === "end_work_blocked") m.endWorkBlockedCount++;
    else if (e.eventType === "time_warning") m.timeWarnings++;
    else if (e.eventType === "idle_end") {
      m.idleCount++;
      const idleMs = (e.payload as { idleMs?: unknown } | null)?.idleMs;
      if (typeof idleMs === "number" && idleMs > 0) m.idleMs += Math.round(idleMs);
    } else if (e.eventType === "session_time_limit") {
      m.timeLimitAt ??= e.timestamp.toISOString();
      const inc = (e.payload as { incompleteRequired?: unknown } | null)?.incompleteRequired;
      if (Array.isArray(inc)) m.incompleteAtTimeLimit = inc.map(String);
    }
    if (["withdrawn", "session_time_limit", "session_end", "consent_declined"].includes(e.eventType)) {
      m.endEvents.push(e.eventType);
    }
  }
  for (const e of aiEvents) {
    const p = e.payload as { model?: unknown; usage?: unknown } | null;
    const c = usageCostUsd(p?.model, p?.usage);
    if (c === null) continue;
    let m = metricsBySid.get(e.sessionId);
    if (!m) metricsBySid.set(e.sessionId, (m = emptyMetrics()));
    m.aiCalls++;
    m.aiCostUsd += c;
  }
  const metricsFor = (sid: string) => metricsBySid.get(sid) ?? emptyMetrics();
  const linkBySid = new Map(linkEvents.map((e) => [e.sessionId, e]));
  const peerBySid = new Map<string, string>();
  for (const e of peerEvents) {
    const peer = (e.payload as { peerSessionId?: unknown } | null)?.peerSessionId;
    if (typeof peer === "string") peerBySid.set(e.sessionId, peer);
  }
  const linkPeer = (sid: string) => {
    const p = (linkBySid.get(sid)?.payload as { peer?: unknown } | null)?.peer;
    return typeof p === "string" ? p : null;
  };
  const tasksFor = (sid: string) =>
    TASKS.map((t) => ({
      id: t.id,
      title: t.title,
      status: drafts.find((d) => d.sessionId === sid && d.taskId === t.id)?.status ?? "not_started",
    }));

  const rows: SessionRow[] = [];
  for (const s of sessions) {
    const version = isVersion(s.version) ? s.version : null;
    const peer = peerBySid.get(s.sessionId) ?? linkPeer(s.sessionId);
    rows.push({
      sid: s.sessionId,
      version: s.version,
      link: startPath({ sid: s.sessionId, version: version ?? "none", peer: peer ?? undefined }),
      peer,
      linkCreatedAt: linkBySid.get(s.sessionId)?.timestamp.toISOString() ?? null,
      createdAt: s.createdAt.toISOString(),
      workStartedAt: s.workStartedAt?.toISOString() ?? null,
      endedAt: s.endedAt?.toISOString() ?? null,
      stage: version
        ? await getJourneyStage({ sessionId: s.sessionId, version, endedAt: s.endedAt, workStartedAt: s.workStartedAt })
        : "not_opened",
      endReason: endReasonFrom(metricsFor(s.sessionId).endEvents),
      workTimeLeftMs:
        SESSION_MAX_MS !== null && s.workStartedAt && !s.endedAt
          ? SESSION_MAX_MS - elapsedSince(s.workStartedAt)
          : null,
      tasks: tasksFor(s.sessionId),
      metrics: metricsFor(s.sessionId),
    });
  }
  const opened = new Set(sessions.map((s) => s.sessionId));
  for (const e of [...linkEvents].reverse()) {
    if (opened.has(e.sessionId) || !isVersion(e.version)) continue;
    rows.push({
      sid: e.sessionId,
      version: e.version,
      link: startPath({ sid: e.sessionId, version: e.version, peer: linkPeer(e.sessionId) ?? undefined }),
      peer: linkPeer(e.sessionId),
      linkCreatedAt: e.timestamp.toISOString(),
      createdAt: null,
      workStartedAt: null,
      endedAt: null,
      stage: "not_opened",
      endReason: null,
      workTimeLeftMs: null,
      tasks: tasksFor(e.sessionId),
      metrics: emptyMetrics(),
    });
  }
  return rows;
}

// ---- Export ----

export const EXPORT_TABLES = [
  "sessions",
  "drafts",
  "notes",
  "snapshots",
  "events",
  "task_plans",
  "active_time",
  "ai_usage",
] as const;
export type ExportTable = (typeof EXPORT_TABLES)[number];

export function isExportTable(v: unknown): v is ExportTable {
  return typeof v === "string" && (EXPORT_TABLES as readonly string[]).includes(v);
}

type Row = Record<string, string | number | null>;
const iso = (d: Date | null) => d?.toISOString() ?? null;

/** Rows for one table, every row keyed by `sid` (the Qualtrics embedded data field). */
export async function exportRows(table: ExportTable, sid?: string): Promise<Row[]> {
  const where = sid ? { sessionId: sid } : {};
  switch (table) {
    case "sessions": {
      const rows = await listSessions();
      return rows
        .filter((r) => !sid || r.sid === sid)
        .map((r) => ({
          sid: r.sid,
          version: r.version,
          peer_sid: r.peer,
          link_created_at_utc: r.linkCreatedAt,
          created_at_utc: r.createdAt,
          work_started_at_utc: r.workStartedAt,
          ended_at_utc: r.endedAt,
          stage: r.stage,
          end_reason: r.endReason,
          withdrawn: r.metrics.withdrawnAt ? "true" : "false",
          withdrawn_at_utc: r.metrics.withdrawnAt,
          time_limit_reached: r.metrics.timeLimitAt ? "true" : "false",
          time_limit_at_utc: r.metrics.timeLimitAt,
          incomplete_required_at_time_limit: r.metrics.incompleteAtTimeLimit.join(" "),
          time_warnings_shown: r.metrics.timeWarnings,
          ...Object.fromEntries(r.tasks.map((t) => [`task_${t.id}`, t.status])),
          focus_away_count: r.metrics.focusAwayCount,
          focus_away_ms: r.metrics.focusAwayMs,
          paste_count: r.metrics.pasteCount,
          large_paste_count: r.metrics.largePasteCount,
          end_work_blocked_count: r.metrics.endWorkBlockedCount,
          idle_count: r.metrics.idleCount,
          idle_ms: r.metrics.idleMs,
          ai_calls: r.metrics.aiCalls,
          ai_cost_usd: Number(r.metrics.aiCostUsd.toFixed(6)),
        }));
    }
    case "notes":
      return (await prisma.taskNote.findMany({ where, orderBy: [{ sessionId: "asc" }, { taskId: "asc" }] })).map((n) => ({
        sid: n.sessionId,
        task_id: n.taskId,
        revision_count: n.revisionCount,
        updated_at_utc: iso(n.updatedAt),
        content: n.content,
      }));
    case "drafts":
      return (await prisma.draft.findMany({ where, orderBy: [{ sessionId: "asc" }, { taskId: "asc" }] })).map((d) => ({
        sid: d.sessionId,
        task_id: d.taskId,
        status: d.status,
        revision_count: d.revisionCount,
        updated_at_utc: iso(d.updatedAt),
        content: d.content,
      }));
    case "snapshots":
      return (await prisma.snapshot.findMany({ where, orderBy: { id: "asc" } })).map((s) => ({
        sid: s.sessionId,
        task_id: s.taskId,
        kind: s.kind,
        reason: s.reason,
        created_at_utc: iso(s.createdAt),
        content: s.content,
      }));
    case "events":
      return (await prisma.event.findMany({ where, orderBy: { id: "asc" } })).map((e) => ({
        sid: e.sessionId,
        event_id: e.id,
        timestamp_utc: iso(e.timestamp),
        version: e.version,
        task_id: e.taskId,
        event_type: e.eventType,
        payload: JSON.stringify(e.payload),
      }));
    case "task_plans":
      return (await prisma.taskPlan.findMany({ where, orderBy: { id: "asc" } })).map((p) => ({
        sid: p.sessionId,
        task_id: p.taskId,
        purpose: p.purpose,
        good_enough: p.goodEnough,
        time_budget_minutes: p.timeBudgetMinutes,
        created_at_utc: iso(p.createdAt),
        updated_at_utc: iso(p.updatedAt),
      }));
    case "ai_usage": {
      // One row per model reply with logged usage; cost estimated with config/pricing.json.
      const events = await prisma.event.findMany({
        where: { ...where, eventType: { in: AI_USAGE_EVENTS } },
        orderBy: { id: "asc" },
      });
      return events.flatMap((e) => {
        const p = e.payload as { model?: unknown; usage?: unknown } | null;
        const t = usageTokens(p?.usage);
        if (!t) return [];
        const c = usageCostUsd(p?.model, p?.usage);
        return [
          {
            sid: e.sessionId,
            event_id: e.id,
            timestamp_utc: iso(e.timestamp),
            version: e.version,
            task_id: e.taskId,
            call_type: e.eventType === "ai_assistant_message" ? "task_assistant" : "interview",
            model: typeof p?.model === "string" ? p.model : null,
            input_tokens: t.input,
            cached_input_tokens: t.cachedInput,
            output_tokens: t.output,
            reasoning_tokens: t.reasoning,
            cost_usd: c === null ? null : Number(c.toFixed(6)),
          },
        ];
      });
    }
    case "active_time":
      return (await prisma.taskActiveTime.findMany({ where, orderBy: { id: "asc" } })).map((a) => ({
        sid: a.sessionId,
        task_id: a.taskId,
        active_ms: a.activeMs,
        updated_at_utc: iso(a.updatedAt),
      }));
  }
}

/** All tables grouped by sid: { exportedAt, sessions: { [sid]: { session, drafts, ... } } }. */
export async function exportJson(sid?: string) {
  const tables = Object.fromEntries(
    await Promise.all(EXPORT_TABLES.map(async (t) => [t, await exportRows(t, sid)] as const)),
  ) as Record<ExportTable, Row[]>;
  const sids = tables.sessions.map((s) => String(s.sid));
  // Events can exist for a sid without a session row (e.g. a link that was never opened).
  for (const e of tables.events) if (!sids.includes(String(e.sid))) sids.push(String(e.sid));

  const bySid: Record<string, Record<string, unknown>> = {};
  for (const s of sids) {
    const pick = (t: ExportTable) =>
      tables[t].filter((r) => r.sid === s).map(({ sid: _sid, ...rest }) => rest); // eslint-disable-line @typescript-eslint/no-unused-vars
    bySid[s] = {
      session: tables.sessions.find((r) => r.sid === s) ?? null,
      drafts: pick("drafts"),
      notes: pick("notes"),
      snapshots: pick("snapshots"),
      events: tables.events
        .filter((r) => r.sid === s)
        .map(({ sid: _sid, payload, ...rest }) => ({ ...rest, payload: JSON.parse(String(payload)) })), // eslint-disable-line @typescript-eslint/no-unused-vars
      task_plans: pick("task_plans"),
      active_time: pick("active_time"),
      ai_usage: pick("ai_usage"),
    };
  }
  const aiCost = {
    pricingAsOf: PRICING_AS_OF,
    note: "Estimated from logged usage with config/pricing.json (checked against OpenAI's pricing page on that date).",
    calls: tables.ai_usage.length,
    totalUsd: Number(tables.ai_usage.reduce((a, r) => a + (typeof r.cost_usd === "number" ? r.cost_usd : 0), 0).toFixed(6)),
  };
  return {
    exportedAt: new Date().toISOString(),
    timeZone: "All timestamps are UTC, ISO 8601 (columns ending in _utc).",
    sessionCount: sids.length,
    aiCost,
    sessions: bySid,
  };
}

function csvCell(v: string | number | null): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: Row[]): string {
  if (rows.length === 0) return "sid\r\n";
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const lines = [columns.join(","), ...rows.map((r) => columns.map((c) => csvCell(r[c] ?? null)).join(","))];
  return lines.join("\r\n") + "\r\n";
}
