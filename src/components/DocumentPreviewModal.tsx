import { useEffect, useRef, useState } from 'react';
import { downloadProtectedFile, fetchProtectedFileBlob } from '../lib/api';
import { formatFileSize } from '../lib/pdfPages';
import { BINDING_META, formatINR, ORDER_STATUS_META } from '../lib/store';
import type { OrderFileItem, PrintOrder } from '../types';

interface DocumentPreviewModalProps {
  order: PrintOrder | null;
  selectedFile?: OrderFileItem | null;
  ownerToken: string | null;
  onClose: () => void;
}

export function DocumentPreviewModal({
  order,
  selectedFile,
  ownerToken,
  onClose,
}: DocumentPreviewModalProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [downloadedNotice, setDownloadedNotice] = useState(false);

  const activeFileId = selectedFile ? selectedFile.fileId : order?.fileId;
  const activeFileName = selectedFile ? selectedFile.originalName : (order?.fileName ?? '');
  const activeMimeType = selectedFile ? selectedFile.mimeType : order?.mimeType;
  const activeFileSize = selectedFile ? selectedFile.sizeBytes : (order?.fileSizeBytes ?? 0);
  const activeFileDeleted = selectedFile
    ? Boolean(selectedFile.fileDeletedAt)
    : Boolean(order?.fileDeletedAt);
  const activeFileLabel = selectedFile?.fileLabel ?? order?.token ?? '';
  const cleanFileLabel = activeFileLabel.replace(/[^A-Za-z0-9_-]/g, '');
  const activeDownloadName = cleanFileLabel
    ? `${cleanFileLabel}_${activeFileName}`
    : activeFileName;

  useEffect(() => {
    setDownloadedNotice(false);
    setErrorMsg(null);
    let createdUrl: string | null = null;
    let cancelled = false;

    if (!order || !activeFileId || !ownerToken) {
      setObjectUrl(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    fetchProtectedFileBlob(ownerToken, activeFileId, false)
      .then((blob) => {
        if (cancelled) return;
        createdUrl = URL.createObjectURL(blob);
        setObjectUrl(createdUrl);
      })
      .catch((err) => {
        if (!cancelled) {
          setObjectUrl(null);
          setErrorMsg(err instanceof Error ? err.message : 'Could not load document preview.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [order?.id, activeFileId, ownerToken]);

  useEffect(() => {
    if (!order) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [order, onClose]);

  if (!order) return null;

  const mimeType = activeMimeType ?? '';
  const isImage = mimeType.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(activeFileName);
  const isPdf = mimeType === 'application/pdf' || activeFileName.toLowerCase().endsWith('.pdf');

  const handleDownloadOnly = async () => {
    if (!activeFileId || !ownerToken) return;
    try {
      await downloadProtectedFile(ownerToken, activeFileId, activeDownloadName);
      setDownloadedNotice(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Download failed.');
    }
  };

  const handlePrintAndDownload = async () => {
    if (activeFileId && ownerToken) {
      try {
        await downloadProtectedFile(ownerToken, activeFileId, activeDownloadName);
        setDownloadedNotice(true);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Download failed.');
      }
    }

    if (isPdf && iframeRef.current?.contentWindow) {
      try {
        iframeRef.current.contentWindow.focus();
        iframeRef.current.contentWindow.print();
        return;
      } catch {
        // Fall through to window.print()
      }
    }
    window.print();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-light-on-background/60 flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="preview-modal-title"
      onClick={onClose}
    >
      <div
        className="w-[94vw] h-[92vh] max-w-none bg-light-surface-container-lowest border border-light-outline-variant rounded-md flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <header className="px-gutter-md py-gutter-sm border-b border-light-outline-variant flex items-center justify-between gap-gutter-md shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-gutter-sm flex-wrap">
              <span className="font-mono text-mono-md text-light-primary tabular-nums">
                {activeFileLabel}
              </span>
              <h2 id="preview-modal-title" className="font-headline text-title-lg text-light-on-surface truncate">
                {activeFileName}
              </h2>
            </div>
            <p className="font-body text-body-md text-light-on-surface-variant">
              {order.customerName} · {order.customerPhone} · {formatFileSize(activeFileSize)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close print preview"
            className="w-9 h-9 rounded-sm bg-light-surface-container border border-light-outline-variant inline-flex items-center justify-center text-light-on-surface hover:bg-light-surface-container-high transition-colors duration-100 shrink-0"
          >
            <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
              close
            </span>
          </button>
        </header>

        {/* Preview Body */}
        <div className="flex-1 min-h-0 overflow-hidden p-gutter-sm sm:p-gutter-md bg-light-surface flex flex-col gap-gutter-sm">
          {/* Compact Print Specs Strip */}
          <div className="shrink-0 grid grid-cols-2 sm:grid-cols-4 gap-gutter-sm bg-light-surface-container-lowest border border-light-outline-variant rounded px-gutter-md py-gutter-xs">
            <div>
              <span className="block font-body text-label-sm text-light-on-surface-variant">Pages &amp; Copies</span>
              <span className="font-mono text-mono-md text-light-on-surface tabular-nums">
                {order.pages}p × {order.copies}
              </span>
            </div>
            <div>
              <span className="block font-body text-label-sm text-light-on-surface-variant">Print Setup</span>
              <span className="font-body text-label-lg text-light-on-surface">
                {selectedFile?.colorMode === 'mixed'
                  ? `Color: ${selectedFile.colorPages} · B&W: rest`
                  : selectedFile?.colorMode === 'color'
                    ? 'All Color'
                    : selectedFile?.colorMode === 'bw'
                      ? 'All B&W'
                      : order.color === 'bw'
                        ? 'B&W'
                        : 'Color'}{' '}
                · {order.sides === 'double' ? 'Double' : 'Single'} · {order.paperSize}
                {selectedFile?.pageRange && selectedFile.pageRange !== 'all'
                  ? ` · Pages: ${selectedFile.pageRange}`
                  : ' · All Pages'}
              </span>
            </div>
            <div>
              <span className="block font-body text-label-sm text-light-on-surface-variant">Binding</span>
              <span className="font-body text-label-lg text-light-on-surface">
                {BINDING_META[order.binding].name}
              </span>
            </div>
            <div className="sm:text-right">
              <span className="block font-body text-label-sm text-light-on-surface-variant">Pay at Counter</span>
              <span className="font-mono text-mono-lg text-light-primary tabular-nums">
                {formatINR(order.totalCost, true)}
              </span>
            </div>
          </div>

          {order.instructions && (
            <div className="shrink-0 bg-warning-container/60 border border-warning/30 rounded px-gutter-md py-1.5 flex items-center gap-gutter-sm">
              <span className="font-body text-label-sm text-on-warning-container shrink-0">
                Note:
              </span>
              <p className="font-body text-body-md text-on-warning-container truncate">
                {order.instructions}
              </p>
            </div>
          )}

          {errorMsg && (
            <p
              role="alert"
              className="shrink-0 bg-light-error-container border border-light-error rounded-sm px-gutter-md py-gutter-xs font-body text-body-md text-light-on-error-container"
            >
              {errorMsg}
            </p>
          )}

          {downloadedNotice && (
            <div
              role="status"
              className="shrink-0 bg-success-container border border-success/30 rounded px-gutter-md py-gutter-xs flex items-center gap-gutter-xs font-body text-label-sm text-on-success-container"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                check_circle
              </span>
              <span>{activeFileName} downloaded directly to your device.</span>
            </div>
          )}

          {loading ? (
            <div className="flex-1 min-h-0 rounded border border-light-outline-variant bg-light-surface-container-lowest flex items-center justify-center font-body text-body-md text-light-on-surface-variant">
              Loading document preview...
            </div>
          ) : objectUrl && isImage ? (
            <div className="flex-1 min-h-0 rounded border border-light-outline-variant bg-light-surface-container-lowest p-gutter-sm flex items-center justify-center overflow-auto">
              <img
                src={objectUrl}
                alt={activeFileName}
                className="max-h-full max-w-full w-auto object-contain rounded-sm"
              />
            </div>
          ) : objectUrl && isPdf ? (
            <iframe
              ref={iframeRef}
              src={objectUrl}
              title={`PDF Preview — ${activeFileName}`}
              className="flex-1 min-h-0 w-full h-full rounded border border-light-outline-variant bg-white"
            />
          ) : (
            <div className="rounded border border-dashed border-light-outline bg-light-surface-container-lowest p-gutter-lg flex flex-col gap-gutter-sm">
              <div className="flex items-center justify-between gap-gutter-sm border-b border-light-outline-variant pb-gutter-sm">
                <span className="font-headline text-title-lg text-light-on-surface">
                  Counter Print Job Ticket
                </span>
                <span
                  className={`inline-flex items-center px-gutter-sm py-gutter-xs rounded-full font-body text-label-sm ${
                    ORDER_STATUS_META[order.status].pillClass
                  }`}
                >
                  {ORDER_STATUS_META[order.status].label}
                </span>
              </div>
              <p className="font-body text-body-md text-light-on-surface-variant">
                {activeFileDeleted
                  ? 'This uploaded file was permanently deleted 5 minutes after payment. Customer details and payment total are preserved.'
                  : activeFileId
                    ? 'This file type cannot be previewed inline. Use Download PDF or Print to save it directly to your laptop.'
                    : 'No uploaded file is attached to this order.'}
              </p>
              <dl className="grid grid-cols-2 gap-gutter-sm pt-gutter-xs font-body text-body-md">
                <div>
                  <dt className="text-label-sm text-light-on-surface-variant">Printing Charge</dt>
                  <dd className="font-mono text-mono-md text-light-on-surface tabular-nums">
                    {formatINR(order.printCost, true)}
                  </dd>
                </div>
                <div>
                  <dt className="text-label-sm text-light-on-surface-variant">Binding Charge</dt>
                  <dd className="font-mono text-mono-md text-light-on-surface tabular-nums">
                    {formatINR(order.bindingCost, true)}
                  </dd>
                </div>
              </dl>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <footer className="shrink-0 px-gutter-md py-gutter-sm border-t border-light-outline-variant flex items-center justify-end gap-gutter-sm bg-light-surface-container-lowest">
          {activeFileId && ownerToken && (
            <button
              type="button"
              onClick={() => void handleDownloadOnly()}
              className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm min-h-[40px] rounded-sm bg-light-surface-container border border-light-outline-variant font-body text-label-lg text-light-on-surface hover:bg-light-surface-container-high transition-colors duration-100"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                download
              </span>
              <span>Download PDF</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handlePrintAndDownload()}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm min-h-[40px] rounded-sm bg-light-primary text-light-on-primary border border-light-primary font-body text-label-lg hover:bg-light-primary-container transition-colors duration-100"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              print
            </span>
            <span>{activeFileId ? 'Print & Download PDF' : 'Print Job Ticket'}</span>
          </button>
        </footer>
      </div>
    </div>
  );
}
