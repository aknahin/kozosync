"use strict";

// The WebDAV password lives in the OS keychain, never in prefs.
//
// This mirrors what Zotero's own WebDAV sync does (xpcom/storage/webdav.js). It
// matters more than usual for a public plugin: anything written to prefs.js sits in
// plaintext in the profile directory and gets pasted into bug reports along with the
// rest of a user's settings.

var KoZoSync = globalThis.KoZoSync || (globalThis.KoZoSync = {});

const REALM = "KoZoSync WebDAV";

KoZoSync.Credentials = {
	/** Login manager entries are keyed on origin, so config changes must re-key. */
	_origin(serverURL) {
		try {
			const url = new URL(serverURL);
			return url.origin;
		}
		catch (e) {
			return null;
		}
	},

	async get(serverURL, username) {
		const origin = this._origin(serverURL);
		if (!origin || !username) return "";
		try {
			const logins = await Services.logins.searchLoginsAsync({
				origin,
				httpRealm: REALM,
			});
			for (const login of logins) {
				if (login.username === username) return login.password;
			}
		}
		catch (e) {
			Zotero.logError(new Error("KoZoSync: could not read stored password -- " + e));
		}
		return "";
	},

	async set(serverURL, username, password) {
		const origin = this._origin(serverURL);
		if (!origin || !username) return false;

		await this.clear(serverURL, username);
		if (!password) return true;

		const LoginInfo = Components.Constructor(
			"@mozilla.org/login-manager/loginInfo;1",
			Ci.nsILoginInfo,
			"init"
		);
		const login = new LoginInfo(origin, null, REALM, username, password, "", "");
		try {
			await Services.logins.addLoginAsync(login);
			return true;
		}
		catch (e) {
			Zotero.logError(new Error("KoZoSync: could not store password -- " + e));
			return false;
		}
	},

	async clear(serverURL, username) {
		const origin = this._origin(serverURL);
		if (!origin) return;
		try {
			const logins = await Services.logins.searchLoginsAsync({
				origin,
				httpRealm: REALM,
			});
			for (const login of logins) {
				if (!username || login.username === username) {
					Services.logins.removeLogin(login);
				}
			}
		}
		catch (e) {
			Zotero.logError(new Error("KoZoSync: could not clear password -- " + e));
		}
	},
};
