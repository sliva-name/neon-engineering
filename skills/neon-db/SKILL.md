---
name: neon-db
description: "Investigate or change databases, transactions, migrations and rollback behavior safely. БД, миграции, откат, транзакции и драйверы."
---
1. Identify database, version, schema, constraints, isolation and direct callers; do not infer driver behavior.
2. Map transactional boundaries and failure paths before a change. Consider reconnects, retries, unique constraints, races and atomicity.
3. Use disposable or test data to verify success, rejection, rollback, idempotency and concurrent paths where relevant.
4. Respect data deletion and production boundaries; plan migration compatibility and rollback.
5. Report actual results and differences across supported providers.

Use db-commit-ambiguity for disconnects around COMMIT and db-migration-compatibility for mixed-version clients, backfill, lock impact and rollback.
