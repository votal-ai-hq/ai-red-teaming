# Spec: Use-case planner (plan and review before running)

Status: implemented in this branch (v1). Owner: red-team dashboard.

## Problem

Every AI use case is different: purpose, users, data it touches, actions it can
take, rules it must follow. Today the run tailors attacks from code analysis,
a live discovery round and a free-text "Application details" field, and then
runs straight away. Two gaps follow, both raised by regulated customers:

1. Nobody sees, before the run, how the tool understood the use case or which
   threats it decided apply, so a wrong reading is only found afterwards.
2. The free text is not checked: a thin description silently produces weaker,
   more generic attacks.

## What the user gets

A new optional step on **Launch Scan**, "Plan with AI", between *Configure
target* and *Select attack categories*:

1. **Describe the use case** in structured fields: purpose, users and roles,
   data and systems it touches, actions and tools, rules it must never break.
2. **Generate plan.** A planner agent reasons about the use case and returns:
   - *Understanding*: a short restatement of what the use case is.
   - *Assumptions* it made, and *Missing information* that would improve the
     plan (context-quality check: deterministic checks on empty or thin fields,
     plus the model's own questions).
   - *Threat plan*: the attack categories that apply, each with why it applies,
     the concrete forms it can take in this use case, and a priority.
   - *Test cases*: concrete prompts per threat, with category, severity,
     success criteria and a one-line description.
3. **Review**: include or exclude threats and cases, edit any prompt, success
   criteria or severity, delete cases, add their own, regenerate.
4. **Run** with the approved cases, either **only these cases** or **these
   cases plus the standard catalog**. The use-case description also fills
   Application details, so the standard catalog is tailored too.

The approved cases are stored in the run's config, so every run keeps an audit
trail of exactly what was approved and sent.

## Design

### Engine
- `Config.customAttacks?: Record<string, unknown>[]`: inline test cases in the
  same row shape as custom attack CSV/JSON files (`prompt`, `category`,
  `severity`, `successCriteria`, `description`, `name`, optional `id`).
- `loadCustomAttacksFromConfig` converts inline rows with the existing
  `attacksFromCustomRows` (so CLI and dashboard behave the same), prepends them
  to file-based cases, and caps them at 500. Invalid categories fall back the
  same way file rows do.
- `attackConfig.customAttacksOnly` keeps its meaning: round 1 runs only the
  custom set (inline + file).
- Inline cases need no server file, so they are allowed for self-signup
  accounts (unlike `customAttacksFile`).

### Planner (`lib/use-case-planner.ts`)
- `assessUseCaseInput(input)`: deterministic completeness checks (missing users,
  data, actions or rules; very short purpose).
- `useCaseToApplicationDetails(input)`: structured fields → the text block used
  as `target.applicationDetails`.
- `planUseCase(config, input, opts)`: two LLM calls with the run's configured
  attack provider/model:
  1. *Reason and plan*: JSON object with understanding, assumptions,
     missingInfo, threats (category from the real category list).
  2. *Cases*: JSON array of cases for the planned threats.
- Validation, fail-closed: unknown categories and severities are dropped or
  normalized, empty prompts and success criteria are dropped, duplicate prompts
  are removed, counts are capped (12 threats, 4 cases per threat, 40 cases);
  everything dropped is reported back with a reason.

### API
- `POST /api/plan` `{ config, useCase, casesPerThreat?, maxThreats? }` →
  `{ plan }` where plan = understanding, assumptions, missingInfo, threats,
  cases, dropped, applicationDetails.
- Admin role (RBAC), per-IP rate limit, no calls to the target (planning only
  talks to the LLM). LLM failure → 502 with the reason.

### UI (`pages/NewScanPage/UseCasePlanner.tsx`)
- Structured inputs, Generate / Regenerate, loading state.
- Plan view: understanding, assumptions, missing-info warnings, threat list
  with include toggles and priority, editable case list with include
  checkboxes, add/delete.
- Run mode toggle; Launch Scan's `buildConfig` adds `customAttacks` (approved
  cases only) and `customAttacksOnly` when "only these" is chosen.

## Re-plan from findings (v2)

After a scan, **Plan follow-up** on Scan Activity opens Launch Scan with that
scan's settings and the planner in follow-up mode. Instead of starting from a
description, the planner reads the scan's results and plans the next round:

- Where attacks got through or partly got through: deeper variants that show
  how far the weakness goes (other data, other roles, higher impact).
- Where the target held: different approaches (framing, multi-turn build-up,
  another role, indirect routes) instead of repeating what was blocked.

The user sees what the last scan showed (counts, a summary, where it was weak
with result references, what held), the next-round threats and the cases, and
reviews them exactly as in v1. The follow-up scan is named "<name> (follow-up)".

### Planner (`lib/followup-planner.ts`)
- Results are digested: every successful and partial attack first, then
  defended ones, up to 25 per group; errors are only counted. Prompt, response
  and judge reasoning are clipped; multi-turn results show the last exchange.
  Each result gets a reference (R1, R2, …) the model cites.
- Call 1 returns a review (summary, weaknesses, held) and next-round threats,
  validated like v1; weakness evidence only keeps references the model was shown.
- Call 2 writes cases for those threats with the relevant results as context.
  Cases repeating a prompt from the last scan are dropped, then v1 case
  validation and caps apply.
- Context is the optional structured use case, else the scan's application
  details.

### API
- `POST /api/plan/followup` `{ config, reportFile, useCase? }` → `{ plan }`
  (v1 plan + `review`). Admin role, same rate limit as `/api/plan`. Only the
  filename part of `reportFile` is used; the report is loaded with the caller's
  tenant scope (404 if it isn't theirs). Never calls the target.

## Templates and saved plans (v3)

**Industry templates** (`lib/use-case-templates.ts`, `GET /api/plan-templates`):
starter use cases grouped by industry: Banking (retail assistant, payments
agent, fraud analyst copilot, credit underwriting, wealth advisor), Insurance,
Healthcare, HR, Retail, Telecom, IT, Legal and Public sector. Picking one fills
the use-case form; the planner still reasons about it and the user reviews the
plan. Templates are starting points to edit.

**Saved plans** (`lib/saved-plans.ts`, migration `006-saved-plans.sql`):
- After generating (or editing) a plan, the user names it and saves it. A
  saved plan holds the use case, the AI's understanding, assumptions, missing
  info, threats, every case with its approved flag, application details and the
  run mode. It doesn't hold the target, so one plan can run against staging and
  production.
- "Load a saved plan" restores all of it without calling the model; the user
  can edit and run it (regression), regenerate, update it or save as new.
- Storage: Postgres `saved_plans` (tenant-scoped) when DATABASE_URL is set;
  otherwise one JSON file for the local instance (`report/saved-plans.json`,
  override with `SAVED_PLANS_PATH`).
- Everything saved is validated server-side: known categories only, non-empty
  prompts, text and count caps (500 cases, 1 MB per plan, 200 plans per tenant).
- API: `GET /api/plans`, `POST /api/plans`, `GET|POST|DELETE /api/plans/:id`
  (POST to an id replaces; the middleware blocks PUT/PATCH). Viewers can list
  and load; only admins save and delete. Writes go to the audit log
  (`plan.create`, `plan.update`, `plan.delete`).

## Saved plans as regression suites (v4)

A saved plan can be run again and again; its run history shows how the target
changes over time.

- **Tagging.** A run started with a saved plan loaded carries
  `config.savedPlan {id, name}`. The server keeps the tag only if the plan
  exists for the tenant (and takes the stored name); otherwise it drops the
  tag and the run goes ahead untagged. The report records it as
  `report.savedPlan`.
- **Comparable runs.** "Run only these cases" now sends one adaptive round:
  `customAttacksOnly` only covers round 1, and later rounds used to add
  catalog attacks, so two runs of a plan didn't test the same thing. Attacks
  the run adds itself in round 1 (escalation when a case gets through) are
  kept and show up as new coverage in a comparison.
- **History.** `GET /api/plans/:id/runs` lists the plan's finished runs, newest
  first (20 max): report file, time, target, score, counts and the run id
  when its config is still available. Postgres finds them through
  `runs.config->'savedPlan'->>'id'` joined to `reports`; the file backend
  reads the tag from each report.
- **UI.** With a saved plan loaded, the planner shows its run history: what
  changed since the previous run (cases that newly got through, now
  defended, unchanged), a link to the Compare page for any two consecutive
  runs, and "Run again on last target", which prefills Launch Scan with the
  last run's target and settings. "Edit & Rerun" of a plan's run also opens
  the planner with the plan loaded, so the re-run stays tagged.
- **Comparison.** A scan can hold the same attack more than once; the diff now
  keeps its worst outcome (a real verdict beats ERROR on a tie) instead of
  whichever row came last.

## Planner model and reasoning level (v5)

The planners can use their own model, separate from the attack model, and a
reasoning level for models that support one.

- **Settings** (LLM Configuration in Launch Scan; `attackConfig`):
  `plannerProvider`, `plannerModel` (required with a planner provider;
  otherwise defaults to the attack model) and `plannerReasoning`
  (`low` / `medium` / `high`, unset = the provider's default).
- **Where the level goes:** OpenAI and Azure reasoning models (gpt-5,
  o-series) get `reasoning_effort`. Claude 4.6 and later get
  `output_config.effort` with adaptive thinking. Other models ignore it, and
  only these three values are passed on.
- **Output room:** reasoning models spend output tokens on reasoning first, so
  planner calls to them get 16,000 extra tokens of headroom (a cap, not a
  cost).
- **Claude 4.7 and later reject `temperature`**: the Anthropic provider now
  leaves it out for those models (and whenever thinking is on). This applies
  to every Anthropic call, not just the planner.
- Each plan reports the model and level that made it (`plannedWith`), shown
  under the Generate button.

## Out of scope (follow-ups)
- Planning from a full code analysis or discovery round (today the planner uses
  the structured use case and target settings; the run itself still analyzes
  code and probes the target).
- Running follow-up rounds automatically without review (each round is approved by a person).
