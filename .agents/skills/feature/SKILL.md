---
name: feature
description: Run the end-to-end 4-stage multi-agent feature pipeline (architect -> engineer -> tester -> reviewer) with user spec approval, bounded 3-iteration fix loops, and automatic PR creation to main upon reviewer approval. Invoke via /feature <task description> or when implementing any multi-file feature.
---

# `/feature <task description>` — Multi-Agent Feature Pipeline

Execute the following 5-stage orchestration loop for the requested `<task description>`, strictly enforcing the role boundaries and conventions in `AGENTS.md`.

## Orchestration Rules
- Keep a running counter `fix_iterations = 0` (maximum **3** fix iterations across Stages 3 and 4 combined).
- Never let a subagent edit files outside its defined role boundary.
- Never push directly to `main`; keep all feature work on a dedicated feature branch.

---

## Stage 1 — Architecture & Specification (`architect`)
1. Ensure you are on an up-to-date feature branch for `<task description>`.
2. Spawn the **`architect`** subagent (`.agents/agents/architect.md`) with `<task description>` and instruct it to analyze affected modules and write a complete technical plan to `docs/SPEC.md` (including target files, non-overlapping file slices for parallel engineers, schemas/API contracts, edge cases, and acceptance criteria).
3. **STOP AND PAUSE FOR USER APPROVAL:** Present a concise summary of `docs/SPEC.md` (highlighting file plan, data/API changes, and open questions) and wait for the user to approve or request changes to `docs/SPEC.md` before proceeding to Stage 2.

---

## Stage 2 — Implementation (`engineer`)
1. Once the user approves `docs/SPEC.md`, partition the target files into strictly **non-overlapping** ownership slices (e.g., backend/SQL slice vs. frontend/UI slice).
2. Spawn one or more **`engineer`** subagents (`.agents/agents/engineer.md`) in parallel, giving each subagent:
   - A reference to `docs/SPEC.md` and `AGENTS.md`
   - Its **exact, exclusive list of assigned file paths**
   - Instructions to implement the feature and corresponding unit/integration tests without modifying unassigned files or altering `docs/SPEC.md`.
3. Wait for all `engineer` subagents to finish and confirm there are no conflicting or out-of-scope edits.

---

## Stage 3 — QA & Verification (`tester`)
1. Spawn the **`tester`** subagent (`.agents/agents/tester.md`) to run `npm run lint`, `npm test`, `npm run build`, and verify acceptance criteria / runtime behavior (using the `browser` subagent for UI flows when applicable).
2. If `tester` reports **`FAIL`**:
   - Increment `fix_iterations`.
   - If `fix_iterations > 3`, **escalate to the user** immediately with the structured bug report and stop.
   - Otherwise, pass the structured bug report to an **`engineer`** subagent assigned only the affected files, then re-run Stage 3 (`tester`).
3. Proceed to Stage 4 only when `tester` reports **`PASS`**.

---

## Stage 4 — Code, Security & Architecture Audit (`reviewer`)
1. Spawn the **`reviewer`** subagent (`.agents/agents/reviewer.md`) to audit the complete git diff against `docs/SPEC.md`, `AGENTS.md`, and `security_spec.md`.
2. If `reviewer` outputs **`CHANGES_REQUESTED`**:
   - Increment `fix_iterations`.
   - If `fix_iterations > 3`, **escalate to the user** immediately with the remaining review findings and stop.
   - Otherwise, delegate the requested fixes to **`engineer`** (with explicit file assignments), then re-run **Stage 3 (`tester`)** followed by **Stage 4 (`reviewer`)**.
3. Proceed immediately to Stage 5 once `reviewer` outputs **`APPROVED`**.

---

## Stage 5 — Pull Request Creation & Final Summary
Once `reviewer` outputs **`APPROVED`**:
1. **Commit and push** all verified changes on the current feature branch (never commit or push directly to `main`).
2. **Create a Pull Request targeting `main`** (the repository's default branch) via `gh pr create --base main ...` (falling back to `gh api -X POST repos/<owner>/<repo>/pulls` if GraphQL fails). Include in the PR description:
   - Summary of implemented changes and key files/symbols
   - Verification results from `tester` (`lint`, `test`, `build`, runtime checks)
   - Review verdict (`APPROVED`) and fix iterations used
3. **Do NOT auto-merge the PR** — leave it open for GitHub Actions CI verification and explicit user approval/merge (per `AGENTS.md`).
4. Present a concise summary to the user including the **PR link**, covering:
   - What was implemented (key files and symbols)
   - Verification results from `tester` (`lint`, `test`, `build`, runtime checks)
   - Review verdict (`APPROVED`) and number of fix iterations used
   - CI check status (wait for and report the CI result when feasible)
