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

## Out of scope for v1 (follow-ups)
- Planning from a full code analysis or discovery round (today the planner uses
  the structured use case and target settings; the run itself still analyzes
  code and probes the target).
- Saving and reusing plans across runs (use Datasets for that today).
- A coverage-audit agent that re-plans gaps after a run.
