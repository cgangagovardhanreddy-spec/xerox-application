import React, { useEffect, useMemo, useRef, useState } from 'react';
import { checkUploadedFileExists, uploadDocumentFile } from '../lib/api';
import { detectDocumentPages, formatFileSize } from '../lib/pdfPages';
import {
  BINDING_META,
  calculateOrderCost,
  formatINR,
  ORDER_STATUS_META,
} from '../lib/store';
import type {
  BindingType,
  PrintColor,
  PrintOrder,
  PrintSides,
  RateCard,
  ShopSettings,
} from '../types';

interface CustomerOrderViewProps {
  activeQueueCount: number;
  placedOrders: PrintOrder[];
  rateCard: RateCard;
  shop: ShopSettings;
  scannedShopCode: string | null;
  onPlaceOrder: (
    order: Omit<PrintOrder, 'id' | 'token' | 'createdAt' | 'status' | 'printCost' | 'bindingCost' | 'totalCost'>
  ) => Promise<PrintOrder>;
  onStartNewOrder: () => void;
}

interface SavedCustomerDraft {
  fileName: string;
  fileSizeBytes: number;
  fileSourceLabel: string;
  fileId?: string;
  mimeType?: string;
  pages: number;
  pagesInput: string;
  customerName: string;
  customerPhone: string;
  color: PrintColor;
  sides: PrintSides;
  binding: BindingType;
  copies: number;
  instructions: string;
  customDeadline: string;
}

function getDraftStorageKey(shopCode: string | null): string {
  return `quickcopy_customer_draft_${shopCode || 'default'}`;
}

function loadDraft(shopCode: string | null): Partial<SavedCustomerDraft> {
  try {
    const raw = localStorage.getItem(getDraftStorageKey(shopCode));
    if (!raw) return {};
    return JSON.parse(raw) as Partial<SavedCustomerDraft>;
  } catch {
    return {};
  }
}

function saveDraft(shopCode: string | null, draft: SavedCustomerDraft): void {
  try {
    localStorage.setItem(getDraftStorageKey(shopCode), JSON.stringify(draft));
  } catch {
    // Ignore storage errors
  }
}

function clearDraft(shopCode: string | null): void {
  try {
    localStorage.removeItem(getDraftStorageKey(shopCode));
  } catch {
    // Ignore storage errors
  }
}

const BINDING_ORDER: BindingType[] = ['none', 'tape', 'spiral'];

export function CustomerOrderView({
  activeQueueCount,
  placedOrders,
  rateCard,
  shop,
  scannedShopCode,
  onPlaceOrder,
  onStartNewOrder,
}: CustomerOrderViewProps) {
  const initialDraft = useMemo(() => loadDraft(scannedShopCode), [scannedShopCode]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadAttemptRef = useRef(0);

  const [fileName, setFileName] = useState(initialDraft.fileName ?? '');
  const [fileSizeBytes, setFileSizeBytes] = useState(initialDraft.fileSizeBytes ?? 0);
  const [fileSourceLabel, setFileSourceLabel] = useState(initialDraft.fileSourceLabel ?? '');
  const [fileId, setFileId] = useState<string | undefined>(initialDraft.fileId);
  const [mimeType, setMimeType] = useState<string | undefined>(initialDraft.mimeType);
  const [isDetecting, setIsDetecting] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(initialDraft.fileId ? 100 : 0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [pages, setPages] = useState<number>(initialDraft.pages ?? 1);
  const [pagesInput, setPagesInput] = useState<string>(initialDraft.pagesInput ?? '1');
  const [customerName, setCustomerName] = useState(initialDraft.customerName ?? '');
  const [customerPhone, setCustomerPhone] = useState(initialDraft.customerPhone ?? '');
  const [color, setColor] = useState<PrintColor>(initialDraft.color ?? 'bw');
  const [sides, setSides] = useState<PrintSides>(initialDraft.sides ?? 'double');
  const [binding, setBinding] = useState<BindingType>(initialDraft.binding ?? 'none');
  const [copies, setCopies] = useState<number>(initialDraft.copies ?? 1);
  const [instructions, setInstructions] = useState(initialDraft.instructions ?? '');
  const [customDeadline, setCustomDeadline] = useState(initialDraft.customDeadline ?? '');

  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const activeOrder = placedOrders[0] ?? null;

  // On refresh, verify that any restored draft fileId still exists on the server
  useEffect(() => {
    if (activeOrder || !initialDraft.fileId) return;
    let active = true;
    void checkUploadedFileExists(initialDraft.fileId).then((exists) => {
      if (!active || exists) return;
      setFileId(undefined);
      setUploadProgress(0);
      setUploadError('Your previously uploaded file expired on the server. Please upload it again.');
    });
    return () => {
      active = false;
    };
  }, [activeOrder, initialDraft.fileId]);

  // Persist customer draft (including uploaded fileId & specs) so refreshing never loses it
  useEffect(() => {
    if (activeOrder) return;
    saveDraft(scannedShopCode, {
      fileName,
      fileSizeBytes,
      fileSourceLabel,
      fileId,
      mimeType,
      pages,
      pagesInput,
      customerName,
      customerPhone,
      color,
      sides,
      binding,
      copies,
      instructions,
      customDeadline,
    });
  }, [
    activeOrder,
    scannedShopCode,
    fileName,
    fileSizeBytes,
    fileSourceLabel,
    fileId,
    mimeType,
    pages,
    pagesInput,
    customerName,
    customerPhone,
    color,
    sides,
    binding,
    copies,
    instructions,
    customDeadline,
  ]);

  const isInvalidQrLink =
    Boolean(scannedShopCode) && scannedShopCode !== shop.qrCode;

  const cost = useMemo(
    () =>
      calculateOrderCost(
        { pages, color, sides, paperSize: 'A4', binding, copies },
        rateCard
      ),
    [pages, color, sides, binding, copies, rateCard]
  );

  const isPdfFile =
    mimeType === 'application/pdf' || fileName.toLowerCase().endsWith('.pdf');
  const docLabel = isPdfFile ? 'PDF' : 'Document';

  const handleSelectedFile = async (file: File) => {
    const attemptId = uploadAttemptRef.current + 1;
    uploadAttemptRef.current = attemptId;

    setFormError(null);
    setUploadError(null);
    setFileId(undefined);
    setFileName(file.name);
    setFileSizeBytes(file.size);
    setMimeType(file.type || undefined);
    setIsDetecting(true);
    setIsUploading(true);
    setUploadProgress(0);

    // Run local page detection independently so the page count updates right away
    void detectDocumentPages(file)
      .then((result) => {
        if (uploadAttemptRef.current !== attemptId) return;
        setFileSourceLabel(result.sourceLabel);
        if (result.pages !== null) {
          setPages(result.pages);
          setPagesInput(String(result.pages));
        }
      })
      .finally(() => {
        if (uploadAttemptRef.current === attemptId) {
          setIsDetecting(false);
        }
      });

    try {
      const uploaded = await uploadDocumentFile(file, (percent) => {
        if (uploadAttemptRef.current === attemptId) {
          setUploadProgress(percent);
        }
      });
      if (uploadAttemptRef.current !== attemptId) return;
      setFileId(uploaded.id);
      setUploadProgress(100);
      setUploadError(null);
    } catch (err) {
      if (uploadAttemptRef.current !== attemptId) return;
      setFileId(undefined);
      setUploadProgress(0);
      const message =
        err instanceof Error
          ? err.message
          : 'File could not be uploaded. Please try again.';
      setUploadError(message);
    } finally {
      if (uploadAttemptRef.current === attemptId) {
        setIsUploading(false);
      }
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleSelectedFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleSelectedFile(file);
    }
  };

  const handlePagesChange = (raw: string) => {
    setPagesInput(raw);
    const parsed = parseInt(raw, 10);
    if (!Number.isNaN(parsed) && parsed >= 1) {
      setPages(Math.min(2000, parsed));
    } else if (raw === '') {
      setPages(1);
    }
  };

  const handlePagesBlur = () => {
    const clamped = Math.min(2000, Math.max(1, parseInt(pagesInput, 10) || 1));
    setPages(clamped);
    setPagesInput(String(clamped));
  };

  const handleSubmitOrder = async () => {
    if (!shop.counterOpen) {
      setFormError('The shop counter is temporarily paused. Please check with the desk.');
      return;
    }
    if (isInvalidQrLink) {
      setFormError('This QR link is no longer active. Please scan the latest QR code at the counter.');
      return;
    }
    if (isUploading) {
      setFormError(`Please wait — your ${docLabel} is still uploading (${uploadProgress}%).`);
      return;
    }
    if (!fileId || !fileName) {
      setFormError(
        uploadError
          ? `Upload failed: ${uploadError}`
          : 'Please upload your PDF or document before generating a token.'
      );
      return;
    }
    if (!customerName.trim()) {
      setFormError('Please enter your name so the counter can call your token.');
      return;
    }
    const digitsOnly = customerPhone.replace(/\D/g, '');
    if (digitsOnly.length < 7) {
      setFormError('Please enter a valid phone number.');
      return;
    }
    let neededByIso: string | undefined;
    if (customDeadline) {
      const parsed = new Date(customDeadline);
      if (Number.isNaN(parsed.getTime())) {
        setFormError('Please select a valid print-before date and time.');
        return;
      }
      if (parsed.getTime() < Date.now() - 60 * 1000) {
        setFormError('Print-before time must be in the future.');
        return;
      }
      neededByIso = parsed.toISOString();
    }

    setFormError(null);
    setIsSubmitting(true);

    try {
      await onPlaceOrder({
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        fileName,
        fileSizeBytes,
        fileSourceLabel,
        fileId,
        mimeType,
        pages,
        color,
        sides,
        paperSize: 'A4',
        binding,
        copies,
        instructions: instructions.trim(),
        neededBy: neededByIso,
      });

      clearDraft(scannedShopCode);
      setFileName('');
      setFileSizeBytes(0);
      setFileSourceLabel('');
      setFileId(undefined);
      setMimeType(undefined);
      setUploadProgress(0);
      setUploadError(null);
      setPages(1);
      setPagesInput('1');
      setInstructions('');
      setCustomDeadline('');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not place your order.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleKeySelect = (
    e: React.KeyboardEvent,
    callback: () => void
  ) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      callback();
    }
  };

  const bwSingleLabel = formatINR(rateCard.bwSingle);
  const bwDoubleLabel = formatINR(rateCard.bwDouble, rateCard.bwDouble % 1 !== 0);
  const colorSingleLabel = formatINR(rateCard.colorSingle);
  const colorDoubleLabel = formatINR(rateCard.colorDouble, rateCard.colorDouble % 1 !== 0);

  // Frozen Live Order Tracking Screen (stays locked across refresh until Paid at Counter)
  if (activeOrder) {
    const isPaid = activeOrder.status === 'completed';
    const orderIdx = ['pending', 'printing', 'ready', 'completed'].indexOf(
      activeOrder.status
    );
    const bindingMeta = BINDING_META[activeOrder.binding];

    return (
      <div className="min-h-screen max-w-md mx-auto bg-light-surface flex flex-col border-x border-light-outline-variant/40">
        <header className="sticky top-0 z-20 bg-light-surface-container-lowest border-b border-light-outline-variant px-gutter-md py-gutter-sm flex items-center justify-between gap-gutter-sm">
          <div className="flex items-center gap-gutter-sm min-w-0">
            <div className="w-9 h-9 rounded-sm bg-light-primary text-light-on-primary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                print
              </span>
            </div>
            <div className="min-w-0">
              <h1 className="font-headline text-title-lg text-light-on-surface truncate">
                {shop.shopName}
              </h1>
              <p className="font-body text-label-sm text-light-on-surface-variant truncate">
                Live Order Status
              </p>
            </div>
          </div>
          <span className="shrink-0 px-gutter-sm py-gutter-xs rounded-full bg-light-surface-container border border-light-outline-variant font-mono text-mono-sm text-light-on-surface tabular-nums whitespace-nowrap">
            Queue: {activeQueueCount}
          </span>
        </header>

        <main className="flex-1 px-gutter-md py-gutter-lg flex flex-col gap-gutter-md">
          <section
            aria-live="polite"
            className={`bg-light-surface-container-lowest border-2 rounded-lg p-gutter-lg flex flex-col gap-gutter-md ${
              isPaid ? 'border-success' : 'border-light-primary'
            }`}
          >
            <div className="flex items-center justify-between gap-gutter-sm">
              <span
                className={`px-gutter-sm py-gutter-xs rounded-full font-body text-label-sm ${
                  ORDER_STATUS_META[activeOrder.status].pillClass
                }`}
              >
                {ORDER_STATUS_META[activeOrder.status].label}
              </span>
              {!isPaid && (
                <span className="inline-flex items-center gap-1 font-body text-[11px] text-light-on-surface-variant">
                  <span className="w-2 h-2 rounded-full bg-light-primary animate-pulse" aria-hidden="true" />
                  Live
                </span>
              )}
            </div>

            <div className="text-center py-gutter-sm bg-light-surface-container-low rounded border border-light-outline-variant">
              <span className="block font-body text-label-sm text-light-on-surface-variant">
                Your Counter Token
              </span>
              <span className="block font-mono text-display-lg text-light-primary tabular-nums mt-0.5">
                {activeOrder.token}
              </span>
            </div>

            <p className="font-body text-body-md text-light-on-surface text-center">
              {ORDER_STATUS_META[activeOrder.status].customerNote}
            </p>

            {/* 4-Step Live Progress Bar */}
            <div className="grid grid-cols-4 gap-1.5 pt-gutter-xs" aria-label="Order progress">
              {(['pending', 'printing', 'ready', 'completed'] as const).map((step, idx) => {
                const active = idx <= orderIdx;
                return (
                  <div key={step} className="flex flex-col gap-1">
                    <div
                      className={`h-2 rounded-full transition-colors duration-200 ${
                        active
                          ? isPaid
                            ? 'bg-success'
                            : 'bg-light-primary'
                          : 'bg-light-surface-container-high'
                      }`}
                    />
                    <span
                      className={`font-body text-[11px] text-center truncate ${
                        active ? 'text-light-on-surface font-semibold' : 'text-light-on-surface-variant'
                      }`}
                    >
                      {ORDER_STATUS_META[step].shortLabel}
                    </span>
                  </div>
                );
              })}
            </div>

            <dl className="pt-gutter-sm border-t border-light-outline-variant flex flex-col gap-gutter-xs font-body text-body-md">
              <div className="flex items-center justify-between gap-gutter-sm">
                <dt className="text-light-on-surface-variant">Customer</dt>
                <dd className="text-light-on-surface font-semibold text-right">
                  {activeOrder.customerName}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-gutter-sm">
                <dt className="text-light-on-surface-variant">Phone</dt>
                <dd className="font-mono text-mono-sm text-light-on-surface tabular-nums">
                  {activeOrder.customerPhone}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-gutter-sm">
                <dt className="text-light-on-surface-variant shrink-0">Document</dt>
                <dd className="text-light-on-surface text-right break-all">
                  {activeOrder.fileName}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-gutter-sm">
                <dt className="text-light-on-surface-variant">Specs</dt>
                <dd className="text-light-on-surface text-right">
                  {activeOrder.pages}p · {activeOrder.color === 'bw' ? 'B&W' : 'Color'}{' '}
                  {activeOrder.sides === 'double' ? 'Double' : 'Single'} · {activeOrder.copies}x
                </dd>
              </div>
              <div className="flex items-center justify-between gap-gutter-sm">
                <dt className="text-light-on-surface-variant">Binding</dt>
                <dd className="text-light-on-surface text-right">{bindingMeta.name}</dd>
              </div>
              {activeOrder.neededBy && (
                <div className="flex items-center justify-between gap-gutter-sm">
                  <dt className="text-light-on-surface-variant">Print Before</dt>
                  <dd className="font-mono text-mono-sm text-light-primary text-right">
                    {new Date(activeOrder.neededBy).toLocaleString('en-IN', {
                      weekday: 'short',
                      day: 'numeric',
                      month: 'short',
                      hour: 'numeric',
                      minute: '2-digit',
                      hour12: true,
                    })}
                  </dd>
                </div>
              )}
              <div className="pt-gutter-xs mt-gutter-xs border-t border-light-outline-variant flex items-center justify-between gap-gutter-sm">
                <dt className="font-headline text-title-md text-light-on-surface">
                  {isPaid ? 'Total Paid' : 'Pay at Counter'}
                </dt>
                <dd className={`font-mono text-mono-lg tabular-nums ${isPaid ? 'text-success' : 'text-light-primary'}`}>
                  {formatINR(activeOrder.totalCost, true)}
                </dd>
              </div>
            </dl>

            {isPaid ? (
              <div className="flex flex-col gap-gutter-sm pt-gutter-xs">
                <div className="rounded-sm bg-success-container border border-success/30 px-gutter-md py-gutter-sm flex items-center justify-center gap-gutter-xs font-body text-label-lg text-on-success-container">
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                    check_circle
                  </span>
                  <span>Paid at Counter · Order Completed</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    clearDraft(scannedShopCode);
                    onStartNewOrder();
                  }}
                  className="w-full min-h-[48px] px-gutter-lg py-gutter-sm rounded-sm bg-light-primary text-light-on-primary font-body text-label-lg hover:bg-light-primary-container transition-colors duration-100"
                >
                  Start New Order
                </button>
              </div>
            ) : (
              <div className="rounded-sm bg-light-surface-container-low border border-light-outline-variant px-gutter-md py-gutter-sm flex items-start gap-gutter-xs font-body text-label-sm text-light-on-surface-variant">
                <span className="material-symbols-outlined text-title-md text-light-primary shrink-0" aria-hidden="true">
                  lock
                </span>
                <span>
                  This screen stays locked until your order is marked <strong>Paid at Counter</strong>. You can safely refresh or reopen this page anytime.
                </span>
              </div>
            )}
          </section>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen max-w-md mx-auto bg-light-surface flex flex-col border-x border-light-outline-variant/40">
      {/* Top App Header */}
      <header className="sticky top-0 z-20 bg-light-surface-container-lowest border-b border-light-outline-variant px-gutter-md py-gutter-sm flex items-center justify-between gap-gutter-sm">
        <div className="flex items-center gap-gutter-sm min-w-0">
          <div className="w-9 h-9 rounded-sm bg-light-primary text-light-on-primary flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
              print
            </span>
          </div>
          <div className="min-w-0">
            <h1 className="font-headline text-title-lg text-light-on-surface truncate">
              {shop.shopName}
            </h1>
            <p className="font-body text-label-sm text-light-on-surface-variant truncate">
              Counter Pickup · No Online Payment
            </p>
          </div>
        </div>
        <span
          className="shrink-0 px-gutter-sm py-gutter-xs rounded-full bg-light-surface-container border border-light-outline-variant font-mono text-mono-sm text-light-on-surface tabular-nums whitespace-nowrap"
        >
          Queue: {activeQueueCount}
        </span>
      </header>

      {/* Main Form Content */}
      <main className="flex-1 px-gutter-md py-gutter-md pb-44 flex flex-col gap-gutter-lg">
        {/* Status Warnings (Inactive QR / Counter Closed) */}
        {isInvalidQrLink && (
          <div
            role="alert"
            className="bg-light-error-container border border-light-error rounded p-gutter-md flex items-start gap-gutter-sm"
          >
            <span className="material-symbols-outlined text-light-error text-title-lg shrink-0" aria-hidden="true">
              qr_code_2
            </span>
            <div className="flex flex-col gap-gutter-xs">
              <p className="font-body text-label-lg text-light-on-error-container">
                Outdated QR Code ({scannedShopCode})
              </p>
              <p className="font-body text-body-md text-light-on-error-container">
                The shop has regenerated its QR code. Please scan the latest QR poster at the counter to submit an order.
              </p>
            </div>
          </div>
        )}

        {!shop.counterOpen && (
          <div
            role="status"
            className="bg-warning-container border border-warning/40 rounded p-gutter-md flex items-start gap-gutter-sm"
          >
            <span className="material-symbols-outlined text-warning text-title-lg shrink-0" aria-hidden="true">
              pause_circle
            </span>
            <div>
              <p className="font-body text-label-lg text-on-warning-container">
                Counter Temporarily Paused
              </p>
              <p className="font-body text-body-md text-on-warning-container">
                You can prepare your order below. Submitting resumes once the counter reopens.
              </p>
            </div>
          </div>
        )}

        {/* Section 1: Document Upload & Auto Page Count */}
        <section aria-labelledby="upload-heading" className="flex flex-col gap-gutter-sm">
          <div className="flex items-baseline justify-between gap-gutter-sm">
            <h2 id="upload-heading" className="font-headline text-headline-md text-light-on-surface">
              1. Upload Document
            </h2>
            <span className="font-body text-label-sm text-light-on-surface-variant whitespace-nowrap">
              PDF, DOCX, JPG, PNG
            </span>
          </div>

          {/* Dropzone + Uploaded File State */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`bg-light-surface-container-lowest border-2 border-dashed rounded p-gutter-md flex flex-col gap-gutter-sm transition-colors duration-100 ${
              isDragging ? 'border-light-primary bg-light-surface-container-low' : 'border-light-outline'
            }`}
          >
            {fileName ? (
              <div className="flex items-start justify-between gap-gutter-sm">
                <div className="flex items-center gap-gutter-sm min-w-0">
                  <div className="w-10 h-10 rounded-sm bg-light-primary-container text-light-on-primary-container flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                      {mimeType?.startsWith('image/') ? 'image' : 'description'}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <p className="font-body text-title-md text-light-on-surface truncate" title={fileName}>
                      {fileName}
                    </p>
                    <p className="font-body text-label-sm text-light-on-surface-variant">
                      {formatFileSize(fileSizeBytes)} · {isDetecting ? 'Detecting pages...' : fileSourceLabel}
                    </p>
                  </div>
                </div>
                <label className="shrink-0 cursor-pointer px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container border border-light-outline-variant font-body text-label-sm text-light-on-surface hover:bg-light-surface-container-high transition-colors duration-100 whitespace-nowrap">
                  <span>Change</span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.docx,.doc,.jpg,.jpeg,.png"
                    onChange={handleFileInputChange}
                    className="sr-only"
                  />
                </label>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-gutter-sm py-gutter-xs">
                <div className="flex items-center gap-gutter-sm min-w-0">
                  <div className="w-10 h-10 rounded-sm bg-light-surface-container text-light-on-surface-variant flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                      upload_file
                    </span>
                  </div>
                  <div className="min-w-0">
                    <p className="font-body text-title-md text-light-on-surface">
                      Select a document to print
                    </p>
                    <p className="font-body text-label-sm text-light-on-surface-variant">
                      Drop your file here or choose from device (max 15 MB)
                    </p>
                  </div>
                </div>
                <label className="shrink-0 cursor-pointer px-gutter-sm py-gutter-xs rounded-sm bg-light-primary text-light-on-primary border border-light-primary font-body text-label-sm hover:bg-light-primary-container transition-colors duration-100 whitespace-nowrap">
                  <span>Choose File</span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.docx,.doc,.jpg,.jpeg,.png"
                    onChange={handleFileInputChange}
                    className="sr-only"
                  />
                </label>
              </div>
            )}

            {/* Upload Progress / Uploaded Confirmation / Error Box */}
            {isUploading && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-sm bg-info-container/60 border border-info/30 px-gutter-sm py-gutter-sm flex flex-col gap-gutter-xs"
              >
                <div className="flex items-center justify-between gap-gutter-sm">
                  <div className="flex items-center gap-gutter-xs min-w-0">
                    <span className="w-3.5 h-3.5 rounded-full border-2 border-info border-t-transparent animate-spin shrink-0" aria-hidden="true" />
                    <span className="font-body text-label-sm text-on-info-container truncate">
                      {uploadProgress >= 100
                        ? `Saving ${docLabel} to server...`
                        : `Uploading ${docLabel}...`}
                    </span>
                  </div>
                  <span className="font-mono text-mono-sm font-semibold text-on-info-container tabular-nums shrink-0">
                    {uploadProgress}%
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-light-surface-container-lowest overflow-hidden border border-info/20">
                  <div
                    className="h-full bg-info transition-all duration-150"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            )}

            {!isUploading && fileId && !uploadError && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-sm bg-success-container border border-success/30 px-gutter-sm py-gutter-sm flex items-center gap-gutter-xs"
              >
                <span className="material-symbols-outlined text-title-md text-success shrink-0" aria-hidden="true">
                  check_circle
                </span>
                <div className="min-w-0">
                  <p className="font-body text-label-sm text-on-success-container">
                    {docLabel} uploaded successfully (100%)
                  </p>
                  <p className="font-body text-[11px] text-on-success-container/80 truncate">
                    {fileName} · {formatFileSize(fileSizeBytes)}
                  </p>
                </div>
              </div>
            )}

            {!isUploading && uploadError && (
              <div
                role="alert"
                className="rounded-sm bg-light-error-container border border-light-error/40 px-gutter-sm py-gutter-sm flex items-start justify-between gap-gutter-sm"
              >
                <div className="flex items-start gap-gutter-xs min-w-0">
                  <span className="material-symbols-outlined text-title-md text-light-error shrink-0" aria-hidden="true">
                    error
                  </span>
                  <p className="font-body text-label-sm text-light-on-error-container">
                    {uploadError}
                  </p>
                </div>
                <label className="shrink-0 cursor-pointer font-body text-label-sm font-semibold text-light-error underline whitespace-nowrap">
                  <span>Retry</span>
                  <input
                    type="file"
                    accept=".pdf,.docx,.doc,.jpg,.jpeg,.png"
                    onChange={handleFileInputChange}
                    className="sr-only"
                  />
                </label>
              </div>
            )}

            {/* Detected / Manual Page Count Row */}
            <div className="pt-gutter-sm border-t border-light-outline-variant flex items-center justify-between gap-gutter-md">
              <div className="flex items-center gap-gutter-xs">
                <span
                  className={`material-symbols-outlined text-title-md ${fileId ? 'text-success' : 'text-light-on-surface-variant'}`}
                  aria-hidden="true"
                >
                  {fileId ? 'check_circle' : 'description'}
                </span>
                <span className="font-body text-body-md text-light-on-surface">
                  {fileName ? 'Detected Pages' : 'Page Count'}
                </span>
              </div>
              <div className="flex items-center gap-gutter-xs">
                <label htmlFor="page-count-input" className="sr-only">
                  Page count
                </label>
                <input
                  id="page-count-input"
                  type="number"
                  min={1}
                  max={2000}
                  value={pagesInput}
                  onChange={(e) => handlePagesChange(e.target.value)}
                  onBlur={handlePagesBlur}
                  className="w-20 px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-low border border-light-outline font-mono text-mono-md text-light-on-surface text-right tabular-nums focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                />
                <span className="font-body text-label-sm text-light-on-surface-variant">
                  {pages === 1 ? 'page' : 'pages'}
                </span>
              </div>
            </div>
          </div>

          {/* Customer Details */}
          <div className="grid grid-cols-1 gap-gutter-sm pt-gutter-xs">
            <label className="flex flex-col gap-gutter-xs w-full">
              <span className="font-body text-label-lg text-light-on-surface">Customer Name</span>
              <input
                id="customer-name"
                type="text"
                value={customerName}
                onChange={(e) => {
                  setCustomerName(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder="Enter your full name"
                className="w-full px-gutter-md py-gutter-sm min-h-[44px] rounded-sm bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-on-surface-variant border border-light-outline font-body text-body-lg focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs w-full">
              <span className="font-body text-label-lg text-light-on-surface">Phone Number</span>
              <div className="relative flex items-center">
                <span
                  className="material-symbols-outlined absolute left-gutter-md text-light-on-surface-variant text-title-lg pointer-events-none"
                  aria-hidden="true"
                >
                  call
                </span>
                <input
                  id="customer-phone"
                  type="tel"
                  inputMode="numeric"
                  value={customerPhone}
                  onChange={(e) => {
                    setCustomerPhone(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder="Enter 10-digit mobile number"
                  className="w-full pl-11 pr-gutter-md py-gutter-sm min-h-[44px] rounded-sm bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-on-surface-variant border border-light-outline font-mono text-mono-md focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                />
              </div>
            </label>
          </div>
        </section>

        {/* Section 2: Print Preferences */}
        <section aria-labelledby="print-prefs-heading" className="flex flex-col gap-gutter-md">
          <h2 id="print-prefs-heading" className="font-headline text-headline-md text-light-on-surface">
            2. Print Preferences
          </h2>

          {/* Print Color */}
          <div className="flex flex-col gap-gutter-xs">
            <span className="font-body text-label-lg text-light-on-surface">Print Color</span>
            <div className="grid grid-cols-2 gap-gutter-sm" role="radiogroup" aria-label="Print Color">
              <button
                type="button"
                role="radio"
                aria-checked={color === 'bw'}
                onClick={() => setColor('bw')}
                className={`px-gutter-md py-gutter-sm rounded-sm bg-light-surface-container-lowest text-left flex flex-col gap-gutter-xs transition-colors duration-100 ${
                  color === 'bw'
                    ? 'border-2 border-light-primary'
                    : 'border border-light-outline-variant hover:border-light-outline'
                }`}
              >
                <span className="font-body text-title-md text-light-on-surface">Black &amp; White</span>
                <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                  {bwSingleLabel}/pg · {bwDoubleLabel}/pg back
                </span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={color === 'color'}
                onClick={() => setColor('color')}
                className={`px-gutter-md py-gutter-sm rounded-sm bg-light-surface-container-lowest text-left flex flex-col gap-gutter-xs transition-colors duration-100 ${
                  color === 'color'
                    ? 'border-2 border-light-primary'
                    : 'border border-light-outline-variant hover:border-light-outline'
                }`}
              >
                <span className="font-body text-title-md text-light-on-surface">Full Color</span>
                <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                  {colorSingleLabel}/pg · {colorDoubleLabel}/pg back
                </span>
              </button>
            </div>
          </div>

          {/* Print Sides */}
          <div className="flex flex-col gap-gutter-xs">
            <span className="font-body text-label-lg text-light-on-surface">Print Sides</span>
            <div className="grid grid-cols-2 gap-gutter-sm" role="radiogroup" aria-label="Print Sides">
              <button
                type="button"
                role="radio"
                aria-checked={sides === 'single'}
                onClick={() => setSides('single')}
                className={`px-gutter-md py-gutter-sm rounded-sm bg-light-surface-container-lowest text-left flex flex-col gap-gutter-xs transition-colors duration-100 ${
                  sides === 'single'
                    ? 'border-2 border-light-primary'
                    : 'border border-light-outline-variant hover:border-light-outline'
                }`}
              >
                <span className="font-body text-title-md text-light-on-surface">Single-Sided</span>
                <span className="font-body text-label-sm text-light-on-surface-variant">
                  One side per sheet
                </span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={sides === 'double'}
                onClick={() => setSides('double')}
                className={`px-gutter-md py-gutter-sm rounded-sm bg-light-surface-container-lowest text-left flex flex-col gap-gutter-xs transition-colors duration-100 ${
                  sides === 'double'
                    ? 'border-2 border-light-primary'
                    : 'border border-light-outline-variant hover:border-light-outline'
                }`}
              >
                <span className="font-body text-title-md text-light-on-surface">Double-Sided</span>
                <span className="font-body text-label-sm text-light-on-surface-variant">
                  Back-to-back
                </span>
              </button>
            </div>
          </div>

        </section>

        {/* Section 3: Binding & Finishing (Optional) */}
        <section aria-labelledby="binding-heading" className="flex flex-col gap-gutter-sm">
          <div className="flex flex-col gap-0.5">
            <h2 id="binding-heading" className="font-headline text-headline-md text-light-on-surface">
              3. Binding &amp; Finishing{' '}
              <span className="font-body text-label-sm text-light-on-surface-variant font-normal">
                (Optional)
              </span>
            </h2>
            <p className="font-body text-body-md text-light-on-surface-variant">
              Leave as No Binding for loose sheets (₹0), or add binding if needed.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-gutter-sm" role="radiogroup" aria-label="Binding Options">
            {BINDING_ORDER.map((type) => {
              const meta = BINDING_META[type];
              const price = rateCard.binding[type];
              const selected = binding === type;
              return (
                <div
                  key={type}
                  role="radio"
                  aria-checked={selected}
                  tabIndex={0}
                  onClick={() => setBinding(type)}
                  onKeyDown={(e) => handleKeySelect(e, () => setBinding(type))}
                  className={`bg-light-surface-container-lowest rounded p-gutter-md flex items-center justify-between gap-gutter-sm cursor-pointer transition-colors duration-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-primary ${
                    selected
                      ? 'border-2 border-light-primary'
                      : 'border border-light-outline-variant hover:border-light-outline'
                  }`}
                >
                  <div className="flex flex-col gap-gutter-xs min-w-0">
                    <div className="flex items-center gap-gutter-sm flex-wrap">
                      <h3 className="font-body text-title-md text-light-on-surface">{meta.name}</h3>
                      {meta.popular && (
                        <span className="px-gutter-sm py-gutter-xs rounded-full bg-warning-container text-on-warning-container font-body text-label-sm">
                          POPULAR
                        </span>
                      )}
                    </div>
                    <p className="font-body text-body-md text-light-on-surface-variant">
                      {meta.description}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 font-mono text-mono-md tabular-nums ${
                      selected && price > 0
                        ? 'text-light-primary'
                        : price === 0
                          ? 'text-light-on-surface-variant'
                          : 'text-light-on-surface'
                    }`}
                  >
                    {price === 0 ? '₹0' : `+${formatINR(price)}/copy`}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        {/* Section 4: Copies & Special Instructions */}
        <section aria-labelledby="copies-heading" className="flex flex-col gap-gutter-md">
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-md flex items-center justify-between gap-gutter-md">
            <div>
              <h2 id="copies-heading" className="font-body text-title-md text-light-on-surface">
                Number of Copies
              </h2>
              <p className="font-body text-label-sm text-light-on-surface-variant">
                {binding === 'none' ? 'Applies to print copies' : 'Applies to print & binding'}
              </p>
            </div>
            <div className="flex items-center gap-gutter-sm">
              <button
                type="button"
                aria-label="Decrease copies"
                onClick={() => setCopies((c) => Math.max(1, c - 1))}
                disabled={copies <= 1}
                className="inline-flex items-center justify-center w-10 h-10 rounded-sm bg-light-surface-container-low text-light-on-surface border border-light-outline-variant hover:bg-light-surface-container disabled:opacity-40 disabled:cursor-not-allowed transition-colors duration-100"
              >
                <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                  remove
                </span>
              </button>
              <span className="w-8 text-center font-mono text-mono-lg text-light-on-surface tabular-nums">
                {copies}
              </span>
              <button
                type="button"
                aria-label="Increase copies"
                onClick={() => setCopies((c) => Math.min(200, c + 1))}
                className="inline-flex items-center justify-center w-10 h-10 rounded-sm bg-light-surface-container-low text-light-on-surface border border-light-outline-variant hover:bg-light-surface-container transition-colors duration-100"
              >
                <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                  add
                </span>
              </button>
            </div>
          </div>

          {/* Print Before / Priority Time */}
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-md flex flex-col gap-gutter-sm">
            <div className="flex items-start justify-between gap-gutter-sm">
              <div>
                <h3 className="font-body text-title-md text-light-on-surface">
                  Print Before Time (Optional)
                </h3>
                <p className="font-body text-label-sm text-light-on-surface-variant">
                  Select the date and time you need your print ready before.
                </p>
              </div>
              {customDeadline && (
                <button
                  type="button"
                  onClick={() => setCustomDeadline('')}
                  className="shrink-0 font-body text-label-sm text-light-on-surface-variant hover:text-light-primary whitespace-nowrap"
                >
                  Clear
                </button>
              )}
            </div>
            <input
              type="datetime-local"
              aria-label="Choose print-before date and time"
              value={customDeadline}
              onChange={(e) => {
                setCustomDeadline(e.target.value);
                if (formError) setFormError(null);
              }}
              className="w-full px-gutter-md py-gutter-sm min-h-[44px] rounded-sm bg-light-surface-container-lowest text-light-on-surface border border-light-outline font-mono text-mono-md focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
            />
            {customDeadline && (() => {
              const previewDate = new Date(customDeadline);
              if (Number.isNaN(previewDate.getTime())) return null;
              const now = new Date();
              const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
              const dayLabel =
                previewDate.toDateString() === now.toDateString()
                  ? 'Today'
                  : previewDate.toDateString() === tomorrow.toDateString()
                    ? 'Tomorrow'
                    : previewDate.toLocaleDateString('en-IN', {
                        weekday: 'short',
                        day: 'numeric',
                        month: 'short',
                      });
              const timeLabel = previewDate.toLocaleTimeString('en-IN', {
                hour: 'numeric',
                minute: '2-digit',
                hour12: true,
              });
              return (
                <p className="font-mono text-mono-sm text-light-primary">
                  Owner will see priority: print before {dayLabel}, {timeLabel}
                </p>
              );
            })()}
          </div>

          <label className="flex flex-col gap-gutter-xs">
            <span className="font-body text-label-lg text-light-on-surface">
              Special Instructions (Optional)
            </span>
            <textarea
              id="special-instructions"
              rows={2}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="e.g., Print page 1 in color, rest B&W. Use black tape for spine."
              className="w-full px-gutter-md py-gutter-sm rounded-sm bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-on-surface-variant border border-light-outline font-body text-body-md focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
            />
          </label>
        </section>

        {/* Inline Form Validation Error */}
        {formError && (
          <div
            role="alert"
            className="bg-light-error-container border border-light-error rounded-sm px-gutter-md py-gutter-sm font-body text-body-md text-light-on-error-container"
          >
            {formError}
          </div>
        )}

        {/* Footer note */}
        <p className="pt-gutter-md border-t border-light-outline-variant/60 font-body text-label-sm text-light-on-surface-variant text-center">
          No login required to order · Pay at counter on pickup
        </p>
      </main>

      {/* Sticky Bottom Live Price Calculator Bar */}
      <footer className="fixed bottom-0 left-0 right-0 z-30 max-w-md mx-auto bg-light-surface-container-lowest border-t-2 border-light-outline-variant px-gutter-md py-gutter-md flex flex-col gap-gutter-sm">
        <div className="grid grid-cols-3 gap-gutter-xs text-left">
          <div>
            <span className="block font-body text-label-sm text-light-on-surface-variant">
              Printing
            </span>
            <span className="font-mono text-mono-md text-light-on-surface tabular-nums">
              {formatINR(cost.printCost, true)}
            </span>
          </div>
          <div>
            <span className="block font-body text-label-sm text-light-on-surface-variant">
              Binding
            </span>
            <span className="font-mono text-mono-md text-light-on-surface tabular-nums">
              {formatINR(cost.bindingCost, true)}
            </span>
          </div>
          <div className="text-right">
            <span className="block font-body text-label-sm text-light-on-surface-variant">
              Pay at Counter
            </span>
            <span className="font-mono text-mono-lg text-light-primary tabular-nums">
              {formatINR(cost.totalCost, true)}
            </span>
          </div>
        </div>

        {isUploading && (
          <div className="flex flex-col gap-1" role="status" aria-live="polite">
            <div className="flex items-center justify-between gap-gutter-xs font-body text-label-sm text-on-info-container">
              <span>
                {uploadProgress >= 100
                  ? `Saving ${docLabel}...`
                  : `Uploading ${docLabel}...`}
              </span>
              <span className="font-mono text-mono-sm tabular-nums">{uploadProgress}%</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-light-surface-container overflow-hidden">
              <div
                className="h-full bg-info transition-all duration-150"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => void handleSubmitOrder()}
          disabled={isInvalidQrLink || isSubmitting || isUploading}
          className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm min-h-[48px] rounded-sm bg-light-primary text-light-on-primary border border-light-primary font-body text-label-lg transition-colors duration-100 hover:bg-light-primary-container disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-primary"
        >
          <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
            {isUploading ? 'cloud_upload' : 'confirmation_number'}
          </span>
          <span>
            {isUploading
              ? uploadProgress >= 100
                ? `Saving ${docLabel}...`
                : `Uploading ${docLabel}... ${uploadProgress}%`
              : isSubmitting
                ? 'Placing Order...'
                : 'Generate Order Token'}
          </span>
        </button>
      </footer>
    </div>
  );
}
