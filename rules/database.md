---
trigger: manual
description: "Database schema changes, migrations, queries, drivers, transactions, locks, isolation, reconnect, rollback, persistence."
---
# Data layer
Trace begin/commit/rollback, connection ownership, pooling and retry semantics. A disconnect before commit should not be described as a committed transaction; distinguish an unknown commit outcome from a confirmed rollback. Verify idempotency before retrying. Test the actual supported engines and versions using disposable data; distinguish client observations from database state. Prefer parameter binding and minimum privileges. Check migrations against old data, rollback/recovery strategy, locks and compatibility. Do not infer cross-engine behavior from one backend.
