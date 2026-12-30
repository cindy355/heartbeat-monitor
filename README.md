# AI Agent Heartbeat Monitor

Heartbeat Monitor helps non-engineers supervise AI agents that can go quiet without reporting an error. Healthchecks.io centers on scheduled-job check-ins. Heartbeat Monitor gives human approval and other human dependencies their own status, then uses heartbeat deadlines to detect silent stalls. Fixed Traditional Chinese and English notifications say what happened, what the agent last reported, and what to check next. [Healthchecks.io documentation](https://healthchecks.io/docs/)

[Open Heartbeat Monitor](https://heartbeat-monitor.amplify.app/) · [Try the live demo](https://heartbeat-monitor.amplify.app/demo)

## Try the 45-second demo

Open `/demo` and select **Simulate a missed check-in and recovery** (**模擬失聯與恢復**). This time-compressed simulation plays for about 45 seconds. The order summary agent waits for approval at 0:00, stops checking in at 0:08, times out at 0:20, and recovers at 0:40. Playback time and simulated UTC time are shown separately. Each alert opens in the selected language with the translation available beneath it. Select **Skip to the end** (**快轉至完成**) to see the complete timeline immediately. The demo exercises the same state and notification code as the scheduled alarm path and needs no account or external service. The optional `/demo/patrol` routes are for local rule-based tool demonstrations.

## Run locally

Prerequisites are Node.js, npm, the AWS CLI with Amplify Gen 3, and Docker. With dependencies available locally, run the following.

```sh
npm ci
aws amplifygen3 local run
```

Open the frontend URL printed by the CLI. Create an account with a fictional address and, if asked, verify it in local Mailpit. Create a monitor and send its first heartbeat using the command from its card. Keep the heartbeat URL private.

1. Configure the agent to send a GET heartbeat every 60 minutes by default. A new monitor allows an additional five-minute grace period. Existing monitors keep their configured intervals. Monitor settings accept shorter intervals for controlled local testing.

   Give agents different check-in offsets within the interval. For ten hourly agents, use minutes 0, 6, 12, and so on. With at least one minute of grace, the dashboard's curl command retries transient HTTP errors and timeouts for less than 60 seconds. Start it at the expected check-in time so that the retry budget fits. With zero grace, the command makes one attempt.
2. To report a human dependency, send a JSON POST to the same heartbeat URL with `{"status":"waiting_approval"}` or `{"status":"waiting_action"}`. Continue checking in while waiting. The first waiting report starts a 24-hour deadline. When work resumes, POST `{"status":"running"}`. A plain heartbeat preserves the current waiting report and its deadline.
3. Select **建立公開連結** to share a monitor’s name, status, and last check-in with anyone holding the link. **撤回公開連結** disables it. Turning sharing on again generates a fresh link. The example at `/status` is accessible without sign-in.

### Dashboard inbox

Sign in to see the latest 50 bilingual alerts for your monitors. The inbox records human-wait, timeout, and recovery events. Monitor alerts appear in the dashboard. **The hosted app does not automatically send alert emails.**

Opening or refreshing the dashboard checks your monitors. While the dashboard is open, it makes one check at the next known deadline, with no periodic polling. A check-in also checks that monitor's previous deadline. If nobody opened the dashboard during an outage, the next check-in records both the missed timeout and the recovery. Timeout alerts appear automatically when the deadline check finds an outage. After the agent checks in again, select **更新狀態** (Refresh status) to load the recovery alert.

### Local mail and QA

Run `npm run alerts:local` to process the local Amplify Postgres outbox and send bilingual mail to Mailpit. The scanner defaults to one check per hour. For development, run `npm run alerts:local -- --once` to scan immediately. Concurrent scans and repeated heartbeats produce one timeout and one recovery event per incident. The outbox preserves unsent events for retry after the lease expires.

For the full suite, keep the Amplify stack running and start DynamoDB Local on loopback. If this container already exists, start that container. A fresh local installation can use the command below.

```sh
docker run -d --name heartbeat-dynamodb-local -p 127.0.0.1:8317:8000 amazon/dynamodb-local -jar DynamoDBLocal.jar -sharedDb -inMemory
npm run qa
```

The suite builds Next.js and checks Amplify sign-in boundaries, owner-only inbox access, concurrent and missed incidents, the deadline timer, Mailpit delivery, public sharing, local alarm scheduling and the demo. It accepts loopback services. Set `AWS_CLI_PATH` if the CLI executable is outside PATH.

## SES delivery verification

On 2026-12-27 at 11:05:50 UTC, a one-time verification run sent one Traditional Chinese and English timeout alert from the production backend outbox through Amazon SES in sandbox mode. CloudWatch recorded `Send=1` and `Delivery=1`, confirming handoff to the recipient's mail server. This was a one-time test on the US$0 plan.

[Redacted SES send evidence](docs/evidence/submission-ses-send-redacted.jpg)

## Amplify Basic and release

The [deployment checklist](docs/DEPLOYMENT_CHECKLIST.md) covers the 100 BCU-hour backend allowance and CloudWatch settings. In a 31-day month, one hourly check-in gives 744 activity windows, or roughly 31–62 BCU-hours at five active minutes per window and 0.5–1 BCU. An always-open dashboard can add roughly one check per hour per unsynchronized deadline. For one hourly monitor, if every dashboard check creates a separate activity window, the combined estimate is 62–124 BCU-hours. At 1 BCU, one hourly monitor plus 12 isolated extra activity windows per day comes to about 93 BCU-hours in 31 days. Include all branches, sign-ins and extra check-ins in that shared allowance. AWS pauses the Basic backend when it exhausts the quota. [Amplify backend capacity](https://docs.aws.amazon.com/amplify/latest/userguide/backend-capacity.html) Follow the [judging-period availability checklist](docs/JUDGING_KEEPALIVE.md) to verify the live backend each week. [Amplify pricing and spend limits](https://docs.aws.amazon.com/amplify/latest/userguide/pricing.html)

[AWS Agent Toolkit skill evidence](docs/amplify-skill-proof/README.md) · [Demo script](docs/DEMO_SCRIPT.md) · [MIT License](LICENSE)
