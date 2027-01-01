---
trigger: manual
description: "Authentication, authorization, privacy, credentials, tenant isolation, MCP tools, external inputs, permissions and data handling."
---
# Security boundaries
Enforce identity and access in trusted code, not just prompting. Default deny. Separate read and write authority; validate inputs at trust boundaries and restrict tool permissions. Use only synthetic or explicitly authorized test data; never extract real secrets. Review tenant scoping, state bindings, filtering, logs and failure behavior. When security cannot be proven from the checked code and test scope, state what remains unverified. Keep fixes narrowly aligned with the user's authorization.
