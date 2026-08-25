"use strict";

// Minimal WebDAV client over Zotero.HTTP, following the shape of Zotero's own
// xpcom/storage/webdav.js.
//
// Read-only by design in v1: PROPFIND and GET only. There is no PUT here, and that
// omission is deliberate -- see "Why one-way first" in the plan.

var KoZoSync = globalThis.KoZoSync || (globalThis.KoZoSync = {});

KoZoSync.WebDAV = {
	_config() {
		const serverURL = Zotero.Prefs.get("extensions.kozosync.serverURL", true) || "";
		const username = Zotero.Prefs.get("extensions.kozosync.username", true) || "";
		const remotePath = Zotero.Prefs.get("extensions.kozosync.remotePath", true) || "";
		const timeout = Zotero.Prefs.get("extensions.kozosync.requestTimeoutMs", true) || 5000;
		return { serverURL, username, remotePath, timeout };
	},

	async _auth() {
		const { serverURL, username } = this._config();
		const password = await KoZoSync.Credentials.get(serverURL, username);
		if (!username || !password) return null;
		// btoa is Latin-1 only; encode first so non-ASCII passwords survive.
		const raw = unescape(encodeURIComponent(`${username}:${password}`));
		return "Basic " + btoa(raw);
	},

	isConfigured() {
		const { serverURL, username } = this._config();
		return Boolean(serverURL && username);
	},

	/**
	 * The configured server URL may already include the account root -- Koofr's is
	 * https://app.koofr.net/dav/Koofr/ -- so remotePath is always relative to it.
	 */
	urlFor(relativePath) {
		const { serverURL } = this._config();
		return KoZoSync.Util.joinURL(serverURL, relativePath);
	},

	async _request(method, url, options = {}) {
		const auth = await this._auth();
		if (!auth) {
			throw new Error("KoZoSync is not configured with a username and password");
		}
		const { timeout } = this._config();
		return Zotero.HTTP.request(method, url, {
			headers: Object.assign({ Authorization: auth }, options.headers || {}),
			body: options.body,
			timeout: options.timeout ?? timeout,
			responseType: options.responseType || "text",
			successCodes: options.successCodes,
			errorDelayMax: 0,
		});
	},

	/**
	 * List sidecar files in the configured folder.
	 *
	 * @returns {Promise<Array<{name:string, path:string, size:number}>>}
	 */
	async list(relativePath) {
		const { remotePath } = this._config();
		const target = relativePath ?? remotePath;
		const url = this.urlFor(target);

		const req = await this._request("PROPFIND", url, {
			headers: { Depth: "1", "Content-Type": "text/xml; charset=utf-8" },
			// Some servers require a body; a bare allprop request is the safe default.
			body: '<?xml version="1.0" encoding="utf-8"?>'
				+ '<D:propfind xmlns:D="DAV:"><D:allprop/></D:propfind>',
			successCodes: [207],
		});

		return this.parsePropfind(req.responseText, url);
	},

	/**
	 * Pull hrefs out of a 207 Multi-Status body.
	 *
	 * Two things bite here and are handled explicitly: hrefs come back
	 * percent-encoded, and the collection itself is always included as the first
	 * entry and must be dropped.
	 */
	parsePropfind(xml, requestURL) {
		const entries = [];
		const requestPath = (() => {
			try {
				return decodeURIComponent(new URL(requestURL).pathname).replace(/\/+$/, "");
			}
			catch (e) {
				return "";
			}
		})();

		const responseRe = /<[^>]*:?response[^>]*>([\s\S]*?)<\/[^>]*:?response>/gi;
		let m;
		while ((m = responseRe.exec(xml)) !== null) {
			const block = m[1];
			const hrefMatch = block.match(/<[^>]*:?href[^>]*>([\s\S]*?)<\/[^>]*:?href>/i);
			if (!hrefMatch) continue;

			const href = KoZoSync.Util.decodeHref(hrefMatch[1].trim());
			const path = href.replace(/\/+$/, "");
			if (!path || path === requestPath) continue;

			// Collections carry <D:collection/>; we only want files.
			if (/<[^>]*:?collection\s*\/>/i.test(block)) continue;

			const sizeMatch = block.match(/<[^>]*:?getcontentlength[^>]*>(\d+)</i);
			entries.push({
				name: KoZoSync.Util.basename(path),
				path,
				href,
				size: sizeMatch ? parseInt(sizeMatch[1], 10) : null,
			});
		}
		return entries;
	},

	/** Fetch one file's text by its absolute server path (as returned by list()). */
	async getByPath(serverPath) {
		const { serverURL } = this._config();
		const base = new URL(serverURL);
		const url = base.origin + "/" + String(serverPath).replace(/^\/+/, "");
		const req = await this._request("GET", url, { successCodes: [200] });
		return req.responseText;
	},

	/**
	 * Connection check for the preferences pane. Returns a plain result object
	 * rather than throwing, so the UI can show the real status code.
	 */
	async testConnection() {
		try {
			const files = await this.list();
			const sidecars = files.filter(f => /\.sdr(\.json|\.lua)?$/i.test(f.name));
			return {
				ok: true,
				total: files.length,
				sidecars: sidecars.length,
				sample: sidecars.slice(0, 3).map(f => f.name),
			};
		}
		catch (e) {
			return {
				ok: false,
				status: e.status || (e.xmlhttp && e.xmlhttp.status) || null,
				message: e.message || String(e),
			};
		}
	},
};
