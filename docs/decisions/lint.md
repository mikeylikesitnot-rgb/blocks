# Code check (mn-lint) and ignoreIfGone (BLK-160)

## Decision

- `mn-lint` (`lint/mn-lint.js`, a bin) is the one code check for every app. It runs oxlint
  (`typescript/no-explicit-any`, `typescript/ban-ts-comment`, `eslint/no-empty`), jscpd (blocks of 10+ lines copied
  between two files), and three patterns in `lint/baseline.js`: lint disable comments, a `.catch` that drops the
  error, and a catch holding only a comment.
- What a repo has when it starts is counted per file and rule in its `lint-baseline.json` (`--seed`, once). New
  problems fail. A count that drops fails too, until `--prune` lowers it, so a fix can't be refilled. Prune never
  raises a count.
- oxlint and jscpd are optional peer dependencies: an app installs them as devDependencies, so they never reach a
  production install.
- `ignoreIfGone(work, why)` (`@mn/blocks/ignore`) is the allowed way to ignore a cleanup error: it drops only
  "already gone" errors (`ENOENT`, an ended process, a closed tab, socket or server, an abort) and logs and reports
  anything else.

## Why

- Started in Project Hub (PH-651, its `docs/decisions/code-checks.md`); the third copy (Blocks, AutoDealer) moved it
  here. The global "Writing code" rules ban hidden errors, `any` and copied logic; a check in verify holds them.
- oxlint, not ESLint: Project Hub is on TypeScript 7, which typescript-eslint doesn't support. oxlint parses TS
  itself and checks a repo in about a second.
- Copied blocks are keyed by their pair of files, not jscpd's percentage, which drops as the code grows.
- `ignoreIfGone` instead of `.catch(() => {})`: cleanup whose target is already gone is fine; a cleanup that fails
  for another reason (permissions, a full disk) is a real fault and must show.

## Rules (what breaks if you ignore them)

- Don't edit `lint-baseline.json` by hand or re-seed it: new problems then pass.
- Test fixtures that need a banned pattern build the string in pieces (`test/mn-lint.test.js`).
- Rule names are `mn(...)`; an older baseline's `hub(...)` names are read as `mn(...)`.
