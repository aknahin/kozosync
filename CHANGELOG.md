# Changelog

All notable changes to KoZoSync. Versions follow [semantic versioning](https://semver.org).

While the plugin is pre-1.0, the patch number is bumped for every behavioural change,
including bug fixes.

---

## 0.1.3 — 2026-08-25

### Fixed

- **Nothing was ever matched: the attachment index was always empty.**
  `Zotero.Items.getAll(libraryID, onlyTopLevel, …)` takes **onlyTopLevel** as its
  second argument, and its SQL explicitly excludes anything with a `parentItemID`
  (`xpcom/data/items.js:121-126`). `buildIndex()` passed `true`, intending "include
  child items", so it iterated only top-level items — never a single PDF attachment.
  Every sidecar came back `unmatched` and no annotation could ever be created.
- **Every notification was silently suppressed.** `UI.notify()` guarded on
  `win.Zotero_ProgressWindow`, a global that does not exist anywhere in Zotero; the
  real constructor is `Zotero.ProgressWindow` (`xpcom/progressWindow.js:103`). The
  guard was always true, so the function returned before showing anything. Combined
  with the bug above, a sync ran, matched nothing, and reported nothing — visually
  identical to the menu command doing nothing at all.

### Changed

- `UI.notify()` now writes to the debug log **before** the window guard, so a result
  is always recorded even when no popup can be shown.
- `buildIndex()` logs how many keys and citation keys it indexed, and raises a visible
  error when it finds no PDF attachments at all.
- The summary distinguishes "no sidecars on the server" from "sidecars found but none
  matched", and in the latter case names Better BibTeX as the likely cause — a sidecar
  named after a citation key (`zhangCypressVLSIInspiredPCB2025.sdr.json`) can only be
  resolved through BBT's `KeyManager`.
- Better BibTeX key loading now validates each record and logs the count, instead of
  failing quietly into an empty map.

### Added

- Three regression tests: `getAll` is never called with `onlyTopLevel=true`, no
  reference to the non-existent progress-window global, and `notify()` logs before
  its window guard.

---

## 0.1.2 — 2026-08-25

### Fixed

- **Menus never appeared when the plugin was installed into a running Zotero.**
  Zotero calls `onMainWindowLoad` only from its `onOpenWindow` listener
  (`xpcom/plugins.js:93-108`), so a window that was already open when the plugin
  started never received it. `Triggers.register()` now sweeps
  `Zotero.getMainWindows()` and installs its menus into every open window.
  Previously the Tools and right-click commands were invisible until Zotero was
  restarted.

### Changed

- The right-click **Sync highlights from KoZoSync** entry now hides itself when the
  selection contains no PDF, instead of always showing.
- The `popupshowing` listener backing that entry is now torn down on shutdown, so
  repeated enable/disable cycles no longer stack listeners.

---

## 0.1.1 — 2026-08-25

### Fixed

Four independent bugs in the preferences pane, each of which alone made it look like
the settings silently did nothing.

- **`--` inside an XML comment.** Illegal in XML, so the pane markup failed to parse
  entirely and nothing rendered.
- **`onload` on the root element never fires.** Zotero parses a pane into a fragment
  and appends it; there is no document load. The initialiser never ran, so saved
  values were never read back into the fields — which is why settings looked lost on
  reopening the pane even when they had been stored.
- **Inline event handlers are never wired up.** Zotero rewires `oncommand` only
  (`preferences/preferences.js:392`), never `onclick`/`onchange` on HTML elements. The
  **Test connection** button had no listener attached and did nothing at all.
- **The plugin namespace was unreachable from the pane.** Pane scripts run inside a
  `Cu.Sandbox` (`preferences/preferences.js:313-320`) that cannot see the plugin's
  globals, so every `KoZoSync.*` call threw. The namespace is now exposed as
  `Zotero.KoZoSync`.

### Changed

- Plain settings are now bound with Zotero's own `preference="…"` attribute, which
  populates fields on load and saves them on every keystroke. This replaced the
  hand-written save/load path entirely.
- Added a password status line (`✓ Password saved for …` / `No password saved yet`).
  The password lives in the OS keychain rather than in prefs, so it cannot use the
  automatic binding, and an empty field was indistinguishable from a lost setting.
- The password field now clears after saving instead of showing placeholder dots.
- `testConnection()` reports failures inline instead of throwing into the console.
- The periodic interval is saved manually and clamped to 5–1440 minutes, avoiding a
  string being written into an integer pref by the automatic binding.

### Added

- Five regression tests covering exactly these failures: no `--` in XML comments, no
  inline handlers, every bound pref has a default, no bare `KoZoSync.` reference in
  pane code, and `Zotero.KoZoSync` is exported by bootstrap.

---

## 0.1.0 — 2026-08-25

Initial build. One-way sync: KOReader → Zotero.

### Added

- **WebDAV client** (`PROPFIND` + `GET` only, no upload path in the codebase) with
  percent-decoded hrefs, collection filtering, and a short request timeout.
- **Credential storage** in the OS keychain via `Services.logins`, following Zotero's
  own WebDAV sync. Nothing secret is written to `prefs.js`.
- **Sidecar parsing** with de-duplication on `(page, datetime, text)`. KOReader writes
  every highlight twice; the reference file holds 16 entries for 8 real highlights.
- **Attachment matching** — a two-key index (real filename plus a name derived from
  the parent's metadata) with a Better BibTeX citation-key fast path, a prefix
  fallback for Zotero's 100-character title truncation, and explicit
  `ambiguous`/`unmatched` outcomes that are reported rather than guessed.
- **Coordinate transform** `rect = [x, H−(y+h), x+w, H−y]`, verified to the point
  against a PDF carrying both KOReader and Zotero annotations of the same line.
- **Page geometry** read from `/MediaBox`, preferring an open reader when available.
  Rotated pages and non-uniform page boxes are skipped and reported rather than
  guessed, since a wrong page height misplaces highlights.
- **Idempotent merge** with a persistent link map plus inspection of existing
  annotations, so a passage highlighted in both Zotero and KOReader is adopted rather
  than duplicated.
- **Four trigger modes**, each independently toggleable: on reader open, manual on
  selected items, bulk over the library, and periodic.
- **Sync report** listing ambiguous and unmatched files by name.
- Unit and integration test suites running against real fixtures and the real library.

### Known limitations

- One-way only. Write-back is deliberately absent: KOReader's `pos0`/`pos1` fields
  cannot be reconstructed from Zotero rectangles, and a malformed sidecar would
  destroy reading that is hard to redo.
- Deletions are not propagated.
- Sidebar ordering of imported annotations may differ from natively-made ones; page
  position is exact.
