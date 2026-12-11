# Confirmed Product Rules

## Product And Distribution

- Product: ZOSEE AI ecommerce visual workbench.
- Primary distribution target: a Windows package sent directly to end users.
- Primary launch experience: the user double-clicks a top-level `run.bat`.
- Future source and release hosting: GitHub.
- The application must check for a newer version and retrieve an update package from the owner's GitHub release channel.

## Existing Platform Contracts

- VibeX app id: `app-90eebd229c094879877cff83d73a2b91`.
- Preserve RunningHub login, billing, and API proxy integrations unless explicitly asked to redesign them.
- Preserve the PocketBase `/__pb` routing contract for VibeX compatibility.
- The current source is a VibeX dev-container export and excludes `pb_data` and real secrets.

## Confirmed Integration Rules

- Ordinary RunningHub workflows may use the CN endpoint when the workflow is available there.
- One-line image editing uses the AI endpoint (`runninghub.ai`) for upload, submit, price preview, and polling because some image models are unavailable on CN.
- RunningHub coin/API keys authenticate workflow submission; wallet keys are used by wallet-billed model nodes and LLM/image model calls. Never expose complete keys in UI logs or reports.
- New API platforms start with an empty API Key. Prevent browser password autofill from copying a previous platform key into a new platform.
- AI chat history is persistent local user data. New assistant messages and streaming updates should follow the newest message automatically unless the user is reading older content.
- A completed unread task has exactly one green unread marker, and the side-menu count must remain visually prominent.
- API settings do not expose unused LoRA management or manual application/workflow cards.
- Internal transport errors (`http_502`, `http_503`, `http_504`, empty model responses, and raw upload errors) must be converted into concise Chinese user-facing messages while retaining diagnostic detail in task status/logs.

## Working Agreement

- Read this project skill before every repository task.
- Convert later confirmed, reusable product or engineering preferences into this reference.
- Do not record speculative interpretations as product rules.

## Pending Decisions

- GitHub repository owner/name and whether releases are public or private.
- Whether the package supports Windows x64 only or also Windows ARM64.
- Whether users supply their own RunningHub account/key or share an owner-funded account.
- Whether update checks are automatic at startup, manual in settings, or both.
- Whether updates require confirmation or may install automatically.
