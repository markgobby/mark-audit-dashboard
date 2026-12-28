# Project Master · Mark's Audit Dashboard
_Single source of truth and handover. Last updated 28 Dec 2026 (v2.5: hours fix + backfill pop-up)._

## Purpose
One place for Mark Gobby (Health Quality Partnership) to track every audit he works on across two companies, so nothing slips.

## Stack
GitHub Pages (static, no build) + Supabase free tier (email/password auth, Postgres, owner-only RLS). Demo mode with localStorage when `js/config.js` is blank.

## Data entry
Company (A / P) → audit number → type (Provisional / Midterm / Certification) → role (L Lead / S Support / TR Tech Reviewer) → Stage 1 date → Stage 2 date. All actions are generated from that company's template, filtered by role.

## Default template (both companies, editable in Settings)
| Action | From | Days | Roles |
|---|---|---|---|
| Intro email | S1 | −21 | L |
| Itinerary email | S1 | −14 | L |
| Stage 1 audit | S1 | 0 | L |
| Draft report due (Stage 1) | S1 | +3 | L, S |
| Reminder email | S2 | −2 | L |
| Stage 2 audit | S2 | 0 | L, S |
| Thank-you email | S2 | +1 | L |
| Draft report due (Stage 2) | S2 | +5 | L, S |
| Technical review | S2 | +10 | TR |
| Finalised report sent | S2 | +14 | L |
| Invoiced | tick | – | L, S, TR |
| Paid | tick | – | L, S, TR |

Heads-up: 14 days before an audit's first action (per company).

## Behaviour decisions
- **Ordering:** list grouped Overdue → Due in 7 days → Upcoming → Awaiting invoice/payment, each by next due date.
- **Next action** = earliest open dated action. Mark done (+ optional note) advances to the next. Any action can be ticked/unticked from the list.
- **Editing dates:** changing Stage 1/2 recalculates open actions; a hand-edited action date is flagged "edited" and kept.
- **Archive:** automatic when every action is done; manual Archive / Restore also available. Unticking an action on an archived audit restores it.
- **Template changes** apply to new audits only.
- **Company/role** are fixed after creation (they decide which actions exist); delete and re-add to change.
- **Colours:** brand green #193C2A / cream #DFCFA1. A = navy #24407A, P = teal #0E8C92 (editable per company).
- **Metrics:** Overdue (actions), Due this week, Active audits, Awaiting money, Completed this month (archived audits). Action board: today + overdue with quick-tick, heads-up list.
- **Calendar:** Week / 1 / 3 / 6 / 12 months, prev/next/today, follows the company filter.

## v1.1 (18 Dec)
- Stage 2 days bright yellow on every calendar view. Stage 2 has a start and optional end date: actions on/before Stage 2 count from its start, actions after count from its end.
- Settings: add companies (copies first company's template), roles and audit types (removable when unused).

## v2 (18 Dec): Consulting, time tracking, workload
- **Tabs:** Overview (default) · Audits · Consulting · Archive · Settings. "+ New" asks Audit or Consulting session on Overview.
- **Consulting:** standalone sessions grouped by client (separate client list). Session types (editable, starting guess, full-day flag): Phone meeting 0.5h, Online meeting - Consult / Clinical / Operational 1h, On-site visit (full day), Education 2h. Each session: name (free text), date, start time, length, prep, follow-up/write-up, travel yes/no + each way.
- **Logging:** tick off asks session time, prep + write-up, travel (prefilled from plan). Billable = session + prep/write-up; travel shown separately. Billing panel per client: Mark invoiced / Mark paid.
- **Audit task time:** "Time taken" in hours (15-min steps) when marking done, with Skip time. Ticking from a list opens the same prompt.
- **Estimates:** median of last 10 logged, per task name + company (audits) or session type + client (consulting). Starting guess (Settings: Est. column on templates, Guess on session types) until 3 are logged. Tasks show est vs took.
- **Workload:** audit task estimate lands on its due date (overdue lands today). Stage 1 / Stage 2 days and full-day session types block the whole day. Capacity per weekday in Settings (default Mon-Fri 10h = 50h). Days off: tap a calendar day → Mark as day off. Green <80%, amber 80-100%, red >100%.
- **Overview:** metrics (overdue, this week h/cap, today, to invoice, audit money), 8-week load vs capacity chart, this-week list, combined calendar with each day split: audits left (navy tint), consulting right (purple tint), A/C badges, Stage 2 yellow on the audit half, days off hatched.
- **Backup before v2:** /mnt/project-files/backups/mark-dashboard-v1.1-2026-12-18.zip (DB had no audits or sessions at the time).

## v2.5 (28 Dec): hours fix + backfill pop-up
- **Bug:** with an audit open, ticking an action from All actions put two "Time taken" boxes on screen and Mark done read the empty one, so typed hours were rejected. Now each Mark done button reads the box beside it. Session "Log time" had the same clash and got the same fix.
- **Backfill pop-up (one-off):** on load, lists dated actions marked done with no hours. Hours save to the action; Not needed is remembered in that browser (`mg_backfill_done`). Remind me later closes it until next load. Skipped in demo mode.
- When every row is handled it adds one Implemented feedback row starting `HOURS-BACKFILL-COMPLETE` and never shows again. Don't add that row by hand: Michael's Claude watches for it.
- **Backup before v2.5:** /mnt/project-files/backups/mark-dashboard-pre-v2.5-2026-12-28.zip (commit 9584f5c).

## Open items (confirm with Mark)
- Remove backfill pop-up once HOURS-BACKFILL-COMPLETE exists (app.js `startBackfill` block and its call in `loadData`, `.bf-` styles in app.css).
0. Enter starting guesses for audit tasks (Settings → Est. column) so the workload chart counts audit work from day one.
1. Sketch role ticks I wasn't sure of: Stage 1 = Lead only? Draft reports = Lead and Support both? (Draft row was heavily scribbled.)
2. Tech Reviewer: every task on the sketch is X for TR and the TR row was crossed out. Added a placeholder "Technical review" at +10 from Stage 2 so TR audits have a date. Confirm the real offset or remove it.
3. Is the Finalised report also +14 for Support, or Lead only?
4. Do Provisional / Midterm / Certification need different templates? Currently one template per company.

## Live setup
- Site: https://markgobby.github.io/mark-audit-dashboard/ (GitHub Pages, main / root)
- Repo: github.com/markgobby/mark-audit-dashboard (public; Michael is a collaborator)
- Supabase: Mark's org "Marks Dashboard", project `mark-audit-dashboard` (ref dpsytpijziztgkervoyv, Sydney). Michael is a Developer member.
- Free-tier note: Supabase limits free projects per admin across all their orgs, so Mark's projects must be created by Mark.
- [x] Schema applied, config.js pushed, login + first audit tested live 15 Dec
- [ ] Mark: sign-ups off, Site URL set (confirm done)
- [ ] Delete the "test" audit
- [ ] Open items above confirmed with Mark

## Next step
Walk Mark through the open items and adjust templates in Settings.

## Monetisation
Could become a small SaaS for contract auditors (multi-tenant already: RLS is per user). Would need sign-up, billing and per-user company setup.
