---
name: neon-release
description: "Prepare release readiness and artifacts; never publish without explicit authorization. Релиз, сборка и выпуск."
---
1. Confirm release target, exact revision, version and supported targets.
2. Check clean build inputs, tests, dependency changes, signing/provenance and installation or upgrade conditions.
3. Inspect final artifacts and integrity metadata after any transformations.
4. Identify database or config migrations, rollback and release notes. Do not deploy, push or publish unless requested.
5. State which checks passed, failed or remain manual.
