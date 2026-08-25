# KOReader highlights → Zotero PDF matching

How a KOReader highlight sidecar exported to Koofr WebDAV is resolved back to the
Zotero attachment it came from, plus the verified WebDAV access details.

Reference pair used throughout:

| Side | Value |
|---|---|
| Koofr (WebDAV) | `Kindle/Highlights/Zhang_et_al._-_2025_-_Cypress_VLSI-Inspired_PCB_Placement_with_GPU_Acceleration.sdr.json` |
| Zotero (disk) | `~/Zotero/storage/G6HJZN6N/Zhang et al. - 2025 - Cypress VLSI-Inspired PCB Placement with GPU Acceleration.pdf` |
| Zotero attachment key | `G6HJZN6N` |
| Zotero parent item key | `SV5PHETE` (DOI `10.1145/3698364.3705346`) |

---

## 1. WebDAV access (verified 2026-08-25)

- Base URL: `https://app.koofr.net/dav/Koofr/` — **already includes the `Koofr` root**, so
  paths are relative to it: `Kindle/Highlights/<file>`, not `Koofr/Kindle/...`.
- Auth: HTTP Basic, username = Koofr account email, password = a Koofr **app password**
  (not the account password). Keep it out of source — read from env / OS keychain.
- Server speaks WebDAV class 1: `PROPFIND` with `Depth: 1` returns `207 Multi-Status`;
  `GET` on a file returns `200`.

Listing the folder:

```bash
curl -s -u "$KOOFR_USER:$KOOFR_APP_PASSWORD" \
  -X PROPFIND -H 'Depth: 1' \
  "https://app.koofr.net/dav/Koofr/Kindle/Highlights/"
```

`<d:href>` values come back **percent-encoded** — decode before use. The folder itself is
the first entry in the response; skip any href equal to the request path.

Fetching one file:

```bash
curl -s -u "$KOOFR_USER:$KOOFR_APP_PASSWORD" \
  "https://app.koofr.net/dav/Koofr/Kindle/Highlights/Zhang_et_al._-_2025_-_Cypress_VLSI-Inspired_PCB_Placement_with_GPU_Acceleration.sdr.json"
```

Verified: `200`, 13,501 bytes, SHA-256 identical to the local sample copy.

### Sidecar JSON shape

Top level is a **flat array** of highlight objects. Fields actually present:

```
text, note?, chapter, page, pageno, color, drawer,
datetime, datetime_updated?, pboxes[], pos0{}, pos1{}
```

**Every highlight appears twice.** The sample has 16 array entries = 8 real highlights;
the duplicate differs only in JSON key ordering (`pos0`/`pos1`/`pboxes` reordered), not in
values. Dedupe before import, keying on `(page, datetime, text)` — that triple was unique
across the sample. Prefer the copy that carries `datetime_updated` when they differ.

---

## 2. The matching rule

The sidecar name is derived from the PDF filename **as it existed on the e-reader**, which
is the Zotero filename with spaces turned into underscores. Do **not** try to rebuild the
name from Zotero metadata — see the failure cases below. Instead normalize both sides to a
comparable key.

### Step 1 — strip the sidecar suffix

Remove a trailing `.sdr.json`, `.sdr.lua`, or `.sdr` (KOReader keeps sidecar data in a
`<basename>.sdr` directory; the exporter flattens it to `<basename>.sdr.json`).

### Step 2 — normalize to a match key

Applied identically to the stripped sidecar name and to each Zotero attachment filename
(with `.pdf` removed):

1. Unicode `NFKD`, then drop combining marks.
   Required: one file in the library is `…Multi-Agent Pathﬁnding.pdf` with a **ﬁ ligature**
   (U+FB01) that KOReader wrote as plain `fi`. NFKD makes both `fi`.
2. Lowercase.
3. Fold typographic dashes (`‐ ‑ ‒ – — ― −`) to `-` and curly quotes to `'`.
4. Replace every run of non-`[a-z0-9]` with a single space — this is what collapses
   `_` vs ` `, drops `.` after `al`, and drops `:` / `,` differences.
5. Trim and collapse whitespace.

Result for the reference pair, from both sides:

```
zhang et al 2025 cypress vlsi inspired pcb placement with gpu acceleration
```

### Step 3 — look up

Build a `Map<normalizedKey, attachment[]>` over all PDF attachments once, then look up.
Resolve the outcome as:

- **1 hit** → matched.
- **0 hits** → fall back to prefix match: find keys where one is a prefix of the other and
  the shared prefix is ≥ 60 chars. This covers Zotero's filename truncation (see below).
  Accept only if exactly one candidate survives.
- **>1 hits** → ambiguous; surface to the user rather than guessing.

### Verification run

Indexed all 139 PDFs under `~/Zotero/storage` (295 storage dirs; most hold snapshots or
non-PDF attachments):

- Reference sidecar → exactly **1** hit, the correct attachment.
- Normalized-key collisions across the whole library: **1**, and it is a genuine duplicate
  (`Design007-June2025.pdf` filed under both `4RC6H69X` and `IX3RQARY`) — not a rule defect.
- Ligature case resolved correctly through NFKD.

---

## 3. Why the filename is the primary key, not the metadata

The filename is lossy relative to the item record, in ways that are not reversible:

- **Punctuation is dropped.** Title `Cypress: VLSI-Inspired PCB Placement with GPU
  Acceleration` → filename `Cypress VLSI-Inspired PCB Placement with GPU Acceleration`.
  The colon is gone, so title→filename is one-way.
- **Titles are truncated.** e.g. `Montoya Magaña et al. - 2026 - Deep Learning Algorithms
  for Defect Detection on Electronic Assemblies A Systematic Literature Revi.pdf` — cut
  mid-word. The truncation is baked into the file that reached the e-reader, so both sides
  carry it identically; matching on filename is *more* reliable than matching on title.
- **Creator strings can be junk.** One entry begins `School of Electronics and Information
  Engineering, Shenzhen Polytechnic University, Shenzhen 518055, China. and Wang - 2024 -`
  (202 chars) — a bad import, but it round-trips fine as a filename.
- Filenames follow Zotero's template `{creators} - {year} - {title}`, but year is absent
  when the item has no date (`Helsing and Bruce - A Scalability…pdf`), so the shape is not
  guaranteed.

Match filenames first. Metadata is still worth using as a **second tier** — see
section 6, which measures it — but it cannot be the primary key.

---

## 4. Resolving attachments inside a Zotero plugin

In-process (Zotero 7 bootstrapped plugin) — no SQL, no filesystem walk:

```js
function normalizeKey(name) {
  return name
    .replace(/\.pdf$/i, "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[‐-―−]/g, "-")
    .replace(/[‘’“”]/g, "'")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function stripSidecarSuffix(name) {
  return name.replace(/\.sdr(\.json|\.lua)?$/i, "");
}

async function buildAttachmentIndex(libraryID) {
  const index = new Map();
  const ids = await Zotero.Items.getAll(libraryID, true);   // include child items
  for (const item of ids) {
    if (!item.isPDFAttachment || !item.isPDFAttachment()) continue;
    const filename = item.attachmentFilename;               // "Zhang et al. - 2025 - ….pdf"
    if (!filename) continue;
    const key = normalizeKey(filename);
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(item);
  }
  return index;
}

function resolve(index, sidecarName) {
  const key = normalizeKey(stripSidecarSuffix(sidecarName));
  const exact = index.get(key);
  if (exact?.length === 1) return { status: "matched", item: exact[0] };
  if (exact?.length > 1)   return { status: "ambiguous", items: exact };

  const MIN = 60;
  const near = [];
  for (const [k, items] of index) {
    if (k.length < MIN || key.length < MIN) continue;
    if (k.startsWith(key) || key.startsWith(k)) near.push(...items);
  }
  if (near.length === 1) return { status: "matched-truncated", item: near[0] };
  if (near.length > 1)   return { status: "ambiguous", items: near };
  return { status: "unmatched" };
}
```

Useful properties on a matched attachment item:

- `item.key` → `G6HJZN6N`, which is also the storage directory name.
- `await item.getFilePathAsync()` → absolute path to the PDF.
- `item.parentItem` → the bibliographic item (`SV5PHETE`) to attach annotations under.

### Verifying against the database directly (for scripts, not the plugin)

`itemAttachments.path` stores `storage:<filename>` for stored files (`linkMode = 0/1`);
`items.key` is the storage folder:

```sql
SELECT i.key, ia.path
FROM itemAttachments ia
JOIN items i ON i.itemID = ia.itemID
WHERE ia.contentType = 'application/pdf';
```

Copy `zotero.sqlite` before reading it — Zotero holds a lock while running.

---

## 5. Better BibTeX: what it can and cannot do here

**Short answer: BBT cannot resolve a filename to an item, and your filenames do not come
from BBT.** The underscore observation is right for this one pair but does not generalize.

### Your filenames come from Zotero, not BBT

`extensions.zotero.attachmentRenameTemplate` is **unset** in the profile
(`~/Library/Application Support/Zotero/Profiles/g3tip3ia.default/prefs.js`), so Zotero
falls back to its built-in default:

```
{{ firstCreator suffix=" - " }}{{ year suffix=" - " }}{{ title truncate="100" }}
```

That exactly accounts for the observed shape (`Zhang et al. - 2025 - Cypress…`), the
missing year when an item has no date, and the 100-character title truncation found in
section 3. Nothing in the filename is BBT-derived.

Confirmed by inspecting the installed BBT (v9.0.58,
`better-bibtex@iris-advies.com.xpi`): the string `attachmentRenameTemplate` appears
**zero** times in the extension, and it exposes no attachment-filename API. BBT does not
participate in attachment naming at all.

### BBT's index is keyed by item, not by filename

BBT's store (`citationkey` table: `itemID, itemKey, libraryID, citationKey, pinned`) maps
*items* to keys. There is no filename column and no reverse lookup. Its in-process API is
item-directed too — `KeyManager.get(itemID)`, `.all()`, `.any()`, `.propose()`.

So BBT gives you **item → citekey**. The problem here is **filename → item**, which is the
opposite direction. Section 2's normalization is still required.

Your configured key format is
`auth.lower + shorttitle(3, 3) + year`, which produces keys like `zhangSomeShortTitle2025`
— note that **no part of that string appears in the PDF filename**, so there is nothing to
match on even if you wanted to.

> Caveat on reading BBT's store offline: `~/Zotero/better-bibtex.migrated` is a stale
> snapshot (886 rows, last written Feb 2026) and does **not** contain the reference item
> `SV5PHETE`. There is no live `better-bibtex.sqlite` on disk and no citekey table inside
> `zotero.sqlite`. Read citekeys through the running BBT API, not from disk.

### Why `_` → ` ` alone is not enough

Tested over all 139 PDFs: round-tripping `name → spaces-to-underscores → underscores-to-spaces`
fails for **3** files that contain a *literal* underscore in the Zotero filename:

```
DAC85_509.pdf
pcb_tutorial.pdf
FULL_TEXT.pdf
```

For these, `_` is real data, and blindly swapping it to a space produces a name that
matches nothing. The section 2 rule handles them because it maps `_` and ` ` to the *same*
token rather than rewriting one into the other — it never has to decide which underscores
were originally spaces.

The library also contains `$`, `;`, and `^` in filenames, plus the `ﬁ` ligature — all
neutralized by the same normalization.

### Where BBT is genuinely useful

Not for matching, but for making matching unnecessary going forward:

1. **Self-identifying filenames.** Have the plugin rename attachments to embed the citekey
   (`zhangSomeShortTitle2025 - Zhang et al. - 2025 - Cypress….pdf`) via
   `KeyManager.get()` + `item.renameAttachmentFile()`. A sidecar whose name starts with a
   known citekey is then an exact, collision-free lookup with no normalization at all.
   Since BBT does not hook `attachmentRenameTemplate`, do this from plugin code — do not
   expect `{{ citationKey }}` to work inside Zotero's template.
2. **Stable IDs in exported notes.** Cite the citekey when writing annotations back out.

Until filenames are migrated, keep section 2 as the matcher and treat any citekey prefix as
a fast path checked first.

---

## 6. Title-based matching (Zotero metadata instead of filenames)

Yes, this is buildable, and measured against the real library it is a **useful second tier
— but not a replacement** for section 2. Title *alone* is unusable here; creator + year +
title plus one filter is effectively exact.

### Reconstructing the filename from metadata

Zotero's default rename template can be reproduced from item data:

- **firstCreator** — 1 creator → `Last`; 2 → `Last and Last`; 3+ → `Last et al.`
  Use the primary creator type, falling back to editor, then contributor.
- **year** — first 4-digit year found in the `date` field; **omitted entirely** when absent.
- **title** — truncated to 100 characters.

Joined as `{firstCreator} - {year} - {title}`, then put through the section 2 normalizer.

### Measured accuracy

Over the 134 stored PDF attachments that have a parent and a file present on disk:

| Outcome | Count |
|---|---|
| derived key matches actual filename exactly | **130** |
| mismatch | **4** |

All four mismatches are informative, and three are the *same* root cause:

```
file : DAC85_509.pdf
meta : Finch et al. - 1985 - A Method for Gridless Routing of Printed Circuit Boards
```
→ file was never renamed from its download name. Metadata tier fails; **filename tier wins**
(the sidecar is also called `DAC85_509`).

```
file : Abdulkadir et al. - 2005 - INDOOR GLOBAL PATH PLANNING…
meta : Abdulkadir et al. - 2015 - INDOOR GLOBAL PATH PLANNING…
```
```
file : Ngô - Application of Multi-Objective Genetic Optimization…
meta : Ngô - 2024 - Application of multi-objective genetic optimization…
```
```
file : School of Electronics and Information Engineering, Shenzhen… and Wang - 2024 - …
meta : Wang - 2024 - Research on Automatic PCB Routing Strategy based on Ant Colony Algorithm
```
→ **metadata was edited after the file was named** (year corrected, year added, creator
cleaned up). The filename on the device is frozen at export time; the metadata moved on.

This is the whole argument for running both tiers: they fail on disjoint cases. The
filename tier survives metadata edits; the metadata tier survives file renames.

### Title alone does not work in this library

Normalizing just the title across all 3,859 top-level items:

- distinct normalized titles: **2,300**
- titles shared by more than one item: **1,451**

The reference paper is itself a three-way tie — `W2PUL8PB`, `RVKSFX65`, and `SV5PHETE` all
carry the title *Cypress: VLSI-Inspired PCB Placement with GPU Acceleration*. A title-only
matcher would have to guess.

### The filter that makes it exact

Restrict candidates to items that **actually have a PDF attachment**. The duplicates in
this library are metadata-only stubs from repeated searches and imports; they carry no
file. On the reference tie:

```
W2PUL8PB  pdf_attachments=0
RVKSFX65  pdf_attachments=0
SV5PHETE  pdf_attachments=1   ← the one you want
```

Across every colliding derived key in the library:

- collisions reduced to exactly one candidate by this filter: **46**
- collisions still ambiguous afterwards: **0**

That filter alone removes all metadata-tier ambiguity in the current library.

### Recommended design: one index, two keys per attachment

Rather than two separate passes, index **each PDF attachment under both** its real filename
key and its metadata-derived key. A sidecar matches if it hits either. Metadata-only
duplicate items never enter the index, because the index is built from attachments.

Measured over all 350 PDF attachment rows:

| Index | Keys pointing at >1 attachment |
|---|---|
| filename only | 7 |
| filename + derived (union) | 10 |

The 10 break down as **6 genuine duplicates** (same paper attached under two different
items) and **4 same-parent** cases — one bibliographic item carrying several PDFs, which
all derive an identical metadata key. Handle those two differently:

- **same parent** → prefer the filename-tier hit; if only the derived key matched, fall
  back to the item's primary/first attachment, or ask.
- **different parents** → a real library duplicate. Surface it; do not guess.

```js
function deriveNameFromMetadata(item) {          // item = the PARENT item
  const creators = item.getCreators();
  const primary = Zotero.CreatorTypes.getPrimaryIDForType(item.itemTypeID);
  let names = creators.filter(c => c.creatorTypeID === primary).map(c => c.lastName);
  if (!names.length) names = creators.map(c => c.lastName);

  let firstCreator = "";
  if (names.length === 1) firstCreator = names[0];
  else if (names.length === 2) firstCreator = `${names[0]} and ${names[1]}`;
  else if (names.length > 2) firstCreator = `${names[0]} et al.`;

  const year = (item.getField("date") || "").match(/\b(1[5-9]\d{2}|20\d{2})\b/)?.[1] ?? "";
  const title = (item.getField("title") || "").slice(0, 100);

  return (firstCreator ? firstCreator + " - " : "")
       + (year ? year + " - " : "")
       + title;
}

async function buildIndex(libraryID) {
  const index = new Map();
  const add = (key, item) => {
    if (!key) return;
    if (!index.has(key)) index.set(key, new Set());
    index.get(key).add(item);
  };
  for (const item of await Zotero.Items.getAll(libraryID, true)) {
    if (!item.isPDFAttachment?.()) continue;
    add(normalizeKey(item.attachmentFilename || ""), item);   // tier 1
    const parent = item.parentItem;
    if (parent) add(normalizeKey(deriveNameFromMetadata(parent)), item);  // tier 2
  }
  return index;
}
```

Resolution order stays as in section 2 — exact, then the ≥60-char prefix fallback for
truncation — with one addition: when a key yields several attachments, apply the
same-parent / different-parent split above before reporting `ambiguous`.

### One more reason the filename tier stays primary

`itemAttachments.path` records the filename **even when the file has not been downloaded
locally**. Of 354 PDF attachment rows, 51 are stored-but-not-present and 152 are linked
files pointing outside `~/Zotero/storage`. The filename tier matches all of them from the
database alone; a matcher that walks the storage directory would miss 203 of 354.

---

## 7. Open points

- Attachments stored as **linked files** (`linkMode = 2`) keep an absolute or
  base-directory-relative path in `itemAttachments.path`; take the basename before
  normalizing. The current library has 151 such rows, so this path matters.
- KOReader `pageno`/`page` are 1-based and both present in the sample; confirm they can
  diverge (they can, for reflowable formats) before trusting either for PDF page anchoring.
- `pboxes` are in PDF user-space points with a top-left origin — this needs confirming
  against a rendered page before converting to Zotero annotation rects.
- No `pageno`→Zotero `pageLabel` mapping is attempted yet.
- The metadata tier reproduces Zotero's *default* rename template. If
  `attachmentRenameTemplate` is ever set in prefs, `deriveNameFromMetadata` must be
  updated to match it or the tier silently degrades.
- 6 different-parent collisions are genuine duplicate items in the library; worth
  cleaning up in Zotero rather than coding around.
- If attachments are migrated to citekey-prefixed filenames, existing sidecars on
  Koofr keep the old names — the matcher must support both schemes during transition.
