---
name: neon-api
description: "Design, implement or review stable API contracts and their security and failure behavior. Контракты API, совместимость и ошибки ответов."
---
1. Inspect API schema, existing clients, authentication, authorization and error patterns.
2. Define success and rejection cases, pagination/idempotency/retries where relevant, and compatibility requirements.
3. Verify contract with controlled examples and integration or contract tests.
4. Report breaking changes and migration requirements separately.

For timeouts after submission use api-unknown-outcome. Reconcile job identity and durable side effects before replay. Distinguish cancellation from a truncated response with api-aborted-stream.
