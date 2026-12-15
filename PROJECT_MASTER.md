# Project Master · Mark's Audit Dashboard
_Single source of truth and handover. Last updated 15 Dec 2026 (v1 live)._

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

## Open items (confirm with Mark)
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
