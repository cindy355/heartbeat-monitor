# AWS Agent Toolkit skill evidence

The AWS CLI lists `aws-amplify` v3 for Codex through the Agent Toolkit's Universal entry. The command below reproduces the installation check.

```sh
aws agent-toolkit list-installed-skills
```

- [Installation and first local build](01-install-and-first-build.txt) records the Toolkit installation, local backend startup and a successful synthetic heartbeat.
- [Skill-guided local verification](02-skill-guided-verification.txt) records the permissions, CORS, isolation and alarm checks.
- The [Gen 3 configuration](../../amplify.jsonc) and [migrations](../../migrations) show how the skill's guidance was applied. The public-status migration keeps owner controls behind row-level security and returns a limited projection for shared links.
- The [release checklist](../DEPLOYMENT_CHECKLIST.md) records the production logging and judging-period availability procedures.

[Agent Toolkit documentation](https://docs.aws.amazon.com/agent-toolkit/latest/userguide/what-is-agent-toolkit.html)
