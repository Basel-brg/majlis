# Contributing to Majlis

Use Node.js 22.20 on macOS. Run `npm ci`, `node node_modules/electron/install.js`, `npm run build` and `npm start`. Before sending a change run `npm run verify` (typecheck, lint, format, tests, build and the desktop test). Read [AGENTS.md](AGENTS.md) first. Keep CLI access in the main process. Use validated IPC payloads, fixed arguments and stdin. Never commit an account, database, project checkout, user prompt, provider response or login log.

Every feature needs Arabic and English labels, keyboard access and light/dark contrast. Include a local test for behavior changes. Use synthetic files and temporary repositories. Keep private follow-up text out of summaries and shared transcripts. Run the optional macOS isolation test with `MAJLIS_CHECK_SANDBOX=1 npm test`. The live probe uses your provider quotas and is never run by CI.

For a local release, run `npm run dmg` and verify with `hdiutil verify dist/*.dmg`. Confirm the app starts on both architectures. The workflow builds a downloadable artifact on manual dispatch or a version tag. Publication, Apple Developer ID signing and notarization are separate manual steps. Check current provider terms, brand permissions and license notices before redistributing. Do not include provider CLIs. Do not collect third-party subscriptions or OAuth credentials.
