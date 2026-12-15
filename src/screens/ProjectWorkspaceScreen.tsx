import React, { Suspense, lazy, useEffect, useState } from 'react';
import {
  MobilePaneSwitcher,
  ResponsivePaneMode,
} from '../components/workspace/MobilePaneSwitcher';
import { OfflineIndicator } from '../components/pwa/OfflineIndicator';
import { PdfReaderPanel } from '../components/workspace/PdfReaderPanel';
import { ResearchCanvasPanel } from '../components/workspace/ResearchCanvasPanel';
import { TopToolbar } from '../components/workspace/TopToolbar';
import type { ActiveDialog } from '../components/workspace/WorkspaceDialogs';
import { useFirebaseStatus } from '../hooks/useFirebaseStatus';
import { useWorkspaceStore } from '../hooks/useWorkspaceStore';
import { LegalDocument } from '../types/workspace';

const LazyWorkspaceDialogs = lazy(() =>
  import('../components/workspace/WorkspaceDialogs').then((m) => ({
    default: m.WorkspaceDialogs,
  }))
);

/**
 * Primary screen imported from Google Stitch: Project Workspace — Desktop.
 * Faithfully preserves the 12-column desktop/laptop split layout while adapting
 * seamlessly for Android tablets and mobile viewports via MobilePaneSwitcher.
 */
export const ProjectWorkspaceScreen: React.FC = () => {
  const firebaseStatus = useFirebaseStatus();
  const store = useWorkspaceStore(firebaseStatus.user?.uid ?? null);
  const [activeDialog, setActiveDialog] = useState<ActiveDialog>(null);
  const [pendingRemoveDoc, setPendingRemoveDoc] = useState<LegalDocument | null>(null);
  const [responsiveMode, setResponsiveMode] = useState<ResponsivePaneMode>('pdf');

  // Keyboard shortcuts for Undo / Redo / Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput = target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);

      if (e.key === 'Escape' && activeDialog) {
        setActiveDialog(null);
        setPendingRemoveDoc(null);
        return;
      }

      if (isInput) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        store.redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [store, activeDialog]);

  const handleRequestRemoveDoc = (doc: LegalDocument) => {
    setPendingRemoveDoc(doc);
    setActiveDialog('remove_doc');
  };

  const handleCloseDialog = () => {
    setActiveDialog(null);
    setPendingRemoveDoc(null);
  };

  const handleJumpToPdf = (docId: string, pageNumber: number, paragraphId: string) => {
    store.jumpToPdf(docId, pageNumber, paragraphId);
    if (responsiveMode === 'canvas') {
      setResponsiveMode('pdf');
    }
  };

  const handleFocusCard = (cardId: string) => {
    store.focusCard(cardId);
    if (responsiveMode === 'pdf') {
      setResponsiveMode('canvas');
    }
  };

  const handleLinkExcerptToCanvas = (params: {
    docId: string;
    pageNumber: number;
    paragraphId: string;
    paragraphNumber: string;
    quote: string;
    citation: string;
  }) => {
    store.linkExcerptToCanvas(params);
    if (responsiveMode === 'pdf' && window.innerWidth < 1024) {
      setResponsiveMode('canvas');
    }
  };

  const handleAddImageClipCard = (params: {
    docId: string;
    pageNumber: number;
    clipBlobId: string;
    clipRect: { x: number; y: number; width: number; height: number };
    imageWidth: number;
    imageHeight: number;
    citation?: string;
    caption?: string;
  }) => {
    store.addImageClipCard(params);
    if (responsiveMode === 'pdf' && window.innerWidth < 1024) {
      setResponsiveMode('canvas');
    }
  };

  const pdfVisibilityClass =
    responsiveMode === 'pdf'
      ? 'flex col-span-12 lg:col-span-6'
      : responsiveMode === 'split'
      ? 'flex col-span-12 md:col-span-6 lg:col-span-6'
      : 'hidden lg:flex lg:col-span-6';

  const canvasVisibilityClass =
    responsiveMode === 'canvas'
      ? 'flex col-span-12 lg:col-span-6'
      : responsiveMode === 'split'
      ? 'flex col-span-12 md:col-span-6 lg:col-span-6'
      : 'hidden lg:flex lg:col-span-6';

  const activeDoc =
    store.matter.documents.find((d) => d.id === store.matter.activeDocId) ?? null;

  return (
    <div className="h-[100dvh] flex flex-col bg-surface overflow-hidden">
      <TopToolbar
        matterTitle={store.matter.title}
        onUpdateTitle={store.updateTitle}
        saveStatus={store.saveStatus}
        firebaseStatus={firebaseStatus}
        canUndo={store.canUndo}
        canRedo={store.canRedo}
        onUndo={store.undo}
        onRedo={store.redo}
        onOpenDriveFiles={() => setActiveDialog('drive_files')}
        onOpenShare={() => setActiveDialog('share')}
        onOpenExport={() => setActiveDialog('export')}
        onOpenSettings={() => setActiveDialog('settings')}
      />

      <OfflineIndicator
        userId={firebaseStatus.user?.uid ?? null}
        cloudBackendConfigured={firebaseStatus.status !== 'configuration_missing'}
        migrationError={store.migrationError}
        retryingMigration={store.retryingMigration}
        onRetryMigration={store.retryMigration}
      />

      <MobilePaneSwitcher
        mode={responsiveMode}
        onChangeMode={setResponsiveMode}
        cardCount={store.activeCanvas?.cards.length ?? 0}
        canUndo={store.canUndo}
        canRedo={store.canRedo}
        onUndo={store.undo}
        onRedo={store.redo}
      />

      <main className="flex-1 grid grid-cols-12 min-h-0">
        <PdfReaderPanel
          userId={firebaseStatus.user?.uid ?? null}
          projectId={store.matter.id}
          isWorkspaceLoading={store.isHydrating}
          documents={store.matter.documents}
          closedDocuments={store.matter.closedDocuments}
          activeDocId={store.matter.activeDocId}
          activeCanvas={store.activeCanvas}
          activeTool={store.activeTool}
          activeColor={store.activeColor}
          focusedParagraphId={store.focusedParagraphId}
          className={pdfVisibilityClass}
          onSelectDoc={store.selectDocument}
          onOpenAddDoc={() => setActiveDialog('add_doc')}
          onOpenDriveFiles={() => setActiveDialog('drive_files')}
          onRequestRemoveDoc={handleRequestRemoveDoc}
          onRenameDoc={store.renameDocument}
          onAttachLocalPdf={store.attachLocalPdfToDocument}
          onUpdateDocumentCloudMetadata={store.updateDocumentCloudMetadata}
          onSyncDocumentPages={store.syncDocumentPages}
          onReopenDocument={store.reopenDocument}
          onChangePage={store.changePage}
          onChangeTool={store.setActiveTool}
          onChangeColor={store.setActiveColor}
          onAddAnnotation={store.addAnnotation}
          onClearParagraphAnnotations={store.clearParagraphAnnotations}
          onToggleBookmark={store.toggleBookmark}
          onLinkExcerptToCanvas={handleLinkExcerptToCanvas}
          onAddImageClipCard={handleAddImageClipCard}
          onFocusCard={handleFocusCard}
          onAddStroke={store.addStroke}
          onDeleteStrokes={store.deleteStrokes}
          onClearStrokes={store.clearStrokes}
        />

        <ResearchCanvasPanel
          userId={firebaseStatus.user?.uid ?? null}
          activeDocId={store.matter.activeDocId}
          activeDocFilename={activeDoc?.filename}
          canvasState={store.activeCanvas}
          showGridDots={store.settings.showGridDots}
          focusedCardId={store.focusedCardId}
          className={canvasVisibilityClass}
          onUpdateCards={store.updateCards}
          onAddNoteCard={store.addNoteCard}
          onDeleteCard={store.deleteCard}
          onAddLink={store.addLink}
          onRemoveLink={store.removeLink}
          onToggleLinkStyle={store.toggleLinkStyle}
          onUpdateViewport={store.updateCanvasViewport}
          onUpdateSelection={store.updateCanvasSelection}
          onUpdatePreferences={store.updateCanvasPreferences}
          onJumpToPdf={handleJumpToPdf}
        />
      </main>

      {activeDialog && (
        <Suspense fallback={null}>
          <LazyWorkspaceDialogs
            activeDialog={activeDialog}
            onClose={handleCloseDialog}
            onOpenDriveFiles={() => setActiveDialog('drive_files')}
            matter={store.matter}
            settings={store.settings}
            firebaseStatus={firebaseStatus}
            pendingRemoveDoc={pendingRemoveDoc}
            onAddDocument={store.addDocument}
            onSelectDocument={store.selectDocument}
            onReopenDocument={store.reopenDocument}
            onRenameDocument={store.renameDocument}
            onRequestRemoveDoc={handleRequestRemoveDoc}
            onCloseDocumentTab={store.closeDocumentTab}
            onDeleteDocumentPermanently={store.deleteDocumentPermanently}
            onUpdateSettings={store.updateSettings}
            onResetWorkspace={store.resetWorkspace}
            onWorkspaceRestored={store.reloadWorkspaceFromLocal}
          />
        </Suspense>
      )}
    </div>
  );
};
