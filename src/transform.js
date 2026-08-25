"use strict";

// KOReader highlight -> Zotero annotation. Pure -- unit-testable under Node.

var KoZoSync = globalThis.KoZoSync || (globalThis.KoZoSync = {});

KoZoSync.Transform = {
	/**
	 * Convert one KOReader pbox to a Zotero rect.
	 *
	 * KOReader uses a top-left origin; Zotero stores PDF user space, bottom-left
	 * origin. Verified exactly against a real overlapping pair on the Cypress PDF
	 * (612x792):
	 *
	 *   pbox {x:317.955, w:241.614, y:447.065, h:8.374}
	 *   rect [317.955, 336.561, 559.569, 344.505]
	 *
	 * @param {{x:number,y:number,w:number,h:number}} box
	 * @param {number} pageHeight in points
	 */
	pboxToRect(box, pageHeight) {
		const round = n => Math.round(n * 1000) / 1000;
		return [
			round(box.x),
			round(pageHeight - (box.y + box.h)),
			round(box.x + box.w),
			round(pageHeight - box.y),
		];
	},

	/**
	 * Zotero's annotationSortIndex: "pageIndex|charOffset|top", zero-padded to
	 * 5|6|5.
	 *
	 * The middle field is a character offset into the page's text layer, which we
	 * cannot reproduce without running Zotero's own text extraction. We emit 0 for
	 * it. Consequence: annotations sort correctly by page and by vertical position,
	 * but two annotations starting on the same line may order differently than if
	 * they had been made in Zotero. This is cosmetic -- it affects sidebar ordering
	 * only, never position on the page.
	 */
	sortIndex(pageIndex, topOffset) {
		const pad = (n, len) => String(Math.max(0, Math.round(n))).padStart(len, "0");
		return `${pad(pageIndex, 5)}|${pad(0, 6)}|${pad(topOffset, 5)}`;
	},

	/**
	 * Build the Zotero-shaped annotation payload for one highlight.
	 *
	 * @param {object} highlight from Sidecar.parse()
	 * @param {number} pageHeight height of that page in points
	 * @returns {object} plain payload; the caller applies it to a Zotero item
	 */
	toAnnotation(highlight, pageHeight) {
		if (!Number.isFinite(pageHeight) || pageHeight <= 0) {
			throw new Error(`Invalid page height ${pageHeight} for highlight ${highlight.id}`);
		}

		const pageIndex = highlight.page - 1;
		const rects = highlight.pboxes.map(b => this.pboxToRect(b, pageHeight));

		// Same ordering Zotero's own Mendeley importer applies: page top to bottom,
		// then left to right.
		rects.sort((a, b) => b[1] - a[1] || a[0] - b[0]);

		const topEdge = rects.length ? rects[0][3] : 0;

		return {
			id: highlight.id,
			type: "highlight",
			text: highlight.text,
			comment: highlight.note || "",
			color: highlight.color,
			// pageLabel is deliberately NOT set from KOReader's page number. On the
			// reference PDF, KOReader reports page 1 while the printed page label is
			// "31". Zotero fills this itself; a wrong value is worse than none.
			sortIndex: this.sortIndex(pageIndex, pageHeight - topEdge),
			position: { pageIndex, rects },
		};
	},

	/** Do two rect lists overlap on the page? Used to spot already-present highlights. */
	rectsOverlap(a, b, tolerance = 2) {
		for (const r1 of a) {
			for (const r2 of b) {
				const overlapX = Math.min(r1[2], r2[2]) - Math.max(r1[0], r2[0]);
				const overlapY = Math.min(r1[3], r2[3]) - Math.max(r1[1], r2[1]);
				if (overlapX > tolerance && overlapY > tolerance) return true;
			}
		}
		return false;
	},
};

if (typeof module !== "undefined" && module.exports) {
	module.exports = KoZoSync.Transform;
}
