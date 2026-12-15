/**
 * Lawyer Text — Phase 1.5 Automated Verification Suite
 *
 * Tests:
 * 1.  PDF.js CMaps and Standard Fonts offline staging (dist/cmaps, dist/standard_fonts,
 *     dist/pdfjs-license.txt, Workbox sw.js precache, and Vite dev middleware)
 * 2.  PDF.js loading/extraction for English, Marathi/Hindi Devanagari, and legacy standard-font PDFs
 *     with cMapUrl, cMapPacked, and standardFontDataUrl configured
 * 3.  Persistent browser storage graceful handling (granted, denied, rejected, unsupported)
 * 4.  Full Lawyer Text JSON workspace backup generation (all entities + PDF binaries + zero secrets)
 * 5.  Strict schema validation (rejects bad JSON, wrong format/version, corrupt Base64, bad %PDF-, oversize)
 * 6.  Safe workspace restore into current authenticated user (fresh IDs, existing user docs untouched)
 * 7.  Duplicate restoration prevention
 * 8.  Foreign Google Drive ID stripping & uploadStatus = 'local_only' enforcement
 * 9.  PDF binary integrity byte-for-byte after backup -> restore
 * 10. Annotations, highlights, bookmarks, PDF strokes, canvas strokes, and PDF edit sessions preservation
 * 11. Per-PDF independent canvas relationship preservation (canvasesByDocId, cards, links, jumpTargets, viewport)
 * 12. Failed restore transaction rollback (zero partial records committed)
 * 13. Large backup handling & cumulative binary cap guard
 * 14. Structured Markdown Legal Research Summary export & THIRD_PARTY_NOTICES.md attribution check
 */

import 'regenerator-runtime/runtime.js';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';

const ROOT = process.cwd();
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

async function createEnglishStandardFontPdf(label = 'Supreme Court of India - English Judgment') {
  const doc = await PDFDocument.create();
  const times = await doc.embedFont(StandardFonts.TimesRoman);
  const helvetica = await doc.embedFont(StandardFonts.HelveticaBold);
  const courier = await doc.embedFont(StandardFonts.Courier);
  const page = doc.addPage([595, 842]);
  page.drawText(label, { x: 64, y: 760, size: 14, font: helvetica });
  page.drawText('Article 21 protects life and personal liberty under procedure established by law.', {
    x: 64,
    y: 725,
    size: 11,
    font: times,
  });
  page.drawText('Citation: (2017) 10 SCC 1', { x: 64, y: 700, size: 10, font: courier });
  return new Uint8Array(await doc.save());
}

async function createDevanagariPdf() {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const fontBytes = await fs.readFile(
    path.join(ROOT, 'public/fonts/NotoSansDevanagari-Regular.ttf')
  );
  const devFont = await doc.embedFont(fontBytes);
  const page = doc.addPage([595, 842]);
  page.drawText('उच्च न्यायालय मुंबई — न्यायनिर्णय (मराठी व हिंदी मजकूर)', {
    x: 56,
    y: 760,
    size: 14,
    font: devFont,
  });
  page.drawText('याचिकाकर्ता विरुद्ध महाराष्ट्र शासन — अनुच्छेद २१ प्रमाणे अधिकार.', {
    x: 56,
    y: 724,
    size: 12,
    font: devFont,
  });
  return new Uint8Array(await doc.save());
}

function buildRichTestWorkspace(userId, docAId, docBId) {
  const now = '2026-12-15T06:00:00.000Z';
  const matter = {
    id: `ws_${userId}`,
    ownerId: userId,
    title: 'Writ Petition No. 4092 of 2026 — Constitutional Bench',
    court: 'High Court of Judicature at Bombay',
    updatedAt: now,
    activeDocId: docAId,
    documents: [
      {
        id: docAId,
        ownerId: userId,
        filename: 'Puttaswamy_Privacy_2017.pdf',
        icon: 'gavel',
        storagePath: `local-idb://users/${userId}/projects/ws_${userId}/documents/${docAId}/Puttaswamy_Privacy_2017.pdf`,
        driveFileId: 'FOREIGN_DRIVE_FILE_ID_12345',
        driveFolderId: 'FOREIGN_DRIVE_FOLDER_999',
        editedDriveFileId: 'FOREIGN_EDITED_DRIVE_777',
        editedDriveFileIds: ['FOREIGN_EDITED_OLD_1', 'FOREIGN_EDITED_OLD_2'],
        uploadStatus: 'cloud_saved',
        totalPages: 2,
        currentPage: 1,
        pages: [
          {
            pageNumber: 1,
            courtHeader: 'SUPREME COURT OF INDIA',
            caseTitle: 'Justice K.S. Puttaswamy v. Union of India',
            paragraphs: [
              {
                id: `${docAId}-p1-para-1`,
                number: '1.1',
                text: 'Privacy is a constitutionally protected right which emerges primarily from the guarantee of life and personal liberty in Article 21.',
                bookmarked: true,
                linkedCardId: 'card_a1',
                linkedLabel: 'Excerpt A1',
                annotations: [
                  {
                    id: 'ann_a1',
                    start: 0,
                    end: 42,
                    style: 'highlight',
                    color: 'amber',
                    selectedText: 'Privacy is a constitutionally protected right',
                  },
                ],
              },
            ],
          },
        ],
        strokes: [
          {
            id: 'pstroke_a1',
            pageNumber: 1,
            color: '#1e3a8a',
            points: [
              { x: 10, y: 20 },
              { x: 45, y: 24 },
            ],
          },
        ],
      },
      {
        id: docBId,
        ownerId: userId,
        filename: 'Bombay_HC_Marathi_Order.pdf',
        icon: 'picture_as_pdf',
        storagePath: `local-idb://users/${userId}/projects/ws_${userId}/documents/${docBId}/Bombay_HC_Marathi_Order.pdf`,
        driveFileId: 'FOREIGN_DRIVE_FILE_B_67890',
        uploadStatus: 'cloud_saved',
        totalPages: 1,
        currentPage: 1,
        pages: [
          {
            pageNumber: 1,
            paragraphs: [
              {
                id: `${docBId}-p1-para-1`,
                number: '1.1',
                text: 'उच्च न्यायालय मुंबई — अनुच्छेद २१ अंतर्गत अंतरिम आदेश.',
                bookmarked: false,
                annotations: [
                  {
                    id: 'ann_b1',
                    start: 0,
                    end: 20,
                    style: 'underline',
                    color: 'blue',
                    selectedText: 'उच्च न्यायालय मुंबई',
                  },
                ],
              },
            ],
          },
        ],
        strokes: [],
      },
    ],
    closedDocuments: [],
    cards: [],
    links: [],
    canvasesByDocId: {
      [docAId]: {
        canvasId: `canvas_${docAId}`,
        documentId: docAId,
        driveFileId: 'FOREIGN_CANVAS_DRIVE_ID',
        viewport: { x: 120, y: -45, zoomPercent: 115 },
        selectedCardId: 'card_a1',
        preferences: { showGridDots: true, backgroundTone: 'warm' },
        updatedAt: now,
        cards: [
          {
            id: 'card_a1',
            documentId: docAId,
            type: 'excerpt',
            x: 80,
            y: 120,
            width: 320,
            badgeText: 'RATIO',
            badgeTone: 'blue',
            categoryLabel: 'Article 21',
            body: 'Privacy is intrinsic to life and personal liberty under Article 21.',
            footerMeta: 'Puttaswamy_Privacy_2017.pdf · Page 1',
            jumpTarget: {
              docId: docAId,
              pageNumber: 1,
              paragraphId: `${docAId}-p1-para-1`,
              label: 'P.1 ¶1.1',
            },
          },
          {
            id: 'card_a2',
            documentId: docAId,
            type: 'editable_note',
            x: 460,
            y: 140,
            width: 300,
            badgeTone: 'emerald',
            title: 'Oral Submissions',
            bullets: [
              'Apply three-fold proportionality test from Puttaswamy.',
              'Distinguish administrative convenience from compelling state interest.',
            ],
          },
        ],
        links: [
          {
            id: 'link_a1',
            documentId: docAId,
            fromCardId: 'card_a1',
            toCardId: 'card_a2',
            color: 'blue',
            dashed: false,
          },
        ],
      },
      [docBId]: {
        canvasId: `canvas_${docBId}`,
        documentId: docBId,
        viewport: { x: -30, y: 60, zoomPercent: 95 },
        selectedCardId: null,
        preferences: { showGridDots: false, backgroundTone: 'plain' },
        updatedAt: now,
        cards: [
          {
            id: 'card_b1',
            documentId: docBId,
            type: 'sticky',
            x: 50,
            y: 90,
            width: 280,
            badgeTone: 'amber',
            title: 'Marathi Interim Order Note',
            body: 'Interim stay granted pending constitutional bench hearing.',
          },
        ],
        links: [],
      },
    },
  };

  const settings = {
    autoSave: true,
    showGridDots: true,
    defaultHighlightColor: 'amber',
  };

  return { matter, settings };
}

async function main() {
  console.log('\n=== Lawyer Text Phase 1.5 Automated Verification Suite ===\n');

  const vite = await createServer({
    root: ROOT,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  });

  try {
    const pdfjsRuntime = await vite.ssrLoadModule('/src/services/pdf/pdfjsRuntime.ts');
    const pdfjsLegacy = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const dexiePdfStorageMod = await vite.ssrLoadModule('/src/services/storage/dexiePdfStorage.ts');
    const dbMod = await vite.ssrLoadModule('/src/services/db/lawyerTextDb.ts');
    const repoMod = await vite.ssrLoadModule('/src/services/db/dexieWorkspaceRepository.ts');
    const portability = await vite.ssrLoadModule(
      '/src/services/portability/workspacePortability.ts'
    );

    // Configure PDF.js worker URL for Node runtime (browser uses Vite ?url asset)
    pdfjsRuntime.ensurePdfJsWorkerConfigured();
    pdfjsLegacy.GlobalWorkerOptions.workerSrc = pathToFileURL(
      path.resolve(ROOT, 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs')
    ).href;

    // -------------------------------------------------------------------------
    // 1. PDF.js Offline CMaps & Standard Fonts Staging Verification
    // -------------------------------------------------------------------------
    await runTest('PDF.js Offline', 'dist/ contains cmaps, standard_fonts, pdfjs-license.txt & Workbox precache', async () => {
      const distDir = path.join(ROOT, 'dist');
      const cmapsDir = path.join(distDir, 'cmaps');
      const stdFontsDir = path.join(distDir, 'standard_fonts');
      const licenseFile = path.join(distDir, 'pdfjs-license.txt');
      const swPath = path.join(distDir, 'sw.js');

      const cmapFiles = await fs.readdir(cmapsDir);
      const stdFontFiles = await fs.readdir(stdFontsDir);
      const licenseStat = await fs.stat(licenseFile);
      const swContent = await fs.readFile(swPath, 'utf8');

      assert.ok(cmapFiles.some((f) => f.endsWith('.bcmap')), 'dist/cmaps must contain .bcmap files');
      assert.ok(cmapFiles.length >= 100, `Expected >=100 CMap files, got ${cmapFiles.length}`);
      assert.ok(
        stdFontFiles.some((f) => f.endsWith('.pfb')),
        'dist/standard_fonts must contain .pfb Foxit standard fonts'
      );
      assert.ok(
        stdFontFiles.some((f) => f.endsWith('.ttf')),
        'dist/standard_fonts must contain .ttf Liberation standard fonts'
      );
      assert.ok(
        stdFontFiles.includes('LICENSE_FOXIT') && stdFontFiles.includes('LICENSE_LIBERATION'),
        'dist/standard_fonts must retain upstream font licenses'
      );
      assert.ok(licenseStat.size > 1000, 'dist/pdfjs-license.txt must contain PDF.js license');
      assert.ok(
        swContent.includes('cmaps/') && swContent.includes('.bcmap'),
        'Workbox sw.js must precache local cmaps/*.bcmap files for offline use'
      );
      assert.ok(
        swContent.includes('standard_fonts/') && swContent.includes('.pfb'),
        'Workbox sw.js must precache local standard_fonts/*.pfb files for offline use'
      );
    });

    await runTest('PDF.js Offline', 'getPdfJsResourceUrls configures cMapUrl, cMapPacked & standardFontDataUrl', async () => {
      const nodeCfg = pdfjsRuntime.getPdfJsResourceUrls();
      assert.equal(nodeCfg.cMapPacked, true);
      assert.ok(nodeCfg.cMapUrl.endsWith('cmaps/'));
      assert.ok(nodeCfg.standardFontDataUrl.endsWith('standard_fonts/'));
    });

    // -------------------------------------------------------------------------
    // 2. PDF Rendering / Loading Verification (English, Devanagari, Legacy Standard Fonts)
    // -------------------------------------------------------------------------
    await runTest('PDF.js Fonts', 'Loads English standard-font PDF and Marathi/Hindi Devanagari PDF without standardFontDataUrl warning', async () => {
      const capturedWarnings = [];
      const origWarn = console.warn;
      console.warn = (...args) => {
        capturedWarnings.push(args.map(String).join(' '));
      };
      try {
        const englishBytes = await createEnglishStandardFontPdf();
        const englishBlob = new Blob([englishBytes], { type: 'application/pdf' });
        const englishSummary = await pdfjsRuntime.extractPdfDocumentSummary(
          englishBlob,
          'doc_en',
          { filename: 'English_StandardFonts.pdf' }
        );
        assert.equal(englishSummary.totalPages, 1);
        const enText = englishSummary.pages[0].paragraphs.map((p) => p.text).join(' ');
        assert.ok(enText.includes('Article 21'), 'English PDF text must extract cleanly');

        const devBytes = await createDevanagariPdf();
        const devBlob = new Blob([devBytes], { type: 'application/pdf' });
        const devSummary = await pdfjsRuntime.extractPdfDocumentSummary(devBlob, 'doc_mr', {
          filename: 'Marathi_Hindi_Order.pdf',
        });
        assert.equal(devSummary.totalPages, 1);
        const devText = devSummary.pages[0].paragraphs.map((p) => p.text).join(' ');
        assert.ok(
          /[\u0900-\u097F]{4,}/.test(devText) &&
            devText.includes('मुंबई') &&
            devText.includes('शासन') &&
            devText.includes('२१'),
          `Devanagari PDF text must extract Unicode Marathi/Hindi words cleanly, got: ${devText}`
        );
      } finally {
        console.warn = origWarn;
      }

      const fontWarn = capturedWarnings.find((w) => w.includes('standardFontDataUrl'));
      assert.equal(
        fontWarn,
        undefined,
        `Unexpected standardFontDataUrl warning: ${fontWarn ?? ''}`
      );
    });

    // -------------------------------------------------------------------------
    // 3. Persistent Browser Storage Request (Graceful Handling)
    // -------------------------------------------------------------------------
    await runTest('Persistent Storage', 'Handles granted, denied, rejected, and unsupported browser storage gracefully', async () => {
      const origDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
      const setNav = (val) => {
        Object.defineProperty(globalThis, 'navigator', {
          value: val,
          configurable: true,
          writable: true,
        });
      };

      try {
        // Unsupported
        setNav({});
        assert.equal(await dexiePdfStorageMod.requestPersistentBrowserStorage(), 'unsupported');

        // Granted
        let called = 0;
        setNav({
          storage: {
            persist: async () => {
              called += 1;
              return true;
            },
          },
        });
        assert.equal(await dexiePdfStorageMod.requestPersistentBrowserStorage(), 'granted');
        assert.equal(called, 1);

        // Denied
        setNav({ storage: { persist: async () => false } });
        assert.equal(await dexiePdfStorageMod.requestPersistentBrowserStorage(), 'denied');

        // Rejected promise (never throws)
        setNav({
          storage: {
            persist: async () => {
              throw new Error('SecurityError');
            },
          },
        });
        assert.equal(await dexiePdfStorageMod.requestPersistentBrowserStorage(), 'denied');

        // Verify DexiePdfStorageProvider.savePdfBlob triggers persist without blocking
        let triggeredOnSave = false;
        setNav({
          storage: {
            estimate: async () => ({ usage: 1024, quota: 500 * 1024 * 1024 }),
            persist: async () => {
              triggeredOnSave = true;
              return true;
            },
          },
        });
        const idb = new IDBFactory();
        const db = dbMod.createIsolatedLawyerTextDb({
          dbName: 'p15_persist_test',
          indexedDB: idb,
          IDBKeyRange,
        });
        try {
          const storage = new dexiePdfStorageMod.DexiePdfStorageProvider(db);
          const pdfBytes = await createEnglishStandardFontPdf('Persist Check');
          await storage.savePdfBlob(
            'user_persist',
            'ws_user_persist',
            'doc_p1',
            'persist.pdf',
            new Blob([pdfBytes], { type: 'application/pdf' })
          );
          await new Promise((r) => setTimeout(r, 20));
          assert.equal(triggeredOnSave, true, 'savePdfBlob should invoke navigator.storage.persist()');
        } finally {
          db.close();
        }
      } finally {
        if (origDesc) {
          Object.defineProperty(globalThis, 'navigator', origDesc);
        }
      }
    });

    // -------------------------------------------------------------------------
    // 4–12. Backup, Validation, Safe Restore, Isolation, Integrity & Rollback
    // -------------------------------------------------------------------------
    const sourceUserId = 'advocate_source_uid_01';
    const targetUserId = 'advocate_target_uid_02';
    const docAId = 'doc_source_alpha';
    const docBId = 'doc_source_beta';

    const pdfABytes = await createEnglishStandardFontPdf('Original Puttaswamy PDF Binary');
    const pdfBBytes = await createDevanagariPdf();
    const { matter: sourceMatter, settings: sourceSettings } = buildRichTestWorkspace(
      sourceUserId,
      docAId,
      docBId
    );

    const sourceIdb = new IDBFactory();
    const sourceDb = dbMod.createIsolatedLawyerTextDb({
      dbName: 'p15_source_db',
      indexedDB: sourceIdb,
      IDBKeyRange,
    });

    let exportedBackupResult;

    try {
      const sourceRepo = new repoMod.DexieWorkspaceRepository({ db: sourceDb });
      await sourceRepo.saveWorkspace(sourceUserId, {
        matter: sourceMatter,
        settings: sourceSettings,
      });

      // Seed local PDF binaries, canvas strokes, and PDF edit session in Dexie
      await sourceDb.pdfBlobs.bulkPut([
        {
          storagePath: sourceMatter.documents[0].storagePath,
          docId: docAId,
          projectId: sourceMatter.id,
          ownerId: sourceUserId,
          filename: 'Puttaswamy_Privacy_2017.pdf',
          mimeType: 'application/pdf',
          sizeBytes: pdfABytes.byteLength,
          blob: new Blob([pdfABytes], { type: 'application/pdf' }),
          savedAt: '2026-12-15T06:00:00.000Z',
        },
        {
          storagePath: sourceMatter.documents[1].storagePath,
          docId: docBId,
          projectId: sourceMatter.id,
          ownerId: sourceUserId,
          filename: 'Bombay_HC_Marathi_Order.pdf',
          mimeType: 'application/pdf',
          sizeBytes: pdfBBytes.byteLength,
          blob: new Blob([pdfBBytes], { type: 'application/pdf' }),
          savedAt: '2026-12-15T06:00:00.000Z',
        },
      ]);

      await sourceDb.canvasStrokes.put({
        id: 'cstroke_a1',
        canvasId: `canvas_${docAId}`,
        documentId: docAId,
        projectId: sourceMatter.id,
        ownerId: sourceUserId,
        color: '#b91c1c',
        width: 3,
        opacity: 0.9,
        tool: 'pen',
        points: [
          { x: 100, y: 200, pressure: 0.6 },
          { x: 140, y: 230, pressure: 0.8 },
        ],
        createdAt: '2026-12-15T06:01:00.000Z',
        updatedAt: '2026-12-15T06:01:00.000Z',
        syncStatus: 'local_only',
      });

      await sourceDb.pdfEditSessions.put({
        recordKey: `${sourceUserId}::${docAId}`,
        docId: docAId,
        ownerId: sourceUserId,
        edits: [
          {
            id: 'edit_1',
            pageNumber: 1,
            originalText: 'Privacy',
            newText: 'Constitutional Privacy',
            x: 64,
            y: 725,
            width: 80,
            height: 14,
            fontSize: 11,
            fontFamily: 'serif',
            color: '#000000',
            createdAt: '2026-12-15T06:02:00.000Z',
          },
        ],
        ocrBlocksByPage: {},
        scannedPages: [2],
        version: 2,
        updatedAt: '2026-12-15T06:02:00.000Z',
        syncStatus: 'local_only',
      });

      // 4. Full workspace backup creation & zero secrets verification
      await runTest('Backup Export', 'Generates versioned full workspace backup with all entities and zero secrets/Drive IDs', async () => {
        const progressEvents = [];
        exportedBackupResult = await portability.createWorkspaceBackup({
          userId: sourceUserId,
          matter: sourceMatter,
          settings: sourceSettings,
          db: sourceDb,
          includePdfBinaries: true,
          onProgress: (p) => progressEvents.push(p),
        });

        const { backup, json, filename, skippedPdfCount } = exportedBackupResult;
        assert.equal(backup.format, 'LawyerText');
        assert.equal(backup.version, 1);
        assert.equal(skippedPdfCount, 0);
        assert.ok(filename.endsWith('.lawyertext.json'));
        assert.ok(progressEvents.length >= 2);
        assert.equal(backup.metadata.documentCount, 2);
        assert.equal(backup.metadata.canvasCount, 2);
        assert.equal(backup.metadata.cardCount, 3);
        assert.equal(backup.metadata.linkCount, 1);
        assert.equal(backup.metadata.annotationCount, 2);
        assert.equal(backup.metadata.bookmarkCount, 1);
        assert.equal(backup.metadata.pdfStrokeCount, 1);
        assert.equal(backup.metadata.canvasStrokeCount, 1);
        assert.equal(backup.metadata.editSessionCount, 1);
        assert.equal(backup.metadata.pdfBinaryCount, 2);

        // Must NEVER contain foreign Drive IDs, ownerId, or OAuth/Firebase secret fields
        assert.ok(!json.includes('FOREIGN_DRIVE_FILE_ID_12345'), 'Must strip driveFileId');
        assert.ok(!json.includes('FOREIGN_DRIVE_FOLDER_999'), 'Must strip driveFolderId');
        assert.ok(!json.includes('FOREIGN_EDITED_DRIVE_777'), 'Must strip editedDriveFileId');
        assert.ok(!json.includes('FOREIGN_CANVAS_DRIVE_ID'), 'Must strip canvas driveFileId');
        assert.ok(!json.includes(sourceUserId), 'Must not embed source ownerId inside backup');
      });

      // 5. Strict validation tests
      await runTest('Backup Validation', 'Rejects invalid JSON, wrong format/version, missing fields, and oversized files', async () => {
        assert.equal(portability.validateWorkspaceBackup('').valid, false);
        assert.equal(portability.validateWorkspaceBackup('{not valid json').valid, false);
        assert.equal(
          portability.validateWorkspaceBackup(JSON.stringify({ format: 'OtherApp', version: 1 }))
            .valid,
          false
        );
        assert.equal(
          portability.validateWorkspaceBackup(
            JSON.stringify({ format: 'LawyerText', version: 99, project: { title: 'X' }, documents: [], canvasesByDocId: {} })
          ).valid,
          false
        );
        assert.equal(
          portability.validateWorkspaceBackup(
            JSON.stringify({ format: 'LawyerText', version: 1, project: { title: '   ' }, documents: [], canvasesByDocId: {} })
          ).valid,
          false
        );
        // Oversize guard
        assert.equal(
          portability.validateWorkspaceBackup(exportedBackupResult.json, 100).valid,
          false
        );

        // Corrupt %PDF- signature inside embedded binary rejected before any DB write
        const tampered = JSON.parse(exportedBackupResult.json);
        tampered.pdfBinaries[0].dataBase64 = Buffer.from('NOT_A_REAL_PDF_HEADER').toString('base64');
        const targetIdbBad = new IDBFactory();
        const targetDbBad = dbMod.createIsolatedLawyerTextDb({
          dbName: 'p15_bad_pdf_sig_db',
          indexedDB: targetIdbBad,
          IDBKeyRange,
        });
        try {
          await assert.rejects(
            () =>
              portability.restoreWorkspaceBackup({
                userId: targetUserId,
                rawJson: JSON.stringify(tampered),
                db: targetDbBad,
              }),
            /%PDF-/i
          );
          assert.equal(await targetDbBad.documents.count(), 0);
        } finally {
          targetDbBad.close();
        }
      });

      // 6–11. Safe Restore into Target User with Existing Document (Non-Destructive Merge)
      const targetIdb = new IDBFactory();
      const targetDb = dbMod.createIsolatedLawyerTextDb({
        dbName: 'p15_target_db',
        indexedDB: targetIdb,
        IDBKeyRange,
      });

      try {
        const targetRepo = new repoMod.DexieWorkspaceRepository({ db: targetDb });
        const existingDocId = 'doc_existing_never_overwrite';
        const existingPdfBytes = await createEnglishStandardFontPdf('Existing User PDF Safe');
        const existingStoragePath = `local-idb://users/${targetUserId}/projects/ws_${targetUserId}/documents/${existingDocId}/Existing_Matter.pdf`;

        await targetRepo.saveWorkspace(targetUserId, {
          matter: {
            id: `ws_${targetUserId}`,
            ownerId: targetUserId,
            title: 'Target Counsel Existing Matter',
            court: 'Delhi High Court',
            updatedAt: '2026-12-15T05:00:00.000Z',
            activeDocId: existingDocId,
            documents: [
              {
                id: existingDocId,
                ownerId: targetUserId,
                filename: 'Existing_Matter.pdf',
                icon: 'description',
                storagePath: existingStoragePath,
                uploadStatus: 'local_only',
                totalPages: 1,
                currentPage: 1,
                pages: [],
                strokes: [],
              },
            ],
            closedDocuments: [],
            cards: [],
            links: [],
            canvasesByDocId: {
              [existingDocId]: {
                canvasId: `canvas_${existingDocId}`,
                documentId: existingDocId,
                viewport: { x: 0, y: 0, zoomPercent: 100 },
                selectedCardId: null,
                updatedAt: '2026-12-15T05:00:00.000Z',
                cards: [
                  {
                    id: 'existing_card_1',
                    documentId: existingDocId,
                    type: 'sticky',
                    x: 10,
                    y: 10,
                    width: 240,
                    badgeTone: 'neutral',
                    title: 'Do Not Overwrite',
                    body: 'Pre-existing note must remain intact.',
                  },
                ],
                links: [],
              },
            },
          },
          settings: { autoSave: true, showGridDots: true, defaultHighlightColor: 'emerald' },
        });
        await targetDb.pdfBlobs.put({
          storagePath: existingStoragePath,
          docId: existingDocId,
          projectId: `ws_${targetUserId}`,
          ownerId: targetUserId,
          filename: 'Existing_Matter.pdf',
          mimeType: 'application/pdf',
          sizeBytes: existingPdfBytes.byteLength,
          blob: new Blob([existingPdfBytes], { type: 'application/pdf' }),
          savedAt: '2026-12-15T05:00:00.000Z',
        });

        // Also inject foreign Drive fields into the JSON before restore to prove restore strips them even from tampered files
        const backupWithInjectedForeignDrive = JSON.parse(exportedBackupResult.json);
        backupWithInjectedForeignDrive.documents[0].driveFileId = 'MALICIOUS_FOREIGN_DRIVE_ID';
        backupWithInjectedForeignDrive.documents[0].driveFolderId = 'MALICIOUS_FOLDER_ID';
        backupWithInjectedForeignDrive.documents[0].editedDriveFileId = 'MALICIOUS_EDITED_ID';
        backupWithInjectedForeignDrive.documents[0].editedDriveFileIds = ['MALICIOUS_EDITED_OLD'];
        backupWithInjectedForeignDrive.documents[0].ownerId = 'ATTACKER_UID';
        const tamperedJson = JSON.stringify(backupWithInjectedForeignDrive);

        // Require authentication check
        await assert.rejects(
          () =>
            portability.restoreWorkspaceBackup({
              userId: '',
              rawJson: tamperedJson,
              db: targetDb,
            }),
          /Authentication required/i
        );

        let restoreResult;
        await runTest('Safe Restore', 'Restores with fresh IDs into authenticated owner, preserves existing docs & strips foreign Drive IDs', async () => {
          restoreResult = await portability.restoreWorkspaceBackup({
            userId: targetUserId,
            rawJson: tamperedJson,
            db: targetDb,
          });

          assert.equal(restoreResult.restoredDocumentCount, 2);
          assert.equal(restoreResult.restoredCanvasCount, 2);
          assert.equal(restoreResult.restoredCardCount, 3);
          assert.equal(restoreResult.restoredLinkCount, 1);
          assert.equal(restoreResult.restoredAnnotationCount, 2);
          assert.equal(restoreResult.restoredBookmarkCount, 1);
          assert.equal(restoreResult.restoredPdfStrokeCount, 1);
          assert.equal(restoreResult.restoredCanvasStrokeCount, 1);
          assert.equal(restoreResult.restoredEditSessionCount, 1);
          assert.equal(restoreResult.restoredPdfBinaryCount, 2);

          const newDocAId = restoreResult.docIdMap[docAId];
          const newDocBId = restoreResult.docIdMap[docBId];
          assert.notEqual(newDocAId, docAId, 'Restored document A must get fresh non-colliding ID');
          assert.notEqual(newDocBId, docBId, 'Restored document B must get fresh non-colliding ID');

          const loaded = await targetRepo.loadWorkspace(targetUserId);
          assert.equal(loaded.matter.documents.length, 3, 'Existing 1 doc + restored 2 docs = 3 docs');

          const existingDoc = loaded.matter.documents.find((d) => d.id === existingDocId);
          assert.ok(existingDoc, 'Pre-existing document must never be overwritten');
          assert.equal(
            loaded.matter.canvasesByDocId[existingDocId].cards[0].title,
            'Do Not Overwrite'
          );

          const restoredA = loaded.matter.documents.find((d) => d.id === newDocAId);
          const restoredB = loaded.matter.documents.find((d) => d.id === newDocBId);
          assert.ok(restoredA && restoredB);
          assert.equal(restoredA.ownerId, targetUserId);
          assert.equal(restoredB.ownerId, targetUserId);
          assert.equal(restoredA.uploadStatus, 'local_only');
          assert.equal(restoredB.uploadStatus, 'local_only');
          assert.equal(restoredA.driveFileId, undefined);
          assert.equal(restoredA.driveFolderId, undefined);
          assert.equal(restoredA.editedDriveFileId, undefined);
          assert.equal(restoredA.editedDriveFileIds, undefined);
        });

        // 7. Duplicate restoration prevention
        await runTest('Duplicate Guard', 'Prevents accidental duplicate restoration of the same backup', async () => {
          await assert.rejects(
            () =>
              portability.restoreWorkspaceBackup({
                userId: targetUserId,
                rawJson: tamperedJson,
                db: targetDb,
              }),
            /already been restored|Duplicate restoration/i
          );
          const docsAfter = await targetDb.documents.where('ownerId').equals(targetUserId).toArray();
          assert.equal(docsAfter.length, 3, 'Document count must remain unchanged after blocked duplicate restore');
        });

        // 9. PDF Binary Integrity Byte-for-Byte
        await runTest('Binary Integrity', 'Restored PDF binaries match original source PDFs byte-for-byte', async () => {
          const newDocAId = restoreResult.docIdMap[docAId];
          const newDocBId = restoreResult.docIdMap[docBId];
          const loaded = await targetRepo.loadWorkspace(targetUserId);
          const docA = loaded.matter.documents.find((d) => d.id === newDocAId);
          const docB = loaded.matter.documents.find((d) => d.id === newDocBId);

          const blobRecA = await targetDb.pdfBlobs.get(docA.storagePath);
          const blobRecB = await targetDb.pdfBlobs.get(docB.storagePath);
          assert.ok(blobRecA && blobRecB);
          assert.equal(blobRecA.ownerId, targetUserId);
          assert.equal(blobRecB.ownerId, targetUserId);

          const restoredABytes = new Uint8Array(await blobRecA.blob.arrayBuffer());
          const restoredBBytes = new Uint8Array(await blobRecB.blob.arrayBuffer());
          assert.deepEqual(restoredABytes, pdfABytes, 'PDF A binary must match byte-for-byte');
          assert.deepEqual(restoredBBytes, pdfBBytes, 'PDF B binary must match byte-for-byte');
        });

        // 10 & 11. Annotations, Strokes, Edit Sessions & Per-PDF Canvas Relationships
        await runTest('Relationship Preservation', 'Preserves per-PDF canvases, remapped links, jumpTargets, annotations, strokes & edit sessions', async () => {
          const newDocAId = restoreResult.docIdMap[docAId];
          const newDocBId = restoreResult.docIdMap[docBId];
          const loaded = await targetRepo.loadWorkspace(targetUserId);

          const canvasA = loaded.matter.canvasesByDocId[newDocAId];
          const canvasB = loaded.matter.canvasesByDocId[newDocBId];
          assert.ok(canvasA && canvasB);
          assert.equal(canvasA.canvasId, `canvas_${newDocAId}`);
          assert.equal(canvasB.canvasId, `canvas_${newDocBId}`);
          assert.deepEqual(canvasA.viewport, { x: 120, y: -45, zoomPercent: 115 });
          assert.deepEqual(canvasB.viewport, { x: -30, y: 60, zoomPercent: 95 });
          assert.equal(canvasA.cards.length, 2);
          assert.equal(canvasA.links.length, 1);
          assert.equal(canvasB.cards.length, 1);
          assert.equal(canvasB.links.length, 0);

          // Verify jumpTarget & link endpoints remapped cleanly to NEW IDs
          const excerptCard = canvasA.cards.find((c) => c.type === 'excerpt');
          const noteCard = canvasA.cards.find((c) => c.type === 'editable_note');
          assert.ok(excerptCard && noteCard);
          assert.equal(excerptCard.jumpTarget.docId, newDocAId);
          assert.equal(canvasA.links[0].fromCardId, excerptCard.id);
          assert.equal(canvasA.links[0].toCardId, noteCard.id);
          assert.equal(canvasA.selectedCardId, excerptCard.id);

          // Annotations, bookmarks, linkedCardId, PDF strokes
          const restoredA = loaded.matter.documents.find((d) => d.id === newDocAId);
          const para1 = restoredA.pages[0].paragraphs[0];
          assert.equal(para1.bookmarked, true);
          assert.equal(para1.linkedCardId, excerptCard.id);
          assert.equal(para1.annotations.length, 1);
          assert.equal(para1.annotations[0].color, 'amber');
          assert.equal(restoredA.strokes.length, 1);

          // Canvas strokes & PDF edit sessions
          const cStrokes = await targetDb.canvasStrokes
            .where('[ownerId+documentId]')
            .equals([targetUserId, newDocAId])
            .toArray();
          assert.equal(cStrokes.length, 1);
          assert.equal(cStrokes[0].canvasId, `canvas_${newDocAId}`);

          const editSession = await targetDb.pdfEditSessions.get(`${targetUserId}::${newDocAId}`);
          assert.ok(editSession);
          assert.equal(editSession.edits.length, 1);
          assert.equal(editSession.edits[0].newText, 'Constitutional Privacy');
          assert.deepEqual(editSession.scannedPages, [2]);
        });

        // 12. Failed Restore Transaction Rollback Verification
        await runTest('Transaction Rollback', 'Aborted restore transaction rolls back 100% of records with zero partial writes', async () => {
          const rollbackIdb = new IDBFactory();
          const rollbackDb = dbMod.createIsolatedLawyerTextDb({
            dbName: 'p15_rollback_db',
            indexedDB: rollbackIdb,
            IDBKeyRange,
          });
          try {
            await assert.rejects(
              () =>
                portability.restoreWorkspaceBackup({
                  userId: targetUserId,
                  rawJson: exportedBackupResult.json,
                  db: rollbackDb,
                  _testInjectFailureAfterWrite: true,
                }),
              /Simulated restore transaction failure/i
            );

            assert.equal(await rollbackDb.projects.count(), 0);
            assert.equal(await rollbackDb.documents.count(), 0);
            assert.equal(await rollbackDb.pdfBlobs.count(), 0);
            assert.equal(await rollbackDb.canvases.count(), 0);
            assert.equal(await rollbackDb.canvasCards.count(), 0);
            assert.equal(await rollbackDb.canvasLinks.count(), 0);
            assert.equal(await rollbackDb.canvasStrokes.count(), 0);
            assert.equal(await rollbackDb.pdfAnnotations.count(), 0);
            assert.equal(await rollbackDb.pdfStrokes.count(), 0);
            assert.equal(await rollbackDb.pdfEditSessions.count(), 0);
            assert.equal(await rollbackDb.migrationMetadata.count(), 0);
          } finally {
            rollbackDb.close();
          }
        });

        // 13. Large Backup / Cumulative Binary Cap Handling
        await runTest('Large Backup Guard', 'Gracefully skips binaries beyond cumulative cap with clear warnings while preserving metadata', async () => {
          const cappedResult = await portability.createWorkspaceBackup({
            userId: sourceUserId,
            matter: sourceMatter,
            settings: sourceSettings,
            db: sourceDb,
            includePdfBinaries: true,
            // Allow only PDF A's size + 10 bytes so PDF B exceeds the cumulative cap
            maxTotalBinaryBytes: pdfABytes.byteLength + 10,
          });

          assert.equal(cappedResult.backup.metadata.documentCount, 2);
          assert.equal(cappedResult.backup.metadata.pdfBinaryCount, 1);
          assert.equal(cappedResult.skippedPdfCount, 1);
          assert.ok(cappedResult.warnings.length >= 1);
          assert.ok(cappedResult.warnings[0].includes('cumulative backup binary limit'));
        });

        // 14. Markdown Legal Research Summary & Third-Party Notices Verification
        await runTest('Markdown & Notices', 'Generates structured legal research summary Markdown and verifies THIRD_PARTY_NOTICES.md', async () => {
          const md = portability.buildLegalResearchMarkdown(sourceMatter, {
            exportedAt: '2026-12-15T06:00:00.000Z',
          });
          assert.ok(md.includes('# Writ Petition No. 4092 of 2026'));
          assert.ok(md.includes('High Court of Judicature at Bombay'));
          assert.ok(md.includes('Puttaswamy_Privacy_2017.pdf'));
          assert.ok(md.includes('Bombay_HC_Marathi_Order.pdf'));
          assert.ok(md.includes('#### Highlights & Text Annotations'));
          assert.ok(md.includes('Privacy is a constitutionally protected right'));
          assert.ok(md.includes('#### Bookmarked Passages'));
          assert.ok(md.includes('#### Research Canvas Cards & Notes'));
          assert.ok(md.includes('Oral Submissions'));
          assert.ok(md.includes('#### Canvas Links & Citations'));
          assert.ok(md.includes('RATIO (Article 21)'));
          assert.ok(md.includes('Page 1 (P.1 ¶1.1)'));

          const notices = await fs.readFile(path.join(ROOT, 'THIRD_PARTY_NOTICES.md'), 'utf8');
          assert.ok(notices.includes('SolidText'));
          assert.ok(notices.includes('MIT License'));
          assert.ok(notices.includes('PDF.js'));
          assert.ok(notices.includes('Apache License 2.0'));
        });
      } finally {
        targetDb.close();
      }
    } finally {
      sourceDb.close();
    }
  } finally {
    await vite.close();
  }

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`\nPhase 1.5 Test Summary: ${passed}/${results.length} passed, ${failed} failed.\n`);
  if (failed > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Fatal Phase 1.5 test runner error:', err);
  process.exit(1);
});
