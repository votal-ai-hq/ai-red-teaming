# Tasks: AI Red Teaming on AWS Marketplace (SaaS listing)

**Plan:** ./plan.md

Each task is small, independently verifiable, and ordered by dependency. One task is one review.
Mark `[x]` when complete. `[-]` = dropped, with the reason. **(Sai)** = a step only Sai does: an AWS
console step, a command that uses AWS keys, or SQL in a hosted database.

Every code task ends with `npm run typecheck`, `npm run lint` and `npm test`.

Tests follow the repo's convention: vitest files in `tests/`, with AWS passed in as a stand-in and
the database stood in by `vi.mock("../lib/db.js")`. No test touches real AWS or a hosted database.

## Tasks

### Part 1. Tables

- [x] T1. Add `aws_subscriptions` and `aws_usage_records`. — _files:_
  `lib/migrations/008-aws-marketplace.sql` — _verify:_ against a local Postgres, the file runs
  clean twice and the second run changes nothing; a second row with the same `license_arn` is
  refused; an `aws_account_id` that is not 12 digits is refused. Passed on 29 Dec 2026 against a
  throwaway local Postgres 16 with migrations 001 to 007 applied first (Docker was not running, so
  not the one from `docker-compose.yml`). A bad `status` and a repeated `source_ref` were refused too.
- [ ] T2. **(Sai)** Run the file in the SQL editor of every instance's database, before any code
  from part 2 on is deployed there. — _files:_ none — _verify:_ both tables exist on each instance.

### Part 2. The run check

- [x] T3. Add `decideRunAccess` (rows in, answer out, no database) and `getRunAccess(tenantId)`,
  with the fixed refusal message and the code `AWS_SUBSCRIPTION_INACTIVE`. Add
  `isAwsMarketplaceEnabled()` here, used by every later part. — _files:_
  `lib/aws-marketplace/run-access.ts`, `tests/aws-run-access.test.ts` — _verify:_ the test covers
  no rows (allowed, direct), one active (allowed, AWS), all ended (refused), active and ended
  together (allowed). Passed on 29 Dec 2026 (9 tests), with the switch off, no database, and a
  database error (throws, so the run is not started) covered as well.
- [x] T4. Call the check in `POST /api/run`, after `rejectServerAccessForSelfSignup` and before
  `enqueueJob`. Answer 402 with the code. Skip it, without reading the table, when the switch is
  off. — _files:_ `dashboard/server.ts` — _verify:_ on the local server: switch off, a run starts;
  switch on with no rows, a run starts; with an `ended` row, 402 and no row in `runs`; with an
  `active` row, a run starts. Passed on 29 Dec 2026 on the local server against the local Postgres,
  signed in as the env user: 202, 202, 402 with the code and the run count unchanged, 202. The
  same start-up also showed the SQL run by hand first is then only recorded as version 8.
- [x] T5. Confirm `enqueueJob` still has one caller, so no run can start another way. — _files:_
  none — _verify:_ a search for `enqueueJob(` finds only `POST /api/run`. Checked on 29 Dec 2026:
  the definition and that one call.
- [x] T6. Show the refusal on the New Scan page as a plain message with a link to the listing, not
  as a generic error. — _files:_ `dashboard/ui/src/pages/NewScanPage/index.tsx`,
  `dashboard/ui/src/api/runs.ts` — _verify:_ seen in the browser with an `ended` row. Passed on 29 Dec 2026 in the local browser: with the
  test buyer's subscription ended, submitting the scan form showed the server's sentence and an
  "Open the listing on AWS Marketplace" link. The link's address comes from the status route, so it
  appears only when `AWS_MARKETPLACE_LISTING_URL` is set.

### Part 4. Sign-up from AWS (written now, proven in part 10)

- [x] T7. Add the AWS SDK packages for metering, entitlements and SQS, pinned to one version. —
  _files:_ `package.json`, `package-lock.json` — _verify:_ `npm run typecheck`; a search confirms no
  other file imports an AWS SDK. Done on 29 Dec 2026 at 3.1161.0, the version DAST runs.
- [x] T8. Add the pending cookie: sign and verify a subscription id with
  `SIMPLE_AUTH_SESSION_SECRET` and the prefix `aws-pending:`, good for 7 days. Three existing
  helpers in `lib/auth-simple.ts` are now exported so the secret, the Secure flag and cookie
  parsing are reused, not copied. — _files:_ `lib/aws-marketplace/pending-cookie.ts`,
  `lib/auth-simple.ts`, `tests/aws-register.test.ts` — _verify:_ a signed value verifies; a
  changed id, a changed signature and an expired value all return null. Passed on 29 Dec 2026,
  with another secret and a value signed without the prefix refused as well.
- [x] T9. Add `registerPendingSubscription(token, resolve)`: resolve the token, refuse another
  product code, insert one row with `ON CONFLICT DO NOTHING`, return the row. The real
  `ResolveCustomer` call is the default for `resolve`. Only the AWS error's name is logged. —
  _files:_ `lib/aws-marketplace/register.ts`, `tests/aws-register.test.ts` — _verify:_ with a
  stand-in resolver: a good token makes one row; the same token again keeps the row and its status;
  a wrong product code makes no row; a resolver that throws gives the fixed "start again" message.
  Passed on 29 Dec 2026 (13 tests with T8), including that the token never reaches the log.
- [x] T10. Add `POST /api/aws-marketplace/register`: 404 when the switch is off, rate-limited,
  form body read with `URLSearchParams`, cookie set, 303 to `/?aws=1`. Add the path to the
  no-sign-in list. — _files:_ `dashboard/server.ts`, `lib/middleware.ts` — _verify:_ on the local
  server with a stand-in resolver: switch off gives 404; a missing token gives 400; a good token
  gives 303 with the cookie and a pending row. Passed on 29 Dec 2026. The stand-in was a local
  server answering as AWS, with the SDK pointed at it by `AWS_ENDPOINT_URL` and dummy credentials,
  so the real `ResolveCustomer` call path ran. Also seen: a bad token and another product's token
  give 400 and no row; the same token twice leaves one row; the log holds only the error's name.
- [x] T11. Open the sign-in screen on "Create an account" when the address carries `aws=1`, with
  one line saying the AWS subscription will be attached to the account. — _files:_
  `dashboard/ui/src/components/auth/AuthGate.tsx`, `dashboard/ui/src/components/auth/LoginForm.tsx`
  — _verify:_ seen in the browser; without `aws=1` the screen is unchanged. Passed on 29 Dec 2026 in the local browser: `/?aws=1` opened on
  "Create your account" with the AWS line; switching to sign-in kept the line.

### Part 3. Linking a subscription to an organization

- [x] T12. Add `linkPendingSubscription(tenantId, email, cookieValue)`: the id comes only from the
  cookie; the update repeats `tenant_id IS NULL AND status = 'pending'`; a row linked to another
  tenant is refused; the same tenant linking again is fine. — _files:_
  `lib/aws-marketplace/link.ts`, `tests/aws-link.test.ts` — _verify:_ the test covers a good link,
  no cookie, a tampered cookie, a row already linked to this tenant, a row linked to another, and
  an `ended` row. Passed on 29 Dec 2026 (14 tests with T14). A database error keeps the cookie, so
  the next page load tries again, and never fails the sign-in.
- [x] T13. Call it after `set-password`, after `login`, and in `GET /api/auth/me`, and clear the
  cookie once linked. Do nothing when the switch is off. — _files:_ `dashboard/server.ts` —
  _verify:_ on the local server: register then sign up, and the row is `active` with the tenant and
  email; register then log in to an existing account, the same; register while already signed in,
  and loading the page links it. Passed on 29 Dec 2026 on the local server, all three, each
  clearing the cookie. Only accounts made by email sign-up are linked: the operator's env user
  kept its cookie and its shared organization was not linked. A second organization presenting a
  subscription that belongs to another was refused and stayed a direct customer. After the rows
  were set to `ended`, the buyer's run got 402, past runs still listed, and a direct customer's
  run started.
- [x] T14. Add `GET /api/aws-marketplace/status`: the organization's state, what it bought and its
  term end, or `null` for a direct customer or with the switch off. — _files:_
  `dashboard/server.ts`, `lib/aws-marketplace/link.ts`, `lib/rbac.ts` — _verify:_ a direct customer
  gets `null`;
  an AWS customer gets `active` or `ended`; another tenant's rows are never returned. Passed on
  29 Dec 2026 on the local server; no session gets 401. A rule in `lib/rbac.ts` lets every
  signed-in role read it, since routes without a rule are denied.
- [x] T15. Show one status block on the Settings page, only when the status is not `null`. —
  _files:_ `dashboard/ui/src/pages/SettingsPage/index.tsx`, `dashboard/ui/src/api/settings.ts` —
  _verify:_ a direct customer's Settings page is unchanged; an AWS customer sees the block. Passed on 29 Dec 2026 in the local browser as the test buyer: "Active"
  with the units and the term end, then "Ended" with "Subscribe again" after the row was ended.
  The block sits above the provider keys. For a direct customer only the route was checked
  (it returns null, and the block renders only when it is not null), not the page.

### Part 5. Entitlements

- [x] T16. Add `readEntitlements` (AWS list in, `{unit: quantity}` and the latest end date out) and
  `refreshEntitlement(subscriptionId, fetcher)`, which stores them and keeps the old values when
  AWS cannot be reached. The real `GetEntitlements` call, filtered by LicenseArn and paged, is the
  default fetcher. — _files:_ `lib/aws-marketplace/entitlements.ts`,
  `tests/aws-entitlements.test.ts` — _verify:_ the test covers two units, two pages, a fetcher that
  throws (stored values untouched, returns false), and an empty list. Passed on 29 Dec 2026 (8
  tests with T17). Paging is in the code but was not exercised: the local stand-in answers in one
  page.
- [x] T17. Add `refreshDueEntitlements`: every active subscription not read in the last day, 20 per
  call. Call `refreshEntitlement` once after a link in T12; a failure there does not undo the
  link. — _files:_ `lib/aws-marketplace/entitlements.ts`, `lib/aws-marketplace/link.ts` —
  _verify:_ the test shows a fresh row is skipped, a stale row is read, and a link survives a
  failing fetcher. Passed on 29 Dec 2026. On the local server, linking a new subscription made one
  real `GetEntitlements` call to the stand-in, filtered by that LicenseArn, and the row and the
  status route then showed the two units and the later end date.

### Part 7. Subscription events and the timer

- [x] T18. Add `applyMarketplaceEvent`: "License Deprovisioned" ends the subscription, "License
  Updated" re-reads entitlements, another source, type or product code is ignored, and the same
  event twice changes nothing the second time. Both forms of the ARN (with and without the leading
  `arn:`) are matched. — _files:_ `lib/aws-marketplace/events.ts`, `tests/aws-events.test.ts` —
  _verify:_ the test covers each outcome: ended, already ended, refreshed, unknown subscription,
  ignored. Passed on 29 Dec 2026 (14 tests with T19 and
  T20). An event that names a buyer account other than the one on record is treated as unknown.
- [x] T19. Add `drainSubscriptionEvents(queue)`: read up to 50 messages, delete a message only
  after its event is applied, delete a message that is not JSON, do nothing when no queue is set.
  The real SQS queue is the default. — _files:_ `lib/aws-marketplace/events.ts`,
  `tests/aws-events.test.ts` — _verify:_ with a stand-in queue: an applied event is removed; an
  event whose handling throws stays in the queue. Passed on 29 Dec 2026. When every message of a
  batch fails, the tick stops asking instead of receiving the same messages again.
- [x] T20. Start one timer next to `server.listen`, only with the switch on and a database: every
  60 seconds, drain events, refresh due entitlements, report due usage. Each step is caught on its
  own, and a tick still running is not started again. — _files:_ `dashboard/server.ts` —
  _verify:_ on the local server: switch off, no timer runs; switch on with no queue set, a tick
  logs nothing and throws nothing. Passed on 29 Dec 2026. The timer lives in `lib/aws-marketplace/tick.ts`
  so it can be tested; the server only starts it. On the local server one tick, through the real
  SDK against the stand-in: a "License Updated" event re-read the entitlements, a "License
  Deprovisioned" event written without the leading `arn:` ended its subscription, an event for
  another product code changed nothing, a message that was not JSON was removed, and the queue
  was empty afterwards. Switch off is covered by the test, not re-run on the server.

### Settings and guide

- [x] T21. Document every `AWS_MARKETPLACE_*` setting in `.env.example`, all commented out. —
  _files:_ `.env.example` — _verify:_ each setting read in code appears there, and no listing
  address is hard-coded anywhere. Done on 29 Dec 2026: the five settings the code reads are
  all there, checked with grep.
- [x] T22. Write the setup guide: the settings, the SQL, the EventBridge rule, the SQS queue, the
  permissions the instance's AWS credentials need, and the three AWS checks. — _files:_
  `docs/aws-marketplace.md` — _verify:_ Sai can follow it for part 10 without asking. Written on 29 Dec 2026 from the code and
  the DAST notes. The AWS console steps in it have not been done for this product yet. The page
  has the docs site's header, so it will show on the public docs site under Deploy & Operate.

### Part 6. Usage and metering (the first two can be built now, the rest wait on pricing)

- [x] T23. Add `recordUsage`: one row per unit, and a second call with the same `source_ref` adds
  nothing and returns false. — _files:_ `lib/aws-marketplace/usage.ts`, `tests/aws-usage.test.ts`
  — _verify:_ the test covers a first call, a repeat, and a database error that is not a duplicate. Passed on 29 Dec 2026
  (13 tests with T24). Nothing calls it yet: that is T26, which waits on pricing.
- [x] T24. Add `reportDueUsage(send, now)`: one sum per subscription, unit and finished clock hour,
  five minutes after the hour; LicenseArn on each record and no ProductCode; `Success` and
  `DuplicateRecord` settle; `CustomerNotSubscribed` ends the subscription; usage older than 24
  hours is marked `expired`; an ended subscription's unfinished hour is sent at once. The real
  `BatchMeterUsage` call, 25 records at a time, is the default sender. — _files:_
  `lib/aws-marketplace/usage.ts`, `tests/aws-usage.test.ts` — _verify:_ the test covers an
  unfinished hour (not sent), a finished hour (one sum), a retry answered `DuplicateRecord`
  (settled once), `CustomerNotSubscribed`, an expired record, and a sender that throws (nothing
  settled). Passed on 29 Dec 2026. On the local server, through the real SDK against the stand-in: two
  rows in the last finished hour went as one `BatchMeterUsage` record of quantity 3 with the
  LicenseArn and no ProductCode and were marked `reported`; a row in the current hour was not
  sent. Not yet done against real AWS (T34).
- [ ] T25. **Blocked on pricing.** Decide and write down in the plan: the unit names, what a plan
  includes, and the rule for when a run is billable. — _files:_ `docs/specs/aws-marketplace/plan.md`
  — _verify:_ Sai and Aayush agree with the written rule.
- [ ] T26. **Blocked on T25.** Count a run against the plan when it becomes billable, and record a
  usage row for each unit past what the plan includes. — _files:_ `dashboard/server.ts`,
  `lib/aws-marketplace/usage.ts` — _verify:_ a run inside the plan records nothing; a run past it
  records one row; a failed or cancelled run records nothing; the same run finishing twice records
  one row.
- [ ] T27. **Blocked on T25.** Refuse a run the plan does not cover, where the listing has no
  pay-as-you-go unit for it, with a message that links to the listing. Show what was bought and
  used in the Settings block. — _files:_ `lib/aws-marketplace/run-access.ts`,
  `dashboard/ui/src/pages/SettingsPage/index.tsx` — _verify:_ seen in the browser at the limit and
  one below it.
- [ ] T28. **Blocked on T25.** Add a temporary lower included amount for test buyer 110106167239,
  so the metering test takes a few runs. Marked in the code for removal. — _files:_
  `lib/aws-marketplace/usage.ts` — _verify:_ the test buyer goes past the plan after the lowered
  amount; every other account is unchanged.

### Part 8. AI keys

- [ ] T29. Confirm that with `PLATFORM_LLM_KEYS=trusted` an AWS buyer with no saved key cannot run
  on the server's keys, and can after saving their own. No code is expected. If the answer to open
  question 5 is "Votal's keys", drop this task. — _files:_ none — _verify:_ on the local server,
  as an account made through the register route. Half checked on 29 Dec 2026: with
  `PLATFORM_LLM_KEYS=trusted` the key status route says the server's keys are not allowed for the
  test buyer and are allowed for the operator. Left open: a run with the buyer's own saved key
  needs a real provider key, and the decision itself (open question 5) is not made.

### Part 9. Regions

- [ ] T30. Only if there are two instances: copy DAST's region page and signed hand-over. —
  _files:_ `lib/aws-marketplace/region-choice.ts`, `dashboard/server.ts` — _verify:_ a hand-over
  with a bad signature is refused, and a subscription already set up on one instance cannot be
  released to the other.

### Part 10. Proving it against AWS

- [ ] T31. **(Aayush)** Create the listing in Limited state with the agreed units, put account
  110106167239 on the allowlist, set the fulfillment address to
  `https://<instance>/api/aws-marketplace/register`, and make a $0 private offer to the test
  buyer. — _files:_ none — _verify:_ Sai can see the offer from the test buyer account.
- [ ] T32. **(Sai)** On the instance: AWS credentials, the product code, the switch, the
  EventBridge rule and the SQS queue, following the guide from T22. — _files:_ none — _verify:_
  the server starts and a timer tick logs no error.
- [ ] T33. **(Sai)** Accept the offer as the test buyer and sign up. — _files:_ none — _verify:_
  the row is `active` with entitlements filled; CloudTrail shows `ResolveCustomer` and
  `GetEntitlements` for the product.
- [ ] T34. **(Sai)** Run past the lowered included amount and wait for the hour to end. —
  _files:_ none — _verify:_ the usage rows are `reported`; CloudTrail shows `BatchMeterUsage` with
  status Success.
- [ ] T35. **(Sai)** Cancel the test subscription. — _files:_ none — _verify:_ the row becomes
  `ended` from the event, and a new run answers 402.
- [ ] T36. Remove the temporary lower amount from T28. — _files:_ `lib/aws-marketplace/usage.ts`
  — _verify:_ a search for the test buyer's account id in the code finds nothing.
- [ ] T37. **(Aayush)** Submit the listing for review. — _files:_ none — _verify:_ AWS accepts it.

## Done When

- A buyer can subscribe on AWS Marketplace, create an account, and start a run without help.
- A buyer whose subscription ended cannot start a run and can still read past reports.
- AWS shows `ResolveCustomer`, `GetEntitlements` and `BatchMeterUsage` as successful for the
  product.
- With `AWS_MARKETPLACE_ENABLED` unset, the app behaves exactly as it does on `main`.
- The temporary test amount is gone.
