---
name: neon-simplify
description: "Review changed code for unnecessary duplication, complexity, abstraction, and avoidable resource use without changing behavior. Дубликаты, мёртвый код, упрощение и рефакторинг."
---
1. Inspect the requested scope. Validate dead-code candidates against imports, public exports, dynamic entry points, generated code and build flags. Missing text matches alone cannot prove removal is safe.
2. Compare duplicated behavior, invariants and callers. Consolidate only if the abstraction reduces maintenance cost without changing semantics.
3. For an audit, report candidates and evidence only. For authorized changes, preserve contracts and test representative callers before and after the edit.
