# Contributor rules

Read `STRUCTURE.md` for architecture and invariants, then `README.md` for user-facing behaviour before changing the app.

## Changes

- Keep it dependency-free: vanilla HTML/CSS/JS, no framework, package manifest or build step. Reuse `h()`, form helpers, `commit()` and the reference theme rather than adding competing patterns.
- Keep pure model, validation, date and ordering logic in `core.js`; API/state-machine work in `github.js`; DOM and user interaction in `app.js`.
- Never reverse a deliberate behaviour recorded in `STRUCTURE.md` without user approval.
- Update README with user-visible changes and STRUCTURE with feature, schema or architecture changes in the same commit. AGENTS holds working rules, not duplicate feature documentation.
- Preserve accessibility: labelled fields, real buttons and checkboxes, dialog focus, status/error announcements, keyboard alternatives to dragging, reduced motion and horizontal overflow.

## Protect data and tokens

- `data/*.json` is live user data, not code or fixtures. Never inspect, rewrite, reformat or commit those files from coding tasks unless explicitly requested. Tests must use synthetic in-memory data.
- Never save task data to browser storage or caches. Only the GitHub token may be persisted in localStorage. Do not add service workers, offline queues or browser task backups.
- Preserve version checks and JSON invariants on every read and write. Reject newer or malformed data without overwriting it. Preserve unknown extension fields through compatible transformations.
- Write only with the loaded SHA; do not bypass conflict checks, auto-merge, replay a conflicting edit or silently reset failed loads to defaults.
- Keep failures visible and editing paused until resolved. Retry must reconcile ambiguous requests before saving again.
- Do not log tokens, expose them in URLs/DOM, embed them in source or send them to user-provided links. Keep API requests restricted to api.github.com, safe HTTP/HTTPS links, escaped text rendering and the CSP.
- This is a public repository: avoid confidential information in docs, test fixtures and screenshots. Task deletion does not erase Git history.

## Validation

Use Node.js 18 or newer, without installing dependencies:

```sh
node --test tests/*.test.cjs
node --check core.js && node --check github.js && node --check app.js
git diff --check
```

For browser-facing changes, serve the worktree locally and exercise the real page with synthetic API responses. Check desktop layout, narrow-screen overflow, CRUD, filters with reordering, completion, connection/disconnect, save feedback and failure recovery. Never use a real token or write real task files for automated checks. Stop temporary preview servers afterwards.

## Git and publishing

Use the configured identity and app-managed session branch. Never force-push. Before an authorized publish, fetch and reconcile `origin/main` so app changes cannot overwrite commits created by the live planner.

Publish directly to `main` only when authorized. Do not open a pull request or push another remote branch unless the user asks. GitHub Pages deploys main/root.
