# Sample records

An export from a mock run of `npm run demo` (`demo.db`, `OPENAI_MODEL=mock`, `DEMO_TIME_SCALE=0.05`,
survey steps on the local placeholder), regenerated 2026-12-09 for week 7. The sessions were driven
through the browser (Playwright, through the demo tunnel), not by calling the API directly. All text is
fake test text ("TEST — automated check, please ignore."); there's no participant data and no real AI
output (mock replies, so no token usage or cost).

| sid | Version | What it shows |
| --- | --- | --- |
| `sample-none` | none | Full journey: consent → baseline survey placeholder → instructions (one wrong answer, then correct) → Start work → three required tasks → End work → end survey placeholder → interview (5 questions, each with a follow-up) → done. Drafting notes on Tasks 1 and 3 (the Task 3 notes were still unsaved when End work was clicked and were saved by it), pastes (`paste`, `large_paste`), focus-mode away episodes (`focus_overlay_shown` / `focus_returned`), the in-page brief, a pause, a refresh and task switches. |
| `sample-standard` | standard | Full journey with a mock AI exchange, the minimum-length block (`task_complete_blocked`), completion questions answered and skipped. |
| `sample-sustainable-a` / `-b` | sustainable | A: full journey with task plans (1-minute budgets), the time-budget checkpoint four times (Flag for later, Continue working, Mark task complete, Pause), a break taken (and the break-over screen), the peer check-in with B. B: paired with A, keeps working past the break prompts, answers A in the peer check-in, and is ended by the **work-time limit** with all required tasks incomplete (`time_warning` ×2, `session_time_limit`, `endReason: "time_limit"`), then does the end survey and interview. |
| `sample-timelimit-none` | none | Leaves the required tasks incomplete: both work-time notices, then the automatic end at the limit. Text typed in the editor and the notes after the last notice is in the `time_limit` save and the `end_work` snapshots. |
| `sample-timelimit-standard` | standard | The browser is closed before the limit. After it, a draft save and an AI request get `409 { timeLimit: true }`, and opening a task page ends the work period on the server (`session_time_limit` with `source: "server"`). |
| `sample-withdraw-none` / `-standard` / `-sustainable` | each | Withdraw from study during Task 1 (`withdrawn`, `withdraw` snapshots, end reason `withdrawn`). |

| File | Contents |
| --- | --- |
| `export.json` | Same format as `/admin/export?format=json`: `{ exportedAt, timeZone, sessionCount, aiCost, sessions: { <sid>: { session, drafts, notes, snapshots, events, task_plans, active_time, ai_usage } } }` |
| `sessions.csv`, `drafts.csv`, `notes.csv`, `snapshots.csv`, `events.csv`, `task_plans.csv`, `active_time.csv`, `ai_usage.csv` | Same format as `/admin/export?format=csv&table=<name>`; the first column is always `sid`. All timestamps are UTC (`*_utc` columns). `ai_usage.csv` is empty here (mock replies have no usage). |

Not shown: voice messages in the peer check-in (they need a real microphone; the run used text), and
the idle cutoff (`idleCutoffMinutes` is off by default; it was checked separately).

See "Data and export" and "Event types" in the main README for what each field means.
