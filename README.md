# PDF editor

An app for editing PDFs that runs entirely in your browser. It works offline, loads nothing from other servers, and never uploads a PDF.

- Change lines of text already in a PDF, with a choice of font, size and color
- See the font and size a line uses
- See, change, add and remove the links behind words. A linked email or web address that spells itself out changes together with its text
- Link every email and web address written out on a page in one tap. Links that are there already stay as they are
- Add text, highlights, drawings, pictures, signatures and initials, typed or drawn
- Fill in form fields
- Erase for good: what's under the box is removed from the file, not only covered. A link on it goes too
- Rotate, move, delete and add pages, and merge PDFs

It can't rewrap a paragraph when a line gets longer, or change the words in a scan.

## Use it

Open the GitHub Pages address of this repository. On a phone, tap **Install the app** once it says it works without internet too.

There is also a one-file version, `PDF editor.html`, that opens with a double-click. `npm run build` makes it in `dist/`.

## What stays on the device

- While a PDF is open, a copy of the unsaved work, so a reload doesn't lose it. Closing the file removes it. Password-protected PDFs are never kept.
- A signature or initials, only if you tick the box to keep them.

## Change it

The files in this folder are the app itself, with no build step between them and the page. You need Node 22 or newer for the tools.

```
npm install
npm run build
npm test
```

Run `npm run build` after changing any file and commit the new `sw.js`, or phones that installed the app keep the old copy. The tests also need Python with the `pymupdf` package.

| Path | What it is |
| --- | --- |
| `index.html`, `app.css`, `app.js` | The page |
| `engine.js`, `worker.js`, `shared.js` | Reading and writing PDFs, in a background worker |
| `files.js` | Loads the engine and fonts; `tools/files-single.js` does it in the one-file version |
| `sw.js` | Keeps the app for offline use. Made by the build |
| `mupdf/` | MuPDF.js 1.28.6, unmodified |
| `fonts/` | Fonts, cut down by `tools/fonts.py` |
| `test/` | Tests, with made-up PDFs |

If you host it somewhere other than GitHub Pages, put your source address in the `source-code` line near the top of `index.html`.

## License

Copyright 2026 the PDF editor authors. Free software under the GNU Affero General Public License, version 3 or later: see [LICENSE](LICENSE). It comes with no warranty.

If you let other people use a changed version, the license asks you to offer them its source. The app's **Source and licenses** panel does that.

It is built with MuPDF, copyright Artifex Software, Inc., under the same license. The full source of the copy in `mupdf/` is [tag 1.28.6 of MuPDF](https://github.com/ArtifexSoftware/mupdf/tree/1.28.6), commit `da5f5eb890d7b3fb76903160b5f7f48ba1301492`, with the submodules it names. `platform/wasm/BUILDING.md` there says how to build it.

The licenses of MuPDF, the libraries inside it and every font are in [licenses.txt](licenses.txt).
