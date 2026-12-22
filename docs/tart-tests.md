# BMUX build and test workflow

Tests run in GitHub Actions. Do not run local unit, Electron, UI, package smoke,
or full test suites. Local test commands reject execution, and
BMUX_TEST_NATIVE does not bypass this rule.

## Merge and verify

1. Merge the implementation branch into main. The post-merge hook packages,
   signs and installs the app.
2. Push main and follow Check, Portable hosts and any other workflows triggered
   by that push. Find them with `gh run list --commit "$(git rev-parse HEAD)" --event push`.
3. Report the final conclusions and run URLs for the merged commit. The agent
   that pushed the change fixes failures and verifies the next push. Queued,
   cancelled or older runs do not count.

New pushes supersede earlier Check runs on the same branch. Manual runs have
a separate concurrency group so a focused investigation can run alongside
the full suite.

Check runs unit, type and lint checks and splits the full Electron suite across
three disposable macOS desktops. `playwright.config.ts` groups whole files by
runtime. Focused runs search all files on one desktop.

Use the `desktop` fixture from `tests/desktop-fixture.ts` for Electron suites.
Each test gets its own process, profile and config. Use `desktop.serve` for local
pages. Close the app with `closeTestApplication` before calling `desktop.launch`
again to test a restart with the same profile. Keep only read-only fixtures such
as compiled scripts in `beforeAll`. A focused run should work on its own.

Browser UI work can request the visual check through
workflow_dispatch. Focused investigation uses workflow_dispatch with test_pattern;
see test-reliability.md.

Packaging on merge does not start tests or restart the running browser.
Worktree merges do not replace the installed application.
