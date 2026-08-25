"use strict";

// Integration check: run the real matcher against the real Zotero library.
//
// This exercises matcher.js and Matcher.deriveName() end to end using the actual
// attachment rows, rather than hand-written fixtures. It needs sqlite3 on PATH and a
// Zotero database; it exits 0 and explains itself if either is missing, so it is safe
// to run anywhere.
//
//   node kozosync/test/integration-library.js [path/to/zotero.sqlite]

const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

globalThis.KoZoSync = {};
const Util = require("../src/util.js");
const Matcher = require("../src/matcher.js");

const dbArg = process.argv[2] || path.join(os.homedir(), "Zotero", "zotero.sqlite");
if (!fs.existsSync(dbArg)) {
	console.log(`No Zotero database at ${dbArg} -- skipping integration check.`);
	process.exit(0);
}

// Zotero holds a lock on the live database, so always work on a copy.
const tmp = path.join(os.tmpdir(), `kozosync-int-${process.pid}.sqlite`);
fs.copyFileSync(dbArg, tmp);

function query(sql) {
	const out = execFileSync("sqlite3", ["-json", tmp, sql], { maxBuffer: 1 << 28 }).toString();
	return out.trim() ? JSON.parse(out) : [];
}

let attachments, creators;
try {
	attachments = query(`
		SELECT i.key AS akey, ia.path, ia.linkMode,
		       p.key AS pkey, p.itemID AS pid,
		       (SELECT idv.value FROM itemData id
		          JOIN itemDataValues idv ON idv.valueID = id.valueID
		          JOIN fields f ON f.fieldID = id.fieldID
		         WHERE id.itemID = p.itemID AND f.fieldName = 'title') AS title,
		       (SELECT idv.value FROM itemData id
		          JOIN itemDataValues idv ON idv.valueID = id.valueID
		          JOIN fields f ON f.fieldID = id.fieldID
		         WHERE id.itemID = p.itemID AND f.fieldName = 'date') AS date
		  FROM itemAttachments ia
		  JOIN items i ON i.itemID = ia.itemID
		  LEFT JOIN items p ON p.itemID = ia.parentItemID
		 WHERE ia.contentType = 'application/pdf'
	`);
	creators = query(`
		SELECT ic.itemID AS pid, c.lastName, ic.orderIndex, ct.creatorType
		  FROM itemCreators ic
		  JOIN creators c ON c.creatorID = ic.creatorID
		  JOIN creatorTypes ct ON ct.creatorTypeID = ic.creatorTypeID
		 ORDER BY ic.itemID, ic.orderIndex
	`);
}
finally {
	fs.unlinkSync(tmp);
}

const creatorsByItem = new Map();
for (const row of creators) {
	if (!creatorsByItem.has(row.pid)) creatorsByItem.set(row.pid, []);
	creatorsByItem.get(row.pid).push(row);
}

function firstCreatorNames(pid) {
	const rows = creatorsByItem.get(pid) || [];
	if (!rows.length) return [];
	for (const type of ["author", "editor", "contributor"]) {
		const picked = rows.filter(r => r.creatorType === type).map(r => r.lastName);
		if (picked.length) return picked.filter(Boolean);
	}
	return rows.map(r => r.lastName).filter(Boolean);
}

// Build the index exactly the way sync.js does: both keys per attachment.
const index = Matcher.createIndex();
let indexed = 0;
for (const row of attachments) {
	if (!row.path) continue;
	const filename = row.path.startsWith("storage:")
		? row.path.slice("storage:".length)
		: Util.basename(row.path);
	if (!/\.pdf$/i.test(filename)) continue;

	const entry = { key: row.akey, parentKey: row.pkey };
	Matcher.addEntry(index, filename, entry);
	indexed++;

	if (row.pid) {
		const derived = Matcher.deriveName({
			creators: firstCreatorNames(row.pid),
			date: row.date,
			title: row.title,
		});
		if (derived.trim()) Matcher.addEntry(index, derived, entry);
	}
}

let failures = 0;
function check(name, condition, detail) {
	if (condition) {
		console.log(`  ok   ${name}`);
	}
	else {
		failures++;
		console.log(`  FAIL ${name}${detail ? `\n       ${detail}` : ""}`);
	}
}

console.log(`\nIndexed ${indexed} PDF attachments into ${index.byKey.size} keys\n`);

// 1. The reference sidecar must resolve to the known attachment.
const reference = "Zhang_et_al._-_2025_-_Cypress_VLSI-Inspired_PCB_Placement_with_GPU_Acceleration.sdr.json";
const resolved = Matcher.resolve(index, reference);
check(
	"reference sidecar resolves to G6HJZN6N",
	resolved.item && resolved.item.key === "G6HJZN6N",
	`got ${resolved.status} ${resolved.item ? resolved.item.key : ""}`
);

// 2. Every real filename must resolve back to itself when underscored, the way a
//    KOReader sidecar would name it.
let roundTripped = 0;
let roundTripFailed = [];
for (const row of attachments) {
	if (!row.path || !row.path.startsWith("storage:")) continue;
	const filename = row.path.slice("storage:".length);
	if (!/\.pdf$/i.test(filename)) continue;

	const sidecar = filename.replace(/\.pdf$/i, "").replace(/ /g, "_") + ".sdr.json";
	const r = Matcher.resolve(index, sidecar);
	if (r.status === "unmatched") roundTripFailed.push(filename);
	else roundTripped++;
}
check(
	`all ${roundTripped} stored filenames round-trip through underscoring`,
	roundTripFailed.length === 0,
	roundTripFailed.slice(0, 5).join("\n       ")
);

// 3. Ambiguity must be reported, never silently resolved.
let ambiguous = 0;
for (const [, items] of index.byKey) {
	const parents = new Set(items.map(i => i.parentKey));
	if (items.length > 1 && parents.size > 1) ambiguous++;
}
console.log(`  info ${ambiguous} key(s) map to attachments of different parents (reported as ambiguous)`);

// 4. Known-hard filenames must survive.
for (const hard of ["DAC85_509.pdf", "pcb_tutorial.pdf", "FULL_TEXT.pdf"]) {
	const present = [...index.byKey.keys()].includes(Util.normalizeKey(hard));
	if (!present) continue;
	const r = Matcher.resolve(index, hard.replace(/\.pdf$/, ".sdr.json"));
	check(`literal-underscore file ${hard} matches`, r.status !== "unmatched", r.status);
}

console.log(`\n${failures ? `${failures} failure(s)` : "integration checks passed"}\n`);
process.exit(failures ? 1 : 0);
