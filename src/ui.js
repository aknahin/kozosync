"use strict";

// Notifications and the post-run report.

var KoZoSync = globalThis.KoZoSync || (globalThis.KoZoSync = {});

KoZoSync.UI = {
	notify(message) {
		// Always log, whether or not the popup can be shown -- a sync that reports
		// nothing anywhere is indistinguishable from a sync that never ran.
		Zotero.debug("KoZoSync: " + message);
		try {
			const win = Zotero.getMainWindow();
			// Zotero.ProgressWindow is the real constructor (xpcom/progressWindow.js).
			// An earlier version guarded on an underscore-spelled global that does not
			// exist anywhere in Zotero, which silently suppressed every notification
			// this plugin ever tried to show.
			if (!win || typeof Zotero.ProgressWindow !== "function") return;

			const pw = new Zotero.ProgressWindow({ window: win });
			pw.changeHeadline("KoZoSync");
			pw.addDescription(message);
			pw.show();
			pw.startCloseTimer(8000);
		}
		catch (e) {
			Zotero.logError(new Error("KoZoSync: could not show notification -- " + e));
		}
	},

	/**
	 * Show what could NOT be resolved.
	 *
	 * Ambiguous and unmatched files are listed by name rather than silently dropped
	 * -- the matcher is only trustworthy if it admits what it could not decide.
	 */
	showReport(report) {
		if (!report || report.status !== "ok") return;
		if (!report.ambiguous.length && !report.unmatched.length && !report.failures.length) return;

		const lines = [KoZoSync.Sync.summarize(report), ""];

		if (report.ambiguous.length) {
			lines.push(`Ambiguous -- more than one item matched, nothing was written:`);
			for (const a of report.ambiguous.slice(0, 20)) {
				lines.push(`  ${a.file}  ->  ${a.candidates.join(", ")}`);
			}
			if (report.ambiguous.length > 20) lines.push(`  ...and ${report.ambiguous.length - 20} more`);
			lines.push("");
		}

		if (report.unmatched.length) {
			lines.push("No matching attachment in Zotero:");
			for (const name of report.unmatched.slice(0, 20)) lines.push(`  ${name}`);
			if (report.unmatched.length > 20) lines.push(`  ...and ${report.unmatched.length - 20} more`);
			lines.push("");
		}

		if (report.failures.length) {
			lines.push("Failed:");
			for (const f of report.failures.slice(0, 20)) {
				const reason = f.errors[0] ? f.errors[0].reason : "unknown";
				lines.push(`  ${f.file}: ${reason}`);
			}
		}

		try {
			Services.prompt.alert(Zotero.getMainWindow(), "KoZoSync sync report", lines.join("\n"));
		}
		catch (e) {
			Zotero.debug("KoZoSync report:\n" + lines.join("\n"));
		}
	},
};
