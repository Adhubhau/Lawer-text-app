import React, { useState } from 'react';
import { LegalDocument } from '../../types/workspace';

interface DocumentTabsProps {
  documents: LegalDocument[];
  activeDocId: string;
  onSelectDoc: (docId: string) => void;
  onAddDoc: () => void;
  onRequestRemoveDoc: (doc: LegalDocument) => void;
  onRenameDoc?: (docId: string, nextFilename: string) => void;
}

export const DocumentTabs: React.FC<DocumentTabsProps> = ({
  documents,
  activeDocId,
  onSelectDoc,
  onAddDoc,
  onRequestRemoveDoc,
  onRenameDoc,
}) => {
  const [renamingDocId, setRenamingDocId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');

  const commitRename = (doc: LegalDocument) => {
    const trimmed = draftName.trim();
    if (trimmed && trimmed !== doc.filename && onRenameDoc) {
      onRenameDoc(doc.id, trimmed);
    }
    setRenamingDocId(null);
  };

  return (
    <div className="bg-surface-container border-b border-outline-variant px-gutter-md pt-gutter-sm flex items-center justify-between gap-gutter-sm shrink-0">
      <div
        className="flex items-center gap-gutter-xs overflow-x-auto no-scrollbar min-h-[38px]"
        role="tablist"
        aria-label="Open PDF documents"
      >
        {documents.length === 0 ? (
          <div className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs text-on-surface-variant">
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              folder_open
            </span>
            <span className="font-label text-label-md">No open PDFs</span>
          </div>
        ) : (
          documents.map((doc) => {
            const isSelected = doc.id === activeDocId;
            const isRenaming = renamingDocId === doc.id;
            return (
              <div
                key={doc.id}
                role="tab"
                aria-selected={isSelected}
                className={`group inline-flex items-center gap-1 rounded-t font-label shrink-0 transition-colors duration-100 whitespace-nowrap ${
                  isSelected
                    ? 'bg-surface-container-lowest text-primary border-t border-l border-r border-outline-variant'
                    : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
                }`}
              >
                {isRenaming ? (
                  <div className="inline-flex items-center gap-gutter-xs pl-gutter-md pr-1.5 py-1.5">
                    <span
                      className={`material-symbols-outlined text-[16px] ${
                        isSelected ? 'text-accent-blue' : ''
                      }`}
                      aria-hidden="true"
                    >
                      {doc.icon}
                    </span>
                    <input
                      type="text"
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      onBlur={() => commitRename(doc)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRename(doc);
                        if (e.key === 'Escape') setRenamingDocId(null);
                      }}
                      autoFocus
                      aria-label={`Rename ${doc.filename}`}
                      className="font-label text-label-md w-[150px] px-1.5 py-0.5 rounded bg-surface-container-low border border-accent-blue text-primary focus:outline-none"
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    tabIndex={isSelected ? 0 : -1}
                    onClick={() => onSelectDoc(doc.id)}
                    onDoubleClick={(e) => {
                      if (!onRenameDoc) return;
                      e.stopPropagation();
                      setDraftName(doc.filename);
                      setRenamingDocId(doc.id);
                    }}
                    title={
                      onRenameDoc
                        ? `${doc.filename} (double-click to rename)`
                        : doc.filename
                    }
                    className="inline-flex items-center gap-gutter-xs pl-gutter-md pr-1.5 py-gutter-sm cursor-pointer focus-visible:outline-2 focus-visible:outline-accent-blue rounded-tl"
                  >
                    <span
                      className={`material-symbols-outlined text-[16px] ${
                        isSelected ? 'text-accent-blue' : ''
                      }`}
                      aria-hidden="true"
                    >
                      {doc.icon}
                    </span>
                    <span className="font-label text-label-md max-w-[180px] truncate">
                      {doc.filename}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRequestRemoveDoc(doc);
                  }}
                  aria-label={`Manage or remove ${doc.filename}`}
                  title={`Rename, close, or delete ${doc.filename}`}
                  className={`mr-1.5 w-5 h-5 rounded-sm inline-flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-accent-blue ${
                    isSelected
                      ? 'text-on-surface-variant hover:bg-surface-container hover:text-error'
                      : 'text-on-surface-variant/75 hover:bg-surface-container-highest hover:text-error'
                  }`}
                >
                  <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                    close
                  </span>
                </button>
              </div>
            );
          })
        )}
      </div>

      <button
        type="button"
        onClick={onAddDoc}
        aria-label="Upload PDF or open document library"
        title="Upload PDF / Document Library"
        className="inline-flex items-center justify-center w-8 h-8 sm:w-7 sm:h-7 rounded text-on-surface-variant hover:bg-surface-container-high hover:text-primary mb-gutter-xs shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-accent-blue"
      >
        <span className="material-symbols-outlined text-[18px]">add</span>
      </button>
    </div>
  );
};
