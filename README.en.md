# Neon Engineering 0.20.0 preview

Community Antigravity App plugin combining guided engineering methods and dynamic selection of complete compatibility-reviewed instruction pages. Local multilingual retrieval, model-selected applicability, no external embedding API, no permission grants and no blocking Stop hook.

## Install on Ubuntu or Windows WSL

Use the Linux terminal for the environment Antigravity App actually runs in. Required: Node.js 20+, Bash, Git, Python 3 (with venv), curl. Extract the release archive outside the installed plugin folder, then run inside the extracted `neon-engineering` directory:

```bash
bash install-wsl.sh --fetch-corpus
bash install-semantic.sh
node ~/.gemini/config/plugins/neon-engineering/scripts/router.mjs --doctor
```

The installer verifies the pinned corpus, backs up an existing plugin, and preserves other plugins. If the corpus and verified E5 model already exist, reuse them; no need to redownload. Open Antigravity App → Plugins → Installed, enable Neon Engineering, and start a fresh local conversation. In WSL use the Linux home, not Windows `%USERPROFILE%`.

## Coverage and validation

2,513 indexed corpus pages; 290 directly selectable complete methods, 245 conditional methods, 15 baseline pages, 50 event instructions, 34 prepared but deferred, and 1,879 reference/schema/alternative/host-specific pages. Conditional methods must not be interpreted as verified host facts. All 569 compiled method bodies and the search index are hash-checked.

Local regression: 166 passed, 47 intentionally skipped with the minimal installer test environment; 9 targeted conditional retrieval/delivery contracts and previous native contracts passed. Two live Gemini Neon High checks selected new complete pages; actual result bodies were verified using hashes. These checks do not prove general model accuracy or performance superiority.

```bash
node ~/.gemini/config/plugins/neon-engineering/scripts/native-report.mjs --latest
node ~/.gemini/config/plugins/neon-engineering/scripts/router.mjs --report --latest
```

The report records offered and selected page IDs, delivered hashes, and host-observed receipt. Receipt does not prove internal attention or causal effect.

The pinned source corpus is downloaded separately from [Piebald-AI/claude-code-system-prompts](https://github.com/Piebald-AI/claude-code-system-prompts), commit `e2eb000e197242a632f20c4933ec8b490c867e8d`. Upstream MIT notice: `SOURCE-LICENSE`. This notice is for upstream corpus and derived material, not a separate license declaration for the rest of the plugin. Unofficial community project, not affiliated with Google or Anthropic.
