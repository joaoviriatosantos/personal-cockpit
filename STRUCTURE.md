# Structure

Architecture and saved-data invariants. User instructions belong in README; contributor rules belong in AGENTS.

## Architecture

The application is a dependency-free static GitHub Pages site. Three classic scripts load in order: `core.js`, `github.js`, `app.js`. Guarded CommonJS exports let Node tests exercise the same core and persistence code without a browser.

| File | Responsibility |
|---|---|
| `index.html` | Toolbar, view controls, connection welcome, status/error areas, board and reusable dialog; restrictive CSP. |
| `styles.css` | Reference theme, compact task columns/cards, responsive overflow, dialog/form styling, save feedback, reduced motion. |
| `icon.svg` | Local brand/favicon asset; no external image requests. |
| `core.js` | Defaults, version checks, normalization, serialization, validation, calendar dates/SLA, safe URLs, service classification, product-list normalization/suggestions, emoji validation/type grouping, filters and immutable ordering. |
| `github.js` | API client, Unicode-safe base64, authenticated account, per-person file load/create, SHA writes, retry/conflict handling and connection epoch guards. |
| `app.js` | DOM/form helpers, task/section editing and deletion, rendering, dragging and accessible moves, filters, token UI/storage and startup wiring. |
| `tests/core.test.cjs` | Synthetic pure model, version, date, URL, filtering and ordering regressions. |
| `tests/github.test.cjs` | Mocked authenticated reads/writes, missing files, format rejection, Unicode, conflicts, failed retries and stale connections. |
| `.github/workflows/checks.yml` | Node tests, syntax and whitespace checks on pushes/PRs to main. |
| `data/<github-login>.json` | Live personal task file created and edited only by the app/user. Never a code-test fixture. |

The visual tokens match Planning-Assistant: background `#f5f4f1`, white surfaces, border `#dfddd7`, text `#1f2125`, muted `#6b6e74`, accent `#2c5a85`, accent-soft `#e8eef4`, okay `#2f7a4f`, warning `#a8701c`, danger `#b4372f`, radius `7px`.

## Version 2 schema

```json
{
  "version": 3,
  "owner": "example-user",
  "types": [{ "id": "type-1", "emoji": "✉️", "description": "Read messages" }],
  "sections": [{ "id": "section-1", "name": "BitTights" }],
  "tasks": [{
    "id": "example-task",
    "sectionId": "section-1",
    "title": "Example task",
    "products": ["GBM", "TTS"],
    "emoji": "✉️",
    "createdAt": 1797500000000,
    "links": [{ "title": "Context", "url": "https://example.com/context" }],
    "sla": "2026-12-21",
    "priority": "medium",
    "effort": "medium",
    "notes": "",
    "done": false
  }]
}
```

Section arrays carry manual order. Tasks rank by combined priority-minus-effort score descending (priority High=3/Medium=2/Low=1; effort Low=1/Medium=2/High=3), then higher priority, then descending createdAt. New tasks use Date.now(); migrated tasks receive deterministic descending ordinals preserving legacy ties. Editing/moving retains createdAt. Stored task array order does not control display. App-created IDs use crypto.randomUUID().

Tasks store `products`: an ordered list of up to 20 trimmed names, deduplicated case-insensitively (first spelling kept). Versions 1–2 stored one `label`; migration prepends it to any existing `products` list and drops `label`, so no product is lost. Version 3 rejects tasks that still carry `label`. Types store unique IDs, single-grapheme emojis and descriptions. Version 1 migrates default/common and custom task emojis to managed types; version 2 and later require a type list and rejects unknown task types. Type edits replace affected task emojis; deletions clear them after confirmation. Version bumps protect managed data from stale older apps. Products use a compact multi-select (`<details>` with checkboxes and an Add input; Enter adds, Escape closes); a name typed but not added is still saved on submit.

`taskTypes()` derives filter choices from all tasks. `emojiKey()` ignores presentation selectors. `visibleTasks()` combines type/search/completion filters and automatic ranking without mutating data.

`normalizePlan()` validates before filling optional fields and migrating to version 2. Missing owner is filled from authenticated login. Future/malformed versions, duplicate IDs/emojis, invalid types/timestamps, orphan tasks and invalid dates/enums/links reject the document. Optional levels default medium, text empty, links empty, completion false.

Unknown extension fields are preserved at document, section, task and link levels. Read/write operations use `parsePlan()` / `serializePlan()`, including UTF-8 byte-size checks. No newer document is normalized into an editable old-format plan.

## GitHub persistence state machine

`GitHubStore.state` carries status, login, in-memory plan, loaded SHA and user-facing message; it never contains the token. `token` is kept separately for API requests. `pending` holds one in-memory attempted document and its base SHA until success or conflict recovery. `conflicted` prevents a failed conflict reload from later replaying the edit.

States: disconnected → connecting → loading → ready; a mutation goes ready → saving → ready, or error. Conflict writes go to loading and replace the attempted plan with validated remote data. Reload errors stay locked. All mutations pause editing while non-ready.

Connection uses GET /user, repository-access verification and GET Contents with `ref=main`. A missing file is confirmed against accessible repository metadata before initializing defaults. Invalid data, API failures and incompatible versions are never interpreted as missing data.

Each mutation immediately PUTs the full versioned JSON with `branch: main` and the loaded SHA; creation omits SHA. Responses must confirm `content.sha` before the app announces Saved. There is no debounce/queue that drops intermediate accepted edits. Requests use no-store caching, reject redirects, have a timeout and carry Authorization only to fixed api.github.com endpoints.

409 and SHA-related 422 errors trigger conflict reload and an explicit redo warning; unrelated 422 responses remain errors. Other failed writes keep the attempted change in memory and lock editing. Retry GETs the latest file: an identical plan confirms a previously successful request, a different SHA triggers conflict recovery, otherwise it retries with the known SHA. No blind retries or auto-merge.

Disconnect aborts outstanding requests and increments a connection epoch. Every asynchronous response checks its epoch before affecting state, so stale responses cannot leak one account's plan into another connection. Focus/visibility return refreshes directly from GitHub unless a dialog is open. Beforeunload warns for a pending in-memory change.

The only browser storage key is `personal-cockpit:github-token`. Search/task-type/show-completed filters, all task data, pending saves and connection state are memory-only. The UI reports storage failures rather than claiming a token was remembered/removed.

## Deliberate behaviour

These are confirmed decisions; do not reverse them without asking.

- Public repository and Pages main/root; public JSON/Git history is accepted. No server backend or access-isolated multi-user service.
- File-per-authenticated-login now; no shared/team section or placeholder. Repository collaborators can access all files.
- Five default editable sections: BitTights, Riskrollers, Stakeholders, Personal, Others. Confirm section deletion including hidden tasks; zero sections is allowed.
- Task priority/effort are high/medium/low, default medium; SLA is optional date only. A task has zero or more free-text products, chosen from fixed and previously used suggestions or added new.
- Type dropdown sits left of Title; Types toolbar manages emoji/description records. No Custom option. Products/Priority/Effort have equal compact widths.
- Open/done checkbox; completed hidden by default; show-completed/search/multi-select task types are unsaved view preferences.
- SLA uses local calendar-day ordinals: absent or above three days neutral, one to three amber, today/overdue red. Completed cards neutral; daily timer and foreground rendering update colours.
- Dragging tasks only changes section; same-section drops do not reorder. Task editing has Section, no Position. Section editing still permits positioning.
- Saving is immediate and GitHub-confirmed, with Saving… then ✓ Saved and a brief green outline. Non-conflict failures retain the attempted edit in memory, show Retry and pause editing. Conflict reload never auto-replays.
- Safe HTTP/HTTPS links only, no embedded credentials; no external service icons. Task/user strings are DOM text, not HTML.
- No browser task persistence, offline editing, external dependencies or build step.
