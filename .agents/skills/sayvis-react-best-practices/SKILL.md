---
name: sayvis-react-best-practices
description: Apply relevant React state, rendering, and asynchronous-work practices to SAYVIS React interfaces while preserving existing behavior and dependencies.
license: MIT
metadata:
  source: vercel-labs/agent-skills
  source-commit: 063bee94c3f4df8453406c830b0a7df0f2860278
  adaptation: Selected and rewritten for SAYVIS; see LICENSE.txt and the skills README.
---

# React practices for SAYVIS

This is a **modified, selected adaptation** of Vercel's `react-best-practices` skill, not the complete upstream skill. Use it when changing the React workbench or the TypeScript frontend.

1. Inspect the existing component, state flow, and tests first. Keep UI behavior, accessibility, and error states intact.
2. Derive simple values from existing state during rendering instead of maintaining redundant state and an effect just to synchronize it. See [derived state](references/rerender-derived-state-no-effect.md).
3. When a state update depends on the previous value, use a functional updater to avoid stale closures. See [functional updates](references/rerender-functional-setstate.md).
4. Use explicit conditions when a falsy number might otherwise render as text. See [conditional rendering](references/rendering-conditional-render.md).
5. Run truly independent asynchronous work concurrently only when ordering, failure handling, privacy, and resource limits permit it. See [independent operations](references/async-parallel.md). The performance figures in upstream examples are illustrative, not a guarantee.
6. Test the actual change with the existing project scripts and, for visual flows, use the existing browser tests where available. Report mock coverage separately from real Electron, Windows, model, or backend execution.

Do not add packages, start external services, introduce Next.js-specific behavior, perform a broad refactor, or apply upstream examples without checking fit and authorization. Only the four references above are bundled; use the pinned upstream link in the skills README for the full source.
