# Handoff: builder to verifier

The agent that built a change does not sign off on it. A second agent
([agents/verifier.md](../../agents/verifier.md)) runs the checks, so Michael
reviews results instead of running them.

## When

After the project's verify command passes and the fresh-eyes review is done.

## Steps

1. The builder spawns the `verifier` agent with the acceptance criteria, the
   try-it steps, how to run the app (start command and local URL) and the
   worktree path. No notes or reasoning. A step that needs a signed-in session
   is marked "needs signed-in session".
2. FAIL goes back to the builder. Fix only what the failure covers, re-run
   verify, then re-run only the affected steps. After 2 rounds, stop and bring
   both sides' findings to the user.
3. QUESTION goes to the user before any fix or assumption. Subagents cannot talk
   to the user, so the main session relays it.
4. HUMAN-ONLY goes to the user with exact instructions. Browser steps land here
   when Chrome is not connected, or on a login page ("sign in first, then
   re-run").
5. A fix outside the approved plan's scope, a new file or dependency, or anything
   the project's rules say needs approval, stops and asks first.
6. The builder reports the pass/fail table, open questions and human-only steps.
   The story moves to Done only when no FAIL or QUESTION remains.

## Install in a project

The agent file must be in `.claude/agents/`. From the project root, after
installing a blocks version that ships it:

```bash
mkdir -p .claude/agents
ln -s ../../node_modules/@mn/blocks/agents/verifier.md .claude/agents/verifier.md
```

Keep one copy, here in blocks. Do not edit a project's copy.

## Limits

- The verifier has a browser when Claude in Chrome is connected. Without it,
  browser steps come back as HUMAN-ONLY, never PASS. It only types into
  localhost forms, never sends, posts, buys or signs in, and stops at login and
  checkpoint pages without entering credentials (a console error there is still
  a FAIL). If you sign in yourself once in
  the connected Chrome, it sees the pages behind that session until it ends.
- Read-only is enforced for the Edit and Write tools only. For Bash it is a rule
  the agent is told to follow. So are the browser rules (localhost only, no
  sign-in or send actions): this repo cannot filter a subagent's tool calls.
