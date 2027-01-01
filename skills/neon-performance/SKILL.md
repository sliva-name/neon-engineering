---
name: neon-performance
description: "Measure and improve latency, throughput or resource use without speculative claims. Производительность, нагрузка, задержки и профилирование."
---
1. Define metric, workload and baseline environment; run comparable measurements only when authorized.
2. Identify bottlenecks from evidence and choose a narrow change; preserve correctness and resource limits.
3. Repeat identical measurements and validate relevant failure cases. Quantify change with evidence.
4. Document target workload, variance, measurement gaps and tradeoffs.

Use performance-phase-cost to separate queue time, CPU and wall time. Compare the same workload and operation IDs before attributing tail latency to a worker.
