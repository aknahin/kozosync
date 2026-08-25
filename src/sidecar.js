"use strict";

// Parsing of KOReader .sdr.json sidecars. Pure -- unit-testable under Node.

var KoZoSync = globalThis.KoZoSync || (globalThis.KoZoSync = {});

// KOReader colour names -> Zotero's eight-colour annotation palette.
const COLOR_MAP = {
	gray: "#aaaaaa",
	grey: "#aaaaaa",
	red: "#ff6666",
	orange: "#f19837",
	yellow: "#ffd400",
	green: "#5fb236",
	olive: "#5fb236",
	cyan: "#2ea8e5",
	blue: "#2ea8e5",
	purple: "#a28ae5",
	magenta: "#e56eee",
};
const DEFAULT_COLOR = "#ffd400";

KoZoSync.Sidecar = {
	COLOR_MAP,
	DEFAULT_COLOR,

	mapColor(name) {
		return COLOR_MAP[String(name || "").toLowerCase()] || DEFAULT_COLOR;
	},

	/**
	 * Parse a sidecar file into de-duplicated, normalized highlights.
	 *
	 * KOReader (or the export step) writes every highlight TWICE -- the sample file
	 * has 16 array entries for 8 real highlights, the duplicate differing only in
	 * JSON key order. Collapsing on (page, datetime, text) is what makes the import
	 * counts correct; we keep whichever copy carries datetime_updated, since that is
	 * the one that reflects a later edit to the note.
	 *
	 * @param {string|Array} content Raw file text or an already-parsed array
	 * @returns {{highlights: Array, rawCount: number}}
	 */
	parse(content) {
		let data;
		if (typeof content === "string") {
			data = JSON.parse(content);
		}
		else {
			data = content;
		}

		// A renamed-but-emptied sidecar deserializes to {} -- treat it as empty
		// rather than throwing, so one bad file never aborts a bulk sync.
		if (!Array.isArray(data)) {
			return { highlights: [], rawCount: 0 };
		}

		const byId = new Map();
		for (const entry of data) {
			if (!entry || typeof entry.text !== "string" || !Array.isArray(entry.pboxes)) {
				continue;
			}
			const page = Number(entry.page ?? entry.pageno);
			if (!Number.isFinite(page) || page < 1) continue;

			const h = {
				text: entry.text,
				note: typeof entry.note === "string" ? entry.note : "",
				chapter: entry.chapter || "",
				page,
				colorName: entry.color || "",
				color: this.mapColor(entry.color),
				datetime: entry.datetime || "",
				datetimeUpdated: entry.datetime_updated || "",
				pboxes: entry.pboxes
					.filter(b => b && [b.x, b.y, b.w, b.h].every(n => Number.isFinite(n)))
					.map(b => ({ x: b.x, y: b.y, w: b.w, h: b.h })),
			};
			if (!h.pboxes.length) continue;

			h.id = KoZoSync.Util.highlightId(h);

			const existing = byId.get(h.id);
			if (!existing || (!existing.datetimeUpdated && h.datetimeUpdated)) {
				byId.set(h.id, h);
			}
		}

		return { highlights: [...byId.values()], rawCount: data.length };
	},
};

if (typeof module !== "undefined" && module.exports) {
	module.exports = KoZoSync.Sidecar;
}
