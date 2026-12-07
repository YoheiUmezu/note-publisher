
# AI Development Protocol

## Source of Truth
- SPEC.md is the authoritative product specification.
- Never silently deviate from SPEC.md.
- Report any ambiguity or contradiction before implementation.

## Git Rules
- Never commit directly to main.
- One task per feature branch.
- Create a Pull Request for every completed task.
- Never overwrite another agent's uncommitted changes.
- Do not merge your own PR.

## Implementation Rules
- Follow existing architecture and coding conventions.
- Implement tests with every feature.
- Run lint, typecheck, unit tests and build.
- Do not expose secrets or credentials.
- Do not use production credentials during testing.

## Completion Report
Every task must report:
1. Files changed
2. Requirements implemented
3. Tests executed and results
4. Deviations from SPEC.md
5. Remaining issues
6. PR URL
