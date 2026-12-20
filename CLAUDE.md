# Notes for AI assistants

- Read docs/ARCHITECTURE.md first. Follow the "Adding a feature" pattern.
- Never edit a released migration; add a new one.
- Every IPC channel must be declared in src/shared/ipc/contract.ts with audience and permission.
- Do not present simulated hardware as working hardware. Unbuilt features must say so in the UI.
- Run `npm run typecheck && npm test`, and `xvfb-run -a npm run test:e2e` on Linux, before pushing.
