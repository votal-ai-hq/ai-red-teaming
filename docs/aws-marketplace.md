---
title: AWS Marketplace
parent: Deploy & Operate
nav_order: 7
---

# AWS Marketplace setup

For operators of a hosted instance that is sold through an AWS Marketplace SaaS listing. An
instance without these settings behaves exactly as before, and so does every organization that did
not come from AWS.

## What it does

1. A buyer subscribes on AWS and is sent to this instance with a token.
2. The instance asks AWS who the buyer is, stores the subscription, and shows the sign-up screen.
3. When the buyer signs up or signs in, the subscription is attached to their organization.
4. Once a minute the instance reads subscription events, re-reads what each buyer bought (daily),
   and reports usage for finished hours.
5. An organization whose AWS subscriptions have all ended can still sign in and read past results,
   but cannot start a new scan.

## Before you start

- Email sign-up is on: `AUTH_MODE=simple`, `SIGNUP_ENABLED=true`, `APP_BASE_URL`, and Postgres
  (see [Self-Service Sign-Up](self-signup.md)).
- The listing exists in the AWS seller portal as a SaaS product, and you know its product code.

## 1. Database

Migration `lib/migrations/008-aws-marketplace.sql` adds two tables, `aws_subscriptions` and
`aws_usage_records`. The server applies it at start-up like every other migration. It is safe to
run by hand first, and safe to run twice.

## 2. On the listing

Set the fulfillment URL to:

```
https://<your-host>/api/aws-marketplace/register
```

AWS sends the buyer there with a form POST. The route answers 404 while the switch is off.

## 3. Subscription events

AWS publishes subscription events to EventBridge in the seller account, on the default bus in
`us-east-1`.

1. Create a standard SQS queue in the seller account.
2. Create an EventBridge rule on the default bus in `us-east-1` with this pattern and the queue as
   its target. Leave the target input unchanged, so the queue receives the whole event.

   ```json
   { "source": ["aws.agreement-marketplace"] }
   ```

3. Let the rule write to the queue. The console offers to add this to the queue's access policy
   when you pick the target: `sqs:SendMessage` for `events.amazonaws.com`, limited to the rule's
   ARN.

The instance acts on two events and removes the rest from the queue: "License Deprovisioned" ends
the subscription, and "License Updated" re-reads what the buyer bought. Events for another product
of the same seller account are ignored, so one queue per instance is enough, but two instances
must not share a queue.

## 4. AWS credentials for the instance

The instance uses the standard AWS credential chain (an instance role, or `AWS_ACCESS_KEY_ID` and
`AWS_SECRET_ACCESS_KEY`). The credentials must belong to the seller account. Nothing else in this
application reads AWS credentials. They need only:

| Permission | Used for |
|---|---|
| `aws-marketplace:ResolveCustomer` | identifying the buyer who arrives |
| `aws-marketplace:GetEntitlements` | reading what the buyer bought |
| `aws-marketplace:BatchMeterUsage` | reporting usage |
| `sqs:ReceiveMessage`, `sqs:DeleteMessage` on the queue | reading subscription events |

## 5. Settings

| Setting | Value |
|---|---|
| `AWS_MARKETPLACE_ENABLED` | `true` turns everything on. Anything else is off. |
| `AWS_MARKETPLACE_PRODUCT_CODE` | The listing's product code. A token for another product is refused. |
| `AWS_MARKETPLACE_REGION` | Where AWS Marketplace is called. Default `us-east-1`. |
| `AWS_MARKETPLACE_LISTING_URL` | The listing's public page, shown to buyers. No default. |
| `AWS_MARKETPLACE_EVENTS_QUEUE_URL` | The queue from step 3. Without it, events are not read. |

Restart the server. With the switch on and a database, the log shows
`AWS Marketplace: enabled, timer started`.

## 6. Checks before the listing goes public

Do these with a test buyer account on the listing's allowlist and a private offer, while the
listing is still limited. AWS reviews the same three calls.

1. **ResolveCustomer.** Subscribe as the test buyer and follow the link. You land on the sign-up
   screen, and `aws_subscriptions` has one row with status `pending`. After sign-up it is `active`
   and has the organization.
2. **GetEntitlements.** The same row has `entitlements` filled in and `entitlement_checked_at`
   set.
3. **BatchMeterUsage.** Use more than the plan includes, wait until five minutes past the next
   hour, and find the call in CloudTrail in the seller account: event name `BatchMeterUsage`,
   status `Success`. The matching `aws_usage_records` rows have outcome `reported`.

Then cancel the test subscription: within a few minutes the row is `ended`, and starting a scan as
that organization is refused.

## When something is wrong

| What you see | Likely cause |
|---|---|
| The buyer gets "did not accept this sign-up link" | Wrong or missing product code, credentials from another account, or a token older than four hours. The log names the AWS error. |
| The row stays `pending` | The buyer has not finished sign-up, or signed up in a different browser than the one AWS sent. They can follow the link from AWS again. |
| A cancelled subscription stays `active` | No queue configured, the rule is in another region or account, or the queue policy does not let the rule write. |
| Usage rows stay without an outcome | The hour is not over yet, or the credentials lack `BatchMeterUsage`. The log names the AWS error. |
| Usage rows marked `expired` | The server could not reach AWS for more than 24 hours. AWS no longer accepts that usage. |
