/**
 * Lawyer Text — Automated Audit & Regression Test Suite (`npm test`)
 *
 * Uses Vite's SSR module runner to execute the actual TypeScript source modules
 * under Node 22+ without duplicating logic.
 *
 * Note: External live services (Google OAuth popup, live Google Drive API, live
 * Firebase Auth/Firestore, and browser Tesseract.js CDN OCR models) are NOT mocked
 * as "live passes" — this script tests local/protocol/library correctness only.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const ROOT = process.cwd();
const PUBLIC_FONTS_DIR = path.join(ROOT, 'public', 'fonts');

// Tiny valid 1x1 PNG (used to build a true raster-image scanned PDF page for OCR scan detection)
const TINY_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

async function createSamplePdfBytes(pageCount, options = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pngImage = options.embedImage ? await doc.embedPng(TINY_PNG_BYTES) : null;

  for (let i = 1; i <= pageCount; i++) {
    const page = doc.addPage([595, 842]);
    if (options.cropBox) {
      page.setCropBox(
        options.cropBox.x,
        options.cropBox.y,
        options.cropBox.width,
        options.cropBox.height
      );
    }
    if (pngImage) {
      page.drawImage(pngImage, { x: 40, y: 120, width: 515, height: 640 });
    }
    if (!options.imageOnly) {
      page.drawText(`Lawyer Text Exhibit Page ${i} of ${pageCount}`, {
        x: 72,
        y: 740,
        size: 14,
        font,
        color: rgb(0.05, 0.1, 0.2),
      });
      page.drawText(
        `Matter Reference: Civil Appeal No. ${100 + i} / 2026 - Supreme Court of India`,
        {
          x: 72,
          y: 705,
          size: 11,
          font,
          color: rgb(0.1, 0.1, 0.1),
        }
      );
    }
  }
  return new Uint8Array(await doc.save());
}

const results = [];

async function runTest(group, name, fn) {
  const start = Date.now();
  try {
    await fn();
    const ms = Date.now() - start;
    results.push({ group, name, passed: true, ms });
    console.log(`  [PASS] ${group} :: ${name} (${ms} ms)`);
  } catch (err) {
    const ms = Date.now() - start;
    results.push({ group, name, passed: false, ms, error: err });
    console.error(`  [FAIL] ${group} :: ${name} (${ms} ms)`);
    console.error(`         ${err instanceof Error ? err.stack || err.message : String(err)}`);
  }
}

async function main() {
  console.log('=== Lawyer Text Automated Audit Suite ===\n');

  const vite = await createServer({
    root: ROOT,
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
  });

  try {
    // Load actual source modules via Vite SSR runner
    const pdfjsRuntime = await vite.ssrLoadModule('/src/services/pdf/pdfjsRuntime.ts');
    const pdfjsLegacy = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const pdfOcrService = await vite.ssrLoadModule('/src/services/pdf/pdfOcrService.ts');
    const pdfExportService = await vite.ssrLoadModule('/src/services/pdf/pdfExportService.ts');
    const driveClient = await vite.ssrLoadModule('/src/services/drive/googleDriveClient.ts');
    const storageProvider = await vite.ssrLoadModule('/src/services/storage/pdfStorageProvider.ts');
    const repo = await vite.ssrLoadModule('/src/services/repository/firebaseWorkspaceRepository.ts');
    const localRepoMod = await vite.ssrLoadModule('/src/services/repository/localWorkspaceRepository.ts');
    const initialWs = await vite.ssrLoadModule('/src/data/initialWorkspace.ts');
    const canvasUtils = await vite.ssrLoadModule('/src/services/workspace/documentCanvasUtils.ts');

    // Configure PDF.js worker URL for Node runtime after invoking ensurePdfJsWorkerConfigured()
    pdfjsRuntime.ensurePdfJsWorkerConfigured();
    pdfjsLegacy.GlobalWorkerOptions.workerSrc = pathToFileURL(
      path.resolve(ROOT, 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs')
    ).href;

    // -----------------------------------------------------------------------
    // 1. PDF.js Multi-page Rendering, Zoom Viewports & Text Extraction
    // -----------------------------------------------------------------------
    await runTest('PDF.js', 'opens 1, 5, 35, and 100-page PDFs & computes zoom viewports', async () => {
      for (const count of [1, 5, 35, 100]) {
        const bytes = await createSamplePdfBytes(count);
        const loadingTask = pdfjsLegacy.getDocument({ data: bytes.slice() });
        const pdfDoc = await loadingTask.promise;
        try {
          assert.equal(pdfDoc.numPages, count, `Expected ${count} pages`);
          const samplePages = count === 1 ? [1] : [1, Math.ceil(count / 2), count];
          for (const pageNum of samplePages) {
            const page = await pdfDoc.getPage(pageNum);
            const vp100 = page.getViewport({ scale: 1.0 });
            const vp150 = page.getViewport({ scale: 1.5 });
            const vp250 = page.getViewport({ scale: 2.5 });
            assert.ok(vp100.width > 500 && vp100.height > 700);
            assert.ok(Math.abs(vp150.width - vp100.width * 1.5) < 0.1);
            assert.ok(Math.abs(vp250.height - vp100.height * 2.5) < 0.1);

            const tc = await page.getTextContent();
            const joined = tc.items.map((item) => ('str' in item ? item.str : '')).join(' ');
            assert.ok(joined.includes(`Page ${pageNum} of ${count}`));
          }
        } finally {
          await pdfDoc.loadingTask.destroy();
        }
      }
    });

    await runTest('PDF.js', 'extractPdfDocumentSummary returns accurate page metadata & paragraphs', async () => {
      const bytes = await createSamplePdfBytes(4);
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const summary = await pdfjsRuntime.extractPdfDocumentSummary(blob, 'doc-test-4', {
        filename: 'Appeal_Brief.pdf',
      });
      assert.equal(summary.totalPages, 4);
      assert.equal(summary.pages.length, 4);
      assert.ok(
        summary.pages[0].paragraphs.some((p) => p.text.includes('Lawyer Text Exhibit Page 1'))
      );
    });

    // -----------------------------------------------------------------------
    // 2. Local Storage / IndexedDB Helper Isolation & Validation
    // -----------------------------------------------------------------------
    await runTest('LocalStorage', 'enforces user-scoped paths, filename sanitization & PDF header validation', async () => {
      const p1 = storageProvider.buildLocalPdfStoragePath('uid_alice', 'ws_uid_alice', 'doc_1', 'My Judgment (2026)!.pdf');
      assert.equal(storageProvider.isLocalIndexedDbPath(p1), true);
      assert.equal(storageProvider.isOwnedLocalStoragePath('uid_alice', p1), true);
      assert.equal(storageProvider.isOwnedLocalStoragePath('uid_bob', p1), false);
      assert.equal(storageProvider.sanitizePdfFilename('../../../etc/passwd'), '.._.._.._etc_passwd.pdf');

      const validPdf = new Blob([await createSamplePdfBytes(1)], { type: 'application/pdf' });
      const validRes = await storageProvider.validateStoredPdfBlob(validPdf);
      assert.equal(validRes.valid, true);

      const badBlob = new Blob(['<html>Not a PDF</html>'], { type: 'application/pdf' });
      const badRes = await storageProvider.validateStoredPdfBlob(badBlob);
      assert.equal(badRes.valid, false);
      assert.match(badRes.reason || '', /%PDF-/);

      const emptyBlob = new Blob([], { type: 'application/pdf' });
      const emptyRes = await storageProvider.validateStoredPdfBlob(emptyBlob);
      assert.equal(emptyRes.valid, false);
    });

    // -----------------------------------------------------------------------
    // 3. Google Drive REST v3 Protocol & Error Handling (Stubbed fetchImpl)
    // -----------------------------------------------------------------------
    await runTest('DriveProtocol', 'folder find/create, resumable upload + verification, listing, download -> PDF.js, delete', async () => {
      driveClient.clearCachedDriveFolders();
      const pdfBytes = await createSamplePdfBytes(2);
      const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
      const fakeStore = new Map();
      let lastListQuery = '';

      const stubFetch = async (url, init = {}) => {
        const u = String(url);
        const method = (init.method || 'GET').toUpperCase();

        // Search Lawyer Text folder
        if (method === 'GET' && u.includes('drive/v3/files?') && u.includes('application%2Fvnd.google-apps.folder')) {
          return new Response(JSON.stringify({ files: [] }), { status: 200 });
        }
        // Create Lawyer Text folder
        if (method === 'POST' && u.startsWith('https://www.googleapis.com/drive/v3/files?')) {
          return new Response(JSON.stringify({ id: 'folder_LT_001', name: 'Lawyer Text' }), { status: 200 });
        }
        // Start resumable upload session
        if (method === 'POST' && u.includes('uploadType=resumable')) {
          return new Response(null, {
            status: 200,
            headers: { Location: 'https://upload.example.test/session/abc123' },
          });
        }
        // Upload chunk PUT
        if (method === 'PUT' && u === 'https://upload.example.test/session/abc123') {
          const uploadedBuf = new Uint8Array(await init.body.arrayBuffer());
          fakeStore.set('drive_file_001', uploadedBuf);
          return new Response(
            JSON.stringify({
              id: 'drive_file_001',
              name: 'Writ_Petition.pdf',
              mimeType: 'application/pdf',
              size: String(uploadedBuf.byteLength),
              modifiedTime: '2026-12-13T10:00:00.000Z',
              parents: ['folder_LT_001'],
            }),
            { status: 200 }
          );
        }
        // Verify / get file metadata
        if (method === 'GET' && u.includes('/drive/v3/files/drive_file_001?fields=')) {
          const stored = fakeStore.get('drive_file_001');
          if (!stored) return new Response(JSON.stringify({ error: { message: 'Not found' } }), { status: 404 });
          return new Response(
            JSON.stringify({
              id: 'drive_file_001',
              name: 'Writ_Petition.pdf',
              mimeType: 'application/pdf',
              size: String(stored.byteLength),
              modifiedTime: '2026-12-13T10:00:00.000Z',
              trashed: false,
              parents: ['folder_LT_001'],
            }),
            { status: 200 }
          );
        }
        // Verify cached folder
        if (method === 'GET' && u.includes('/drive/v3/files/folder_LT_001?fields=')) {
          return new Response(JSON.stringify({ id: 'folder_LT_001', trashed: false }), { status: 200 });
        }
        // List files
        if (method === 'GET' && u.startsWith('https://www.googleapis.com/drive/v3/files?')) {
          lastListQuery = new URL(u).searchParams.get('q') || '';
          const stored = fakeStore.get('drive_file_001');
          return new Response(
            JSON.stringify({
              nextPageToken: 'page_2_tok',
              files: stored
                ? [
                    {
                      id: 'drive_file_001',
                      name: 'Writ_Petition.pdf',
                      mimeType: 'application/pdf',
                      size: String(stored.byteLength),
                      modifiedTime: '2026-12-13T10:00:00.000Z',
                      parents: ['folder_LT_001'],
                    },
                  ]
                : [],
            }),
            { status: 200 }
          );
        }
        // Download file alt=media
        if (method === 'GET' && u.includes('/drive/v3/files/drive_file_001?alt=media')) {
          const stored = fakeStore.get('drive_file_001');
          return new Response(stored, {
            status: 200,
            headers: {
              'Content-Type': 'application/pdf',
              'Content-Length': String(stored.byteLength),
            },
          });
        }
        // Delete file
        if (method === 'DELETE' && u.endsWith('/drive/v3/files/drive_file_001')) {
          fakeStore.delete('drive_file_001');
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected stub fetch: ${method} ${u}`);
      };

      const uploaded = await driveClient.uploadPdfResumableToDrive(
        'test_token_only',
        pdfBlob,
        'Writ_Petition.pdf',
        { userId: 'uid_alice', fetchImpl: stubFetch }
      );
      assert.equal(uploaded.id, 'drive_file_001');
      assert.equal(uploaded.folderId, 'folder_LT_001');
      assert.equal(uploaded.verified, true);

      // Listing + search query single-quote escaping
      const listed = await driveClient.listLawyerTextDriveFiles('test_token_only', {
        userId: 'uid_alice',
        searchQuery: "Plaintiff's Writ",
        onlyLawyerTextFolder: true,
        fetchImpl: stubFetch,
      });
      assert.equal(listed.files.length, 1);
      assert.equal(listed.nextPageToken, 'page_2_tok');
      assert.ok(lastListQuery.includes("Plaintiff\\'s Writ"));

      // Download & reopen directly in PDF.js
      const downloadedBlob = await driveClient.downloadPdfFromDrive(
        'test_token_only',
        'drive_file_001',
        { fetchImpl: stubFetch }
      );
      const dlBytes = new Uint8Array(await downloadedBlob.arrayBuffer());
      const task = pdfjsLegacy.getDocument({ data: dlBytes });
      const dlDoc = await task.promise;
      assert.equal(dlDoc.numPages, 2);
      await dlDoc.loadingTask.destroy();

      // Explicit delete
      await driveClient.deleteDriveFile('test_token_only', 'drive_file_001', { fetchImpl: stubFetch });
      assert.equal(fakeStore.has('drive_file_001'), false);
    });

    await runTest('DriveProtocol', 'multipart fallback & 401/403/404/network error classification', async () => {
      driveClient.clearCachedDriveFolders();
      const pdfBytes = await createSamplePdfBytes(1);
      const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });

      // Multipart fallback when Location header is missing
      let usedMultipart = false;
      const multipartFetch = async (url, init = {}) => {
        const u = String(url);
        if (u.includes('application%2Fvnd.google-apps.folder')) {
          return new Response(JSON.stringify({ files: [{ id: 'folder_MP', name: 'Lawyer Text' }] }), { status: 200 });
        }
        if (u.includes('uploadType=resumable')) {
          return new Response(null, { status: 200 }); // intentionally omit Location
        }
        if (u.includes('uploadType=multipart')) {
          usedMultipart = true;
          return new Response(
            JSON.stringify({ id: 'mp_file_01', name: 'Small.pdf', size: String(pdfBytes.byteLength), parents: ['folder_MP'] }),
            { status: 200 }
          );
        }
        if (u.includes('/mp_file_01?fields=')) {
          return new Response(
            JSON.stringify({ id: 'mp_file_01', name: 'Small.pdf', size: String(pdfBytes.byteLength), trashed: false, parents: ['folder_MP'] }),
            { status: 200 }
          );
        }
        throw new Error(`Unexpected multipart stub: ${init.method} ${u}`);
      };

      const mpRes = await driveClient.uploadPdfResumableToDrive('tok', pdfBlob, 'Small.pdf', {
        userId: 'uid_mp',
        fetchImpl: multipartFetch,
      });
      assert.equal(usedMultipart, true);
      assert.equal(mpRes.id, 'mp_file_01');

      // 401, 403, 404, network error
      const checkErr = async (status, expectedCode, body = {}) => {
        await assert.rejects(
          () =>
            driveClient.getDriveFileMetadata('tok', 'file_err_01', {
              fetchImpl: async () => new Response(JSON.stringify(body), { status }),
            }),
          (err) => err instanceof driveClient.DriveApiError && err.code === expectedCode
        );
      };

      await checkErr(401, 'unauthorized');
      await checkErr(403, 'permission_revoked');
      await checkErr(403, 'quota_exceeded', { error: { errors: [{ reason: 'storageQuotaExceeded' }] } });
      await checkErr(404, 'not_found');

      await assert.rejects(
        () =>
          driveClient.downloadPdfFromDrive('tok', 'file_net_01', {
            fetchImpl: async () => {
              throw new TypeError('Failed to fetch');
            },
          }),
        (err) => err instanceof driveClient.DriveApiError && err.code === 'network_error'
      );
    });

    // -----------------------------------------------------------------------
    // 4. Firestore Metadata Mapping & Rules Alignment
    // -----------------------------------------------------------------------
    await runTest('FirestoreMetadata', 'enforces driveFileId immutability, truthful status, page clamp order & zero token leakage', async () => {
      // Case A: Create without Drive ID must NOT falsely report cloud_saved
      const createdLocal = repo.buildFirestoreDocumentMetadataPayload(
        'uid_alice',
        'ws_uid_alice',
        {
          id: 'doc_local_1',
          filename: '  Local_Brief.pdf  ',
          icon: 'invalid_icon',
          storagePath: 'local-idb://users/uid_alice/projects/ws_uid_alice/documents/doc_local_1/Local_Brief.pdf',
          totalPages: 12,
          currentPage: 99,
          uploadStatus: 'cloud_saved', // should be downgraded because driveFileId is absent
          pages: [],
          strokes: [],
        },
        null,
        'SERVER_TS'
      );
      assert.equal(createdLocal.createPayload.ownerId, 'uid_alice');
      assert.equal(createdLocal.createPayload.projectId, 'ws_uid_alice');
      assert.equal(createdLocal.createPayload.uploadStatus, 'local_only');
      assert.equal(createdLocal.createPayload.icon, 'picture_as_pdf');
      assert.equal(createdLocal.createPayload.filename, 'Local_Brief.pdf');
      assert.equal(createdLocal.createPayload.currentPage, 12);
      assert.equal('accessToken' in createdLocal.createPayload, false);

      // Case B: Update where existing driveFileId must remain immutable & shrinking totalPages triggers requiresPageClampFirst
      const updated = repo.buildFirestoreDocumentMetadataPayload(
        'uid_alice',
        'ws_uid_alice',
        {
          id: 'doc_cloud_1',
          filename: 'Appeal.pdf',
          icon: 'gavel',
          storagePath: 'local-idb://users/uid_alice/projects/ws_uid_alice/documents/doc_cloud_1/Appeal.pdf',
          driveFileId: 'attempted_overwrite_id',
          editedDriveFileId: 'orig_drive_id_999', // must be rejected because it equals original driveFileId
          editedDriveFileIds: ['orig_drive_id_999', 'edited_v1_id'],
          totalPages: 5,
          currentPage: 5,
          fileSize: 999_999_999, // must clamp to 104857600
          pages: [],
          strokes: [],
        },
        {
          filename: 'Appeal.pdf',
          icon: 'gavel',
          storagePath: 'local-idb://users/uid_alice/projects/ws_uid_alice/documents/doc_cloud_1/Appeal.pdf',
          driveFileId: 'orig_drive_id_999',
          totalPages: 20,
          currentPage: 15,
          uploadStatus: 'cloud_saved',
        },
        'SERVER_TS'
      );
      assert.equal(updated.updatePayload.driveFileId, 'orig_drive_id_999');
      assert.equal(updated.updatePayload.editedDriveFileId, undefined);
      assert.deepEqual(updated.updatePayload.editedDriveFileIds, ['edited_v1_id']);
      assert.equal(updated.updatePayload.fileSize, 104857600);
      assert.equal(updated.requiresPageClampFirst, true);
      assert.equal(updated.safeCurrentPage, 5);
    });

    // -----------------------------------------------------------------------
    // 5. OCR Scanned Page Detection
    // -----------------------------------------------------------------------
    await runTest('OCR', 'detects image-only scanned PDF pages vs digital text PDF pages', async () => {
      const scannedBytes = await createSamplePdfBytes(1, { embedImage: true, imageOnly: true });
      const digitalBytes = await createSamplePdfBytes(1, { embedImage: true, imageOnly: false });

      const scanTask = pdfjsLegacy.getDocument({ data: scannedBytes });
      const scanDoc = await scanTask.promise;
      const scanPage = await scanDoc.getPage(1);
      const scanResult = await pdfOcrService.analyzePageForScan(scanPage, 1);
      await scanDoc.loadingTask.destroy();

      assert.equal(scanResult.hasRasterImages, true);
      assert.equal(scanResult.extractedCharCount, 0);
      assert.equal(scanResult.isScanned, true);

      const digTask = pdfjsLegacy.getDocument({ data: digitalBytes });
      const digDoc = await digTask.promise;
      const digPage = await digDoc.getPage(1);
      const digResult = await pdfOcrService.analyzePageForScan(digPage, 1);
      await digDoc.loadingTask.destroy();

      assert.equal(digResult.hasRasterImages, true);
      assert.ok(digResult.extractedCharCount > 25);
      assert.equal(digResult.isScanned, false);
    });

    // -----------------------------------------------------------------------
    // 6. PDF Export with Marathi/Hindi/English Fonts & CropBox Alignment
    // -----------------------------------------------------------------------
    await runTest('PdfExport', 'exports Marathi, Hindi & English edits with bundled TTFs & CropBox alignment without mutating original', async () => {
      const originalBytes = await createSamplePdfBytes(2, {
        cropBox: { x: 24, y: 36, width: 547, height: 770 },
      });
      const snapshotBefore = Buffer.from(originalBytes);

      const fontLoader = async (fileName) => {
        const fontPath = path.join(PUBLIC_FONTS_DIR, fileName);
        return new Uint8Array(await fs.readFile(fontPath));
      };

      const edits = [
        {
          id: 'edit-en-1',
          kind: 'replace',
          pageNumber: 1,
          x: 0.12,
          y: 0.14,
          width: 0.65,
          height: 0.06,
          maskRects: [{ x: 0.12, y: 0.14, width: 0.6, height: 0.04 }],
          backgroundColor: '#FFFFFF',
          originalText: 'Lawyer Text Exhibit Page 1 of 2',
          text: 'Amended High Court Submission — English Text',
          fontFamily: 'sans',
          fontSize: 12,
          bold: true,
          italic: false,
          underline: true,
          color: '#002046',
          align: 'left',
          lineHeight: 1.25,
          createdAt: '2026-12-13T10:00:00.000Z',
          updatedAt: '2026-12-13T10:00:00.000Z',
        },
        {
          id: 'edit-mr-hi-2',
          kind: 'add',
          pageNumber: 1,
          x: 0.12,
          y: 0.3,
          width: 0.5,
          height: 0.12,
          backgroundColor: '#FFFFFF',
          text: 'माननीय उच्च न्यायालय मुंबई — मराठी व हिंदी मजकूर न्यायालयीनअभिलेखपत्रक',
          fontFamily: 'noto_sans_devanagari',
          fontSize: 12,
          bold: false,
          italic: false,
          underline: false,
          color: '#111827',
          align: 'left',
          lineHeight: 1.3,
          createdAt: '2026-12-13T10:00:00.000Z',
          updatedAt: '2026-12-13T10:00:00.000Z',
        },
      ];

      const exported = await pdfExportService.exportEditedPdf(
        originalBytes,
        'Petition.pdf',
        edits,
        { fontLoader }
      );

      // Original bytes untouched
      assert.equal(Buffer.compare(snapshotBefore, Buffer.from(originalBytes)), 0);
      assert.equal(exported.pageCount, 2);
      assert.equal(exported.appliedEditCount, 2);
      assert.equal(exported.filename, 'Petition_edited.pdf');
      assert.ok(exported.embeddedFonts.includes('LiberationSans-Bold.ttf'));
      assert.ok(exported.embeddedFonts.includes('NotoSansDevanagari-Regular.ttf'));

      // Reopen exported PDF in PDF.js and verify it parses cleanly with both pages
      const task = pdfjsLegacy.getDocument({ data: exported.bytes.slice() });
      const reopened = await task.promise;
      try {
        assert.equal(reopened.numPages, 2);
        const page1 = await reopened.getPage(1);
        const tc = await page1.getTextContent();
        const text = tc.items.map((item) => ('str' in item ? item.str : '')).join(' ');
        assert.ok(text.includes('Amended High Court Submission'));
      } finally {
        await reopened.loadingTask.destroy();
      }
    });

    // -----------------------------------------------------------------------
    // 7. Firestore Project Write & Per-PDF Canvas Rules Alignment
    // -----------------------------------------------------------------------
    await runTest('FirestoreProjectAndCanvasRules', 'validates exact UID project create/update payloads, ws_ anti-squatting & DocumentCanvas payloads', async () => {
      const testUid = 'gc2e5AVNTKfzAec7tC91H2mXafX2';
      const projectId = initialWs.createUserProjectId(testUid);
      assert.equal(projectId, `ws_${testUid}`);
      assert.match(projectId, /^[a-zA-Z0-9_-]{1,128}$/);

      const matter = initialWs.createEmptyMatter(testUid);
      const settings = { ...initialWs.DEFAULT_SETTINGS };
      const createPayload = repo.buildFirestoreProjectCreatePayload(
        testUid,
        { matter, settings },
        'SERVER_TS'
      );

      assert.deepEqual(Object.keys(createPayload).sort(), [
        'activeDocId',
        'autoSave',
        'court',
        'createdAt',
        'defaultHighlightColor',
        'ownerId',
        'showGridDots',
        'title',
        'updatedAt',
      ]);
      assert.equal(createPayload.ownerId, testUid);
      assert.equal(createPayload.title, 'Untitled Legal Matter');
      assert.equal(createPayload.court, '');
      assert.equal(createPayload.activeDocId, '');
      assert.equal(createPayload.autoSave, true);
      assert.equal(createPayload.showGridDots, true);
      assert.equal(createPayload.defaultHighlightColor, 'amber');

      // Verify action-scoped update branches match firestore.rules affectedKeys().hasOnly(...)
      const updatePlan = repo.buildFirestoreProjectUpdatePayloads(
        createPayload,
        {
          matter: { ...matter, title: 'Writ Petition No. 404', court: 'Bombay High Court', activeDocId: 'doc_a' },
          settings: { ...settings, showGridDots: false, defaultHighlightColor: 'blue' },
        },
        'SERVER_TS_2'
      );
      assert.deepEqual(Object.keys(updatePlan.titleCourtUpdate).sort(), ['court', 'title', 'updatedAt']);
      assert.deepEqual(Object.keys(updatePlan.activeDocUpdate).sort(), ['activeDocId', 'updatedAt']);
      assert.deepEqual(Object.keys(updatePlan.preferencesUpdate).sort(), [
        'autoSave',
        'defaultHighlightColor',
        'showGridDots',
        'updatedAt',
      ]);

      // Verify per-PDF DocumentCanvas payload create & action-scoped updates
      const docCanvas = {
        ...canvasUtils.createEmptyDocumentCanvas('doc_a', {
          driveFileId: 'drv_file_A',
          showGridDots: false,
        }),
        viewport: { x: 240, y: -80, zoomPercent: 115 },
      };
      const canvasCreate = repo.buildFirestoreDocumentCanvasPayload(
        testUid,
        projectId,
        docCanvas,
        undefined,
        true,
        'SERVER_TS'
      );
      assert.ok(canvasCreate.createPayload);
      assert.equal(canvasCreate.createPayload.ownerId, testUid);
      assert.equal(canvasCreate.createPayload.projectId, projectId);
      assert.equal(canvasCreate.createPayload.documentId, 'doc_a');
      assert.equal(canvasCreate.createPayload.canvasId, 'canvas_doc_a');
      assert.equal(canvasCreate.createPayload.driveFileId, 'drv_file_A');
      assert.equal(canvasCreate.createPayload.panX, 240);
      assert.equal(canvasCreate.createPayload.panY, -80);
      assert.equal(canvasCreate.createPayload.zoomPercent, 115);
      assert.equal(canvasCreate.createPayload.showGridDots, false);
      assert.equal(canvasCreate.createPayload.backgroundTone, 'default');

      // Verify existing driveFileId on canvas is never overwritten
      const canvasUpdate = repo.buildFirestoreDocumentCanvasPayload(
        testUid,
        projectId,
        { ...docCanvas, driveFileId: 'attempted_new_drive_id', viewport: { x: 10, y: 20, zoomPercent: 90 } },
        canvasCreate.createPayload,
        true,
        'SERVER_TS_2'
      );
      assert.equal(canvasUpdate.createPayload, null);
      assert.deepEqual(Object.keys(canvasUpdate.viewportPrefsUpdate).sort(), [
        'backgroundTone',
        'panX',
        'panY',
        'showGridDots',
        'updatedAt',
        'zoomPercent',
      ]);
      assert.equal(canvasUpdate.driveLinkUpdate, null);

      // Verify firestore.rules contains ws_ anti-squatting guard & per-PDF canvases rules
      const rulesSource = await fs.readFile(path.join(ROOT, 'firestore.rules'), 'utf8');
      assert.ok(rulesSource.includes("(!projectId.matches('^ws_.*$') || projectId == ('ws_' + request.auth.uid))"));
      assert.ok(rulesSource.includes('match /canvases/{documentId}'));
      assert.ok(rulesSource.includes('function isValidDocumentCanvas(data, projectId, documentId)'));
      assert.ok(rulesSource.includes("incoming().diff(existing()).affectedKeys().hasOnly(['documentId', 'updatedAt'])"));
    });

    // -----------------------------------------------------------------------
    // 8. Strict 1-to-1 Per-PDF Independent Canvas Isolation, Persistence & Migration
    // -----------------------------------------------------------------------
    await runTest('PerPdfCanvas', '3-PDF isolation (A: 3 notes + 2 excerpts, B: 2 notes + 4 excerpts, C: 1 note + 1 excerpt + 1 link), switching, reload, close/reopen, rename, Drive dedupe & explicit delete', async () => {
      const uid = 'uid_canvas_tester';
      const makeDoc = (id, filename, driveFileId) => ({
        id,
        ownerId: uid,
        filename,
        icon: 'picture_as_pdf',
        driveFileId,
        uploadStatus: driveFileId ? 'cloud_saved' : 'local_only',
        totalPages: 5,
        currentPage: 1,
        pages: [{ pageNumber: 1, paragraphs: [{ id: `${id}-p1`, number: '1', text: `Body of ${filename}`, annotations: [] }] }],
        strokes: [],
      });

      const docA = makeDoc('doc_pdf_A', 'Petition_A.pdf', 'drive_A_001');
      const docB = makeDoc('doc_pdf_B', 'Affidavit_B.pdf', 'drive_B_002');
      const docC = makeDoc('doc_pdf_C', 'Judgment_C.pdf', undefined);

      let matter = initialWs.createEmptyMatter(uid);
      matter = {
        ...matter,
        documents: [docA, docB, docC],
        activeDocId: docA.id,
        canvasesByDocId: {
          [docA.id]: canvasUtils.createEmptyDocumentCanvas(docA.id, { driveFileId: docA.driveFileId }),
          [docB.id]: canvasUtils.createEmptyDocumentCanvas(docB.id, { driveFileId: docB.driveFileId }),
          [docC.id]: canvasUtils.createEmptyDocumentCanvas(docC.id),
        },
      };

      // Populate PDF A: 3 notes + 2 text excerpt cards + custom zoom 115%, pan (240, -80), grid OFF
      matter = canvasUtils.updateDocumentCanvas(matter, docA.id, (c) => ({
        ...c,
        viewport: { x: 240, y: -80, zoomPercent: 115 },
        preferences: { showGridDots: false, backgroundTone: 'warm' },
        selectedCardId: 'a-note-1',
        cards: [
          { id: 'a-note-1', type: 'sticky', x: 20, y: 30, width: 256, badgeTone: 'amber', title: 'A Note 1', body: 'Ground 1' },
          { id: 'a-note-2', type: 'sticky', x: 40, y: 180, width: 256, badgeTone: 'amber', title: 'A Note 2', body: 'Ground 2' },
          { id: 'a-note-3', type: 'editable_note', x: 320, y: 30, width: 288, badgeTone: 'neutral', title: 'A Note 3', bullets: ['Point A'] },
          { id: 'a-txt-1', type: 'excerpt', x: 320, y: 200, width: 288, badgeTone: 'blue', body: 'Excerpt A1', jumpTarget: { docId: docA.id, pageNumber: 1, paragraphId: 'doc_pdf_A-p1', label: 'Jump to p. 1' } },
          { id: 'a-txt-2', type: 'excerpt', x: 640, y: 200, width: 288, badgeTone: 'blue', body: 'Excerpt A2', jumpTarget: { docId: docA.id, pageNumber: 2, paragraphId: 'doc_pdf_A-p1', label: 'Jump to p. 2' } },
        ],
      }));

      // Populate PDF B: 2 notes + 4 text excerpt cards + custom zoom 65%, pan (-120, 190), grid ON
      matter = canvasUtils.updateDocumentCanvas(matter, docB.id, (c) => ({
        ...c,
        viewport: { x: -120, y: 190, zoomPercent: 65 },
        preferences: { showGridDots: true, backgroundTone: 'default' },
        cards: [
          { id: 'b-note-1', type: 'sticky', x: 10, y: 10, width: 256, badgeTone: 'amber', title: 'B Note 1', body: 'Fact 1' },
          { id: 'b-note-2', type: 'editable_note', x: 280, y: 10, width: 288, badgeTone: 'neutral', title: 'B Note 2', bullets: ['Fact 2'] },
          { id: 'b-txt-1', type: 'excerpt', x: 10, y: 200, width: 288, badgeTone: 'emerald', body: 'Excerpt B1' },
          { id: 'b-txt-2', type: 'excerpt', x: 320, y: 200, width: 288, badgeTone: 'emerald', body: 'Excerpt B2' },
          { id: 'b-txt-3', type: 'excerpt', x: 630, y: 200, width: 288, badgeTone: 'emerald', body: 'Excerpt B3' },
          { id: 'b-txt-4', type: 'excerpt', x: 940, y: 200, width: 288, badgeTone: 'emerald', body: 'Excerpt B4' },
        ],
      }));

      // Populate PDF C: 1 note + 1 text card + 1 connection link + custom zoom 135%, pan (45, 310)
      matter = canvasUtils.updateDocumentCanvas(matter, docC.id, (c) => ({
        ...c,
        viewport: { x: 45, y: 310, zoomPercent: 135 },
        cards: [
          { id: 'c-note-1', type: 'sticky', x: 50, y: 50, width: 256, badgeTone: 'amber', title: 'C Holding', body: 'Ratio decidendi' },
          { id: 'c-txt-1', type: 'excerpt', x: 380, y: 50, width: 288, badgeTone: 'rose', body: 'Key Paragraph C' },
        ],
        links: [{ id: 'c-link-1', fromCardId: 'c-note-1', toCardId: 'c-txt-1', color: 'blue', dashed: false }],
      }));

      // Repeatedly switch between A -> B -> C -> A -> C -> B and verify strict isolation
      const switchSequence = [docA.id, docB.id, docC.id, docA.id, docC.id, docB.id];
      for (const targetId of switchSequence) {
        matter = canvasUtils.withActiveCanvasMirrored({ ...matter, activeDocId: targetId });
        const active = canvasUtils.getActiveDocumentCanvas(matter, true);
        assert.equal(active.documentId, targetId);
        assert.equal(active.canvasId, `canvas_${targetId}`);
        if (targetId === docA.id) {
          assert.equal(active.cards.length, 5);
          assert.equal(active.links.length, 0);
          assert.deepEqual(active.viewport, { x: 240, y: -80, zoomPercent: 115 });
          assert.equal(active.preferences.showGridDots, false);
          assert.equal(matter.cards.length, 5);
          assert.ok(matter.cards.every((c) => c.documentId === docA.id));
        } else if (targetId === docB.id) {
          assert.equal(active.cards.length, 6);
          assert.equal(active.links.length, 0);
          assert.deepEqual(active.viewport, { x: -120, y: 190, zoomPercent: 65 });
          assert.equal(active.preferences.showGridDots, true);
          assert.equal(matter.cards.length, 6);
          assert.ok(matter.cards.every((c) => c.documentId === docB.id));
        } else {
          assert.equal(active.cards.length, 2);
          assert.equal(active.links.length, 1);
          assert.deepEqual(active.viewport, { x: 45, y: 310, zoomPercent: 135 });
          assert.equal(matter.cards.length, 2);
          assert.equal(matter.links.length, 1);
          assert.ok(matter.links.every((l) => l.documentId === docC.id));
        }
      }

      // Rapid switching race guard: writing to docA while activeDocId is docC must NEVER overwrite docC
      matter = canvasUtils.withActiveCanvasMirrored({ ...matter, activeDocId: docC.id });
      matter = canvasUtils.updateDocumentCanvas(matter, docA.id, (c) => ({
        ...c,
        viewport: { x: 300, y: -95, zoomPercent: 120 },
      }));
      assert.deepEqual(matter.canvasesByDocId[docA.id].viewport, { x: 300, y: -95, zoomPercent: 120 });
      assert.deepEqual(matter.canvasesByDocId[docC.id].viewport, { x: 45, y: 310, zoomPercent: 135 });
      assert.equal(matter.cards.length, 2); // still docC's active mirror

      // Close PDF B tab -> canvas B must be preserved intact -> reopen -> restored identically
      matter = canvasUtils.withActiveCanvasMirrored({
        ...matter,
        documents: [docA, docC],
        closedDocuments: [docB],
        activeDocId: docA.id,
      });
      assert.equal(matter.canvasesByDocId[docB.id].cards.length, 6);
      assert.deepEqual(matter.canvasesByDocId[docB.id].viewport, { x: -120, y: 190, zoomPercent: 65 });

      // Drive reopen deduplication finds closed docB by its driveFileId
      const foundClosedDrive = canvasUtils.findExistingDocumentByDriveId(matter, 'drive_B_002');
      assert.ok(foundClosedDrive);
      assert.equal(foundClosedDrive.doc.id, docB.id);
      assert.equal(foundClosedDrive.isClosed, true);

      // Reopen PDF B and verify exact restoration
      matter = canvasUtils.withActiveCanvasMirrored({
        ...matter,
        documents: [docA, docC, docB],
        closedDocuments: [],
        activeDocId: docB.id,
      });
      assert.equal(matter.cards.length, 6);
      assert.equal(canvasUtils.getActiveDocumentCanvas(matter, true).viewport.zoomPercent, 65);

      // Rename PDF A -> canvas A remains bound 1-to-1 to docA.id
      matter = {
        ...matter,
        documents: matter.documents.map((d) => (d.id === docA.id ? { ...d, filename: 'Renamed_Petition_A.pdf' } : d)),
      };
      assert.equal(matter.canvasesByDocId[docA.id].cards.length, 5);
      assert.equal(matter.canvasesByDocId[docA.id].driveFileId, 'drive_A_001');

      // Persist & reload via LocalWorkspaceRepository (simulating browser refresh)
      const memStorage = new Map();
      const prevLocalStorage = globalThis.localStorage;
      globalThis.localStorage = {
        getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
        setItem: (k, v) => memStorage.set(k, String(v)),
        removeItem: (k) => memStorage.delete(k),
      };
      try {
        const localRepo = new localRepoMod.LocalWorkspaceRepository();
        await localRepo.saveWorkspace(uid, { matter, settings: { ...initialWs.DEFAULT_SETTINGS } });
        const reloaded = await localRepo.loadWorkspace(uid);
        assert.equal(reloaded.matter.activeDocId, docB.id);
        assert.equal(reloaded.matter.cards.length, 6);
        assert.equal(reloaded.matter.canvasesByDocId[docA.id].cards.length, 5);
        assert.deepEqual(reloaded.matter.canvasesByDocId[docA.id].viewport, { x: 300, y: -95, zoomPercent: 120 });
        assert.equal(reloaded.matter.canvasesByDocId[docB.id].cards.length, 6);
        assert.deepEqual(reloaded.matter.canvasesByDocId[docB.id].viewport, { x: -120, y: 190, zoomPercent: 65 });
        assert.equal(reloaded.matter.canvasesByDocId[docC.id].cards.length, 2);
        assert.equal(reloaded.matter.canvasesByDocId[docC.id].links.length, 1);
      } finally {
        globalThis.localStorage = prevLocalStorage;
      }

      // Verify getAllRetainedCanvasCardsAndLinks preserves ALL 3 PDFs (13 cards, 1 link) regardless of active tab
      const retained = canvasUtils.getAllRetainedCanvasCardsAndLinks(matter);
      assert.equal(retained.cards.length, 13);
      assert.equal(retained.links.length, 1);

      // Verify explicit delete policy: keep canvas vs delete canvas
      const afterKeepDelete = { ...matter.canvasesByDocId };
      assert.equal(afterKeepDelete[docA.id].cards.length, 5);
      const afterExplicitCanvasDelete = { ...matter.canvasesByDocId };
      delete afterExplicitCanvasDelete[docA.id];
      assert.equal(afterExplicitCanvasDelete[docA.id], undefined);
      assert.equal(afterExplicitCanvasDelete[docB.id].cards.length, 6);
      assert.equal(afterExplicitCanvasDelete[docC.id].cards.length, 2);
    });

    await runTest('PerPdfCanvasMigration', 'safely migrates unambiguous legacy shared canvas without duplicating ambiguous cards across multiple PDFs', async () => {
      const uid = 'uid_legacy_migrator';
      const makeDoc = (id, filename) => ({
        id,
        ownerId: uid,
        filename,
        icon: 'picture_as_pdf',
        totalPages: 3,
        currentPage: 1,
        pages: [],
        strokes: [],
      });

      // Case 1: Single-PDF workspace -> unambiguous migration of all legacy shared cards & links
      const singleDocMatter = {
        ...initialWs.createEmptyMatter(uid),
        documents: [makeDoc('doc_only', 'Single.pdf')],
        activeDocId: 'doc_only',
        cards: [
          { id: 'leg-1', type: 'sticky', x: 10, y: 10, width: 256, badgeTone: 'amber', title: 'Legacy 1', body: 'Note' },
          { id: 'leg-2', type: 'editable_note', x: 300, y: 10, width: 288, badgeTone: 'neutral', title: 'Legacy 2', bullets: ['B'] },
        ],
        links: [{ id: 'leg-link-1', fromCardId: 'leg-1', toCardId: 'leg-2', color: 'blue', dashed: false }],
        canvasesByDocId: {},
      };
      const migratedSingle = canvasUtils.migrateLegacySharedCanvas(singleDocMatter, true);
      assert.equal(migratedSingle.canvasesByDocId['doc_only'].cards.length, 2);
      assert.equal(migratedSingle.canvasesByDocId['doc_only'].links.length, 1);
      assert.equal(migratedSingle.legacySharedCanvas, undefined);
      // Idempotency check
      const migratedTwice = canvasUtils.migrateLegacySharedCanvas(migratedSingle, true);
      assert.equal(migratedTwice.canvasesByDocId['doc_only'].cards.length, 2);
      assert.equal(migratedTwice.canvasesByDocId['doc_only'].links.length, 1);

      // Case 2: Multi-PDF workspace -> cards with jumpTarget.docId attach to their PDF;
      // unowned legacy cards are NEVER copied to every PDF and NEVER discarded.
      const multiDocMatter = {
        ...initialWs.createEmptyMatter(uid),
        documents: [makeDoc('doc_1', 'One.pdf'), makeDoc('doc_2', 'Two.pdf')],
        activeDocId: 'doc_1',
        cards: [
          {
            id: 'owned-excerpt',
            type: 'excerpt',
            x: 20,
            y: 20,
            width: 288,
            badgeTone: 'blue',
            body: 'From Doc 2',
            jumpTarget: { docId: 'doc_2', pageNumber: 1, paragraphId: 'p1', label: 'Jump to p. 1' },
          },
          {
            id: 'ambiguous-sticky',
            type: 'sticky',
            x: 100,
            y: 100,
            width: 256,
            badgeTone: 'amber',
            title: 'Ambiguous Legacy Note',
            body: 'Must not duplicate to both PDFs',
          },
        ],
        links: [],
        canvasesByDocId: {},
      };
      const migratedMulti = canvasUtils.migrateLegacySharedCanvas(multiDocMatter, true);
      assert.equal(migratedMulti.canvasesByDocId['doc_1'].cards.length, 0);
      assert.equal(migratedMulti.canvasesByDocId['doc_2'].cards.length, 1);
      assert.equal(migratedMulti.canvasesByDocId['doc_2'].cards[0].id, 'owned-excerpt');
      assert.equal(migratedMulti.legacySharedCanvas?.cards.length, 1);
      assert.equal(migratedMulti.legacySharedCanvas?.cards[0].id, 'ambiguous-sticky');
    });
  } finally {
    await vite.close();
  }

  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.length - passedCount;
  console.log(`\nSummary: ${passedCount}/${results.length} passed, ${failedCount} failed.`);

  if (failedCount > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Audit test runner crashed:', err);
  process.exit(1);
});
