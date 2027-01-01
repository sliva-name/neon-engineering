---
name: neon-review
description: "Review a diff, commit, PR, MR or implementation for actionable correctness or security regressions. Read-only unless the user requests changes. Аудит кода, ревью MR и проверка регрессий."
---
1. Scope the requested project, diff or MR. Trace supported input through callers and guards to the observed behavior. Respect read-only scope.
2. Test suspected regressions in safe fixtures or use direct runtime evidence. Code inspection alone leaves a hypothesis. Distinguish expected rejection, rollback or loss of connectivity from incorrect handling.
3. Group symptoms by demonstrated root cause. Mark uncertain causes and keep blocked or refuted candidates outside the confirmed list.
4. Show confirmed defects by severity with trigger, impact, file and line, actual versus expected result, and a narrow fix. Use a Markdown table when helpful. Record checks and coverage gaps.
