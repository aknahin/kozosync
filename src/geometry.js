"use strict";

// Page geometry. The coordinate transform needs each page's height in points, and
// getting it wrong puts highlights on the wrong part of the page -- so this module
// refuses to guess. If it cannot establish a height it says so, and the sync reports
// the file as skipped rather than writing bad rects.

var KoZoSync = globalThis.KoZoSync || (globalThis.KoZoSync = {});

KoZoSync.Geometry = {
	/**
	 * Page height for an attachment, in points.
	 *
	 * Two sources, in order of trustworthiness:
	 *   1. An open reader window -- it has already laid the document out.
	 *   2. The PDF's own /MediaBox entries.
	 *
	 * Zotero.PDFWorker is deliberately NOT used here. Its Mendeley/Citavi import
	 * paths look like a fit but only normalize rects that are already in PDF space;
	 * they never expose page dimensions, so they cannot answer this question.
	 *
	 * @returns {Promise<{height:number, source:string}|null>}
	 */
	async getPageHeight(attachment, pageIndex) {
		const fromReader = this._fromOpenReader(attachment, pageIndex);
		if (fromReader) return { height: fromReader, source: "reader" };

		const path = await attachment.getFilePathAsync();
		if (!path) return null;

		const boxes = await this._readMediaBoxes(path);
		if (!boxes.length) return null;

		// Per-page boxes can only be mapped to page indexes by walking the page
		// tree, which needs a real PDF parser. When every page shares one box -- the
		// normal case for an article -- the mapping is unambiguous and we use it.
		const first = boxes[0];
		const uniform = boxes.every(b => Math.abs(b - first) < 0.01);
		if (!uniform) return null;

		return { height: first, source: "mediabox" };
	},

	_fromOpenReader(attachment, pageIndex) {
		try {
			// Zotero.Reader._readers is the only handle available across 7/8/9.
			const readers = (Zotero.Reader && Zotero.Reader._readers) || [];
			for (const r of readers) {
				if (r.itemID !== attachment.id) continue;
				const view = r._iframeWindow
					&& r._iframeWindow.wrappedJSObject
					&& r._iframeWindow.wrappedJSObject.PDFViewerApplication;
				if (!view || !view.pdfDocument) continue;
				const pageView = view.pdfViewer && view.pdfViewer.getPageView(pageIndex);
				if (pageView && pageView.viewport && pageView.viewport.viewBox) {
					const vb = pageView.viewport.viewBox;
					return vb[3] - vb[1];
				}
			}
		}
		catch (e) {
			Zotero.debug("KoZoSync: reader geometry unavailable -- " + e);
		}
		return null;
	},

	/**
	 * Pull /MediaBox values straight out of the file.
	 *
	 * This reads the raw bytes rather than parsing the document. It finds boxes that
	 * sit in the plain object stream, which covers the great majority of academic
	 * PDFs; documents that pack their page tree into compressed object streams yield
	 * nothing here, and the caller then skips the file. That is the intended
	 * behaviour -- a miss is safe, a wrong number is not.
	 */
	async _readMediaBoxes(path) {
		const bytes = await IOUtils.read(path);
		// Latin-1 keeps byte offsets intact; we only ever match ASCII here.
		const text = new TextDecoder("latin1").decode(bytes);

		// A rotated page swaps width and height, and we cannot tell which /Rotate
		// belongs to which page without the page tree. Bail rather than risk it.
		if (/\/Rotate\s+(90|270|-90)\b/.test(text)) {
			Zotero.debug("KoZoSync: rotated pages present, skipping geometry detection");
			return [];
		}

		const boxes = [];
		const re = /\/MediaBox\s*\[\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s*\]/g;
		let m;
		while ((m = re.exec(text)) !== null) {
			const y0 = parseFloat(m[2]);
			const y1 = parseFloat(m[4]);
			const height = Math.abs(y1 - y0);
			if (height > 1) boxes.push(height);
		}
		return boxes;
	},
};
