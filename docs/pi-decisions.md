# Open decisions for the PI

Prepared 2026-12-09 for the PI meeting. Each row is a decision the prototype is waiting on. "Config"
means a one-line edit and a restart; "Code" means a change in the app is needed (an estimate of the size
is given). Config lines are in `config/study.json` unless another file is named.

| # | Question | Current default | Options and what each does | Exact config line to change | Code change needed? |
| --- | --- | --- | --- | --- | --- |
| 1 | Focus mode (full screen + "return to the study" overlay) for all versions, or `none` only? | `none` only | **None only**: only the no-AI arm is asked to stay in full screen. **All**: every arm gets full screen, the overlay and away-time logging, so the arms are comparable. | `"focusModeVersions": ["none", "standard", "sustainable"]` | No for the switch. If given to `sustainable`, the peer check-in's microphone prompt takes focus and shows the overlay: small code exception (~½ day). |
| 2 | Drafting notes pad for all versions, or `none` only? | `none` only | **None only**: notes replace the AI pane. **All**: AI versions get the notes below the AI pane (same column). | `"notesPadVersions": ["none", "standard", "sustainable"]` | No. |
| 3 | Minimum answer length to mark a task complete | 50 non-whitespace characters | Any number; `0` turns it off. Applies to every version and every completion path. | `"minAnswerCharsToComplete": 50` | No. |
| 4 | After **Withdraw**: end survey and/or interview, or straight to exit? | Straight to the exit page | **Exit** (current). **Survey**: withdrawn participants still see the end survey. **Survey + interview**: both. | — | Yes, small (~½ day): journey stage after `withdrawn` in `src/lib/journey.ts` and the exit page. Could then be made a config switch. |
| 5 | 3-hour session limit values | Work ends at 165:00 after Start work; notices at 150:00 and 160:00 | Any minutes; `null` turns the limit off. The notice says "About N minutes of work time remain…", N computed from these. | `"sessionMaxMinutes": 165`, `"sessionWarningMinutes": [150, 160]` | No. |
| 6 | Sustainable AI uses the participant's plan (`sustainableAiUsesPlan`) | On (pending approval) | **On**: the sustainable assistant sees the plan, judges "good enough?" against the participant's own standard, doesn't volunteer new concepts, and keeps their idea when asked to improve it (suggestions 1–3, `docs/ai-behavior-check.md`). **Off**: the week 6 sustainable prompt. Standard is unchanged either way. | `"sustainableAiUsesPlan": true` | No. Wording of the three instructions is in `src/lib/ai.ts` if the PI wants edits (small). |
| 7 | Equal-length interview (`interviewEqualLength`) and the substitute questions | On: every version gets 5 questions | **On**: `none` gets "What, if anything, did you do to check or improve your answers before finishing?" and "If you had more time, what would you have changed, and why?"; `standard` gets the second. **Off**: none 3, standard 4, sustainable 5. | `"interviewEqualLength": true`; question text in `config/interview.json` (`substitute: true` rows) | No. |
| 8 | Idle cutoff for active time (`idleCutoffMinutes`) | Off (`null`) | **Off**: time with the page open, visible and unpaused counts. **N minutes**: after N minutes with no input, active time stops until the next input. Delays the time-budget checkpoint by the idle time past N. | `"idleCutoffMinutes": null` (e.g. `10`) | No. |
| 9 | Does time on the plan form count as active task time? | Yes (the task page is open) | **Yes** (current). **No**: start counting after the plan is saved. | — | Yes, small (~1 hour): pause the active-time clock while `needsPlan`. |
| 10 | Should the time-budget checkpoint fire again after a completed task is reopened? | Yes, once per reopen | **Yes**: a reopened, over-budget task gets one new checkpoint. **No**: once per task, ever. | — | Yes, small (~1 hour) in `src/lib/budgetCheckpoint.ts`; could become a config switch. |
| 11 | Late break prompts (a break came due while no task page was open, or while paused) | Shown when a task page next opens; an earlier missed break is logged as skipped; skipped if paused (per the PI doc) | **Current**. **Never show late**: drop a break that wasn't on screen on time. **Always show**: show every missed break in turn. | — | Yes, small (~2 hours) in `BreakPrompt.tsx`. |
| 12 | Frame Marketing Brief as a link, a PDF, or both? | Both: `/brief` in a new tab with a "Download PDF" button (focus-mode versions: an in-page panel, no PDF) | **Link only**, **PDF only**, or **both**. | — | Yes, small: remove the button or the link. |
| 13 | Tasks 4–5 have no "Materials" line in the PI's task list (tasks 1–3 do) | No Materials line on 4 and 5 | **Leave as is**, or the PI supplies the two lines. | `"materials": "…"` on `optional-1` / `optional-2` in `config/tasks.json` | No. |
| 14 | Terra vs Luna | `gpt-5.6-terra` | Terra: about $35–$133 for the study at 30–120 AI requests per AI-arm participant (up to ~$320 with no caching). Luna: about 10× cheaper on the same tokens, untested for quality. Prices verified 2026-12-09 (`docs/cost-report.md`). | `OPENAI_MODEL=gpt-5.6-luna` in `.env` | No. A Luna quality check (same prompts as `docs/ai-behavior-check.md`) is recommended first. |
| 15 | Separate baseline and end surveys? | Both env vars point at the same test survey | **Separate**: two surveys, each needing the embedded data, redirect and publish steps (README "Qualtrics setup"). **One**: one survey with branching. | `BASELINE_SURVEY_URL`, `END_SURVEY_URL` in `.env` | No. |
| 16 | Prolific recruitment, random assignment, completion code | Not built: links made by hand in `/admin`, version visible in the URL | Prolific link with `PROLIFIC_PID`, server-side random (or balanced) assignment, opaque links, and a completion code / redirect on `/complete`. | — | Yes, medium (~2–3 days). |
| 17 | Peer check-in when no peer is available | Room shows "The check-in is not available" and **Return to task** (logged `peer_unavailable`) | **Current**. Or match the PI doc fully: Accept/Decline invitation, 60-second window, "Waiting for {peer}", shared 5:00 countdown; plus automated pairing and rematching rules. | — | Current copy matches the PI doc; the invitation and countdown flow is **not built** (Kevin's file, ~2 days). Automated pairing is part of #16. |
| 18 | Permanent host and privacy review | Laptop + Cloudflare quick tunnel, SQLite | A managed host and database after a privacy/security review (data location, encryption, access, retention). | — | Yes (deployment work, ~2–3 days, plus the review). |
| 19 | Repo visibility | Public | **Public** (study content and design visible). **Private** before real content, consent text or data handling details go in. | GitHub settings | No. |
| 20 | Export format for analysts and for blinded evaluators | CSV per table + one JSON; all timestamps UTC (`*_utc`); version shown | Analysts: current. Blinded evaluators: final answers only, no version, sid replaced by a random code, one file per task. | — | Yes, small (~½ day): a new export. |
| 21 | UI polish pass | Plain, functional styling | A styling pass (typography, spacing, buttons, mobile), keeping layout and editor size identical across versions. | — | Yes (~1–2 days). |
| 22 | Does the sustainable instructions paragraph describe the treatment in too much detail? (PR #6 question d) | It names the goal/time budget, check-ins, breaks and peer check-in | Keep, shorten, or make it generic ("the app will sometimes check in with you"). | Text in `config/instructions.json` (`versions.sustainable`) | No. |

## How to apply feedback quickly

| What | File |
| --- | --- |
| Feature switches and timings: focus mode / notes versions, minimum answer length, time limit and notices, idle cutoff, sustainable AI plan, equal-length interview, break and peer check-in times, checkpoint trigger | `config/study.json` |
| Interview questions and substitutes | `config/interview.json` |
| Instructions and the understanding check | `config/instructions.json` |
| Task text (including Materials lines) | `config/tasks.json` |
| Brief, welcome page | `config/brief.json`, `config/welcome.json` |
| AI prices | `config/pricing.json` |
| Model, survey links, passwords | `.env` (never committed) |

**After editing any config file, restart the app**: stop `npm run dev` or `npm run demo` (Ctrl+C) and
start it again. The demo rebuilds on every start; config is read at build/start time, so a running app
won't see the change. `.env` survey links are read per request, but a restart is still the safe habit.
