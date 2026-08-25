"use strict";

// Orchestration: build the index, list the server, match, merge, report.

var KoZoSync = globalThis.KoZoSync || (globalThis.KoZoSync = {});

KoZoSync.Sync = {
	_running: false,
	_listingCache: null,
	_listingCachedAt: 0,

	// Session cache for the reader-open trigger, so opening ten PDFs in a row costs
	// one PROPFIND rather than ten.
	LISTING_TTL_MS: 5 * 60 * 1000,

	async listSidecars({ fresh = false } = {}) {
		const now = Date.now();
		if (!fresh && this._listingCache && (now - this._listingCachedAt) < this.LISTING_TTL_MS) {
			return this._listingCache;
		}
		const files = await KoZoSync.WebDAV.list();
		const sidecars = files.filter(f => /\.sdr(\.json|\.lua)?$/i.test(f.name));
		this._listingCache = sidecars;
		this._listingCachedAt = now;
		return sidecars;
	},

	invalidateCache() {
		this._listingCache = null;
		this._listingCachedAt = 0;
	},

	/**
	 * Index every PDF attachment in a library under both its filename and a name
	 * derived from its parent's metadata, plus its Better BibTeX citation key when
	 * BBT is present.
	 *
	 * Built once per run -- never per file.
	 */
	async buildIndex(libraryID) {
		const index = KoZoSync.Matcher.createIndex();
		// getAll(libraryID, onlyTopLevel, ...) -- the second argument is
		// onlyTopLevel, and its SQL explicitly EXCLUDES anything with a
		// parentItemID. Passing true here returns zero attachments, leaving the
		// index empty and every sidecar unmatched. Child items are what we want.
		const items = await Zotero.Items.getAll(libraryID, false);

		// Citation keys are only readable through the running BBT API; there is no
		// live on-disk store to read them from.
		let citekeys = null;
		try {
			const bbt = Zotero.BetterBibTeX;
			if (bbt && bbt.KeyManager && typeof bbt.KeyManager.all === "function") {
				citekeys = new Map();
				// all() returns an iterable of key records (itemID, itemKey,
				// libraryID, citationKey, pinned).
				for (const row of bbt.KeyManager.all()) {
					if (row && row.itemID != null && row.citationKey) {
						citekeys.set(row.itemID, row.citationKey);
					}
				}
				Zotero.debug(`KoZoSync: Better BibTeX supplied ${citekeys.size} citation keys`);
			}
			else {
				Zotero.debug("KoZoSync: Better BibTeX not present -- "
					+ "sidecars named after citation keys cannot be matched");
			}
		}
		catch (e) {
			Zotero.logError(new Error("KoZoSync: reading Better BibTeX keys failed -- " + e));
		}

		for (const item of items) {
			if (!item.isPDFAttachment || !item.isPDFAttachment()) continue;

			const parent = item.parentItem;
			const entry = {
				key: item.key,
				id: item.id,
				parentKey: parent ? parent.key : null,
				item,
			};

			const filename = item.attachmentFilename;
			if (filename) KoZoSync.Matcher.addEntry(index, filename, entry);

			if (parent) {
				const derived = KoZoSync.Matcher.deriveName({
					creators: this._firstCreatorNames(parent),
					date: parent.getField("date"),
					title: parent.getField("title"),
				});
				if (derived.trim()) KoZoSync.Matcher.addEntry(index, derived, entry);

				if (citekeys && citekeys.has(parent.id)) {
					KoZoSync.Matcher.addCitekey(index, citekeys.get(parent.id), entry);
				}
			}
		}

		// An empty index means every sidecar will come back unmatched, which looks
		// identical to "the server had nothing". Say which it is.
		if (index.byKey.size === 0) {
			Zotero.logError(new Error(
				`KoZoSync: no PDF attachments found in library ${libraryID} -- `
				+ `nothing can match. Scanned ${items.length} items.`));
		}
		else {
			Zotero.debug(`KoZoSync: indexed ${index.byKey.size} keys, `
				+ `${index.byCitekey.size} citation keys, from ${items.length} items`);
		}
		return index;
	},

	/** Zotero's firstCreator uses the item type's primary creator role. */
	_firstCreatorNames(item) {
		const creators = item.getCreators();
		if (!creators.length) return [];
		let primaryID;
		try {
			primaryID = Zotero.CreatorTypes.getPrimaryIDForType(item.itemTypeID);
		}
		catch (e) {
			primaryID = null;
		}
		let names = creators
			.filter(c => primaryID == null || c.creatorTypeID === primaryID)
			.map(c => c.lastName || c.name)
			.filter(Boolean);
		if (!names.length) names = creators.map(c => c.lastName || c.name).filter(Boolean);
		return names;
	},

	/**
	 * Sync one attachment.
	 * @returns {Promise<object>} report
	 */
	async syncAttachment(attachment, { index = null, fresh = false } = {}) {
		if (!KoZoSync.WebDAV.isConfigured()) {
			return { status: "not-configured" };
		}

		const sidecars = await this.listSidecars({ fresh });
		const idx = index || await this.buildIndex(attachment.libraryID);

		for (const file of sidecars) {
			const resolution = KoZoSync.Matcher.resolve(idx, file.name);
			if (!resolution.item || resolution.status === "ambiguous") continue;
			if (resolution.item.key !== attachment.key) continue;

			const text = await KoZoSync.WebDAV.getByPath(file.path);
			const { highlights } = KoZoSync.Sidecar.parse(text);
			const merged = await KoZoSync.Merge.apply(attachment, highlights);
			return {
				status: "synced",
				file: file.name,
				matchStatus: resolution.status,
				highlights: highlights.length,
				...merged,
			};
		}
		return { status: "no-sidecar" };
	},

	/**
	 * Sync every sidecar on the server against a library.
	 *
	 * Ambiguous and unmatched files are collected and reported by name. They are
	 * never resolved by guessing.
	 */
	async syncAll(libraryID, { fresh = true, onProgress = null } = {}) {
		if (this._running) return { status: "already-running" };
		if (!KoZoSync.WebDAV.isConfigured()) return { status: "not-configured" };

		this._running = true;
		const report = {
			status: "ok",
			sidecars: 0,
			matched: 0,
			created: 0,
			adopted: 0,
			updated: 0,
			unchanged: 0,
			skipped: 0,
			ambiguous: [],
			unmatched: [],
			failures: [],
		};

		try {
			libraryID = libraryID || Zotero.Libraries.userLibraryID;
			const sidecars = await this.listSidecars({ fresh });
			report.sidecars = sidecars.length;

			const index = await this.buildIndex(libraryID);

			let done = 0;
			for (const file of sidecars) {
				done++;
				if (onProgress) onProgress(done, sidecars.length, file.name);

				const resolution = KoZoSync.Matcher.resolve(index, file.name);

				if (resolution.status === "ambiguous") {
					report.ambiguous.push({
						file: file.name,
						candidates: resolution.items.map(i => i.key),
					});
					continue;
				}
				if (resolution.status === "unmatched") {
					report.unmatched.push(file.name);
					continue;
				}

				try {
					const text = await KoZoSync.WebDAV.getByPath(file.path);
					const { highlights } = KoZoSync.Sidecar.parse(text);
					const merged = await KoZoSync.Merge.apply(resolution.item.item, highlights);

					report.matched++;
					report.created += merged.created;
					report.adopted += merged.adopted;
					report.updated += merged.updated;
					report.unchanged += merged.unchanged;
					report.skipped += merged.skipped;
					if (merged.errors.length) {
						report.failures.push({ file: file.name, errors: merged.errors });
					}
				}
				catch (e) {
					report.failures.push({ file: file.name, errors: [{ reason: e.message || String(e) }] });
					Zotero.logError(new Error(`KoZoSync: ${file.name} failed -- ${e}`));
				}
			}
		}
		catch (e) {
			report.status = "error";
			report.message = e.message || String(e);
			Zotero.logError(new Error("KoZoSync: sync failed -- " + e));
		}
		finally {
			this._running = false;
		}
		return report;
	},

	summarize(report) {
		if (report.status === "not-configured") {
			return "KoZoSync: set a server URL, username and password first.";
		}
		if (report.status === "already-running") return "KoZoSync: a sync is already running.";
		if (report.status === "error") return `KoZoSync failed: ${report.message}`;
		if (report.status === "no-sidecar") return "KoZoSync: no matching sidecar on the server.";
		if (report.status === "synced") {
			return `KoZoSync: ${report.created} added, ${report.adopted} already present, `
				+ `${report.updated} updated${report.skipped ? `, ${report.skipped} skipped` : ""}.`;
		}

		if (report.sidecars === 0) {
			return "KoZoSync: no .sdr.json files found in the configured folder.";
		}
		if (report.matched === 0) {
			// The most likely cause by far, and the least guessable one: a sidecar
			// named after a citation key can ONLY be resolved through Better BibTeX.
			return `KoZoSync: found ${report.sidecars} sidecar(s) but matched none to a PDF `
				+ `in your library. If they are named after Better BibTeX citation keys, `
				+ `check that Better BibTeX is enabled. See the report for the file names.`;
		}

		const parts = [
			`${report.matched}/${report.sidecars} sidecars matched`,
			`${report.created} annotations added`,
		];
		if (report.adopted) parts.push(`${report.adopted} already present`);
		if (report.updated) parts.push(`${report.updated} updated`);
		if (report.skipped) parts.push(`${report.skipped} skipped`);
		if (report.ambiguous.length) parts.push(`${report.ambiguous.length} ambiguous`);
		if (report.unmatched.length) parts.push(`${report.unmatched.length} unmatched`);
		return "KoZoSync: " + parts.join(", ") + ".";
	},
};
