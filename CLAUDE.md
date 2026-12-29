# Blocks

Shared kit consumed by Michael's apps: React UI (`src/`, import `@mn/blocks`) and Express
sign-in/email (`server/`, import `@mn/blocks/server`). Installed
as a git dependency: `npm install github:mikeylikesitnot-rgb/blocks`.

- Source is shipped as-is (`src/*.jsx`, no build step); consumers' Vite compiles it.
- Plain CSS: classes `mk-*`, variables `--mk-*`. No Tailwind, no icon lib, no router.
- Server rules: [docs/decisions/auth.md](docs/decisions/auth.md). Never weaken a rule there without saying so in the PR.
- `npm run example` runs a real API on :3009 that the demo's Login tab talks to.
- Rules: [docs/decisions/style-guide.md](docs/decisions/style-guide.md). Read before changing anything visual.
- Every change: update `demo/main.jsx`, add tests in `test/`, run `npm run catalog` and `npm run verify`,
  and check the demo at 390px and 1280px in light and dark.
- Breaking a component's props is a minor version bump plus a note in README; tag releases `vX.Y.Z`.

## Process (devflow)

- tier: light
- verify: `npm run verify`
- ship verify: `ci`   (the full verify on the 2026 Mac mini, outside the Hub's build sandbox: claude-skills/scripts/ci.sh)
- branch: `main`
- worktrees: `.claude/worktrees/<task>` (always `--lock`)
- backlog: `BACKLOG.md`
- mockups: no (the demo page is the mockup)
- ship: commit → verify → merge to `main` → push → tag `vX.Y.Z`
- deploy: none (apps pull it with `npm update @mn/blocks`)
- features: `features.json`
- hub: blocks
- changelog: `changelog/` (text only)
- preview: `npm run dev -- --port 5183 --strictPort -> http://localhost:5183 /`
