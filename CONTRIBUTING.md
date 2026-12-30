# Contributing

- Start a [discussion](https://github.com/xRyul/obsidian-image-converter/discussions) before any large change, refactor or UI redesign, and wait for a go-ahead before writing code. PRs that skip this may be closed without review.
- Understand your code. AI is fine, but if you can't explain what a change does and what it affects, the PR will be closed. Your agent must follow [AGENTS.md](AGENTS.md).
- Keep each PR to one fix or feature.
- Drop/paste, single image and batch processing must stay independent of each other.
- Changes to saved settings, or to how originals are overwritten, need to be agreed first.
- E2e checks are required. Run the `npm run test:*` suites for everything your change touches, in real Obsidian, and paste the results in the PR. CI does not run them.
- New behaviour and bug fixes need their own e2e case. For a bug fix, it must fail before the fix and pass after it.
- If you repeatedly ignore these rules, you may be blocked.

See [AGENTS.md](AGENTS.md) for the detailed rules and test commands.
