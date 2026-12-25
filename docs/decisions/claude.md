# Calling Claude

`@mn/blocks/server/claude` (BLK-147), from AutoDealer's `lib/claudeCall.js` and Project Hub's `agents/ai-client.ts`.

- **The app passes its own `Anthropic` class.** Blocks doesn't depend on the SDK, so it can't hold an app on an old one.
- **Every call is logged: kind, model, tokens, time, cost.** Never the prompt or the answer, which hold customer data.
- **Unknown is not free.** A model with no price, or a stream stopped halfway, is logged with no cost and counted as
  `unpriced`. Prices are in `CLAUDE_PRICES`, with the date they were read; check
  <https://platform.claude.com/docs/en/about-claude/pricing> when a model is added. The bill in the Claude Console
  is the truth, this is the breakdown.
- **Two totals.** `costUsd` is what the key was billed. `otherUsd` is what calls through a route (Project Hub, on the
  subscription) would have cost.
- **A route is tried first, the key answers when it fails,** and the route rests for five minutes so each click
  doesn't wait on it. A request the route refuses doesn't rest it. A route's answer that isn't the JSON asked for counts as a failure.
- **`hubRoute` sends its token over plain http only to this machine, the home network or Tailscale.**
- **`claudeFailure(err)` never passes on Anthropic's own status.** Its 401 (a bad key) would read as a signed-out session.
