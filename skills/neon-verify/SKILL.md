---
name: neon-verify
description: "Verify implementation completeness, regression tests, build results, and remaining limitations before reporting done. Тесты, проверка результата и подтверждение исправления."
---
1. Compare the original requested outcome and acceptance criteria against the final diff.
2. Run the relevant safe project checks permitted by the user. Prioritize the changed behavior; never use destructive targets or production data.
3. If a check fails, investigate and fix within scope, or report the exact blocker. Re-run after the fix.
4. Record what passed, failed, or was not executed, including commands and actual outcomes. Distinguish unit tests, integration tests and live manual validation.
5. Review the final change for unrelated edits, leaked secrets, omitted cleanup, accidental changes to contracts and tests. Summarize evidence and risks, not assumptions.
