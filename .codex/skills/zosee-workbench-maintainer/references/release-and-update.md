# Windows Release And Update Contract

## Target Layout

```text
ZOSEE-AI/
  run.bat
  app/                 # versioned, replaceable application files
  runtime/             # bundled executables needed to run offline
  data/                # persistent user data; never overwritten by updates
    pb_data/
    config/
    logs/
  updater/             # update checker and installer
  VERSION
```

The release must not require a global Node.js, pnpm, Git, or PocketBase installation. Prefer serving the prebuilt frontend from the bundled backend/runtime rather than starting a Vite development server.

## GitHub Release Contract

Publish immutable, versioned release assets. Maintain a small manifest containing at least:

```json
{
  "version": "1.12.0",
  "assetUrl": "https://github.com/OWNER/REPO/releases/download/v1.12.0/zosee-ai-win-x64-v1.12.0.zip",
  "sha256": "HEX_DIGEST",
  "minimumUpdaterVersion": "1.0.0"
}
```

Do not place secrets in the manifest or release archive. For private repositories, design an authenticated release channel instead of embedding a long-lived GitHub token in the client.

## Update Sequence

1. Read the installed version and fetch the manifest with a timeout.
2. Compare semantic versions; allow startup when offline or when the check fails.
3. Ask for confirmation unless the product owner explicitly approves unattended updates.
4. Download to a temporary directory and verify SHA-256.
5. Stop local services and back up the current `app/` directory.
6. Extract into a staging directory and validate expected files.
7. Replace only versioned application/runtime files; preserve `data/` and local configuration.
8. Start the new version and retain rollback files until startup health checks pass.
9. Restore the previous version if installation or startup validation fails.
