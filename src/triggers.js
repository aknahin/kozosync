"use strict";

// The four trigger modes. Each is independently toggleable; manual sync is always
// available and needs no pref.

var KoZoSync = globalThis.KoZoSync || (globalThis.KoZoSync = {});

KoZoSync.Triggers = {
	_notifierID: null,
	_timer: null,
	_windows: new Set(),
	_popupListeners: new Map(),

	register() {
		this._registerNotifier();
		this.refreshPeriodic();

		// Zotero only calls onMainWindowLoad from its onOpenWindow listener, so a
		// window that was ALREADY open when the plugin started never gets it -- which
		// is every window when you install or upgrade without restarting. Add the
		// menus to existing windows here, or they simply never appear.
		try {
			for (const win of Zotero.getMainWindows()) {
				if (win.ZoteroPane) this.addToWindow(win);
			}
		}
		catch (e) {
			Zotero.logError(new Error("KoZoSync: could not add menus to open windows -- " + e));
		}
	},

	unregister() {
		if (this._notifierID) {
			Zotero.Notifier.unregisterObserver(this._notifierID);
			this._notifierID = null;
		}
		this._stopPeriodic();
		for (const win of this._windows) this.removeFromWindow(win);
		this._windows.clear();
	},

	// --- reader open -------------------------------------------------------

	_registerNotifier() {
		this._notifierID = Zotero.Notifier.registerObserver({
			notify: async (event, type, ids) => {
				if (type !== "tab" || event !== "add") return;
				if (!Zotero.Prefs.get("extensions.kozosync.syncOnReaderOpen", true)) return;
				for (const id of ids) {
					this._onTabOpened(id);
				}
			},
		}, ["tab"], "kozosync");
	},

	/**
	 * Fire-and-forget on purpose.
	 *
	 * Opening a PDF must never wait on the network. This runs after the reader is
	 * already up, the WebDAV timeout is short, and the listing is cached for the
	 * session -- so an offline or slow server costs nothing but a debug line.
	 */
	_onTabOpened(tabID) {
		Zotero.Promise.delay(0).then(async () => {
			try {
				const reader = Zotero.Reader.getByTabID(tabID);
				if (!reader) return;
				const attachment = await Zotero.Items.getAsync(reader.itemID);
				if (!attachment || !attachment.isPDFAttachment()) return;

				const report = await KoZoSync.Sync.syncAttachment(attachment);
				if (report.status === "synced" && (report.created || report.updated)) {
					KoZoSync.UI.notify(KoZoSync.Sync.summarize(report));
				}
			}
			catch (e) {
				Zotero.debug("KoZoSync: background sync on open failed -- " + e);
			}
		});
	},

	// --- periodic ----------------------------------------------------------

	refreshPeriodic() {
		this._stopPeriodic();
		if (!Zotero.Prefs.get("extensions.kozosync.syncPeriodic", true)) return;

		const minutes = Math.max(5, Zotero.Prefs.get("extensions.kozosync.periodicIntervalMinutes", true) || 60);
		this._timer = Components.classes["@mozilla.org/timer;1"]
			.createInstance(Ci.nsITimer);
		this._timer.initWithCallback(
			{ notify: () => this.runBulk({ silent: true }) },
			minutes * 60 * 1000,
			Ci.nsITimer.TYPE_REPEATING_SLACK
		);
	},

	_stopPeriodic() {
		if (this._timer) {
			this._timer.cancel();
			this._timer = null;
		}
	},

	// --- manual + bulk -----------------------------------------------------

	async runForSelectedItems(win) {
		const pane = win.ZoteroPane;
		const items = pane.getSelectedItems();
		if (!items.length) return;

		KoZoSync.Sync.invalidateCache();
		const attachments = [];
		for (const item of items) {
			if (item.isPDFAttachment()) {
				attachments.push(item);
			}
			else if (item.isRegularItem()) {
				for (const id of item.getAttachments()) {
					const att = await Zotero.Items.getAsync(id);
					if (att && att.isPDFAttachment()) attachments.push(att);
				}
			}
		}
		if (!attachments.length) {
			KoZoSync.UI.notify("KoZoSync: no PDF attachments in the selection.");
			return;
		}

		const totals = { created: 0, adopted: 0, updated: 0, skipped: 0, matched: 0 };
		const index = await KoZoSync.Sync.buildIndex(attachments[0].libraryID);
		for (const attachment of attachments) {
			const report = await KoZoSync.Sync.syncAttachment(attachment, { index });
			if (report.status !== "synced") continue;
			totals.matched++;
			totals.created += report.created;
			totals.adopted += report.adopted;
			totals.updated += report.updated;
			totals.skipped += report.skipped;
		}
		KoZoSync.UI.notify(
			`KoZoSync: ${totals.matched}/${attachments.length} matched, `
			+ `${totals.created} added, ${totals.adopted} already present`
			+ (totals.skipped ? `, ${totals.skipped} skipped` : "") + "."
		);
	},

	async runBulk({ silent = false } = {}) {
		const report = await KoZoSync.Sync.syncAll(Zotero.Libraries.userLibraryID, { fresh: true });
		if (!silent || report.created || report.updated) {
			KoZoSync.UI.notify(KoZoSync.Sync.summarize(report));
		}
		if (!silent) KoZoSync.UI.showReport(report);
		return report;
	},

	// --- window menus ------------------------------------------------------

	addToWindow(win) {
		const doc = win.document;
		if (doc.getElementById("kozosync-tools-menu")) return;

		const toolsPopup = doc.getElementById("menu_ToolsPopup");
		if (toolsPopup) {
			const menu = doc.createXULElement("menu");
			menu.id = "kozosync-tools-menu";
			menu.setAttribute("label", "KoZoSync");

			const popup = doc.createXULElement("menupopup");

			const syncAll = doc.createXULElement("menuitem");
			syncAll.setAttribute("label", "Sync entire library");
			syncAll.addEventListener("command", () => this.runBulk());
			popup.appendChild(syncAll);

			const test = doc.createXULElement("menuitem");
			test.setAttribute("label", "Test server connection");
			test.addEventListener("command", async () => {
				const r = await KoZoSync.WebDAV.testConnection();
				KoZoSync.UI.notify(
					r.ok
						? `KoZoSync: connected. ${r.sidecars} sidecar file(s) found.`
						: `KoZoSync: connection failed${r.status ? ` (HTTP ${r.status})` : ""} -- ${r.message}`
				);
			});
			popup.appendChild(test);

			menu.appendChild(popup);
			toolsPopup.appendChild(menu);
		}

		const itemPopup = doc.getElementById("zotero-itemmenu");
		if (itemPopup) {
			const item = doc.createXULElement("menuitem");
			item.id = "kozosync-item-sync";
			item.setAttribute("label", "Sync highlights from KoZoSync");
			item.addEventListener("command", () => this.runForSelectedItems(win));
			itemPopup.appendChild(item);

			// Only offer the command when it could actually do something.
			const onShowing = () => {
				item.hidden = !this._selectionHasPDF(win);
			};
			itemPopup.addEventListener("popupshowing", onShowing);
			this._popupListeners.set(win, { itemPopup, onShowing });
		}

		this._windows.add(win);
	},

	_selectionHasPDF(win) {
		try {
			const items = win.ZoteroPane.getSelectedItems();
			return items.some(item =>
				(item.isPDFAttachment && item.isPDFAttachment())
				|| (item.isRegularItem && item.isRegularItem() && item.getAttachments().length));
		}
		catch (e) {
			return false;
		}
	},

	removeFromWindow(win) {
		const doc = win.document;
		for (const id of ["kozosync-tools-menu", "kozosync-item-sync"]) {
			const el = doc.getElementById(id);
			if (el) el.remove();
		}
		const listener = this._popupListeners.get(win);
		if (listener) {
			listener.itemPopup.removeEventListener("popupshowing", listener.onShowing);
			this._popupListeners.delete(win);
		}
		this._windows.delete(win);
	},
};
