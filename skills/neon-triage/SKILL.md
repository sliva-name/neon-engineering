---
name: neon-triage
description: "Revalidates reported defects, reachability and root causes. Перепроверка аудита, достижимость, ложные срабатывания, причины и следствия."
---
1. Start with known findings, if any. Independently exercise adjacent real cases, including recovery paths. Do not stop after filtering the list. Group symptoms by a shared cause only when the evidence supports it. Keep the original IDs.
2. Trace each candidate from a supported input through real defaults, configuration and existing guards. Label contrived states separately. Never manufacture a failure by bypassing validation.
3. Reproduce in a safe fixture or cite direct runtime evidence. Compare expected and actual behavior, add a negative control where possible. Separate defect confirmation from any unproven cause.
4. Rank by realistic exposure and concrete user or operational harm. Put verified defects in a concise Markdown table with ID, cause, trigger, impact, evidence and location. Keep blocked hypotheses, duplicates and refuted cases separate. Respect any requested output format or test restrictions.

Use triage-rank-defects to group by mechanism and triage-real-impact to challenge the finding against a reachable control and actual consequence.
