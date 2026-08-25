"use strict";

// Persistent link map: which KOReader highlight became which Zotero annotation.
//
// This is what makes syncing idempotent. Without it, every run would re-import every
// highlight. Stored beside Zotero's own data, following the pattern AnnoSync uses for
// annosync-links.json.
//
//   { "<attachmentKey>": { "<highlightId>": { key, updated } } }

var KoZoSync = globalThis.KoZoSync || (globalThis.KoZoSync = {});

const FILENAME = "kozosync-links.json";

KoZoSync.State = {
	_cache: null,
	_path: null,

	path() {
		if (!this._path) {
			this._path = PathUtils.join(Zotero.DataDirectory.dir, FILENAME);
		}
		return this._path;
	},

	async load() {
		if (this._cache) return this._cache;
		try {
			this._cache = await IOUtils.readJSON(this.path());
			if (!this._cache || typeof this._cache !== "object") this._cache = {};
		}
		catch (e) {
			// Missing file on first run is normal. A corrupt file is not, but losing
			// the map only costs us a re-scan -- the merge step still refuses to
			// create duplicates because it also checks the annotations themselves.
			if (!(e.name === "NotFoundError")) {
				Zotero.logError(new Error("KoZoSync: link map unreadable, starting fresh -- " + e));
			}
			this._cache = {};
		}
		return this._cache;
	},

	async save() {
		if (!this._cache) return;
		try {
			await IOUtils.writeJSON(this.path(), this._cache, { tmpPath: this.path() + ".tmp" });
		}
		catch (e) {
			Zotero.logError(new Error("KoZoSync: could not write link map -- " + e));
		}
	},

	async getLink(attachmentKey, highlightId) {
		const all = await this.load();
		return (all[attachmentKey] || {})[highlightId] || null;
	},

	async setLink(attachmentKey, highlightId, annotationKey, updated) {
		const all = await this.load();
		if (!all[attachmentKey]) all[attachmentKey] = {};
		all[attachmentKey][highlightId] = { key: annotationKey, updated: updated || "" };
	},

	async forget(attachmentKey) {
		const all = await this.load();
		delete all[attachmentKey];
	},
};
