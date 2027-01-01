---
name: neon-debug
description: "Investigate and fix a reproducible software defect, failing test, runtime error, or regression using evidence. Диагностика, воспроизведение и исправление ошибок."
---
1. Separate the initial failure from secondary symptoms. Compare the failing and working environments, versions, privileges and configuration. Correlate complete logs by time, process, instance and operation before inferring a cause.
2. Reproduce safely with a working control. Vary one condition at a time and repeat intermittent cases. Mark simulated faults, distinguish target from test platform and state blockers.
3. Trace ownership and event order across boundaries. For asynchronous failures check overlapping attempts, stale callbacks after replacement, retry accounting and the user-visible state after exhaustion. Test hypotheses in order of explanatory power. Do not log secrets or change production state.
4. If authorized, apply the narrow correction and add a regression that fails without it where practical.
5. Run targeted checks then broader relevant checks. Inspect the diff. Explain root cause, actual evidence, and withheld or not-run checks.
