# Contributing

Thanks for helping. Small, focused pull requests are easiest to merge.

## Setup

Node 22.19 or newer (sandboxd needs Node 24).

```sh
npm install
npm test                    # build, unit tests, end-to-end run against a fake cloud
npm run typecheck
cd sandboxd && npm test     # the code sandbox server
npm run secrets             # run before you push
```

## Rules

- A change to the fence (`src/bridge/fence.ts`) comes with a test in `test/fence.test.ts` showing what it now allows or refuses.
- No keys, tokens or customer data in code, tests or issues. Tests use fake values.
- Skills (`skills/`): every outside number names its source, the date and what it is a share of (see `skills/README.md`).
- The cloud protocol is in `docs/protocol.md`. If you change what the CLI sends or expects, update it.
- Plain English in messages, docs and commit titles.

Bugs and ideas: open an issue. Security problems: see `SECURITY.md`, not a public issue.

By contributing you agree your work is released under the MIT licence of this repo.
