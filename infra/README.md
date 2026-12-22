# Infrastructure

Terraform for "Do You Even Know Me?": the web app (S3 behind CloudFront at `knowme.xalians.com`) and the realtime backend (API Gateway WebSocket, one Lambda, one DynamoDB table). Everything is in us-east-1 and tagged `Project = DoYouEvenKnowMe`. State lives in the same S3 bucket as Xalians, under the key `do-you-even-know-me/terraform.tfstate`.

| File | What it makes |
|---|---|
| `site.tf` | The private site bucket, the CloudFront distribution, and the Route 53 record. It looks up the existing `xalians.com` certificate and hosted zone. |
| `api.tf` | The WebSocket API (`$connect`, `$disconnect`, and `$default`, all to one Lambda), the Lambda, its role, and its log group. |
| `database.tf` | The DynamoDB table for games and connections. |
| `budget.tf` | A spending alert: AWS emails you when this project's cost for the month passes $5. |

## You need

- Terraform 1.10 or newer, Node.js 22 or newer, and the AWS CLI, signed in to the account that owns `xalians.com`.
- `npm install` run once at the repo root.

## Deploy the backend

The first time, copy `infra/terraform.tfvars.example` to `infra/terraform.tfvars` and put in the address the spending alert should email. Git ignores that file, so the address stays out of the repo.

Run these from the repo root. Terraform zips `packages/server/dist/lambda`, so the bundle has to be built first, every time the server or the engine changes.

```sh
npm run build -w @dykm/server
cd infra
terraform init
terraform plan
terraform apply
```

The first apply takes a few minutes, mostly waiting for CloudFront. It prints four outputs: `site_url`, `websocket_url`, `bucket_name`, and `cloudfront_distribution_id`.

## Deploy the web app

After the first apply, and again whenever the web app changes:

```sh
bash infra/deploy-web.sh
```

The script works from any folder. It reads the Terraform outputs, then does these steps, which you can also run by hand from the repo root:

```sh
VITE_WS_URL="$(terraform -chdir=infra output -raw websocket_url)" npm run build -w @dykm/web
aws s3 sync apps/web/dist "s3://$(terraform -chdir=infra output -raw bucket_name)" --delete
aws cloudfront create-invalidation --distribution-id "$(terraform -chdir=infra output -raw cloudfront_distribution_id)" --paths "/*"
```

The script also sets cache headers, which the plain `sync` above doesn't: files under `assets/` have a hash in their name and are cached for a year, and everything else (`index.html` included) is checked with the server on every load. In Git Bash, put `MSYS_NO_PATHCONV=1` in front of the invalidation command, or `/*` gets rewritten into a Windows path.

## What it can cost

Nothing here bills by the hour, so an idle month costs about nothing and a game costs a fraction of a cent. Two things keep a bad month small:

- **The cap.** The API passes about 30 messages a second across every game (`messages_per_second`). That counts the updates it sends to phones as well as the taps phones send it, so one tap at a table of 8 phones is 9 messages. API Gateway treats the number as a target and not a hard line: a short burst gets through, and a steady flood is held to it. Measured on the live API on 2026-12-22 with the cap at 10, 40 messages a second for 20 seconds got 212 of 800 through. It was raised to 30 because a busy moment at a table of 8 or more phones went past 10. A tap the cap refuses shows "That one didn't go through. Try it again." on the phone, and the server tries twice more to send an update the cap refused.
- **The alert.** `budget.tf` emails `budget_alert_email` when the month's cost for everything tagged `Project = DoYouEvenKnowMe` passes $5 (`monthly_budget_usd`). AWS counts cost a few times a day, so the email can trail the spending by up to a day.

The alert finds this project's costs by the `Project` tag, which only works once that tag key is switched on for billing. `budget.tf` switches it on. The switch is for the whole account, and Xalians uses the same key, so removing that resource switches it off for both.

## Good to know

- `terraform init -backend=false` followed by `terraform validate` checks the configuration without touching AWS or the state bucket.
- The Lambda's logs are in `/aws/lambda/dykm-realtime`, kept for 14 days, with one line per connect, disconnect, and command.
- Games delete themselves 30 days after their last change, and connection records after 1 day (the table's `ttl` attribute).
- A game is stored as gzipped JSON in the `gameJsonGz` attribute, so it isn't readable in the DynamoDB console. `packages/server/src/dynamo-store.ts` has the layout and the reason.
- `.terraform.lock.hcl` was made on Windows. To run Terraform on another kind of machine, add its hashes first: `terraform providers lock -platform=darwin_arm64 -platform=linux_amd64 -platform=windows_amd64`.
