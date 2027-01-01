---
name: neon-architecture
description: "Reviews existing architecture, coupling and dependencies. Аудит архитектуры, границы модулей, циклы зависимостей."
---
1. Map one representative operation from entry point to persistence or external boundary. Identify the owner of each contract and the direction of dependencies.
2. Check for cycles, duplicate responsibilities, inconsistent error handling and hidden coupling using actual callers, imports and tests.
3. Explain a concrete consequence and its scope. Keep design risks separate from runtime defects. Avoid scoring by file size or proposing a rewrite without evidence.
4. Propose a small reversible correction and a check of the boundary. Inspect only unless implementation was requested.

Compare the same request before and after a boundary change (architecture-flow-delta). For CDC gaps use architecture-stream-repair to check cursor expiry, replay and deduplication.
