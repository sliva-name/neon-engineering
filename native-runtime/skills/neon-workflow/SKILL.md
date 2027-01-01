---
name: neon-workflow
description: "Design a multi-stage engineering workflow with independent agents or repeatable jobs. Оркестрация, субагенты и автоматизация."
---
1. Define inputs, outputs, dependencies, permissions, stop conditions and verification evidence.
2. Use disjoint tasks and bounded concurrency when useful; isolate write scopes or use read-only workers.
3. Reconcile results and independently verify important claims. Set timeout and retry budgets.
4. Record incomplete phases and avoid unnecessary duplication or hidden side effects.
