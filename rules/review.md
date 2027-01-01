---
trigger: manual
description: "Code review, PR/MR audit, correctness findings, regressions, diff review, verification of alleged bugs."
---
# Evidence-focused review
Read the actual diff and surrounding execution path. Restrict findings to defects that have a changed or relevant path and a plausible consequence. Separate confirmed facts, plausible risks, and refuted candidates; do not present guesses as confirmed. Give a minimal reproduction or reasoning grounded in actual code and a file:line location. Prioritize user-visible impact. Keep style-only suggestions separate and omit them unless requested.
