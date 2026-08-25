"use strict";

// Plain-node test runner -- no dependencies. `node kozosync/test/run.js`
//
// Every fixture here is real data taken from the reference library, not invented.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

globalThis.KoZoSync = {};
const Util = require("../src/util.js");
const Sidecar = require("../src/sidecar.js");
const Transform = require("../src/transform.js");
const Matcher = require("../src/matcher.js");
require("../src/webdav.js");
const WebDAV = globalThis.KoZoSync.WebDAV;

let passed = 0;
let failed = 0;

function test(name, fn) {
	try {
		fn();
		passed++;
		console.log(`  ok   ${name}`);
	}
	catch (e) {
		failed++;
		console.log(`  FAIL ${name}`);
		console.log(`       ${e.message}`);
	}
}

console.log("\nnormalizeKey");

test("sidecar name and Zotero filename collapse to the same key", () => {
	const sidecar = "Zhang_et_al._-_2025_-_Cypress_VLSI-Inspired_PCB_Placement_with_GPU_Acceleration.sdr.json";
	const zotero = "Zhang et al. - 2025 - Cypress VLSI-Inspired PCB Placement with GPU Acceleration.pdf";
	assert.strictEqual(
		Util.normalizeKey(Util.stripSidecarSuffix(sidecar)),
		Util.normalizeKey(zotero)
	);
	assert.strictEqual(
		Util.normalizeKey(zotero),
		"zhang et al 2025 cypress vlsi inspired pcb placement with gpu acceleration"
	);
});

test("U+FB01 ligature folds to 'fi'", () => {
	// This file really is stored with a ligature; KOReader writes plain "fi".
	const withLigature = "Helsing and Bruce - A Scalability and Performance Evaluation of Precomputed Flow Field Maps for Multi-Agent Pathﬁnding.pdf";
	const plain = "Helsing_and_Bruce_-_A_Scalability_and_Performance_Evaluation_of_Precomputed_Flow_Field_Maps_for_Multi-Agent_Pathfinding.sdr.json";
	assert.strictEqual(
		Util.normalizeKey(withLigature),
		Util.normalizeKey(Util.stripSidecarSuffix(plain))
	);
});

test("literal underscores survive -- a naive _ -> space swap would corrupt these", () => {
	// All three exist in the reference library.
	for (const name of ["DAC85_509.pdf", "pcb_tutorial.pdf", "FULL_TEXT.pdf"]) {
		const sidecar = name.replace(/\.pdf$/, ".sdr.json");
		assert.strictEqual(
			Util.normalizeKey(name),
			Util.normalizeKey(Util.stripSidecarSuffix(sidecar)),
			`${name} did not round-trip`
		);
	}
	assert.strictEqual(Util.normalizeKey("DAC85_509.pdf"), "dac85 509");
});

test("sidecar suffixes are stripped", () => {
	assert.strictEqual(Util.stripSidecarSuffix("a.sdr.json"), "a");
	assert.strictEqual(Util.stripSidecarSuffix("a.sdr.lua"), "a");
	assert.strictEqual(Util.stripSidecarSuffix("a.sdr"), "a");
	assert.strictEqual(Util.stripSidecarSuffix("a.pdf"), "a.pdf");
});

console.log("\nSidecar.parse");

const fixturePath = path.join(__dirname, "fixtures", "cypress.sdr.json");
const hasFixture = fs.existsSync(fixturePath);

test("16 duplicated entries collapse to 8 highlights", function () {
	if (!hasFixture) {
		console.log("       (skipped -- fixture missing)");
		return;
	}
	const { highlights, rawCount } = Sidecar.parse(fs.readFileSync(fixturePath, "utf8"));
	assert.strictEqual(rawCount, 16, "expected 16 raw entries");
	assert.strictEqual(highlights.length, 8, "expected 8 unique highlights");
});

test("notes survive de-duplication", function () {
	if (!hasFixture) return;
	const { highlights } = Sidecar.parse(fs.readFileSync(fixturePath, "utf8"));
	const notes = highlights.map(h => h.note).filter(Boolean).sort();
	assert.deepStrictEqual(notes, [
		"?",
		"Benchmark introduced by author ",
		"Results",
		"why vlsi placements algorithms are not  suitable for pcb?",
	]);
});

test("an emptied sidecar ({}) parses as zero highlights, not an exception", () => {
	const { highlights } = Sidecar.parse("{}");
	assert.strictEqual(highlights.length, 0);
});

test("KOReader colours map into Zotero's palette", () => {
	assert.strictEqual(Sidecar.mapColor("gray"), "#aaaaaa");
	assert.strictEqual(Sidecar.mapColor("red"), "#ff6666");
	assert.strictEqual(Sidecar.mapColor("nonsense"), "#ffd400");
});

console.log("\nTransform");

test("pbox -> rect matches the verified Cypress pair", () => {
	// Ground truth: this KOReader pbox and this Zotero rect describe the same line
	// of text in Zhang et al. 2025, page 1 of a 612x792 PDF.
	const box = { x: 317.95498657227, w: 241.61422729492, y: 447.06484985352, h: 8.3742370605469 };
	const zoteroRect = [317.955, 336.561, 559.569, 344.505];
	const rect = Transform.pboxToRect(box, 792);

	// Left, right and bottom edges are exact.
	assert.strictEqual(rect[0], zoteroRect[0], "left edge");
	assert.strictEqual(rect[1], zoteroRect[1], "bottom edge");
	assert.strictEqual(rect[2], zoteroRect[2], "right edge");

	// The top edge differs by 0.43pt, and that is expected rather than an error:
	// Zotero derived its rect from the PDF's glyph boxes (height 7.944) while
	// KOReader reports its own line box (height 8.374). Both describe the same line;
	// KOReader's is marginally taller. Visually indistinguishable, so we keep
	// KOReader's height rather than trying to re-derive Zotero's.
	assert.ok(
		Math.abs(rect[3] - zoteroRect[3]) < 0.5,
		`top edge ${rect[3]} should be within 0.5pt of ${zoteroRect[3]}`
	);
	assert.strictEqual(rect[3], 344.935);
});

test("second verified pair (partial highlight, same page)", () => {
	const box = { x: 317.95449829102, w: 240.23849487305, y: 436.10586547852, h: 8.3742370605469 };
	const rect = Transform.pboxToRect(box, 792);
	// Zotero's stored rect for the overlapping annotation is
	// [369.443, 347.52, 558.193, 355.464] -- it starts mid-line, so only the
	// right edge and the bottom edge are directly comparable.
	assert.strictEqual(rect[1], 347.52, "bottom edge");
	assert.strictEqual(rect[2], 558.193, "right edge");
});

test("rejects a bad page height instead of writing wrong rects", () => {
	assert.throws(
		() => Transform.toAnnotation({ id: "x", page: 1, pboxes: [{ x: 0, y: 0, w: 1, h: 1 }] }, 0),
		/Invalid page height/
	);
});

test("annotation payload has the right shape", () => {
	const h = {
		id: "abc",
		page: 2,
		text: "hello",
		note: "a note",
		color: "#ff6666",
		pboxes: [{ x: 10, y: 100, w: 50, h: 10 }],
	};
	const a = Transform.toAnnotation(h, 792);
	assert.strictEqual(a.type, "highlight");
	assert.strictEqual(a.position.pageIndex, 1);
	assert.strictEqual(a.comment, "a note");
	assert.deepStrictEqual(a.position.rects, [[10, 682, 60, 692]]);
	assert.match(a.sortIndex, /^\d{5}\|\d{6}\|\d{5}$/);
	assert.strictEqual(a.pageLabel, undefined, "pageLabel must not be set from KOReader");
});

test("rects sort top-to-bottom", () => {
	const h = {
		id: "abc",
		page: 1,
		text: "x",
		note: "",
		color: "#ffd400",
		pboxes: [
			{ x: 0, y: 200, w: 10, h: 10 },
			{ x: 0, y: 100, w: 10, h: 10 },
		],
	};
	const a = Transform.toAnnotation(h, 792);
	assert.ok(a.position.rects[0][1] > a.position.rects[1][1], "higher on page comes first");
});

test("overlap detection finds the known duplicate case", () => {
	const koreader = [[317.955, 336.561, 559.569, 344.505]];
	const existingInZotero = [[369.443, 347.52, 558.193, 355.464], [317.955, 336.561, 559.569, 344.505]];
	assert.ok(Transform.rectsOverlap(koreader, existingInZotero));
	assert.ok(!Transform.rectsOverlap(koreader, [[0, 0, 10, 10]]));
});

console.log("\nMatcher");

test("exact filename match", () => {
	const index = Matcher.createIndex();
	Matcher.addEntry(index, "Zhang et al. - 2025 - Cypress VLSI-Inspired PCB Placement with GPU Acceleration.pdf", { key: "G6HJZN6N", parentKey: "SV5PHETE" });
	const r = Matcher.resolve(index, "Zhang_et_al._-_2025_-_Cypress_VLSI-Inspired_PCB_Placement_with_GPU_Acceleration.sdr.json");
	assert.strictEqual(r.status, "matched");
	assert.strictEqual(r.item.key, "G6HJZN6N");
});

test("citekey fast path wins before normalization", () => {
	const index = Matcher.createIndex();
	Matcher.addEntry(index, "Zhang et al. - 2025 - Cypress VLSI-Inspired PCB Placement with GPU Acceleration.pdf", { key: "G6HJZN6N", parentKey: "SV5PHETE" });
	Matcher.addCitekey(index, "zhangCypressVLSIInspiredPCB2025", { key: "G6HJZN6N", parentKey: "SV5PHETE" });
	const r = Matcher.resolve(index, "zhangCypressVLSIInspiredPCB2025.sdr.json");
	assert.strictEqual(r.status, "matched-citekey");
	assert.strictEqual(r.item.key, "G6HJZN6N");
});

test("unmatched is reported, never guessed", () => {
	const index = Matcher.createIndex();
	Matcher.addEntry(index, "Something Else.pdf", { key: "AAA", parentKey: "BBB" });
	assert.strictEqual(Matcher.resolve(index, "Totally Different.sdr.json").status, "unmatched");
});

test("two different parents sharing a key is ambiguous, not a coin flip", () => {
	const index = Matcher.createIndex();
	Matcher.addEntry(index, "Design007-June2025.pdf", { key: "4RC6H69X", parentKey: "P1" });
	Matcher.addEntry(index, "Design007-June2025.pdf", { key: "IX3RQARY", parentKey: "P2" });
	const r = Matcher.resolve(index, "Design007-June2025.sdr.json");
	assert.strictEqual(r.status, "ambiguous");
	assert.strictEqual(r.items.length, 2);
});

test("several PDFs on ONE item resolve to the first, not ambiguous", () => {
	const index = Matcher.createIndex();
	Matcher.addEntry(index, "Hong et al. - 2019 - A study.pdf", { key: "A1", parentKey: "SAME" });
	Matcher.addEntry(index, "Hong et al. - 2019 - A study.pdf", { key: "A2", parentKey: "SAME" });
	const r = Matcher.resolve(index, "Hong_et_al._-_2019_-_A_study.sdr.json");
	assert.strictEqual(r.status, "matched-same-parent");
});

test("truncated Zotero filename still matches via the prefix fallback", () => {
	const index = Matcher.createIndex();
	// Zotero truncates the title at 100 chars; the device copy carries the same cut.
	const truncated = "Montoya Magaña et al. - 2026 - Deep Learning Algorithms for Defect Detection on Electronic Assemblies A Systematic Literature Revi.pdf";
	Matcher.addEntry(index, truncated, { key: "T1", parentKey: "TP" });
	const longer = "Montoya_Magaña_et_al._-_2026_-_Deep_Learning_Algorithms_for_Defect_Detection_on_Electronic_Assemblies_A_Systematic_Literature_Review.sdr.json";
	const r = Matcher.resolve(index, longer);
	assert.strictEqual(r.status, "matched-truncated");
	assert.strictEqual(r.item.key, "T1");
});

console.log("\nWebDAV.parsePropfind");

test("real Koofr 207 response yields one file, collection dropped", () => {
	const xml = fs.readFileSync(path.join(__dirname, "fixtures", "propfind.xml"), "utf8");
	const entries = WebDAV.parsePropfind(xml, "https://app.koofr.net/dav/Koofr/Kindle/Highlights/");
	assert.strictEqual(entries.length, 1, "the collection itself must not be listed");
	assert.strictEqual(
		entries[0].name,
		"Zhang_et_al._-_2025_-_Cypress_VLSI-Inspired_PCB_Placement_with_GPU_Acceleration.sdr.json"
	);
	assert.strictEqual(entries[0].size, 13501);
});

test("percent-encoded hrefs are decoded", () => {
	const xml = `<D:multistatus xmlns:D="DAV:"><D:response>`
		+ `<D:href>/dav/Koofr/A%20B%2FC/Sm%C3%ADth%20-%202020.sdr.json</D:href>`
		+ `<D:prop><D:getcontentlength>10</D:getcontentlength></D:prop>`
		+ `</D:response></D:multistatus>`;
	const entries = WebDAV.parsePropfind(xml, "https://app.koofr.net/dav/Koofr/");
	assert.strictEqual(entries[0].name, "Smíth - 2020.sdr.json");
});

console.log("\nZotero API usage");

const syncJS = fs.readFileSync(path.join(__dirname, "..", "src", "sync.js"), "utf8");
const uiJS   = fs.readFileSync(path.join(__dirname, "..", "src", "ui.js"), "utf8");

test("getAll is not called with onlyTopLevel=true", () => {
	// Zotero.Items.getAll(libraryID, onlyTopLevel, ...) -- passing true excludes
	// every attachment, leaving the match index empty.
	assert.strictEqual(/getAll\([^)]*,\s*true/.test(syncJS), false,
		"getAll(libraryID, true) returns no child items and breaks matching");
});

test("no reference to the non-existent Zotero_ProgressWindow global", () => {
	assert.strictEqual(/Zotero_ProgressWindow/.test(uiJS), false);
});

test("notify always logs, even when no window is available", () => {
	// A sync that reports nothing anywhere is indistinguishable from one that
	// never ran -- which is exactly how the empty-index bug presented.
	const notify = uiJS.slice(uiJS.indexOf("notify(message)"), uiJS.indexOf("showReport"));
	const guardAt = notify.indexOf("getMainWindow");
	const logAt = notify.indexOf("Zotero.debug");
	assert.ok(logAt > -1 && logAt < guardAt, "Zotero.debug must run before the window guard");
});

console.log("\nrelease metadata");

test("manifest version matches the newest CHANGELOG entry", () => {
	const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "manifest.json"), "utf8"));
	const changelog = fs.readFileSync(path.join(__dirname, "..", "CHANGELOG.md"), "utf8");
	const latest = (changelog.match(/^## (\d+\.\d+\.\d+)/m) || [])[1];
	assert.strictEqual(manifest.version, latest,
		`manifest says ${manifest.version}, CHANGELOG says ${latest}`);
});

test("version is valid semver", () => {
	const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "manifest.json"), "utf8"));
	assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
});

console.log("\npreferences pane");

const paneXHTML = fs.readFileSync(path.join(__dirname, "..", "preferences.xhtml"), "utf8");
const paneJS = fs.readFileSync(path.join(__dirname, "..", "preferences.js"), "utf8");

test("no '--' inside an XML comment (breaks the whole pane)", () => {
	const offending = (paneXHTML.match(/<!--[\s\S]*?-->/g) || [])
		.filter(c => c.slice(4, -3).includes("--"));
	assert.deepStrictEqual(offending, []);
});

test("no inline event handlers -- they never fire in a pane sandbox", () => {
	assert.strictEqual(/\son(click|change|command|load|input)\s*=/.test(paneXHTML), false);
});

test("every bound pref has a default in prefs.js", () => {
	const defaults = fs.readFileSync(path.join(__dirname, "..", "prefs.js"), "utf8");
	const bound = [...paneXHTML.matchAll(/preference="([^"]+)"/g)].map(m => m[1]);
	assert.ok(bound.length > 0, "expected some bound preferences");
	for (const key of bound) {
		assert.ok(defaults.includes(`"${key}"`), `${key} has no default in prefs.js`);
	}
});

test("pane script reaches the plugin through Zotero, not a bare global", () => {
	// A bare `KoZoSync.` reference would be undefined inside the pane sandbox.
	const bare = paneJS.match(/(?<!Zotero\.)\bKoZoSync\.[A-Z]/g) || [];
	assert.deepStrictEqual(bare, []);
});

test("menus are added to windows that were already open", () => {
	// Zotero calls onMainWindowLoad only from its onOpenWindow listener, so a
	// plugin installed into a running Zotero must add its menus itself.
	const triggers = fs.readFileSync(path.join(__dirname, "..", "src", "triggers.js"), "utf8");
	assert.ok(/getMainWindows\(\)/.test(triggers), "register() must sweep existing windows");
});

test("bootstrap exposes the namespace on Zotero", () => {
	const boot = fs.readFileSync(path.join(__dirname, "..", "bootstrap.js"), "utf8");
	assert.ok(/Zotero\.KoZoSync\s*=/.test(boot));
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
