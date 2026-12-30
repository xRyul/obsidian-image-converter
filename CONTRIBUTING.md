# Contributing

- Start a [discussion](https://github.com/xRyul/obsidian-image-converter/discussions) before any large change, refactor or UI redesign. PRs that skip this may be closed without review.
- Keep each PR to one fix or feature.
- Drop/paste, single image and batch processing must stay independent of each other.
- Changes to saved settings, or to how originals are overwritten, need to be agreed first.
- E2e checks are required. Run the `npm run test:*` suites for everything your change touches, in real Obsidian, and paste the results in the PR. CI does not run them.
- New behaviour and bug fixes need their own e2e case. For a bug fix, it must fail before the fix and pass after it.

See [AGENTS.md](AGENTS.md) for the detailed rules and test commands.
