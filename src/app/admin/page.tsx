import type { Metadata } from "next";
import { headers } from "next/headers";
import { EXPORT_TABLES, listSessions } from "@/lib/admin";
import { checkBasicAuth } from "@/lib/basicAuth";
import { publicOrigin } from "@/lib/origin";
import LinkCreator, { CopyButton } from "./LinkCreator";
import LocalTime, { LocalZoneName } from "./LocalTime";
import { TASKS } from "@/lib/config";
import { SESSION_MAX_MINUTES } from "@/lib/timing";
import { PRICING_AS_OF } from "@/lib/cost";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Study admin" };

const shortTask = (id: string) => TASKS.find((t) => t.id === id)?.title.split(":")[0] ?? id;
const END_REASON_LABEL: Record<string, string> = {
  completed: "completed",
  time_limit: "time limit",
  withdrawn: "withdrawn",
  declined: "declined",
};
const fmtDuration = (ms: number) => {
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

// Researcher admin, outside the participant flow (ADMIN_PASSWORD, see src/proxy.ts).
// The version picker exists only here, never in the participant workspace.
export default async function AdminPage() {
  const h = await headers();
  if (checkBasicAuth("admin", h.get("authorization")) !== "ok") {
    return (
      <main className="page">
        <h1>Not authorized</h1>
      </main>
    );
  }
  const origin = publicOrigin(h);
  const sessions = await listSessions();

  return (
    <main className="admin">
      <h1>Study admin</h1>
      <p className="admin-hint">
        Links use this address: <code>{origin}</code>. Through the demo tunnel they work only while{" "}
        <code>npm run demo</code> is running.
      </p>

      <section>
        <h2>Create session links</h2>
        <LinkCreator />
      </section>

      <section>
        <h2>Sessions ({sessions.length})</h2>
        <p>
          <a href="/admin">Refresh</a>
          <span className="admin-hint">
            {" "}
            Times are in <LocalZoneName /> (hover for UTC). Exports use UTC. Work-time limit:{" "}
            {SESSION_MAX_MINUTES === null ? "off" : `${SESSION_MAX_MINUTES} min on the session clock`}.
          </span>
        </p>
        {sessions.length === 0 ? (
          <p>No sessions yet.</p>
        ) : (
          <div className="admin-scroll">
            <table className="admin-table" id="sessions-table">
              <thead>
                <tr>
                  <th>sid</th>
                  <th>Version</th>
                  <th>Created</th>
                  <th>Work started</th>
                  <th>Ended</th>
                  <th>Stage</th>
                  <th title="completed = End work; time limit = ended automatically at sessionMaxMinutes; withdrawn; declined">
                    End reason
                  </th>
                  <th title="Work-time limit (sessionMaxMinutes): time left while working, or when the limit ended the session and the required tasks still incomplete then">
                    Time limit
                  </th>
                  <th>Tasks</th>
                  <th title="Focus mode: times the participant left (overlay shown), and total time away">Away</th>
                  <th title="Pastes into the editor or notes (large: 200+ characters)">Pastes</th>
                  <th title="Estimated OpenAI cost from logged token usage (task assistant + interview), priced with config/pricing.json">
                    AI cost
                  </th>
                  <th>Link</th>
                  <th>Export</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => (
                  <tr key={s.sid} data-sid={s.sid}>
                    <td>
                      <code>{s.sid}</code>
                      {s.peer && <div className="admin-hint">peer: {s.peer}</div>}
                    </td>
                    <td>{s.version}</td>
                    <td>
                      {s.createdAt ? (
                        <LocalTime iso={s.createdAt} />
                      ) : (
                        <>
                          link made <LocalTime iso={s.linkCreatedAt} />
                        </>
                      )}
                    </td>
                    <td>
                      <LocalTime iso={s.workStartedAt} />
                    </td>
                    <td>
                      <LocalTime iso={s.endedAt} />
                    </td>
                    <td className={`stage stage-${s.stage}`}>
                      {s.stage.replace(/_/g, " ")}
                      {s.metrics.withdrawnAt && (
                        <div className="admin-hint">
                          withdrawn <LocalTime iso={s.metrics.withdrawnAt} />
                        </div>
                      )}
                    </td>
                    <td className={`end-reason end-reason-${s.endReason ?? "none"}`}>
                      {s.endReason ? END_REASON_LABEL[s.endReason] : "—"}
                    </td>
                    <td className="time-limit">
                      {s.metrics.timeLimitAt ? (
                        <>
                          reached <LocalTime iso={s.metrics.timeLimitAt} />
                          <div className="admin-hint">
                            {s.metrics.incompleteAtTimeLimit.length
                              ? `incomplete: ${s.metrics.incompleteAtTimeLimit.map(shortTask).join(", ")}`
                              : "all required complete"}
                          </div>
                        </>
                      ) : s.workTimeLeftMs !== null ? (
                        s.workTimeLeftMs > 0 ? (
                          `${fmtDuration(s.workTimeLeftMs)} left`
                        ) : (
                          "over (ends on next request)"
                        )
                      ) : s.workStartedAt ? (
                        "not reached"
                      ) : (
                        "—"
                      )}
                      {s.metrics.timeWarnings > 0 && <div className="admin-hint">{s.metrics.timeWarnings} warnings</div>}
                    </td>
                    <td>
                      {s.stage === "not_opened" ? (
                        "—"
                      ) : (
                        <ol className="admin-tasks">
                          {s.tasks.map((t) => (
                            <li key={t.id} title={t.title} className={`task-status-${t.status}`}>
                              {t.status.replace(/_/g, " ")}
                            </li>
                          ))}
                        </ol>
                      )}
                    </td>
                    <td className="away">
                      {s.metrics.focusAwayCount}× · {fmtDuration(s.metrics.focusAwayMs)}
                    </td>
                    <td className="pastes">
                      {s.metrics.pasteCount} ({s.metrics.largePasteCount} large)
                    </td>
                    <td className="ai-cost">
                      {s.metrics.aiCalls ? `$${s.metrics.aiCostUsd.toFixed(4)}` : "—"}
                      {s.metrics.aiCalls > 0 && <div className="admin-hint">{s.metrics.aiCalls} calls</div>}
                    </td>
                    <td>
                      <CopyButton text={origin + s.link} />
                    </td>
                    <td>
                      <a href={`/admin/export?format=json&sid=${encodeURIComponent(s.sid)}`}>JSON</a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2>Export</h2>
        <p>
          Every row is keyed by <code>sid</code>, the same ID the Qualtrics surveys store as embedded data.
        </p>
        <ul>
          <li>
            <a href="/admin/export?format=json" id="export-json">
              All data (JSON, grouped by sid)
            </a>
          </li>
          {EXPORT_TABLES.map((t) => (
            <li key={t}>
              <a href={`/admin/export?format=csv&table=${t}`}>{t}.csv</a>
            </li>
          ))}
        </ul>
        <p className="admin-hint">
          One session: use its JSON link in the table, or add <code>&amp;sid=…</code> to any export link.
        </p>
        <p className="admin-hint">
          AI cost is an estimate from logged token usage and <code>config/pricing.json</code> (prices checked against
          OpenAI&apos;s pricing page on {PRICING_AS_OF}). <code>ai_usage.csv</code> has one row per AI reply; <code>npm run cost-report</code>{" "}
          writes the full report and study projection.
        </p>
      </section>
    </main>
  );
}
