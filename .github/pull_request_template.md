Closes #

## What changed
<!-- In a few sentences, for someone who has not read the code. -->

## Acceptance criteria
<!-- Copy the list from the issue. Tick what is met; for anything not met, say why and show the evidence. -->
- [ ] 

## Test-first record
<!-- There are no checks on GitHub: everything below was run locally on this branch. -->
- RED commit: <!-- hash; the tests that failed there, one line each -->
- [ ] Tests are unchanged since RED <!-- or: the later test commits, and who asked for each -->
- [ ] `corepack pnpm typecheck` passes
- [ ] `corepack pnpm test` passes <!-- counts -->
- [ ] `corepack pnpm --filter @renderism/web test:e2e` passes <!-- counts; only if apps/web changed -->
- Criteria shown without a test: <!-- which, and how: in the app / paid run / owner -->

## Review
<!-- Verdict of each reviewer, and how each blocking finding was resolved. Anything still open. -->
- Review rounds: <!-- n of 3 -->
- Acceptance (issue-verifier):
- Security and code quality (code-reviewer):
- Interface (ui-reviewer), if the app changed:
- Left open, and follow-up issues filed: <!-- or "nothing" -->

## Paid calls
<!-- What was spent on image and agent calls for this change, or "none". -->

## Docs
- [ ] `docs/STATUS.md` updated
