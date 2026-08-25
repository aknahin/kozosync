"use strict";

// Preference pane controller.
//
// Three things about Zotero's preference panes shape this file, and getting any of
// them wrong makes the pane look like it silently does nothing:
//
//  1. The pane's markup is parsed into a fragment and appended -- there is no
//     document load, so an `onload` attribute on the root element never fires. The
//     script is also loaded BEFORE the markup is inserted, so the DOM does not exist
//     yet at top level. We wait for the root element to appear.
//
//  2. Pane scripts run inside a Cu.Sandbox, not the plugin's own scope. The
//     `KoZoSync` namespace defined by bootstrap.js is NOT visible here; it is
//     reached through `Zotero.KoZoSync`, since the Zotero object is shared.
//
//  3. Inline handlers in the markup (onclick/onchange) are not wired up -- Zotero
//     rewires `oncommand` only, and the sandbox is invisible to inline attributes
//     anyway. Every listener is attached here instead.
//
// Fields carrying a `preference` attribute are bound by Zotero itself and must not
// be saved manually. Only the password (keychain) and the interval (integer pref)
// are handled by hand.

var KoZoSyncPreferences = {
	_root: null,
	_lastIdentity: "",

	get plugin() {
		return Zotero.KoZoSync;
	},

	$(id) {
		return this._root.querySelector("#" + id);
	},

	init(root) {
		this._root = root;

		this.$("kozosync-test-button")
			.addEventListener("click", () => this.testConnection());

		// Password is stored in the keychain, keyed on the server origin + username,
		// so it must be re-saved when either of those changes.
		const password = this.$("kozosync-password");
		password.addEventListener("change", () => this.savePassword());

		for (const id of ["kozosync-server-url", "kozosync-username"]) {
			this.$(id).addEventListener("change", () => this.onIdentityChanged());
		}

		const interval = this.$("kozosync-interval");
		interval.value = Zotero.Prefs.get("extensions.kozosync.periodicIntervalMinutes", true) || 60;
		interval.addEventListener("change", () => this.saveInterval());

		this._lastIdentity = this.identity();
		this.refreshPasswordStatus();

		// Fires each time the pane is displayed, not just the first time.
		root.addEventListener("showing", () => this.refreshPasswordStatus());
	},

	identity() {
		return JSON.stringify([
			this.$("kozosync-server-url").value.trim(),
			this.$("kozosync-username").value.trim(),
		]);
	},

	/**
	 * The keychain entry is keyed on origin + username. When either changes the old
	 * entry no longer describes anything, so drop it and ask for the password again
	 * rather than leaving a stray secret behind.
	 */
	async onIdentityChanged() {
		const next = this.identity();
		if (next === this._lastIdentity) return;

		const [oldURL, oldUser] = JSON.parse(this._lastIdentity);
		if (oldURL && oldUser) {
			await this.plugin.Credentials.clear(oldURL, oldUser);
		}
		this._lastIdentity = next;
		this.$("kozosync-password").value = "";
		this.plugin.Sync.invalidateCache();
		this.refreshPasswordStatus();
	},

	async savePassword() {
		const field = this.$("kozosync-password");
		const value = field.value;
		if (!value) return;

		const url = this.$("kozosync-server-url").value.trim();
		const username = this.$("kozosync-username").value.trim();
		if (!url || !username) {
			this.setResult("Enter a server URL and username first.", false);
			return;
		}

		const ok = await this.plugin.Credentials.set(url, username, value);
		this._lastIdentity = this.identity();
		this.plugin.Sync.invalidateCache();
		field.value = "";
		this.setResult(ok ? "" : "Could not save the password to the keychain.", ok ? null : false);
		this.refreshPasswordStatus();
	},

	/**
	 * Say plainly whether a password is stored. Without this the field looks empty
	 * whether or not anything was saved, which is indistinguishable from the pane
	 * having lost the setting.
	 */
	async refreshPasswordStatus() {
		const status = this.$("kozosync-password-status");
		const url = this.$("kozosync-server-url").value.trim();
		const username = this.$("kozosync-username").value.trim();

		if (!url || !username) {
			status.textContent = "No password saved yet.";
			status.style.color = "";
			return;
		}
		const stored = await this.plugin.Credentials.get(url, username);
		if (stored) {
			status.textContent = `✓ Password saved for ${username}. Leave the field blank to keep it.`;
			status.style.color = "#2a7";
		}
		else {
			status.textContent = "No password saved yet — type one and press Tab.";
			status.style.color = "";
		}
	},

	saveInterval() {
		const raw = parseInt(this.$("kozosync-interval").value, 10);
		if (!Number.isFinite(raw)) return;
		const minutes = Math.min(1440, Math.max(5, raw));
		this.$("kozosync-interval").value = minutes;
		Zotero.Prefs.set("extensions.kozosync.periodicIntervalMinutes", minutes, true);
		this.plugin.Triggers.refreshPeriodic();
	},

	async testConnection() {
		// The bound fields save on change, but the button can be clicked while a
		// field still has focus and has not fired change yet. Commit first.
		await this.savePassword();

		this.setResult("Checking…", null);
		try {
			const result = await this.plugin.WebDAV.testConnection();
			if (result.ok) {
				const sample = result.sample.length ? ` e.g. ${result.sample[0]}` : "";
				this.setResult(
					`Connected. ${result.sidecars} sidecar file(s) of ${result.total} total.${sample}`,
					true
				);
			}
			else {
				this.setResult(
					`Failed${result.status ? ` (HTTP ${result.status})` : ""}: ${result.message}`,
					false
				);
			}
		}
		catch (e) {
			// Never fail silently -- an unhandled throw here is exactly what makes the
			// button look dead.
			this.setResult(`Failed: ${e.message || e}`, false);
			Zotero.logError(new Error("KoZoSync: test connection threw -- " + e));
		}
	},

	setResult(text, ok) {
		const el = this.$("kozosync-test-result");
		el.textContent = text;
		el.style.color = ok === null ? "" : (ok ? "#2a7" : "#c33");
	},
};

// The pane's markup has not been inserted yet when this script runs, so wait for the
// root element rather than relying on a load event we cannot attach to in time.
(function waitForPane(attempt = 0) {
	const root = document.getElementById("kozosync-prefpane");
	if (root) {
		try {
			KoZoSyncPreferences.init(root);
		}
		catch (e) {
			Zotero.logError(new Error("KoZoSync: preference pane failed to initialise -- " + e));
		}
		return;
	}
	if (attempt > 100) {
		Zotero.logError(new Error("KoZoSync: preference pane root never appeared"));
		return;
	}
	setTimeout(() => waitForPane(attempt + 1), 50);
})();
