# Personal Cockpit

A personal task planner with a little structure for every part of your day.

**Open the planner:** https://joaoviriatosantos.github.io/personal-cockpit/

Built in vanilla HTML, CSS and JavaScript, with the same warm neutrals, ink-blue actions and compact cards as [Planning Assistant](https://joaoviriatosantos.github.io/Planning-Assistant/). No installation or build step.

## Important: your task data is public

This repository and its GitHub Pages site are public. **Anyone can read the task JSON files and their Git history.** The personal board selects your file; it does not make it private. Do not put credentials, confidential work, private links or sensitive personal information in tasks. Deleting a task does not remove it from Git history.

Task data is stored only in GitHub, in `data/<your-github-login>.json`. Every change commits directly to `main` using the GitHub REST Contents API. The app does not save task data in localStorage, IndexedDB or an offline cache. It holds the loaded board in memory while you use it.

## Connect GitHub

1. Open [GitHub's fine-grained personal access token settings](https://github.com/settings/personal-access-tokens/new).
2. Choose a descriptive name and an appropriate expiration. Set the resource owner to **joaoviriatosantos**, select **Only select repositories**, and select **personal-cockpit**.
3. Under **Repository permissions**, give **Contents: Read and write**. Metadata read access is included automatically. No other permissions are needed.
4. Generate and copy the token. Open the planner, choose **Connect GitHub**, paste it, and connect.

The app verifies your GitHub login and loads your file. On first connection, it creates an empty board with BitTights, Riskrollers, Stakeholders, Personal and Others.

**Remember token on this device** is checked by default. Only the token is remembered, unencrypted, in browser localStorage; task data is never stored there. Uncheck it on shared devices. If browser storage is unavailable, the app reports it and keeps the connection in memory only. Never paste your token into a task or send it in chat.

Use your account button (for example, **@your-login**) to reconnect or **Disconnect**. Disconnect removes the remembered token and clears the board from memory. To invalidate the credential itself, revoke it in GitHub token settings. Reconnect when a token expires. You need to connect separately on each device.

This v1 is for the repository owner's personal use. Another user needs write access to this repository and a token authorized for it; a public repository alone does not give visitors write access. Files are separated by authenticated login, but collaborators with repository write access can edit all files. Shared/team boards are not implemented yet.

## Use the board

- **Sections:** the five defaults appear as side-by-side columns. Use **+ Section** to add one, **Edit** to rename or choose its position, and the heading's drag handle to reorder. Deleting a section asks for confirmation and deletes every task in it, including hidden completed tasks. You can delete all sections and add new ones.
- **Tasks:** use **+ Task** or a column's **+ Add task**. Click a card's title to edit or delete it. Give it a title, any number of **Products**, notes, optional SLA/due date, priority and effort. Priority and effort default to medium; no due date is required.
- **Types:** use **Types** in the toolbar to add, edit or delete saved types. Each has an emoji and description (for example, ✉️ Read messages). Editing the emoji updates affected tasks; deleting confirms and clears it on all affected tasks, including completed tasks. The compact **Type** dropdown beside Title selects a saved type or None.
- **Products:** a task can have no product, one or several. Open the compact **Products** dropdown beside Priority and Effort, then check GBM, GBMUI, TTS, TTUI or any product used before. Type a new product name and choose **Add** (or press Enter) to add it. Cards show every product as its own badge.
- **Links:** add multiple links with optional titles. Jira, Confluence, Slack and Figma get automatic service badges; other links get a generic badge. Only HTTP/HTTPS links without embedded credentials are accepted.
- **SLA:** more than three calendar days remaining is neutral; one to three days is amber; due today or overdue is red. Dates use your device's local calendar, not working days or 24-hour intervals. Completed cards stay neutral.
- **Ordering:** tasks rank by a combined score: priority High=3, Medium=2, Low=1 minus effort Low=1, Medium=2, High=3. Higher scores come first; ties use higher priority, then newest first. Order: High/Low; High/Medium, Medium/Low; High/High, Medium/Medium, Low/Low; Medium/High, Low/Medium; Low/High. New tasks lead their matching tie group. Drag between sections or change Section in the editor; manual task reordering and Position are no longer available.
- **Completion:** check a task to complete it. Completed tasks disappear unless **Show completed** is checked; uncheck a completed task to reopen it.
- **Task type filter:** open **Task types** beside Search and select one or more emojis to show tasks of any selected type. Options come from all tasks on your board, including completed tasks. **No type** selects tasks without an emoji; **All types** clears the filter. Equivalent text/emoji presentation variants (such as ✉ and ✉️) count as the same type.
- **Search:** searches title, every product, task emoji, notes, priority, effort, SLA and context link titles/URLs. Search, task type and show-completed filters work together and never change saved order. All filter state stays in memory and resets on page reload.

On smaller screens the columns scroll horizontally. Desktop Chrome, Edge, Firefox and Safari are the primary targets. There is no offline editing.

## Saving and recovery

Every task/section change immediately saves one JSON commit to GitHub. **Saving…** means a request is in progress; **✓ Saved** with a brief green outline means GitHub confirmed the write. Editing pauses during saves. **GitHub synced** means the board has loaded from GitHub.

**Refresh** fetches the latest file directly from GitHub, bypassing Pages caching. The app also refreshes when you return to its window, unless a dialog is open. SLA colours update when the calendar day changes.

- **Another device changed the file:** the SHA conflict warning reloads the latest plan and discards your failed change. Redo that change. The app never merges or replays it automatically.
- **Network/permissions failure:** the attempted change remains in memory, **Not saved** and the error remain visible, and editing pauses. Choose **Retry** after restoring connectivity or permissions. Retry checks whether the previous request already succeeded before writing again. A different remote file triggers the conflict behaviour.
- **Invalid/newer JSON:** editing stays locked and the original file is not overwritten. Update the app or recover a valid file using GitHub history. A failed read never silently becomes an empty editable board.

The browser warns before leaving with an unsaved change. Closing the page or confirming a disconnect/reconnect still discards that in-memory change. Do not close the page while a failed save is waiting for Retry.

The JSON format is versioned. Current format: **3**. Version-1 and version-2 files migrate safely: existing emojis become saved types, legacy tie order is kept, and each task's single product becomes its first product. Older app versions cannot overwrite version 3; reload the page (Cmd+Shift+R) if an old copy reports a newer format. Technical limits: 1 MiB JSON, 100 sections/types, 5,000 tasks, 30 links per task, 300-character titles, up to 20 products per task, 100-character product/section names, 64-character single emojis, 20,000-character notes, 200-character type descriptions/link titles and 4,000-character URLs. Validation errors are shown explicitly.

## Development

Serve this directory with `python3 -m http.server 8765`, then open http://localhost:8765/. There are no dependencies or package manifest.

With Node.js 18 or newer:

```sh
node --test tests/*.test.cjs
node --check core.js && node --check github.js && node --check app.js
```

Tests use synthetic data and mocked API responses, not real personal JSON or credentials. Contributor rules are in [AGENTS.md](AGENTS.md); architecture and data invariants are in [STRUCTURE.md](STRUCTURE.md).

## Hosting

GitHub Pages is configured for **Deploy from a branch → main → / (root)**. Push app updates directly to `main` after verification. The site publishes the app; task reads/writes always go straight to GitHub's API. Files created through the app are deployed publicly with the rest of the repository.