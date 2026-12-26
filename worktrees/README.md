# Worktrees

A worker-only Pi Roam plugin. Adds the same `<worktrees>` system prompt section to main agents and subagents, including conversations started outside a repository. The policy lives in [instructions.ts](instructions.ts).

Agents use their existing Git and delegation tools. The plugin itself runs no commands, discovers no repositories, stores no state and adds no tools or UI. It guides behavior, not permissions: it cannot prevent shared writes or guarantee isolation.

With the repository SDK and TypeScript available, run `npm run check` and `npm test` here. Tests use an isolated Roam harness and scripted model to check prompt delivery, not model compliance.
