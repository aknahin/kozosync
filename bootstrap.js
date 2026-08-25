"use strict";

// Zotero plugin lifecycle. Follows the standard bootstrapped-plugin shape.

var KoZoSync;

function log(message) {
	Zotero.debug("KoZoSync: " + message);
}

function install() {
	log("installed");
}

async function startup({ id, version, rootURI }) {
	log("starting " + version);

	// Order matters: util defines the namespace everything else hangs off, and
	// sidecar/matcher/merge all call into it.
	const modules = [
		"src/util.js",
		"src/credentials.js",
		"src/webdav.js",
		"src/sidecar.js",
		"src/matcher.js",
		"src/geometry.js",
		"src/transform.js",
		"src/state.js",
		"src/merge.js",
		"src/sync.js",
		"src/ui.js",
		"src/triggers.js",
	];
	for (const module of modules) {
		Services.scriptloader.loadSubScript(rootURI + module);
	}

	KoZoSync = globalThis.KoZoSync;
	KoZoSync.rootURI = rootURI;
	KoZoSync.id = id;
	KoZoSync.version = version;

	// Preference-pane scripts run in their own Cu.Sandbox and cannot see this
	// scope's globals. The Zotero object is shared across all of them, so hanging
	// the namespace off it is what makes Zotero.KoZoSync reachable from the pane.
	Zotero.KoZoSync = KoZoSync;

	Zotero.PreferencePanes.register({
		pluginID: id,
		label: "KoZoSync",
		image: rootURI + "icons/kozosync.svg",
		src: rootURI + "preferences.xhtml",
		scripts: [rootURI + "preferences.js"],
	});

	KoZoSync.Triggers.register();
}

function shutdown() {
	log("shutting down");
	if (KoZoSync && KoZoSync.Triggers) {
		KoZoSync.Triggers.unregister();
	}
	if (typeof Zotero !== "undefined") delete Zotero.KoZoSync;
	KoZoSync = undefined;
	delete globalThis.KoZoSync;
}

function uninstall() {
	log("uninstalled");
}

// Window hooks -- Zotero calls these for each main window.
function onMainWindowLoad({ window }) {
	if (globalThis.KoZoSync && globalThis.KoZoSync.Triggers) {
		globalThis.KoZoSync.Triggers.addToWindow(window);
	}
}

function onMainWindowUnload({ window }) {
	if (globalThis.KoZoSync && globalThis.KoZoSync.Triggers) {
		globalThis.KoZoSync.Triggers.removeFromWindow(window);
	}
}
