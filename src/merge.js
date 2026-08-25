"use strict";

// Merging parsed highlights into a Zotero attachment's annotations.
//
// The guiding rule is that a second sync must change nothing. There are two
// independent defences against duplicates:
//   1. the persistent link map (state.js), and
//   2. inspection of the annotations actually on the item.
// The second matters because highlights may already exist in Zotero from before the
// plugin was ever installed -- which is the case on the reference PDF, where a Zotero
// highlight overlaps KOReader highlight #1.

var KoZoSync = globalThis.KoZoSync || (globalThis.KoZoSync = {});

KoZoSync.Merge = {
	/**
	 * @param {Zotero.Item} attachment PDF attachment
	 * @param {Array} highlights from Sidecar.parse()
	 * @returns {Promise<object>} per-file counts and details
	 */
	async apply(attachment, highlights) {
		const result = {
			attachmentKey: attachment.key,
			created: 0,
			adopted: 0,
			updated: 0,
			unchanged: 0,
			skipped: 0,
			errors: [],
		};

		if (!highlights.length) return result;

		const adoptExisting = Zotero.Prefs.get("extensions.kozosync.adoptExisting", true);
		const tagCreated = Zotero.Prefs.get("extensions.kozosync.tagCreated", true);
		const tag = Zotero.Prefs.get("extensions.kozosync.createdTag", true) || "kozosync";

		// Page heights are looked up once per page, not once per highlight.
		const heights = new Map();
		const heightFor = async (pageIndex) => {
			if (!heights.has(pageIndex)) {
				heights.set(pageIndex, await KoZoSync.Geometry.getPageHeight(attachment, pageIndex));
			}
			return heights.get(pageIndex);
		};

		const existing = attachment.getAnnotations();
		const byKey = new Map(existing.map(a => [a.key, a]));

		for (const highlight of highlights) {
			try {
				const pageIndex = highlight.page - 1;
				const geometry = await heightFor(pageIndex);
				if (!geometry) {
					// No trustworthy page height. Skipping is the correct outcome --
					// a guessed height puts the highlight on the wrong text.
					result.skipped++;
					result.errors.push({
						id: highlight.id,
						reason: "page geometry could not be determined",
					});
					continue;
				}

				const payload = KoZoSync.Transform.toAnnotation(highlight, geometry.height);

				// 1. Already linked?
				const link = await KoZoSync.State.getLink(attachment.key, highlight.id);
				if (link && byKey.has(link.key)) {
					const changed = await this._updateIfNewer(byKey.get(link.key), highlight, link);
					if (changed) {
						await KoZoSync.State.setLink(
							attachment.key, highlight.id, link.key,
							highlight.datetimeUpdated || highlight.datetime
						);
						result.updated++;
					}
					else {
						result.unchanged++;
					}
					continue;
				}

				// 2. Not linked, but is it already on the page? Adopt rather than
				//    duplicate, and remember the link so this only happens once.
				if (adoptExisting) {
					const match = this._findEquivalent(existing, payload);
					if (match) {
						await KoZoSync.State.setLink(
							attachment.key, highlight.id, match.key,
							highlight.datetimeUpdated || highlight.datetime
						);
						result.adopted++;
						continue;
					}
				}

				// 3. Genuinely new.
				const item = new Zotero.Item("annotation");
				item.libraryID = attachment.libraryID;
				item.parentID = attachment.id;
				item.annotationType = payload.type;
				item.annotationText = payload.text;
				item.annotationComment = payload.comment;
				item.annotationColor = payload.color;
				item.annotationSortIndex = payload.sortIndex;
				item.annotationPosition = JSON.stringify(payload.position);
				if (tagCreated) item.addTag(tag);

				await item.saveTx();

				byKey.set(item.key, item);
				existing.push(item);
				await KoZoSync.State.setLink(
					attachment.key, highlight.id, item.key,
					highlight.datetimeUpdated || highlight.datetime
				);
				result.created++;
			}
			catch (e) {
				result.errors.push({ id: highlight.id, reason: e.message || String(e) });
				Zotero.logError(new Error(`KoZoSync: highlight ${highlight.id} failed -- ${e}`));
			}
		}

		await KoZoSync.State.save();
		return result;
	},

	/**
	 * Update text/comment/colour when KOReader reports a later edit.
	 *
	 * Position is deliberately never rewritten: if the user has nudged an annotation
	 * in Zotero, that is a human decision and a sync should not undo it.
	 */
	async _updateIfNewer(annotation, highlight, link) {
		const incoming = highlight.datetimeUpdated || highlight.datetime || "";
		if (!incoming || incoming <= (link.updated || "")) return false;

		let dirty = false;
		if (highlight.note && annotation.annotationComment !== highlight.note) {
			annotation.annotationComment = highlight.note;
			dirty = true;
		}
		if (highlight.color && annotation.annotationColor !== highlight.color) {
			annotation.annotationColor = highlight.color;
			dirty = true;
		}
		if (highlight.text && annotation.annotationText !== highlight.text) {
			annotation.annotationText = highlight.text;
			dirty = true;
		}
		if (dirty) await annotation.saveTx();
		return dirty;
	},

	/**
	 * Is this highlight already present as a Zotero annotation?
	 *
	 * Same page, plus either overlapping rects or one text containing the other.
	 * The containment test is what catches the real case on the reference PDF, where
	 * the Zotero highlight is a substring of the KOReader one.
	 */
	_findEquivalent(existing, payload) {
		for (const annotation of existing) {
			if (annotation.annotationType !== "highlight") continue;

			let position;
			try {
				position = JSON.parse(annotation.annotationPosition);
			}
			catch (e) {
				continue;
			}
			if (!position || position.pageIndex !== payload.position.pageIndex) continue;

			if (KoZoSync.Transform.rectsOverlap(payload.position.rects, position.rects || [])) {
				return annotation;
			}

			const a = this._normText(annotation.annotationText);
			const b = this._normText(payload.text);
			if (a && b && (a.includes(b) || b.includes(a))) return annotation;
		}
		return null;
	},

	_normText(text) {
		return String(text || "").replace(/\s+/g, " ").trim().toLowerCase();
	},
};
