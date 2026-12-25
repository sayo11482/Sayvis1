---
name: sayvis-pytest-testing
description: Design and run focused pytest cases for the SAYVIS Python backend, using coverage as an optional diagnostic rather than a numerical target.
license: MIT
metadata:
  source: github/awesome-copilot
  source-commit: 7568a482ce2df38f8965ab5336a3220db796a4ba
  adaptation: Modified and condensed; see LICENSE.txt and the skills README.
---

# Focused pytest testing for SAYVIS

This is a **modified, condensed adaptation** of the GitHub community `pytest-coverage` skill. The upstream 100% coverage goal is intentionally not a requirement here.

1. Inspect the changed backend module and the closest tests under `sayvis-core/tests/`. Identify expected behavior, boundary cases, authorization failures, and side effects before writing a test.
2. Run focused, existing pytest cases first if the environment is ready; expand to the project's normal suite when appropriate. Isolate external services with the project's existing fixtures.
3. If a compatible coverage plugin is already installed and coverage is useful, use it to find untested branches; check assertions and meaningful failure cases rather than chasing a percentage. Do not install plugins automatically.
4. Use temporary data and avoid real credentials, external accounts, and production side effects. Report exact passes, failures, skips, and the limits of mocks.

The pinned upstream source and full MIT license are listed in the skills README.
