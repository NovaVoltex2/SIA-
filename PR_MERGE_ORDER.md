# Pull request merge order

Integration branch: **`BE-develop`**. `main` gets `BE-develop` when a release is ready.
All PRs are reviewed and merged by a maintainer; agents never merge.

## Where the code is (2026-12-28)

PRs #1 to #18 are merged and everything is in `BE-develop` (#16 carried over the stacked PRs that had
missed it). The only branch waiting is `feature/password-reset`, based on `BE-develop`.

Base every new PR on `BE-develop`. A PR stacked on another feature branch can be merged into a branch
that has already moved on, and its code then never arrives. Use merge commits, not squash.

## Before each merge

1. CI is green (`Backend CI`; `Infrastructure CI` for `infra/`).
2. The PR's base is `BE-develop`. If it is another feature branch, change it before merging.
3. Read "For review" in the PR description: each lists the decisions waiting for a maintainer.

## After merging into `BE-develop`

```bash
git fetch origin
git checkout BE-develop && git pull
docker compose up -d && cd BE-backend && pnpm install && pnpm run infra:init
pnpm run typecheck && pnpm test && pnpm run test:e2e
```
