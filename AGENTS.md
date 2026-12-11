# VibeX Source Export

This project was downloaded from a running VibeX app for external editing.

Before changing code or preparing files for upload, read and follow:

`.vibex/skills/vibex-app-source-roundtrip/SKILL.md`

For every task in this repository, also read and follow:

`.codex/skills/zosee-workbench-maintainer/SKILL.md`

Keep the VibeX app id and platform integration intact. Return ZIP paths must be relative to the directory selected in the VibeX Source tree.

## Ponytail Mode

Use the installed `ponytail@ponytail` plugin in `full` mode for every coding task in this repository.

- Read and trace the affected flow before editing.
- Reuse existing helpers, components, and project patterns before adding code.
- Prefer native platform features and already-installed dependencies.
- Make the smallest root-cause fix that satisfies the request.
- Do not add speculative abstractions, dependencies, scaffolding, or unrelated cleanup.
- Keep validation, error handling, security, accessibility, and the smallest meaningful verification.
