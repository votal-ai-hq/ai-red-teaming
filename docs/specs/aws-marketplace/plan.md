# Plan: AI Red Teaming on AWS Marketplace (SaaS listing)

**Tasks:** ./tasks.md · **Status:** Draft · **Written:** 2026-12-29 · **Branch:** `feature/aws-marketplace`

**Reference:** the DAST integration in the Strike repo (`sundi133/strike`): `src/lib/aws-marketplace/`,
specs 045, 064 and 065. This plan reuses its design. Where this app differs, the difference is
named below.

> **Settled for this plan.** (a) A SaaS contract listing with Concurrent Agreements; a subscription
> is identified by its LicenseArn. (b) A new listing under seller account 452975373095, with its own
> product code, separate from DAST. (c) Everything sits behind `AWS_MARKETPLACE_ENABLED`. (d) A run
> already in progress finishes when a subscription ends; new runs are refused. (e) Schema SQL is run
> by hand in the SQL editor on every instance before the code that needs it is deployed.
>
> **Still open, and what waits on each.**
> (1) **What is sold** (contract units, pay-as-you-go unit, prices): part 6, and the unit names in
> part 5.
> (2) **What one unit of usage is and when it is final:** part 6.
> (3) **Which instances exist and where:** whether a region page is needed (part 9), and how many
> SQS queues.
> (4) **Which sign-in the hosted instance uses** (email sign-up or Clerk): parts 3 and 4 are written
> for email sign-up.
> (5) **Whether AWS buyers bring their own AI key:** one setting, see part 8.
> (6) **Whether AWS buyers must prove they own a target:** not planned; a new part if yes.

## Approach

Everything is additive: two new tables, server-only modules under `lib/aws-marketplace/`, one public
route, one check where a run starts, and one timer. One function answers "may this organization
start a run". An organization with no AWS subscription gets "yes" before any new logic runs, which is
how direct customers stay untouched.

Every module takes the thing that talks to AWS as a parameter with the real one as its default, so a
test passes a stand-in. No test touches real AWS or a hosted database.

Parts 1 to 5, 7 and 8 can be built and tested locally now. Part 6 needs the pricing answers. Part 10
needs the listing in Limited state.

## What the code looks like today

Read on 29 Dec 2026 at commit `5f910b3`. Nothing here has been run.

- The server is one plain Node HTTP handler, `dashboard/server.ts`, with routes matched by
  `url.pathname`. There is no router and no framework.
- Sign-in is checked in `lib/middleware.ts`. Routes that need no sign-in are a fixed list there
  (`:122`). Anything else under `/api/` needs a session, an API key or a token.
- The database is Postgres through `pg` (`lib/db.ts`). Queries are raw SQL through `query` and
  `queryWithRetry`. There is no row-level security: each query filters by `tenant_id` itself.
- `runMigrations` (`lib/db.ts`) applies every `lib/migrations/NNN-*.sql` at start-up. If one fails,
  the server logs a warning and **falls back to local mode with no sign-in**
  (`dashboard/server.ts:4937`).
- An organization is a row in `tenants`. An account made by email sign-up owns its own tenant and is
  its admin (`lib/migrations/005-self-signup.sql`). Such a request carries `selfSignup: true`
  (`lib/middleware.ts:21`).
- Email sign-up: `POST /api/auth/signup` emails a link to `{APP_BASE_URL}/#/set-password?token=…`;
  `POST /api/auth/set-password` creates the account and sets the session cookie
  (`dashboard/server.ts:1319`). It needs `AUTH_MODE=simple`, `SIGNUP_ENABLED=true` and
  `APP_BASE_URL`. The session is signed with `SIMPLE_AUTH_SESSION_SECRET` (`lib/auth-simple.ts:53`).
- A run starts in exactly one place: `POST /api/run` calls `enqueueJob`
  (`dashboard/server.ts:1458`, the only caller). The run row is inserted there with status `queued`.
- Runs execute in memory in this one process (`startJob`, `dashboard/server.ts:816`). A restart loses
  them; their rows stay `running` in the database and are only shown as errors when listed (`:2264`).
- A run ends as `done`, `error` or `cancelled`. A run that failed part-way but produced results is
  also marked `done`, with an error note (`:936`).
- AI keys: an organization can save its own key per provider (`lib/llm-credentials.ts`, table
  `tenant_llm_keys`). `PLATFORM_LLM_KEYS` decides who may fall back to the server's keys: `all`,
  `trusted` (sign-up organizations must bring their own) or `none` (`lib/llm-credentials.ts:239`).
- There is no background job. The only timers clean the rate-limit maps (`:214`, `:247`).
- There is no AWS SDK in `package.json` and no AWS code anywhere, so adding AWS credentials to an
  instance cannot change what other code picks up.
- Nothing checks that a customer owns the target of a run. Nothing counts or limits usage.
- Tests are vitest files in `tests/`. They stand in for the database with
  `vi.mock("../lib/db.js", …)` (see `tests/saved-plans.test.ts`).

## Architecture & Data Flow

### Part 1. Tables (written)

`lib/migrations/008-aws-marketplace.sql` adds `aws_subscriptions` and `aws_usage_records`. Nothing
reads them yet, so it is safe to ship alone.

### Part 2. The run check (build now)

New module `lib/aws-marketplace/run-access.ts`:

```ts
decideRunAccess(rows: { status: string }[])
  → { allowed: true, awsCustomer: boolean } | { allowed: false, reason: string, code: string }
getRunAccess(tenantId) → the same, after reading the tenant's rows
```

No rows: allowed, a direct customer. Any `active` row: allowed, an AWS customer. Otherwise refused
with one fixed message. `pending` rows are never linked to a tenant, so they are never seen here.

It is called in `POST /api/run` after the existing `rejectServerAccessForSelfSignup` check and
before `enqueueJob`, so no run row exists for a refused run. The route answers HTTP 402 with the
code `AWS_SUBSCRIPTION_INACTIVE`. When `AWS_MARKETPLACE_ENABLED` is not `true`, the check is skipped
and the table is not read.

The planner, dataset generation and quality evaluation also spend AI calls but are not runs. They
are left ungated: a buyer whose subscription ended can still read and plan, and cannot scan.

### Part 3. Linking a subscription to an organization (build now)

New module `lib/aws-marketplace/link.ts`:

```ts
linkPendingSubscription(tenantId, email, cookieValue) → "linked" | "already-linked" | "none" | refusal
```

The subscription id comes only from the signed cookie (part 4), never from the request body. The
update repeats its conditions (`tenant_id IS NULL AND status = 'pending'`) so two sign-ins at once
cannot both win. A row linked to another tenant is refused. After a link, entitlements are read once
(part 5); a failure there does not undo the link.

It is called from the three places a buyer becomes signed in or is seen signed in: after
`set-password`, after `login`, and in `GET /api/auth/me` (a buyer who was already signed in when
they came from AWS). Each clears the cookie once the link is made.

Any account made by email sign-up may link, because each is the admin of its own tenant. There is
no "owner only" rule as in DAST. Users configured in the server's settings share the operator's
organization and are never linked, so that organization can't be turned into an AWS customer by
someone opening an AWS link while signed in as staff.

`GET /api/aws-marketplace/status` returns the organization's subscription state, what it bought and
what it has used, or `null` for a direct customer. The Settings page shows one status block from it.

### Part 4. Sign-up from AWS (write now, prove with the listing)

New route `POST /api/aws-marketplace/register`, added to the no-sign-in list in `lib/middleware.ts`.
AWS posts a form with one field, `x-amzn-marketplace-token`. Nothing else is trusted.

1. Not enabled: answer 404, so the route does not exist on instances not listed on AWS.
2. Rate-limited per address with the existing `checkApiRateLimit`.
3. `ResolveCustomer` turns the token into account id, LicenseArn and product code.
4. A product code other than `AWS_MARKETPLACE_PRODUCT_CODE` is refused.
5. One row is inserted with `ON CONFLICT (license_arn) DO NOTHING`, so a second visit keeps the
   existing row and its status.
6. A cookie carrying the row id, signed with `SIMPLE_AUTH_SESSION_SECRET` and good for 7 days, is
   set (`HttpOnly; Secure; SameSite=Lax`).
7. The browser is sent with a 303 to `/?aws=1`, where the sign-in screen opens on "Create an
   account" with one line saying the AWS subscription will be attached.

The body is form-encoded, not JSON, so it is parsed with `URLSearchParams`. The AWS error message is
never logged, only its name, because it can echo the token.

### Part 5. Entitlements (build now, unit names when pricing is known)

New module `lib/aws-marketplace/entitlements.ts`. `GetEntitlements`, filtered by LicenseArn, lists
what the buyer bought. The quantities are stored as JSON on the row (`{"<unit>": <quantity>}`) with
the latest end date in `term_ends_at`. AWS is the source of truth: the row holds the last answer and
keeps it when AWS cannot be reached.

Read once on link, again for every active subscription not read in the last day, and again on a
"License Updated" event.

### Part 6. Counting usage and metering (blocked on pricing)

The generic half can be written now, in `lib/aws-marketplace/usage.ts`, copied from DAST:

- `recordUsage` inserts one row per unit. `source_ref` (the run id) is unique, so a second call for
  the same run adds nothing.
- `reportDueUsage` sums each finished clock hour per subscription and unit and sends it with
  `BatchMeterUsage` about five minutes after the hour ends. Each record carries the LicenseArn and
  no ProductCode. `Success` and `DuplicateRecord` both settle the hour, so a retry never bills
  twice. `CustomerNotSubscribed` ends the subscription. Usage older than 24 hours is marked
  `expired`, since AWS refuses it.

What waits on the answers: which unit, what the plan includes, where in a run's life a unit is
recorded, and the temporary lower cap for test buyer 110106167239. Two facts of this app shape that
answer and are raised in "Key Decisions" below: a run that fails part-way is still marked `done`,
and a run cut off by a restart is never marked finished at all.

### Part 7. Subscription events and the timer (build now)

New module `lib/aws-marketplace/events.ts`, copied from DAST. AWS puts events on EventBridge in the
seller account (source `aws.agreement-marketplace`). One rule forwards them to an SQS queue.
"License Deprovisioned" ends the subscription; "License Updated" re-reads entitlements; events for
another product code are ignored. A message is deleted only after its event is applied.

One timer is started next to `server.listen`, only when the switch is on and a database is
configured. Every 60 seconds it drains the queue, refreshes due entitlements and reports due usage.
A tick that is still running is not started again. Each of the three is wrapped so one failing does
not stop the others.

Each instance needs its own queue, because reading a message deletes it.

### Part 8. AI keys (a setting, no code expected)

If AWS buyers must bring their own key, set `PLATFORM_LLM_KEYS=trusted` on the instance: AWS buyers
arrive through email sign-up, so they are already the organizations that setting covers. This is
confirmed with one test, not built. If Votal's keys are to be used for them, nothing changes.

### Part 9. Regions (only if there are two instances)

One instance: nothing to do. Two: copy DAST's region page and signed hand-over
(`region-choice.server.ts` on Strike branch `us-marketplace-signup`), so a subscription can only
live on one instance.

### Part 10. Proving it against AWS (needs Aayush)

A listing in Limited state, test buyer 110106167239 on the allowlist, and a $0 private offer. Then
the three calls AWS requires before a listing can go public, each made successfully for this product:
`ResolveCustomer`, `GetEntitlements`, `BatchMeterUsage`. Metering is confirmed in CloudTrail (event
`BatchMeterUsage`, status Success). Every AWS console step and every command that uses AWS keys is
run by Sai.

## Data Model / Migrations

One file, `lib/migrations/008-aws-marketplace.sql`.

- `aws_subscriptions`: `id`, `aws_account_id` (12 digits), `license_arn` (unique), `product_code`,
  `tenant_id` (empty until linked), `status` (`pending`, `active`, `ended`), `contact_email`,
  `entitlements` (JSON), `term_ends_at`, `entitlement_checked_at`, `created_at`, `linked_at`,
  `ended_at`.
- `aws_usage_records`: `id`, `subscription_id`, `dimension`, `quantity`, `used_at`, `source_ref`
  (unique), `outcome` (`reported`, `not-subscribed`, `expired`, or empty for not yet reported),
  `reported_at`.

It is written to be safe to run twice. It is run by hand on every instance's database first; the
server's own run at start-up then only records version 8.

## Settings

All documented in `.env.example`, all unset by default.

| Setting | Meaning |
|---|---|
| `AWS_MARKETPLACE_ENABLED` | `true` turns on the route, the run check, the timer and the status. |
| `AWS_MARKETPLACE_PRODUCT_CODE` | Our listing's product code. A token for any other product is refused. |
| `AWS_MARKETPLACE_REGION` | Where the AWS calls are made. Default `us-east-1`. |
| `AWS_MARKETPLACE_LISTING_URL` | Our listing's public page, for "buy more" links. Never hard-coded. |
| `AWS_MARKETPLACE_EVENTS_QUEUE_URL` | This instance's SQS queue. Unset: no events are read. |

AWS credentials come from the standard AWS environment variables on the instance.

## Key Decisions & Trade-offs

- **Entitlements as JSON, not named columns.** The units are not decided. JSON means a change to
  the listing needs no schema change. The cost is that the database cannot check the unit names.
- **Link on sign-in, not by a button.** DAST has an explicit link action because an organization has
  several members and only the owner may link. Here one account is one organization, so the link
  can happen as the buyer signs in, with no extra screen.
- **The cookie is signed with the session secret.** No new secret to manage. A prefix keeps the two
  uses apart.
- **The migration file lives in `lib/migrations`.** Keeping it elsewhere would make this the one
  table the server does not know about. Running it by hand first keeps the rule that schema changes
  go through the SQL editor.
- **Only runs are gated.** Planning and dataset work stay open after a subscription ends.
- **To be decided with pricing: when a run is billable.** "Failed work is never billed" needs a
  rule this app does not have yet. A run that crashed part-way with some results is `done`; a run
  cut off by a restart stays `running` for ever. The likely rule is: bill only a run that reached
  `done` with no error note, and record the unit at that moment.

## Risks

- **A failed migration turns sign-in off.** The server falls back to local mode with no sign-in if
  start-up migration throws. Mitigation: the SQL is safe to re-run and is run by hand before the
  deploy, so start-up has nothing to do.
- **Two instances' databases drift.** Mitigation: each task that needs the SQL names every instance.
- **The hosted instance may not use email sign-up.** Parts 3 and 4 assume it. If it uses Clerk, the
  link step moves to where Clerk sessions are accepted.
- **The cookie is lost when the email link opens in another browser.** The buyer then has an
  account with no subscription. Opening the product again from AWS Marketplace sends them through
  the register route while signed in, and the link happens in `/api/auth/me`.
- **Code written against documentation.** Field names and event shapes are confirmed only against a
  real listing. Everything stays behind the switch until then.
- **Usage is lost on restart.** A run in progress when the server restarts is never recorded as
  finished. Under the likely rule above it is simply not billed, which is the safe direction.
- **One timer per process.** Two processes of the same instance would both report usage. AWS treats
  the second as a duplicate, so nothing is billed twice, but both would read the same queue.
- **An existing direct customer links an AWS subscription.** They become an AWS customer and the
  run check applies to them from then on. This is the same as DAST and is intended.

## Verification Strategy

- `npm run typecheck`, `npm run lint` and `npm test` after every task.
- One vitest file per module in `tests/aws-*.test.ts`, with stand-ins for AWS (passed in) and for
  the database (`vi.mock("../lib/db.js")`).
- The SQL is run twice against the local Postgres from `docker-compose.yml` to prove a second run
  changes nothing.
- By hand against the local server and local Postgres:
  - With the switch off, the register route answers 404 and a run starts as before.
  - With the switch on and no rows, a run starts as before.
  - Post a token to the register route with a stand-in for `ResolveCustomer`: a pending row
    appears, the cookie is set, and the browser lands on the sign-up screen.
  - Sign up: the row becomes `active` and carries the tenant and the email.
  - Set the row to `ended`: `POST /api/run` answers 402 and no run row is created. Past reports
    still open.
- Part 10 is verified against the real listing, by Sai.

## Build order

One small step at a time, each reviewed before the next.

1. Part 1: the SQL (written).
2. Part 2: the run check and its test, then the call in `POST /api/run`.
3. Part 4: the cookie, the register function, the route.
4. Part 3: linking, the status route, the Settings block, the sign-in line.
5. Part 5: entitlements.
6. Part 7: events and the timer.
7. Settings and the setup guide.
8. Part 6: usage and metering, when pricing is answered.
9. Part 8: the AI key test. Part 9 only if needed.
10. Part 10: the real AWS test.
