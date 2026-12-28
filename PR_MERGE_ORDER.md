# Pull request merge order

Integration branch: **`BE-develop`**. `main` gets `BE-develop` when a release is ready.
All PRs are reviewed and merged by a maintainer; agents never merge.

## Where the code is (2026-12-28)

PRs #1 to #15 are all merged, but `BE-develop` holds only #1 and #10. Each of the others was merged into
the branch below it in the stack, after that branch had already been merged further down, so its
commits stopped there. No code is lost. `integration/stack-to-develop` brings it all together:
`BE-develop`, the application stack (#2 to #4, #6 to #9, #11 to #15), Terraform (#5) and the tracking docs. It merged
without conflicts.

## Merge next, in this order

Every PR has `BE-develop` as its base, so nothing can be stranded again. Until the one above is
merged, a PR's diff also shows that one's changes. Use merge commits, not squash.

| # | Branch | What | Depends on |
| --- | --- | --- | --- |
| 1 | `integration/stack-to-develop` | Catch-up: everything already reviewed in #2 to #15 | – |
| 2 | `feature/history-aware-search` | The assistant completes follow-up questions before searching | 1 |
| 3 | `feature/staff-totp` | Two-step login for staff; the worker starts in production mode | 2 |

Don't deploy the worker without 3: before it, the worker refuses to start with `NODE_ENV=production`.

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
