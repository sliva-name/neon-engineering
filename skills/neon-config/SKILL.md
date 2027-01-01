---
name: neon-config
description: "Diagnose or create Antigravity and application configuration, rules, plugins or hooks. Настройки, плагины, скиллы и хуки."
---
1. Read official schema and actual runtime version; identify App versus IDE or CLI, local OS versus WSL or remote.
2. Inspect only the relevant non-secret configuration and preserve unrelated settings.
3. Make a reversible focused change. Validate syntax and discoverability, then test in the actual runtime if possible.
4. Keep hooks bounded, deterministic and fail-safe for their stated purpose. Do not treat advisory hooks as a security boundary.
