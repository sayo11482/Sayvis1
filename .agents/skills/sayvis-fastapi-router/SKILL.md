---
name: sayvis-fastapi-router
description: Develop and review FastAPI endpoints for the SAYVIS Python backend, respecting its existing authentication, validation, async and testing conventions.
license: MIT
metadata:
  source: microsoft/skills
  source-commit: 903dc62b1e4c833235b54db918a9a51cb6d3cc8f
  adaptation: Modified and condensed; see LICENSE.txt and the skills README.
---

# FastAPI routes for SAYVIS

This is a **modified, condensed adaptation** of Microsoft's `fastapi-router-py` skill. Inspect `sayvis-core/backend/sayvis` and nearby tests before designing routes; use existing layout and conventions rather than the upstream example's directory structure.

- Define request and response models and useful status/error responses where consistent with the existing API.
- Preserve the project's authentication and authorization checks on **each** affected endpoint; verify object-level ownership or access policy on reads and writes when required. Do not assume optional authentication or a commented example is safe.
- Validate input and avoid exposing secrets or internal exception details in responses. Exercise denial, malformed input, and success paths in focused tests.
- Choose `def` or `async def` based on the I/O actually used. Avoid blocking the event loop with synchronous I/O in an async handler; manage shared clients and other resources according to the application's lifetime.
- Use [additional capabilities](references/capabilities.md) as a checklist, not a mandate to restructure the application. The upstream asset template is intentionally not included because its commented ownership check and assumed imports are not a safe drop-in for this project.

Do not add packages, new external services, authentication changes, or a new architecture without the user's approval. Report which tests ran and whether they used mocks or real services.
