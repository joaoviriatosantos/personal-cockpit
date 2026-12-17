# Structure

Architecture and saved-data invariants. User instructions belong in README; contributor rules belong in AGENTS.

## Architecture

The application is a dependency-free static GitHub Pages site. Three classic scripts load in order: `core.js`, `github.js`, `app.js`. Guarded CommonJS exports let Node tests exercise the same core and persistence code without a browser.

| File | Responsibility |
|---|---|
| `index.html` | Toolbar, view controls, connection welcome, status/error areas, board and reusable dialog; restrictive CSP. |
| `styles.css` | Reference theme, compact task columns/cards, responsive overflow, dialog/form styling, save feedback, reduced motion. |
| `icon.svg` | Local brand/favicon asset; no external image requests. |
| `core.js` | Defaults, version checks, normalization, serialization, validation, calendar dates/SLA, safe URLs, service classification, Product suggestions, emoji validation/type grouping, filters and immutable ordering. |
| `github.js` | API client, Unicode-safe base64, authenticated account, per-person file load/create, SHA writes, retry/conflict handling and connection epoch guards. |
| `app.js` | DOM/form helpers, task/section editing and deletion, rendering, dragging and accessible moves, filters, token UI/storage and startup wiring. |
| `tests/core.test.cjs` | Synthetic pure model, version, date, URL, filtering and ordering regressions. |
| `tests/github.test.cjs` | Mocked authenticated reads/writes, missing files, format rejection, Unicode, conflicts, failed retries and stale connections. |
| `.github/workflows/checks.yml` | Node tests, syntax and whitespace checks on pushes/PRs to main. |
| `data/<github-login>.json` | Live personal task file created and edited only by the app/user. Never a code-test fixture. |

The visual tokens match Planning-Assistant: background `#f5f4f1`, white surfaces, border `#dfddd7`, text `#1f2125`, muted `#6b6e74`, accent `#2c5a85`, accent-soft `#e8eef4`, okay `#2f7a4f`, warning `#a8701c`, danger `#b4372f`, radius `7px`.

## Version 1 schema

```json
{
  "version": 1,
  "owner": "example-user",
  "sections": [{ "id": "section-1", "name": "BitTights" }],
  "tasks": [{
    "id": "example-task",
    "sectionId": "section-1",
    "title": "Example task",
    "label": "GBM",
    "emoji": "✉️",
    "links": [{ "title": "Context", "url": "https://example.com/context" }],
    "sla": "2026-12-21",
    "priority": "medium",
    "effort": "medium",
    "notes": "",
    "done": false
  }]
}
```

Section and task arrays carry manual order. Stable IDs maintain membership after section rename/reorder. `moveTask()` inserts relative to a real task ID, not a filtered DOM index, so hidden/completed/search/type-filtered cards retain order. App-created IDs use `crypto.randomUUID()`.

`label` remains the saved field for the UI's **Product**, preserving compatibility. Optional `emoji` is a single Unicode grapheme containing an emoji, validated with `Intl.Segmenter` and Unicode properties; compound emojis, flags and keycaps are supported. Missing emoji normalizes to an empty string. This additive optional field remains format version 1: prior code already preserves extension fields and compatible files do not need a version bump.

`taskTypes()` derives choices from all tasks, including completed ones and tasks with no type. `emojiKey()` ignores the emoji-presentation variation selector when grouping/filtering, without changing the saved/displayed emoji. `visibleTasks()` combines selected types (OR), search and completion filters (AND). No selected types means all tasks; the empty-string type selects untyped tasks. Type choices update after edits; selections whose last matching task is deleted/retagged are removed. DOM checkbox choices retain focus across filter-only renders.

`normalizePlan()` validates before filling missing optional fields. Unversioned supported input upgrades to version 1. A missing owner is filled from the authenticated login; a conflicting owner is rejected. Version checks happen before normalization and serialization. Future/malformed explicit versions, malformed record types, duplicate IDs, orphan tasks, invalid calendar dates/enums/links and excessive sizes reject the whole document. Optional levels default to medium, text to empty, links to empty and completion to false.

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
- Task priority/effort are high/medium/low, default medium; SLA is optional date only. Product is free text with fixed and previously used suggestions.
- Optional task type emoji appears before the card title. In the task editor, a compact dropdown sits immediately left of Title on the same row, with None, common/previously used emojis and Custom… for single-emoji entry. Existing/custom types remain selected on edit; changing to None or a preset disables the hidden custom field.
- Open/done checkbox; completed hidden by default; show-completed/search/multi-select task types are unsaved view preferences.
- SLA uses local calendar-day ordinals: absent or above three days neutral, one to three amber, today/overdue red. Completed cards neutral; daily timer and foreground rendering update colours.
- Drag onto a card to insert before it; onto column space to append. Task editing includes Section and Position selectors for keyboard-accessible moving/reordering; there is no visible Move button on cards. Section editing also provides exact positioning.
- Saving is immediate and GitHub-confirmed, with Saving… then ✓ Saved and a brief green outline. Non-conflict failures retain the attempted edit in memory, show Retry and pause editing. Conflict reload never auto-replays.
- Safe HTTP/HTTPS links only, no embedded credentials; no external service icons. Task/user strings are DOM text, not HTML.
- No browser task persistence, offline editing, external dependencies or build step.
