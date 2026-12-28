# AI Agent Heartbeat Monitor

Heartbeat Monitor helps non-engineers supervise AI agents that can go quiet without reporting an error. Healthchecks.io centers on scheduled-job check-ins. Heartbeat Monitor gives human approval and other human dependencies their own status, then uses heartbeat deadlines to detect silent stalls. Fixed Traditional Chinese and English notifications say what happened, what the agent last reported, and what to check next. [Healthchecks.io documentation](https://healthchecks.io/docs/)

[Open Heartbeat Monitor](https://heartbeat-monitor.amplify.app/) · [Try the live demo](https://heartbeat-monitor.amplify.app/demo)

## Try the three-minute demo

Open `/demo` and select **一鍵模擬掛掉與恢復**. One run shows an order-summary agent waiting for approval, going quiet at 0:15, timing out at 1:00, then checking in again and recovering at 3:00. The bilingual messages appear in the demo inbox. Use **快轉至完成** to review the whole timeline immediately. The public demo uses a simulated clock and inbox, and exercises the same state and notification code as the scheduled alarm path. It needs no account or external service. The optional `/demo/patrol` routes are for local rule-based tool demonstrations.

## Run locally

Prerequisites are Node.js, npm, the AWS CLI with Amplify Gen 3, and Docker. With dependencies available locally, run the following.

```sh
npm ci
aws amplifygen3 local run
```

Open the frontend URL printed by the CLI. Create an account with a fictional address and, if asked, verify it in local Mailpit. Create a monitor and send its first heartbeat using the command from its card. Keep the heartbeat URL private.

1. Configure the agent to send a GET heartbeat every 60 minutes by default. A new monitor allows an additional five-minute grace period. Existing monitors keep their configured intervals. Monitor settings accept shorter intervals for controlled local testing.
2. To report a human dependency, send a JSON POST to the same heartbeat URL with `{"status":"waiting_approval"}` or `{"status":"waiting_action"}`. Continue checking in while waiting. The first waiting report starts a 24-hour deadline. When work resumes, POST `{"status":"running"}`. A plain heartbeat preserves the current waiting report and its deadline.
3. Select **建立公開連結** to share a monitor’s name, status, and last check-in with anyone holding the link. **撤回公開連結** disables it. Turning sharing on again generates a fresh link. The example at `/status` is accessible without sign-in.

### Alert delivery and QA

Run `npm run alerts:local` to process the local Amplify Postgres outbox and send bilingual mail to Mailpit. The scanner defaults to one check per hour. For development, run `npm run alerts:local -- --once` to scan immediately. Concurrent scans and repeated heartbeats produce one timeout and one recovery event per incident. The outbox preserves unsent events for retry after the lease expires.

For the full suite, keep the Amplify stack running and start DynamoDB Local on loopback. If this container already exists, start that container. A fresh local installation can use the command below.

```sh
docker run -d --name heartbeat-dynamodb-local -p 127.0.0.1:8317:8000 amazon/dynamodb-local -jar DynamoDBLocal.jar -sharedDb -inMemory
npm run qa
```

The suite builds Next.js and checks Amplify sign-in boundaries, Postgres monitor events, Mailpit delivery, public sharing, local alarm scheduling and the demo. It accepts loopback services. Set `AWS_CLI_PATH` if the CLI executable is outside PATH.

The hosted demo includes a simulated inbox. Live alert delivery requires a verified mail sender and an enabled scanner.

## SES delivery verification

On 2026-12-27 at 11:05:50 UTC, a one-time verification run sent one Traditional Chinese and English timeout alert from the production backend outbox through Amazon SES in sandbox mode. CloudWatch recorded `Send=1` and `Delivery=1`, confirming handoff to the recipient's mail server. A draft SES production access request is ready. The December 2026 usage check reported **0.55 BCU-hours** on the **US$0** free plan.

[Redacted SES send evidence](docs/evidence/submission-ses-send-redacted.jpg)

## Amplify Basic and release

The [deployment checklist](docs/DEPLOYMENT_CHECKLIST.md) covers the 100 BCU-hour backend allowance and CloudWatch settings. One hourly check-in over a 31-day month is estimated at 31–62 BCU-hours with five active minutes per check-in at 0.5–1 BCU. Sign-ins, extra check-ins and other branches also consume the shared allowance. Follow the [judging-period availability checklist](docs/JUDGING_KEEPALIVE.md) to verify the live backend each week. [Amplify pricing and spend limits](https://docs.aws.amazon.com/amplify/latest/userguide/pricing.html)

[AWS Agent Toolkit skill evidence](docs/amplify-skill-proof/README.md) · [Demo script](docs/DEMO_SCRIPT.md) · [MIT License](LICENSE)
