"use strict";

// Sidecar filename -> Zotero PDF attachment.
//
// The rules and their justification live in MATCHING.md. In short: index every PDF
// attachment under BOTH its real filename and a name derived from its parent's
// metadata, because those two keys fail on disjoint cases -- the filename key
// survives metadata edits, the metadata key survives file renames.
//
// Pure -- unit-testable under Node.

var KoZoSync = globalThis.KoZoSync || (globalThis.KoZoSync = {});

// Zotero truncates long titles, so a sidecar can be longer than the stored filename.
// Only trust a prefix match once there is enough shared text to be meaningful.
const MIN_PREFIX = 60;

KoZoSync.Matcher = {
	MIN_PREFIX,

	createIndex() {
		return { byKey: new Map(), byCitekey: new Map() };
	},

	/** Index one attachment under a name (filename or metadata-derived). */
	addEntry(index, name, item) {
		const key = KoZoSync.Util.normalizeKey(name);
		if (!key) return;
		if (!index.byKey.has(key)) index.byKey.set(key, []);
		const bucket = index.byKey.get(key);
		if (!bucket.some(x => x.key === item.key)) bucket.push(item);
	},

	addCitekey(index, citekey, item) {
		if (citekey) index.byCitekey.set(citekey, item);
	},

	/**
	 * Reproduce Zotero's DEFAULT attachment rename template:
	 *   {{ firstCreator suffix=" - " }}{{ year suffix=" - " }}{{ title truncate="100" }}
	 *
	 * If a user has set extensions.zotero.attachmentRenameTemplate, this tier
	 * silently degrades -- it does not become wrong, just less likely to hit, and
	 * the filename tier still carries the match.
	 */
	deriveName({ creators, date, title }) {
		let firstCreator = "";
		const names = (creators || []).filter(Boolean);
		if (names.length === 1) firstCreator = names[0];
		else if (names.length === 2) firstCreator = `${names[0]} and ${names[1]}`;
		else if (names.length > 2) firstCreator = `${names[0]} et al.`;

		const year = (String(date || "").match(/\b(1[5-9]\d{2}|20\d{2})\b/) || [])[1] || "";
		const shortTitle = String(title || "").slice(0, 100);

		return (firstCreator ? firstCreator + " - " : "")
			+ (year ? year + " - " : "")
			+ shortTitle;
	},

	/**
	 * Resolve a sidecar filename to one attachment.
	 *
	 * Never guesses. A key shared by attachments of DIFFERENT parents is a genuine
	 * library duplicate and is reported as ambiguous; a key shared by attachments of
	 * the SAME parent just means one item holds several PDFs, and the first is used.
	 */
	resolve(index, sidecarName) {
		const base = KoZoSync.Util.stripSidecarSuffix(KoZoSync.Util.basename(sidecarName));

		// Fast path: the sidecar is named after a Better BibTeX citation key.
		// Exact string compare, no normalization needed.
		const viaCitekey = index.byCitekey.get(base);
		if (viaCitekey) return { status: "matched-citekey", item: viaCitekey };

		const key = KoZoSync.Util.normalizeKey(base);
		if (!key) return { status: "unmatched", key };

		const exact = index.byKey.get(key);
		if (exact && exact.length) return this._settle(exact, key, "matched");

		// Fall back to prefix matching for Zotero's 100-char title truncation.
		if (key.length >= MIN_PREFIX) {
			const near = [];
			for (const [candidate, items] of index.byKey) {
				if (candidate.length < MIN_PREFIX) continue;
				if (candidate.startsWith(key) || key.startsWith(candidate)) {
					near.push(...items);
				}
			}
			if (near.length) return this._settle(near, key, "matched-truncated");
		}

		return { status: "unmatched", key };
	},

	_settle(items, key, status) {
		const unique = [];
		for (const item of items) {
			if (!unique.some(x => x.key === item.key)) unique.push(item);
		}
		if (unique.length === 1) return { status, item: unique[0], key };

		const parents = new Set(unique.map(x => x.parentKey));
		if (parents.size === 1) {
			// One bibliographic item carrying several PDFs. Not a conflict.
			return { status: "matched-same-parent", item: unique[0], items: unique, key };
		}
		return { status: "ambiguous", items: unique, key };
	},
};

if (typeof module !== "undefined" && module.exports) {
	module.exports = KoZoSync.Matcher;
}
