# Infrastructure

Terraform for "Do You Even Know Me?": the web app (S3 behind CloudFront at `knowme.xalians.com`) and the realtime backend (API Gateway WebSocket, one Lambda, one DynamoDB table). Everything is in us-east-1 and tagged `Project = DoYouEvenKnowMe`. State lives in the same S3 bucket as Xalians, under the key `do-you-even-know-me/terraform.tfstate`.

| File | What it makes |
|---|---|
| `site.tf` | The private site bucket, the CloudFront distribution with the security headers it adds, and the Route 53 record. It looks up the existing `xalians.com` certificate and hosted zone. |
| `api.tf` | The WebSocket API (`$connect`, `$disconnect`, and `$default`, all to one Lambda) with its rate limits, the Lambda, its role, and its log group. |
| `database.tf` | The DynamoDB table for games and connections, and the most it will do in a second. |
| `budget.tf` | A spending alert: AWS emails you when this project's cost for the month passes $5. |
| `alarms.tf` | Error alerts: AWS emails you when the Lambda fails, logs an error, or has calls turned away, and when the API refuses far more requests than a game makes. A player's "Something broke?" report comes through the same topic. |

## You need

- Terraform 1.10 or newer, Node.js 22 or newer, and the AWS CLI, signed in to the account that owns `xalians.com`.
- `npm install` run once at the repo root.

## Deploy the backend

The first time, copy `infra/terraform.tfvars.example` to `infra/terraform.tfvars` and put in the address the spending alert should email, and the site's password (see "The password" below). Terraform stops without either. Git ignores that file, so neither is in the repo.

Run these from the repo root. Terraform zips `packages/server/dist/lambda`, so the bundle has to be built first, every time the server or the engine changes.

```sh
npm run build -w @dykm/server
cd infra
terraform init
terraform plan
terraform apply
```

The first apply takes a few minutes, mostly waiting for CloudFront. It prints five outputs: `site_url`, `websocket_url`, `bucket_name`, `cloudfront_distribution_id`, and `password_required`.

## Deploy the web app

After the first apply, and again whenever the web app changes:

```sh
bash infra/deploy-web.sh
```

The script works from any folder. It reads the Terraform outputs, then does these steps, which you can also run by hand from the repo root:

```sh
VITE_WS_URL="$(terraform -chdir=infra output -raw websocket_url)" VITE_PASSWORD_REQUIRED="$(terraform -chdir=infra output -raw password_required)" VITE_SITE_URL="$(terraform -chdir=infra output -raw site_url)" npm run build -w @dykm/web
aws s3 sync apps/web/dist "s3://$(terraform -chdir=infra output -raw bucket_name)" --delete
aws cloudfront create-invalidation --distribution-id "$(terraform -chdir=infra output -raw cloudfront_distribution_id)" --paths "/*"
```

The script also sets cache headers, which the plain `sync` above doesn't: files under `assets/` have a hash in their name and are cached for a year, and everything else (`index.html` included) is checked with the server on every load. In Git Bash, put `MSYS_NO_PATHCONV=1` in front of the invalidation command, or `/*` gets rewritten into a Windows path.

## The password

The site has one password that everyone shares. It is there to keep strangers and bots from running up the bill, and it isn't a login: there are still no accounts.

- **Set it** with `site_password = "..."` in `infra/terraform.tfvars`, at least 6 characters, then run `terraform apply`. Capitals and extra spaces don't count when people type it, so pick something easy to say out loud.
- **It has to be set.** The variable has no default, so `terraform plan` and `terraform apply` stop with "No value for required variable" when the line is missing, and with "site_password must be at least 6 characters" when it is empty or too short. That is on purpose. The server lets everyone in when it is given an empty password (that is how it runs on your own machine), so before this a `terraform.tfvars` that had lost the line would have taken the password off the live site without a word.
- **Changing it** needs only the apply. The page is built knowing that it has to ask (`password_required`, which is now always `true`), so `bash infra/deploy-web.sh` is not needed for a new password.
- **What people see.** A phone is asked once, the first time it opens a game, and remembers the answer. The lobby's "Share the link" sends a link with the password in it, after the `#`, so whoever taps an invite goes straight in. Only someone who starts a game or types a code by hand is ever asked.
- **After a change**, every phone is asked again the next time it opens a game, and links shared before the change stop working.
- **How it's checked.** The page sends the password when it opens the WebSocket (`?code=ABCD&key=...`), and the Lambda answers `$connect` with a 403 when it's wrong or missing. That phone never has a connection, so it can't send a message. A refusal writes no log line.
- **How fast it can be tried.** The API accepts about 2 new connections a second across every game, after a first 10 at once (`connects_per_second` and `connect_burst`, on the `$connect` route in `api.tf`). That is 172,800 tries a day at the very most, and the alarm below goes off long before a day of it. Messages on a socket that is already open don't count toward it. The other side of it: the limit is shared, so while somebody is knocking that fast, a phone may need a few tries to connect, and a phone that has never connected and is turned away twice in a row shows the password screen (it can't tell a busy door from a wrong password). Typing the password again, or reloading, gets it in. Eleven or more phones opening the game in the same second would see the same thing, which is why the first 10 are let straight through.
- **Where it's kept.** In `terraform.tfvars` on your machine, in the Terraform state (the private state bucket), and in the Lambda's `SITE_PASSWORD` environment variable. It is not in the repo or in the built page. Anyone who has an invite link has the password, which is the point of the link, so treat it like a door code and not like a bank PIN.

## What it can cost

Nothing here bills by the hour, so an idle month costs about nothing and a game costs a fraction of a cent. These keep a bad month small:

- **The cap.** The API passes about 30 messages a second across every game (`messages_per_second`). That counts the updates it sends to phones as well as the taps phones send it, so one tap at a table of 8 phones is 9 messages. API Gateway treats the number as a target and not a hard line: a short burst gets through, and a steady flood is held to it. Measured on the live API on 2026-12-22 with the cap at 10, 40 messages a second for 20 seconds got 212 of 800 through. It was raised to 30 because a busy moment at a table of 8 or more phones went past 10. A tap the cap refuses shows "That one didn't go through. Try it again." on the phone, and the server tries twice more to send an update the cap refused.
- **The password.** A stranger can't send messages at all: all they can do is knock, and a refused knock costs about a fifth of what a message does. Knocks have a cap of their own, about 2 a second (see "The password").
- **The ceilings.** Three things that had no upper limit now have one. The Lambda never runs more than 20 copies at once (`reserved_concurrent_executions` in `api.tf`). An evening of play has run 2 to 8. The most on record is 65, on 2026-12-22, the day the cap was measured with a flood. If play ever does go past 20, the calls over it are turned away, the "turned away" alarm emails you, and a phone is told its tap didn't go through. The table does at most 400 read units and 200 write units a second (`on_demand_throughput` in `database.tf`); the busiest minute on record averaged 14 and 12. Past either number DynamoDB refuses the request and the phone is told to try again. Reserving 20 for this function also takes 20 out of what the account's other functions share.
- **The limits in the code.** Somebody with the password still can't make one game expensive. A game holds 24 players and 64 open devices, a player can change their name 10 times in a game, only "New game" makes a game (opening a link or sending a join for a code nobody has made does not), and all games together can send 50 "Something broke?" reports a day. `docs/ARCHITECTURE.md` has each of them.
- **The alert.** `budget.tf` emails `budget_alert_email` when the month's cost for everything tagged `Project = DoYouEvenKnowMe` passes $5 (`monthly_budget_usd`). AWS counts cost a few times a day, so the email can trail the spending by up to a day.

The alert finds this project's costs by the `Project` tag, which only works once that tag key is switched on for billing. `budget.tf` switches it on. The switch is for the whole account, and Xalians uses the same key, so removing that resource switches it off for both.

## When the backend breaks

`alarms.tf` emails `budget_alert_email` (the same address as the spending alert) when, in any five minutes:

- a call to the Lambda failed outright (an uncaught error, a timeout, out of memory),
- the code caught a failure and logged it (a log line with the level `ERROR`),
- AWS turned calls away because too many were running at once (more than 20, see "The ceilings" above),
- the WebSocket API refused more than 200 requests.

The last one adds together the API's two counts of refusals (`ClientError` and `IntegrationError`): a connection refused for a wrong or missing password, and anything over a rate limit. Five minutes of play have had 26 at the most. Two things go well past 200: somebody trying passwords at the connect limit (at least 600 in five minutes), and messages arriving faster than the cap lets through (the flood the cap was measured with on 2026-12-22 had over a thousand refused in five minutes). The API's `ClientError`, `ConnectCount` and `MessageCount` metrics in CloudWatch say which it was: many refusals with few messages is knocking, and many of both is a flood or a very busy table. Somebody knocking slower than about 40 times a minute stays under the number and sets nothing off. The number is `api_refused_alarm_threshold` in `alarms.tf`.

You get one email when an alarm starts and none while it stays on. The first `terraform apply` makes AWS send that address a "confirm subscription" email; nothing arrives until the link in it is clicked. To see what went wrong, search the log group `/aws/lambda/dykm-realtime` for `ERROR`.

The account already has more than its ten free alarms, so each of the first three costs about 10 cents a month, and the fourth, which adds two metrics together, about 20.

## When a player says something broke

"Something broke?" in a game's Scores panel sends a short note to the same address, through the same topic as the alarms (`dykm-alerts`). `api.tf` gives the Lambda the topic's ARN as `ALERTS_TOPIC_ARN` and lets its role publish to that one topic and no other. The email's subject is "Do You Even Know Me: problem reported in game ABCD". It has the time (UTC), the game's code, who sent it, where the game was, and what they wrote. It never has the password, a link, or anyone's cards. A game can send five, and all games together fifty in a day (UTC), after which a player is told "No more reports can be sent today. Please try again tomorrow."

To see what the game had been doing, print its move log (time, who, and which kind of move; it only reads):

```sh
node tools/game-log.mjs ABCD --live
```

If a report can't be published the player is told it didn't send, and the Lambda logs one `ERROR` line (without the note), which sets off the "logged an error" alarm above.

## Good to know

- `terraform init -backend=false` followed by `terraform validate` checks the configuration without touching AWS or the state bucket.
- The Lambda's logs are in `/aws/lambda/dykm-realtime`, kept for 14 days, with one line per connect, disconnect, and command. Each line is a JSON object with the text in `message`. Lambda's own START, END, and REPORT lines are switched off (`system_log_level` in `api.tf`), so how long each call took is in the function's CloudWatch metrics and not in the log.
- Games delete themselves 30 days after their last change, and connection records after 1 day (the table's `ttl` attribute). The table also holds one small item for each day a report was sent (`REPORTS#2026-12-25`), which goes after 2 days.
- CloudFront adds four headers to everything the site sends (`aws_cloudfront_response_headers_policy` in `site.tf`): `Strict-Transport-Security` for a year, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: strict-origin-when-cross-origin`. There is no `Content-Security-Policy` yet, because a wrong one stops the page loading and it has not been tried in a browser. The built page takes its script, stylesheet, fonts and pictures from its own address and nowhere else, so a policy would need: `'self'` for those, the hash of the one small script written into `index.html` (it sets the text size before the page draws), the API's `wss://` address in `connect-src`, and very likely `'unsafe-inline'` for styles. Send it as `Content-Security-Policy-Report-Only` first and watch a whole game in the browser's console before making it real.
- A game is stored as gzipped JSON in the `gameJsonGz` attribute, so it isn't readable in the DynamoDB console. `packages/server/src/dynamo-store.ts` has the layout and the reason.
- `.terraform.lock.hcl` was made on Windows. To run Terraform on another kind of machine, add its hashes first: `terraform providers lock -platform=darwin_arm64 -platform=linux_amd64 -platform=windows_amd64`.
