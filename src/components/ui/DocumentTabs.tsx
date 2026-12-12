import React from 'react';
import { LegalDocument } from '../../types/workspace';

interface DocumentTabsProps {
  documents: LegalDocument[];
  activeDocId: string;
  onSelectDoc: (docId: string) => void;
  onAddDoc: () => void;
  onRequestRemoveDoc: (doc: LegalDocument) => void;
}

export const DocumentTabs: React.FC<DocumentTabsProps> = ({
  documents,
  activeDocId,
  onSelectDoc,
  onAddDoc,
  onRequestRemoveDoc,
}) => {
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
                <button
                  type="button"
                  tabIndex={isSelected ? 0 : -1}
                  onClick={() => onSelectDoc(doc.id)}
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

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRequestRemoveDoc(doc);
                  }}
                  aria-label={`Remove ${doc.filename}`}
                  title={`Close or delete ${doc.filename}`}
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
        aria-label="Upload or add PDF"
        title="Upload PDF"
        className="inline-flex items-center justify-center w-8 h-8 sm:w-7 sm:h-7 rounded text-on-surface-variant hover:bg-surface-container-high hover:text-primary mb-gutter-xs shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-accent-blue"
      >
        <span className="material-symbols-outlined text-[18px]">add</span>
      </button>
    </div>
  );
};
