# Third-Party Notices & Attributions

Lawyer Text incorporates open-source packages and adapted architectural patterns. The notices below document third-party licenses and attributions applicable to this application.

---

## 1. SolidText (MIT License)

Select architectural patterns implemented in Phase 1.5 were adapted from **SolidText**, including:
- Local staging of `pdfjs-dist/cmaps` and `pdfjs-dist/standard_fonts` in `vite.config.ts`
- Best-effort `navigator.storage.persist()` helper pattern in `src/services/storage/dexiePdfStorage.ts`
- Defensive workspace backup schema validation, chunked Base64 PDF binary encoding/decoding, and structured Markdown legal research summary patterns in `src/services/portability/workspacePortability.ts`

```text
MIT License

Copyright (c) 2026 SolidText contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## 2. PDF.js (`pdfjs-dist`, Apache License 2.0)

Lawyer Text uses Mozilla **PDF.js** (`pdfjs-dist`) and bundles its local `cmaps` and `standard_fonts` resources for offline rendering. The full upstream PDF.js license is shipped alongside production builds at `/pdfjs-license.txt` (sourced from `node_modules/pdfjs-dist/LICENSE`).

- Standard PDF fonts (`Foxit*.pfb`, `LiberationSans-*.ttf`) bundled in `/standard_fonts/` retain their upstream license files (`LICENSE_FOXIT` and `LICENSE_LIBERATION`).

---

## 3. Core Open-Source Libraries

- **React & React DOM** — MIT License
- **Dexie.js** — Apache License 2.0
- **pdf-lib & @pdf-lib/fontkit** — MIT License
- **Tesseract.js** — Apache License 2.0
- **Vite & vite-plugin-pwa** — MIT License
- **Tailwind CSS** — MIT License
- **Firebase JS SDK** — Apache License 2.0
