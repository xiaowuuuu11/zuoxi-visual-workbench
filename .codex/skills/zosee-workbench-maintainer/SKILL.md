---
name: zosee-workbench-maintainer
description: Maintain, extend, test, package, release, and update the ZOSEE AI ecommerce visual workbench. Use for every task in this repository, especially product changes, React or PocketBase edits, Windows run.bat distribution, GitHub update delivery, VibeX source round trips, versioning, and deployment.
---

# Maintain The ZOSEE Workbench

## Start Every Task

1. Read `references/product-rules.md` and apply all confirmed decisions.
2. Read `.vibex/skills/vibex-app-source-roundtrip/SKILL.md` before changing VibeX-managed source or preparing a VibeX upload.
3. Inspect the relevant code before deciding an implementation. Preserve the VibeX app id, RunningHub login and billing, PocketBase routing, and user data.
4. Treat user feedback that expresses an enduring preference or product rule as a candidate update to `references/product-rules.md`. Record only confirmed rules, not guesses or one-off requests.

## Make Changes

- Keep changes scoped and preserve existing product behavior unless the request explicitly changes it.
- Separate distributable application files from mutable user data and secrets.
- Never commit or package `.env*` secrets, `pb_data`, logs, caches, `node_modules`, or local user assets.
- Keep the Windows consumer flow non-technical: one top-level `run.bat`, clear Chinese status/error messages, and no required Node.js or pnpm installation.
- Preserve user data across upgrades. Update application files atomically where practical; never replace user configuration or `pb_data`.
- Use semantic versions consistently across `package.json`, `src/config/platformVersion.ts`, release metadata, and package names.

## Verify

1. Run the production build for source changes.
2. Run focused lint or tests for touched code. Report repository-wide pre-existing lint debt separately.
3. For launcher or updater changes, test clean install, repeat launch, no-network launch, update available, already current, failed download, checksum failure, and data preservation.
4. Inspect release archives before handoff and confirm excluded secrets and mutable data.
5. State what passed, what remains unverified, and any user action required.

## Release And Update

- Read `references/release-and-update.md` for the target package layout and update contract.
- Prefer GitHub Releases assets and a small version manifest over downloading a repository source archive.
- Verify downloaded packages with SHA-256 before installation.
- Do not silently update while work is running. Check before service startup or from an explicit in-app action, then restart cleanly.
- Keep a recoverable previous application version until the new version starts successfully.
