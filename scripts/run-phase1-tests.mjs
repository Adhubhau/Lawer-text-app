/**
 * Lawyer Text — Phase 1 Automated Verification Suite
 * (Dexie v4 Unified DB, Non-Destructive Legacy Migration, Sync Outbox,
 *  Offline Operations, Dynamic Chunk Splitting, and PWA Build Verification)
 *
 * Uses `fake-indexeddb` + Vite SSR module runner to execute the real TypeScript
 * source modules under Node 22+ without faking persistence or cloud sync.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { PDFDocument, StandardFonts } from 'pdf-lib';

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

async function createMinimalPdfBytes(label = 'Phase 1 Test') {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText(label, { x: 72, y: 740, size: 12, font });
  return new Uint8Array(await doc.save());
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    _map: map,
  };
}

async function seedLegacyPdfVault(idb, records) {
  const db = await new Promise((resolve, reject) => {
    const req = idb.open('lawyer_text_pdf_vault_v1', 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('pdf_files')) {
        const store = d.createObjectStore('pdf_files', { keyPath: 'storagePath' });
        store.createIndex('ownerId', 'ownerId', { unique: false });
        store.createIndex('projectId', 'projectId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction('pdf_files', 'readwrite');
      const store = tx.objectStore('pdf_files');
      for (const rec of records) store.put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function readLegacyStoreAll(idb, dbName, storeName) {
  const db = await new Promise((resolve, reject) => {
    const req = idb.open(dbName);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result ?? []);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

async function seedLegacyPdfEdits(idb, sessions, binaries) {
  const db = await new Promise((resolve, reject) => {
    const req = idb.open('lawyer_text_pdf_edits_v1', 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('edit_sessions')) {
        const s = d.createObjectStore('edit_sessions', { keyPath: 'recordKey' });
        s.createIndex('ownerId', 'ownerId', { unique: false });
      }
      if (!d.objectStoreNames.contains('edited_pdf_binaries')) {
        const b = d.createObjectStore('edited_pdf_binaries', { keyPath: 'recordKey' });
        b.createIndex('ownerId', 'ownerId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(['edit_sessions', 'edited_pdf_binaries'], 'readwrite');
      for (const s of sessions) tx.objectStore('edit_sessions').put(s);
      for (const b of binaries) tx.objectStore('edited_pdf_binaries').put(b);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function readPngDimensions(buffer) {
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A, IHDR width at offset 16, height at offset 20
  assert.equal(buffer[0], 0x89);
  assert.equal(buffer[1], 0x50);
  assert.equal(buffer[2], 0x4e);
  assert.equal(buffer[3], 0x47);
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

async function main() {
  console.log('=== Lawyer Text Phase 1 Verification Suite ===\n');

  const vite = await createServer({
    root: ROOT,
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
  });

  try {
    const dbMod = await vite.ssrLoadModule('/src/services/db/lawyerTextDb.ts');
    const outboxMod = await vite.ssrLoadModule('/src/services/db/syncOutboxService.ts');
    const migrationMod = await vite.ssrLoadModule('/src/services/db/legacyMigration.ts');
    const dexieRepoMod = await vite.ssrLoadModule('/src/services/db/dexieWorkspaceRepository.ts');
    const dexiePdfMod = await vite.ssrLoadModule('/src/services/storage/dexiePdfStorage.ts');
    const dexieEditMod = await vite.ssrLoadModule('/src/services/storage/dexiePdfEditStorage.ts');
    const initialWs = await vite.ssrLoadModule('/src/data/initialWorkspace.ts');
    const canvasUtils = await vite.ssrLoadModule('/src/services/workspace/documentCanvasUtils.ts');

    const makeFreshEnv = (suffix) => {
      const idb = new IDBFactory();
      const db = dbMod.createIsolatedLawyerTextDb({
        dbName: `lawyer_text_test_${suffix}_${Date.now()}`,
        indexedDB: idb,
        IDBKeyRange,
      });
      return { idb, db };
    };

    // -----------------------------------------------------------------------
    // 1. Dexie Database Initialization (All 13 Tables)
    // -----------------------------------------------------------------------
    await runTest('DexieDB', 'initializes lawyer_text_workspace_db with all 13 required tables', async () => {
      const { db } = makeFreshEnv('init');
      await db.open();
      try {
        const expectedTables = [
          'projects',
          'documents',
          'pdfBlobs',
          'canvases',
          'canvasCards',
          'canvasLinks',
          'canvasStrokes',
          'pdfAnnotations',
          'pdfStrokes',
          'pdfEditSessions',
          'editedPdfBlobs',
          'syncOutbox',
          'migrationMetadata',
        ].sort();
        const actualTables = db.tables.map((t) => t.name).sort();
        for (const requiredTable of expectedTables) {
          assert.ok(
            actualTables.includes(requiredTable),
            `Missing required Phase 1 Dexie table: ${requiredTable}`
          );
        }
      } finally {
        db.close();
      }
    });

    // -----------------------------------------------------------------------
    // 2. Project CRUD
    // -----------------------------------------------------------------------
    await runTest('DexieCRUD', 'supports project create, update, list, and safe soft-delete', async () => {
      const { db } = makeFreshEnv('project');
      const repo = new dexieRepoMod.DexieWorkspaceRepository({ db });
      try {
        const created = await repo.createProject('uid_1', {
          id: 'ws_uid_1',
          title: 'Civil Appeal No. 42/2026',
          court: 'Supreme Court of India',
        });
        assert.equal(created.id, 'ws_uid_1');
        assert.equal(created.ownerId, 'uid_1');

        const updated = await repo.updateProject('uid_1', 'ws_uid_1', {
          title: 'Civil Appeal No. 42/2026 (Amended)',
        });
        assert.equal(updated?.title, 'Civil Appeal No. 42/2026 (Amended)');

        // Cross-user isolation check
        const denied = await repo.updateProject('uid_other', 'ws_uid_1', { title: 'Hacked' });
        assert.equal(denied, null);

        const listBefore = await repo.listProjects('uid_1');
        assert.equal(listBefore.length, 1);

        const deleted = await repo.deleteProjectSafely('uid_1', 'ws_uid_1');
        assert.equal(deleted, true);

        const listAfter = await repo.listProjects('uid_1');
        assert.equal(listAfter.length, 0);
        // Safe delete preserves record with deletedAt tombstone
        const raw = await db.projects.get('ws_uid_1');
        assert.ok(raw?.deletedAt);
      } finally {
        db.close();
      }
    });

    // -----------------------------------------------------------------------
    // 3. Document CRUD + Permanent Delete Policy
    // -----------------------------------------------------------------------
    await runTest('DexieCRUD', 'supports document create, update, list, and permanent delete (preserving canvas unless requested)', async () => {
      const { db } = makeFreshEnv('doc');
      const repo = new dexieRepoMod.DexieWorkspaceRepository({ db });
      try {
        const now = new Date().toISOString();
        await repo.addDocument({
          id: 'doc_101',
          projectId: 'ws_uid_1',
          ownerId: 'uid_1',
          filename: 'Writ_Petition.pdf',
          icon: 'picture_as_pdf',
          driveFileId: 'drv_abc123',
          totalPages: 12,
          currentPage: 1,
          isClosed: false,
          pages: [],
          createdAt: now,
          updatedAt: now,
          syncStatus: 'synced',
        });

        await repo.updateDocument('uid_1', 'doc_101', {
          filename: 'Writ_Petition_Final.pdf',
          currentPage: 4,
        });

        const docs = await repo.listDocuments('uid_1', 'ws_uid_1');
        assert.equal(docs.length, 1);
        assert.equal(docs[0].filename, 'Writ_Petition_Final.pdf');
        assert.equal(docs[0].currentPage, 4);

        // Attach a canvas for doc_101 and verify deleteDocumentPermanently preserves canvas by default
        await repo.saveCanvas({
          canvasId: 'canvas_doc_101',
          documentId: 'doc_101',
          projectId: 'ws_uid_1',
          ownerId: 'uid_1',
          viewport: { x: 10, y: 20, zoomPercent: 100 },
          selectedCardId: null,
          preferences: { showGridDots: true, backgroundTone: 'default' },
          updatedAt: now,
          syncStatus: 'local_only',
        });

        await repo.deleteDocumentPermanently(
          'uid_1',
          'ws_uid_1',
          {
            id: 'doc_101',
            ownerId: 'uid_1',
            filename: 'Writ_Petition_Final.pdf',
            icon: 'picture_as_pdf',
            totalPages: 12,
            currentPage: 4,
            pages: [],
            strokes: [],
          },
          { deleteCanvas: false }
        );

        assert.equal((await repo.listDocuments('uid_1', 'ws_uid_1')).length, 0);
        assert.ok(await db.canvases.get('canvas_doc_101'), 'Canvas must be retained unless deleteCanvas: true');
      } finally {
        db.close();
      }
    });

    // -----------------------------------------------------------------------
    // 4. PDF Blob Save / Load / Delete / Quota & User Isolation
    // -----------------------------------------------------------------------
    await runTest('DexiePdfStorage', 'saves, validates, isolates, loads, reports quota, and deletes PDF blobs', async () => {
      const { db } = makeFreshEnv('blobs');
      const provider = new dexiePdfMod.DexiePdfStorageProvider(db);
      try {
        const pdfBytes = await createMinimalPdfBytes('Blob Test');
        const blob = new Blob([pdfBytes], { type: 'application/pdf' });

        const saved = await provider.savePdfBlob('uid_alice', 'ws_uid_alice', 'doc_1', 'Order.pdf', blob);
        assert.equal(saved.ownerId, 'uid_alice');
        assert.equal(saved.sizeBytes, pdfBytes.byteLength);

        const loaded = await provider.loadPdfBlob('uid_alice', saved.storagePath);
        assert.ok(loaded);
        assert.equal(loaded.size, pdfBytes.byteLength);

        // Cross-user access denied
        await assert.rejects(
          () => provider.loadPdfBlob('uid_bob', saved.storagePath),
          /Access denied/
        );

        // Quota info reports accurate userPdfCount & bytes
        const quota = await provider.getQuotaInfo('uid_alice');
        assert.equal(quota.userPdfCount, 1);
        assert.equal(quota.userPdfBytes, pdfBytes.byteLength);

        // Delete removes blob
        await provider.deletePdf('uid_alice', saved.storagePath);
        const afterDelete = await provider.loadPdfBlob('uid_alice', saved.storagePath);
        assert.equal(afterDelete, null);
      } finally {
        db.close();
      }
    });

    // -----------------------------------------------------------------------
    // 5. Annotation Persistence, Indexed Page Query & Bookmarks
    // -----------------------------------------------------------------------
    await runTest('DexieAnnotations', 'persists annotations and bookmarks and queries accurately by page', async () => {
      const { db } = makeFreshEnv('anns');
      const repo = new dexieRepoMod.DexieWorkspaceRepository({ db });
      try {
        const now = new Date().toISOString();
        await repo.saveAnnotations('uid_1', 'doc_a', [
          {
            id: 'ann_p1_1',
            ownerId: 'uid_1',
            projectId: 'ws_uid_1',
            documentId: 'doc_a',
            pageNumber: 1,
            paragraphId: 'p1-1',
            recordKind: 'span',
            style: 'highlight',
            color: 'amber',
            start: 0,
            end: 25,
            selectedText: 'Article 21 right to life',
            bookmarked: false,
            createdAt: now,
            updatedAt: now,
            syncStatus: 'local_only',
          },
          {
            id: 'bm_p2_1',
            ownerId: 'uid_1',
            projectId: 'ws_uid_1',
            documentId: 'doc_a',
            pageNumber: 2,
            paragraphId: 'p2-1',
            recordKind: 'bookmark',
            bookmarked: true,
            linkedCardId: 'card_1',
            createdAt: now,
            updatedAt: now,
            syncStatus: 'local_only',
          },
        ]);

        const page1 = await repo.queryAnnotationsByPage('uid_1', 'doc_a', 1);
        const page2 = await repo.queryAnnotationsByPage('uid_1', 'doc_a', 2);
        assert.equal(page1.length, 1);
        assert.equal(page1[0].id, 'ann_p1_1');
        assert.equal(page2.length, 1);
        assert.equal(page2[0].bookmarked, true);
      } finally {
        db.close();
      }
    });

    // -----------------------------------------------------------------------
    // 6. Canvas Persistence (Per-PDF Isolation, Cards, Links, Viewport)
    // -----------------------------------------------------------------------
    await runTest('DexieCanvas', 'persists independent per-PDF canvases, cards, links, and viewports', async () => {
      const { db } = makeFreshEnv('canvas');
      const repo = new dexieRepoMod.DexieWorkspaceRepository({ db });
      try {
        const uid = 'uid_canvas';
        let matter = initialWs.createEmptyMatter(uid);
        const docA = {
          id: 'doc_A',
          ownerId: uid,
          filename: 'A.pdf',
          icon: 'picture_as_pdf',
          totalPages: 3,
          currentPage: 1,
          pages: [],
          strokes: [],
        };
        const docB = {
          id: 'doc_B',
          ownerId: uid,
          filename: 'B.pdf',
          icon: 'picture_as_pdf',
          totalPages: 4,
          currentPage: 2,
          pages: [],
          strokes: [],
        };
        matter = {
          ...matter,
          documents: [docA, docB],
          activeDocId: 'doc_A',
          canvasesByDocId: {
            doc_A: {
              ...canvasUtils.createEmptyDocumentCanvas('doc_A'),
              viewport: { x: 110, y: -40, zoomPercent: 125 },
              cards: [
                { id: 'cA1', documentId: 'doc_A', type: 'sticky', x: 10, y: 10, width: 256, badgeTone: 'amber', title: 'A1', body: 'Body A1' },
                { id: 'cA2', documentId: 'doc_A', type: 'sticky', x: 300, y: 10, width: 256, badgeTone: 'blue', title: 'A2', body: 'Body A2' },
              ],
              links: [{ id: 'lA1', documentId: 'doc_A', fromCardId: 'cA1', toCardId: 'cA2', color: 'blue', dashed: false }],
            },
            doc_B: {
              ...canvasUtils.createEmptyDocumentCanvas('doc_B'),
              viewport: { x: -50, y: 90, zoomPercent: 80 },
              cards: [
                { id: 'cB1', documentId: 'doc_B', type: 'editable_note', x: 20, y: 20, width: 288, badgeTone: 'neutral', title: 'B1', bullets: ['Bullet 1'] },
              ],
              links: [],
            },
          },
        };

        await repo.saveWorkspace(uid, { matter, settings: { ...initialWs.DEFAULT_SETTINGS } });
        const loaded = await repo.loadWorkspace(uid);
        assert.equal(loaded.matter.canvasesByDocId['doc_A'].cards.length, 2);
        assert.equal(loaded.matter.canvasesByDocId['doc_A'].links.length, 1);
        assert.deepEqual(loaded.matter.canvasesByDocId['doc_A'].viewport, { x: 110, y: -40, zoomPercent: 125 });
        assert.equal(loaded.matter.canvasesByDocId['doc_B'].cards.length, 1);
        assert.deepEqual(loaded.matter.canvasesByDocId['doc_B'].viewport, { x: -50, y: 90, zoomPercent: 80 });
      } finally {
        db.close();
      }
    });

    // -----------------------------------------------------------------------
    // 7. Stroke Persistence (PDF Strokes & Canvas Strokes)
    // -----------------------------------------------------------------------
    await runTest('DexieStrokes', 'persists and queries PDF strokes and canvas strokes cleanly', async () => {
      const { db } = makeFreshEnv('strokes');
      const repo = new dexieRepoMod.DexieWorkspaceRepository({ db });
      try {
        const now = new Date().toISOString();
        await repo.savePdfStrokes('uid_1', 'doc_1', [
          {
            id: 'pstroke_1',
            ownerId: 'uid_1',
            projectId: 'ws_uid_1',
            documentId: 'doc_1',
            pageNumber: 3,
            color: '#2563EB',
            width: 3,
            points: [
              { x: 100, y: 120, pressure: 0.5 },
              { x: 180, y: 160, pressure: 0.7 },
            ],
            createdAt: now,
            updatedAt: now,
            syncStatus: 'local_only',
          },
        ]);

        await repo.saveCanvasStrokes('uid_1', 'doc_1', [
          {
            id: 'cstroke_1',
            canvasId: 'canvas_doc_1',
            documentId: 'doc_1',
            projectId: 'ws_uid_1',
            ownerId: 'uid_1',
            color: '#002046',
            width: 2.5,
            tool: 'pen',
            points: [
              { x: 10, y: 20, pressure: 0.6 },
              { x: 90, y: 75, pressure: 0.8 },
            ],
            createdAt: now,
            updatedAt: now,
            syncStatus: 'local_only',
          },
        ]);

        const pdfStrokes = await repo.loadPdfStrokesByPage('uid_1', 'doc_1', 3);
        const canvasStrokes = await repo.loadCanvasStrokes('uid_1', 'doc_1');
        assert.equal(pdfStrokes.length, 1);
        assert.equal(pdfStrokes[0].points.length, 2);
        assert.equal(canvasStrokes.length, 1);
        assert.equal(canvasStrokes[0].tool, 'pen');
      } finally {
        db.close();
      }
    });

    // -----------------------------------------------------------------------
    // 8, 9, 10, 11, 12. Full Non-Destructive Migration (localStorage +
    //   lawyer_text_pdf_vault_v1 + lawyer_text_pdf_edits_v1), Retry,
    //   Duplicate Prevention & Rollback Safety
    // -----------------------------------------------------------------------
    await runTest('LegacyMigration', 'migrates localStorage + pdf_vault + pdf_edits non-destructively, verifies counts, prevents duplicates on retry, and rolls back safely on failure', async () => {
      const uid = 'uid_migrator_99';
      const projectId = initialWs.createUserProjectId(uid);
      const { idb, db } = makeFreshEnv('mig');
      const memStorage = createMemoryStorage();

      const originalPdfBytes = await createMinimalPdfBytes('Original Brief');
      const editedPdfBytes = await createMinimalPdfBytes('Edited Brief');
      const storagePath = `local-idb://users/${uid}/projects/${projectId}/documents/doc_leg_1/Brief.pdf`;

      // Seed 1: Legacy localStorage (`lawyer_text_workspace_v3_<uid>`)
      const legacyMatter = {
        ...initialWs.createEmptyMatter(uid),
        title: 'Legacy Matter Alpha',
        court: 'Bombay High Court',
        activeDocId: 'doc_leg_1',
        documents: [
          {
            id: 'doc_leg_1',
            ownerId: uid,
            filename: 'Brief.pdf',
            icon: 'picture_as_pdf',
            storagePath,
            driveFileId: 'drive_orig_777',
            driveFolderId: 'folder_LT_99',
            uploadStatus: 'cloud_saved',
            totalPages: 5,
            currentPage: 2,
            strokes: [
              { id: 'str_leg_1', pageNumber: 1, color: '#2563EB', points: [{ x: 10, y: 10 }, { x: 50, y: 50 }] },
            ],
            pages: [
              {
                pageNumber: 1,
                paragraphs: [
                  {
                    id: 'doc_leg_1-p1-para-1',
                    number: '1',
                    text: 'Proportionality principle in Indian constitutional law.',
                    bookmarked: true,
                    linkedCardId: 'card_leg_1',
                    annotations: [
                      {
                        id: 'ann_leg_1',
                        start: 0,
                        end: 25,
                        style: 'highlight',
                        color: 'amber',
                        selectedText: 'Proportionality principle',
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
        canvasesByDocId: {
          doc_leg_1: {
            ...canvasUtils.createEmptyDocumentCanvas('doc_leg_1', { driveFileId: 'drive_orig_777' }),
            viewport: { x: 88, y: -32, zoomPercent: 110 },
            cards: [
              { id: 'card_leg_1', documentId: 'doc_leg_1', type: 'excerpt', x: 20, y: 40, width: 288, badgeTone: 'blue', body: 'Proportionality quote' },
              { id: 'card_leg_2', documentId: 'doc_leg_1', type: 'sticky', x: 360, y: 40, width: 256, badgeTone: 'amber', title: 'Argument', body: 'Follow Puttaswamy' },
            ],
            links: [
              { id: 'link_leg_1', documentId: 'doc_leg_1', fromCardId: 'card_leg_1', toCardId: 'card_leg_2', color: 'blue', dashed: true },
            ],
          },
        },
      };
      const lsKey = migrationMod.getLegacyWorkspaceStorageKey(uid);
      const rawSnapshotString = JSON.stringify({
        matter: legacyMatter,
        settings: { ...initialWs.DEFAULT_SETTINGS, defaultHighlightColor: 'blue' },
      });
      memStorage.setItem(lsKey, rawSnapshotString);

      // Seed 2: Legacy IndexedDB `lawyer_text_pdf_vault_v1`
      await seedLegacyPdfVault(idb, [
        {
          storagePath,
          ownerId: uid,
          projectId,
          docId: 'doc_leg_1',
          filename: 'Brief.pdf',
          mimeType: 'application/pdf',
          sizeBytes: originalPdfBytes.byteLength,
          blob: new Blob([originalPdfBytes], { type: 'application/pdf' }),
          savedAt: '2026-12-01T10:00:00.000Z',
        },
      ]);

      // Seed 3: Legacy IndexedDB `lawyer_text_pdf_edits_v1`
      await seedLegacyPdfEdits(
        idb,
        [
          {
            recordKey: `${uid}::doc_leg_1`,
            docId: 'doc_leg_1',
            ownerId: uid,
            edits: [
              {
                id: 'edit_leg_1',
                kind: 'add',
                pageNumber: 1,
                x: 0.1,
                y: 0.2,
                width: 0.3,
                height: 0.05,
                backgroundColor: '#FFFFFF',
                text: 'Court Order Note',
                fontFamily: 'sans',
                fontSize: 12,
                bold: false,
                italic: false,
                underline: false,
                color: '#000000',
                align: 'left',
                lineHeight: 1.25,
                createdAt: '2026-12-01T10:05:00.000Z',
                updatedAt: '2026-12-01T10:05:00.000Z',
              },
            ],
            ocrBlocksByPage: {},
            scannedPages: [2],
            lastSavedAt: '2026-12-01T10:06:00.000Z',
            hasSavedEditedBinary: true,
            savedEditedSizeBytes: editedPdfBytes.byteLength,
            version: 1,
          },
        ],
        [
          {
            recordKey: `${uid}::doc_leg_1`,
            ownerId: uid,
            docId: 'doc_leg_1',
            filename: 'Brief_edited.pdf',
            sizeBytes: editedPdfBytes.byteLength,
            blob: new Blob([editedPdfBytes], { type: 'application/pdf' }),
            savedAt: '2026-12-01T10:06:00.000Z',
          },
        ]
      );

      try {
        // Test A: Rollback safety when failure occurs mid-transaction
        const failedRun = await migrationMod.runLegacyMigrationForUser(uid, {
          db,
          localStorageImpl: memStorage,
          legacyIndexedDB: idb,
          legacyIDBKeyRange: IDBKeyRange,
          injectFailureAtStage: 'during_transaction',
        });
        assert.equal(failedRun.status, 'failed');
        const metaAfterFail = await migrationMod.getMigrationMetadataForUser(uid, db);
        assert.equal(metaAfterFail?.status, 'failed');
        // Transaction rolled back: zero partial project/doc records persisted
        assert.equal(await db.projects.count(), 0);
        assert.equal(await db.documents.count(), 0);
        assert.equal(await db.pdfBlobs.count(), 0);
        // Legacy stores remain 100% untouched
        assert.equal(memStorage.getItem(lsKey), rawSnapshotString);
        assert.equal((await readLegacyStoreAll(idb, 'lawyer_text_pdf_vault_v1', 'pdf_files')).length, 1);
        assert.equal((await readLegacyStoreAll(idb, 'lawyer_text_pdf_edits_v1', 'edit_sessions')).length, 1);

        // Test B: Retry migration cleanly succeeds and verifies every table
        const successRun = await migrationMod.runLegacyMigrationForUser(uid, {
          db,
          localStorageImpl: memStorage,
          legacyIndexedDB: idb,
          legacyIDBKeyRange: IDBKeyRange,
        });
        assert.equal(successRun.status, 'completed');
        assert.equal(successRun.detectedSources.hasLocalStorage, true);
        assert.equal(successRun.detectedSources.hasLegacyPdfVault, true);
        assert.equal(successRun.detectedSources.hasLegacyPdfEdits, true);
        assert.equal(successRun.verifiedCounts?.projects, 1);
        assert.equal(successRun.verifiedCounts?.documents, 1);
        assert.equal(successRun.verifiedCounts?.pdfBlobs, 1);
        assert.equal(successRun.verifiedCounts?.pdfBlobTotalBytes, originalPdfBytes.byteLength);
        assert.equal(successRun.verifiedCounts?.canvases, 1);
        assert.equal(successRun.verifiedCounts?.canvasCards, 2);
        assert.equal(successRun.verifiedCounts?.canvasLinks, 1);
        assert.equal(successRun.verifiedCounts?.pdfAnnotations, 1);
        assert.equal(successRun.verifiedCounts?.pdfBookmarks, 1);
        assert.equal(successRun.verifiedCounts?.pdfStrokes, 1);
        assert.equal(successRun.verifiedCounts?.pdfEditSessions, 1);
        assert.equal(successRun.verifiedCounts?.editedPdfBlobs, 1);
        assert.equal(successRun.verifiedCounts?.editedPdfBlobTotalBytes, editedPdfBytes.byteLength);

        // Pre-migration backup snapshot was saved in migrationMetadata
        const backupMeta = await db.migrationMetadata.get(migrationMod.getBackupRecordId(uid));
        assert.ok(backupMeta?.backupSnapshotJson?.includes('Legacy Matter Alpha'));

        // Verify original IDs & Drive metadata preserved
        const migDoc = await db.documents.get('doc_leg_1');
        assert.equal(migDoc?.driveFileId, 'drive_orig_777');
        assert.equal(migDoc?.driveFolderId, 'folder_LT_99');

        // Verify Dexie edit storage reads migrated session & edited binary cleanly
        const editStorage = dexieEditMod.createDexiePdfEditStorage(db);
        const loadedSession = await editStorage.loadEditSession(uid, 'doc_leg_1');
        assert.equal(loadedSession?.edits.length, 1);
        assert.deepEqual(loadedSession?.scannedPages, [2]);
        const loadedEditedBlob = await editStorage.loadEditedPdfBinary(uid, 'doc_leg_1');
        assert.equal(loadedEditedBlob?.size, editedPdfBytes.byteLength);

        // Test C: Idempotency & Duplicate Prevention (normal re-run + forced retry)
        const secondRun = await migrationMod.runLegacyMigrationForUser(uid, {
          db,
          localStorageImpl: memStorage,
          legacyIndexedDB: idb,
          legacyIDBKeyRange: IDBKeyRange,
        });
        assert.equal(secondRun.status, 'already_completed');

        const forcedRetry = await migrationMod.runLegacyMigrationForUser(uid, {
          db,
          localStorageImpl: memStorage,
          legacyIndexedDB: idb,
          legacyIDBKeyRange: IDBKeyRange,
          forceRetry: true,
        });
        assert.equal(forcedRetry.status, 'completed');
        assert.equal(await db.projects.count(), 1);
        assert.equal(await db.documents.count(), 1);
        assert.equal(await db.pdfBlobs.count(), 1);
        assert.equal(await db.canvasCards.count(), 2);
        assert.equal(await db.canvasLinks.count(), 1);
        assert.equal(await db.pdfAnnotations.count(), 2); // 1 span + 1 bookmark
        assert.equal(await db.pdfStrokes.count(), 1);
        assert.equal(await db.pdfEditSessions.count(), 1);
        assert.equal(await db.editedPdfBlobs.count(), 1);

        // Test D: Non-destructive guarantee — legacy data STILL untouched after completion!
        assert.equal(memStorage.getItem(lsKey), rawSnapshotString);
        assert.equal((await readLegacyStoreAll(idb, 'lawyer_text_pdf_vault_v1', 'pdf_files')).length, 1);
        assert.equal((await readLegacyStoreAll(idb, 'lawyer_text_pdf_edits_v1', 'edit_sessions')).length, 1);
        assert.equal((await readLegacyStoreAll(idb, 'lawyer_text_pdf_edits_v1', 'edited_pdf_binaries')).length, 1);
      } finally {
        db.close();
      }
    });

    // -----------------------------------------------------------------------
    // 13 & 14. Offline Local Operations & Sync Outbox Enqueue/Dedupe/Status
    // -----------------------------------------------------------------------
    await runTest('OfflineAndSyncOutbox', 'supports full offline saves, deduplicates rapid outbox writes, tracks retryCount & truthful statuses', async () => {
      const { db } = makeFreshEnv('outbox');
      const repo = new dexieRepoMod.DexieWorkspaceRepository({
        db,
        defaultSyncStatus: 'pending_sync',
      });
      try {
        const uid = 'uid_offline';
        const matter = {
          ...initialWs.createEmptyMatter(uid),
          title: 'Offline Hearing Notes',
        };

        // Rapid saves collapse to ONE deduplicated outbox entry for the project
        await repo.saveWorkspace(uid, { matter, settings: { ...initialWs.DEFAULT_SETTINGS } });
        await repo.saveWorkspace(uid, {
          matter: { ...matter, title: 'Offline Hearing Notes v2' },
          settings: { ...initialWs.DEFAULT_SETTINGS },
        });

        const pending = await repo.queryPendingSyncOperations(uid);
        assert.equal(pending.length, 1, 'Duplicate upserts for same project must deduplicate');
        assert.equal(pending[0].status, 'pending_sync');
        assert.equal(pending[0].retryCount, 0);

        // Enqueue a local-only PDF blob and verify it is NOT falsely marked synced
        await outboxMod.enqueueSyncOperation(db, {
          ownerId: uid,
          entityType: 'pdf_blob',
          entityId: 'doc_local_only',
          operation: 'upsert',
          status: 'local_only',
        });

        // Simulate failed cloud sync -> increments retryCount & sets nextRetryAt
        const failedCount = await repo.markAllOutboxFailed(uid, 'Network unavailable');
        assert.equal(failedCount, 1);
        const summaryFailed = await repo.getSyncSummary(uid);
        assert.equal(summaryFailed.failedCount, 1);
        assert.equal(summaryFailed.localOnlyCount, 1);
        assert.equal(summaryFailed.syncedCount, 0);

        const afterFail = await repo.queryPendingSyncOperations(uid);
        assert.equal(afterFail[0].retryCount, 1);
        assert.ok(afterFail[0].nextRetryAt);
        assert.equal(afterFail[0].lastError, 'Network unavailable');

        // Simulate subsequent successful cloud sync -> pending/failed become synced, local_only stays local_only!
        const syncedCount = await repo.markAllOutboxSynced(uid);
        assert.equal(syncedCount, 1);
        const summarySynced = await repo.getSyncSummary(uid);
        assert.equal(summarySynced.syncedCount, 1);
        assert.equal(summarySynced.localOnlyCount, 1);
        assert.equal(summarySynced.failedCount, 0);
        assert.equal(summarySynced.pendingSyncCount, 0);

        // Reload offline workspace cleanly
        const reloaded = await repo.loadWorkspace(uid);
        assert.equal(reloaded.matter.title, 'Offline Hearing Notes v2');
      } finally {
        db.close();
      }
    });

    // -----------------------------------------------------------------------
    // 15. PWA Production Build Artifacts, Icons, Security Rules & Dynamic Chunks
    // -----------------------------------------------------------------------
    await runTest('PwaAndBundles', 'verifies PNG icons, manifest.webmanifest, conservative SW rules, and lazy pdf-lib/tesseract chunks in dist/', async () => {
      // Always verify PNG icon files in public/
      const iconSpecs = [
        ['public/pwa-192x192.png', 192, 192],
        ['public/pwa-512x512.png', 512, 512],
        ['public/pwa-maskable-512x512.png', 512, 512],
        ['public/apple-touch-icon.png', 180, 180],
      ];
      for (const [relPath, w, h] of iconSpecs) {
        const buf = await fs.readFile(path.join(ROOT, relPath));
        const dims = readPngDimensions(buf);
        assert.equal(dims.width, w, `${relPath} width must be ${w}`);
        assert.equal(dims.height, h, `${relPath} height must be ${h}`);
      }

      const distDir = path.join(ROOT, 'dist');
      let hasDist = false;
      try {
        await fs.access(path.join(distDir, 'manifest.webmanifest'));
        hasDist = true;
      } catch {
        hasDist = false;
      }

      if (!hasDist) {
        console.log('         (dist/ not built yet — run `npm run build` before re-running for dist artifact assertions)');
        return;
      }

      // 1. Validate manifest.webmanifest
      const manifestRaw = await fs.readFile(path.join(distDir, 'manifest.webmanifest'), 'utf8');
      const manifest = JSON.parse(manifestRaw);
      assert.equal(manifest.id, '/');
      assert.equal(manifest.name, 'Lawyer Text');
      assert.equal(manifest.short_name, 'LawyerText');
      assert.equal(manifest.start_url, '/');
      assert.equal(manifest.scope, '/');
      assert.equal(manifest.display, 'standalone');
      assert.equal(manifest.theme_color, '#002046');
      assert.equal(manifest.background_color, '#FAF9FD');
      assert.ok(manifest.icons.some((i) => i.src === 'pwa-192x192.png' && i.purpose === 'any'));
      assert.ok(manifest.icons.some((i) => i.src === 'pwa-512x512.png' && i.purpose === 'any'));
      assert.ok(
        manifest.icons.some((i) => i.src === 'pwa-maskable-512x512.png' && i.purpose === 'maskable')
      );

      // 2. Validate generated service worker & conservative NetworkOnly rules
      const swContent = await fs.readFile(path.join(distDir, 'sw.js'), 'utf8');
      assert.ok(swContent.includes('NetworkOnly'), 'SW must include NetworkOnly rules for auth/OAuth/private PDFs');
      assert.ok(swContent.includes('accounts'), 'SW must exclude Google OAuth endpoints');
      assert.ok(swContent.includes('firestore'), 'SW must exclude Firestore endpoints');
      assert.ok(swContent.includes('razorpay'), 'SW must exclude payment endpoints');
      assert.ok(swContent.includes('pdf.worker.min'), 'SW precache must include PDF.js worker');
      assert.ok(swContent.includes('fonts/'), 'SW precache must include local Devanagari/Liberation TTF fonts');

      // 3. Verify dynamic chunk splitting: pdf-lib & tesseract.js MUST be in lazy async chunks, NOT in main entry JS
      const assetsDir = path.join(distDir, 'assets');
      const assetFiles = await fs.readdir(assetsDir);
      const jsFiles = assetFiles.filter((f) => f.endsWith('.js'));
      const entryJs = jsFiles.find((f) => f.startsWith('index-'));
      assert.ok(entryJs, 'Main entry index-*.js must exist');
      const entryContent = await fs.readFile(path.join(assetsDir, entryJs), 'utf8');

      assert.equal(
        entryContent.includes('pdf-lib + fontkit'),
        false,
        'pdfExportService / pdf-lib must not be statically bundled in main entry chunk'
      );
      assert.equal(
        entryContent.includes('loading tesseract core'),
        false,
        'pdfOcrService / tesseract.js must not be statically bundled in main entry chunk'
      );
      assert.ok(
        jsFiles.some((f) => /pdfExportService|pdf-lib|fontkit/i.test(f)),
        'Lazy PDF export chunk must be emitted separately'
      );
      assert.ok(
        jsFiles.some((f) => /pdfOcrService|tesseract/i.test(f)),
        'Lazy OCR chunk must be emitted separately'
      );
      assert.ok(
        jsFiles.some((f) => /WorkspaceDialogs/i.test(f)),
        'Lazy WorkspaceDialogs chunk must be emitted separately'
      );
      assert.ok(
        jsFiles.some((f) => /PdfEditToolbar/i.test(f)),
        'Lazy PdfEditToolbar chunk must be emitted separately'
      );
      assert.ok(
        jsFiles.some((f) => /PdfPageEditLayer/i.test(f)),
        'Lazy PdfPageEditLayer chunk must be emitted separately'
      );
    });
  } finally {
    await vite.close();
  }

  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.length - passedCount;
  console.log(`\nPhase 1 Summary: ${passedCount}/${results.length} passed, ${failedCount} failed.`);

  if (failedCount > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Phase 1 test runner crashed:', err);
  process.exit(1);
});
