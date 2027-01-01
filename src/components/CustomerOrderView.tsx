import React, { useEffect, useMemo, useRef, useState } from 'react';
import { checkUploadedFileExists, uploadDocumentFile } from '../lib/api';
import {
  resolveFilePageBreakdown,
  type FileColorMode,
  type FilePrintMode,
  type FileSidesMode,
} from '../lib/pageRanges';
import { detectDocumentPages, formatFileSize } from '../lib/pdfPages';
import {
  BINDING_META,
  formatINR,
  ORDER_STATUS_META,
  roundCurrency,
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

interface UploadItem {
  localId: string;
  fileName: string;
  fileSizeBytes: number;
  mimeType?: string;
  fileId?: string;
  pages: number;
  pagesInput: string;
  printMode: FilePrintMode;
  pageRange: string;
  colorMode: FileColorMode;
  colorPages: string;
  sidesMode: FileSidesMode;
  doubleSidedPages: string;
  sourceLabel: string;
  isDetecting: boolean;
  isUploading: boolean;
  uploadProgress: number;
  uploadError: string | null;
}

interface SavedCustomerDraft {
  items: Array<{
    localId: string;
    fileName: string;
    fileSizeBytes: number;
    mimeType?: string;
    fileId: string;
    pages: number;
    printMode?: FilePrintMode;
    pageRange?: string;
    colorMode?: FileColorMode;
    colorPages?: string;
    sidesMode?: FileSidesMode;
    doubleSidedPages?: string;
    sourceLabel: string;
  }>;
  customerName: string;
  customerPhone: string;
  color: PrintColor;
  sides: PrintSides;
  binding: BindingType;
  copies: number;
  instructions: string;
  customDeadline: string;
}

const MAX_FILES = 9;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024; // 50 MB total across all files
const BINDING_ORDER: BindingType[] = ['none', 'tape', 'spiral'];

function getDraftStorageKey(shopCode: string | null): string {
  return `quickcopy_customer_draft_v2_${shopCode || 'default'}`;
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

function letterForIndex(index: number): string {
  return String.fromCharCode(65 + index); // A..I
}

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

  const [uploadItems, setUploadItems] = useState<UploadItem[]>(() =>
    (initialDraft.items ?? []).slice(0, MAX_FILES).map((item) => ({
      localId: item.localId,
      fileName: item.fileName,
      fileSizeBytes: item.fileSizeBytes,
      mimeType: item.mimeType,
      fileId: item.fileId,
      pages: Math.max(1, item.pages || 1),
      pagesInput: String(Math.max(1, item.pages || 1)),
      printMode: item.printMode === 'custom' ? 'custom' : 'all',
      pageRange: item.pageRange ?? '',
      colorMode:
        item.colorMode === 'color' || item.colorMode === 'mixed'
          ? item.colorMode
          : 'bw',
      colorPages: item.colorPages ?? '',
      sidesMode:
        item.sidesMode === 'single' || item.sidesMode === 'mixed'
          ? item.sidesMode
          : 'double',
      doubleSidedPages: item.doubleSidedPages ?? '',
      sourceLabel: item.sourceLabel || 'Uploaded',
      isDetecting: false,
      isUploading: false,
      uploadProgress: 100,
      uploadError: null,
    }))
  );
  const [isDragging, setIsDragging] = useState(false);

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
  const [showInvoicePreview, setShowInvoicePreview] = useState(false);

  const activeOrder = placedOrders[0] ?? null;

  // On refresh, verify each restored draft file still exists on the server
  useEffect(() => {
    const initialItems = initialDraft.items ?? [];
    if (activeOrder || initialItems.length === 0) return;
    let cancelled = false;
    void Promise.all(
      initialItems.map(async (item) => ({
        localId: item.localId,
        exists: await checkUploadedFileExists(item.fileId),
      }))
    ).then((results) => {
      if (cancelled) return;
      const missingIds = new Set(results.filter((r) => !r.exists).map((r) => r.localId));
      if (missingIds.size === 0) return;
      setUploadItems((prev) => prev.filter((item) => !missingIds.has(item.localId)));
      setFormError('One or more previously uploaded files expired on the server. Please upload them again.');
    });
    return () => {
      cancelled = true;
    };
  }, [activeOrder, initialDraft.items]);

  // Persist completed uploads & form fields across page refreshes
  useEffect(() => {
    if (activeOrder) return;
    saveDraft(scannedShopCode, {
      items: uploadItems
        .filter((i) => Boolean(i.fileId) && !i.isUploading && !i.uploadError)
        .map((i) => ({
          localId: i.localId,
          fileName: i.fileName,
          fileSizeBytes: i.fileSizeBytes,
          mimeType: i.mimeType,
          fileId: i.fileId!,
          pages: i.pages,
          printMode: i.printMode,
          pageRange: i.pageRange,
          colorMode: i.colorMode,
          colorPages: i.colorPages,
          sidesMode: i.sidesMode,
          doubleSidedPages: i.doubleSidedPages,
          sourceLabel: i.sourceLabel,
        })),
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
    uploadItems,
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

  const totalSizeBytes = useMemo(
    () => uploadItems.reduce((sum, i) => sum + i.fileSizeBytes, 0),
    [uploadItems]
  );

  const itemBreakdowns = useMemo(
    () =>
      new Map(
        uploadItems.map((item) => [
          item.localId,
          resolveFilePageBreakdown({
            totalPages: item.pages,
            printMode: item.printMode,
            pageRange: item.pageRange,
            colorMode: item.colorMode,
            colorPagesSpec: item.colorPages,
            sidesMode: item.sidesMode,
            doubleSidedPagesSpec: item.doubleSidedPages,
          }),
        ])
      ),
    [uploadItems]
  );

  const pageTotals = useMemo(() => {
    if (uploadItems.length === 0) {
      return {
        totalSelected: 0,
        totalBw: 0,
        totalColor: 0,
        totalBwSingle: 0,
        totalBwDouble: 0,
        totalColorSingle: 0,
        totalColorDouble: 0,
        hasRangeError: false,
      };
    }
    let totalSelected = 0;
    let totalBw = 0;
    let totalColor = 0;
    let totalBwSingle = 0;
    let totalBwDouble = 0;
    let totalColorSingle = 0;
    let totalColorDouble = 0;
    let hasRangeError = false;
    for (const item of uploadItems) {
      const bd = itemBreakdowns.get(item.localId);
      if (!bd || bd.error) {
        hasRangeError = true;
        continue;
      }
      totalSelected += bd.selectedCount;
      totalBw += bd.bwCount;
      totalColor += bd.colorCount;
      totalBwSingle += bd.bwSingleCount;
      totalBwDouble += bd.bwDoubleCount;
      totalColorSingle += bd.colorSingleCount;
      totalColorDouble += bd.colorDoubleCount;
    }
    return {
      totalSelected,
      totalBw,
      totalColor,
      totalBwSingle,
      totalBwDouble,
      totalColorSingle,
      totalColorDouble,
      hasRangeError,
    };
  }, [uploadItems, itemBreakdowns]);

  const totalPages = pageTotals.totalSelected || 1;

  const isAnyUploading = useMemo(
    () => uploadItems.some((i) => i.isUploading),
    [uploadItems]
  );

  const overallUploadProgress = useMemo(() => {
    const active = uploadItems.filter((i) => i.isUploading);
    if (active.length === 0) return 100;
    return Math.round(
      active.reduce((sum, i) => sum + i.uploadProgress, 0) / active.length
    );
  }, [uploadItems]);

  const cost = useMemo(() => {
    const multiplier = rateCard.paperMultipliers.A4 ?? 1;
    const safeCopies = Math.max(1, Math.floor(copies || 1));

    const bwSingleCost = roundCurrency(
      pageTotals.totalBwSingle * rateCard.bwSingle * multiplier * safeCopies
    );
    const bwDoubleCost = roundCurrency(
      pageTotals.totalBwDouble * rateCard.bwDouble * multiplier * safeCopies
    );
    const colorSingleCost = roundCurrency(
      pageTotals.totalColorSingle * rateCard.colorSingle * multiplier * safeCopies
    );
    const colorDoubleCost = roundCurrency(
      pageTotals.totalColorDouble * rateCard.colorDouble * multiplier * safeCopies
    );

    const printCost =
      uploadItems.length === 0
        ? roundCurrency(
            (color === 'bw'
              ? sides === 'single'
                ? rateCard.bwSingle
                : rateCard.bwDouble
              : sides === 'single'
                ? rateCard.colorSingle
                : rateCard.colorDouble) *
              multiplier *
              safeCopies
          )
        : roundCurrency(bwSingleCost + bwDoubleCost + colorSingleCost + colorDoubleCost);
    const bindingCost = roundCurrency((rateCard.binding[binding] ?? 0) * safeCopies);
    return {
      bwSingleCost,
      bwDoubleCost,
      colorSingleCost,
      colorDoubleCost,
      printCost,
      bindingCost,
      totalCost: roundCurrency(printCost + bindingCost),
    };
  }, [
    uploadItems.length,
    pageTotals.totalBwSingle,
    pageTotals.totalBwDouble,
    pageTotals.totalColorSingle,
    pageTotals.totalColorDouble,
    color,
    sides,
    binding,
    copies,
    rateCard,
  ]);

  const uploadSingleItem = async (localId: string, file: File) => {
    void detectDocumentPages(file)
      .then((result) => {
        setUploadItems((prev) =>
          prev.map((item) =>
            item.localId === localId
              ? {
                  ...item,
                  isDetecting: false,
                  sourceLabel: result.sourceLabel,
                  pages: result.pages !== null ? result.pages : item.pages,
                  pagesInput: result.pages !== null ? String(result.pages) : item.pagesInput,
                }
              : item
          )
        );
      })
      .catch(() => {
        setUploadItems((prev) =>
          prev.map((item) =>
            item.localId === localId ? { ...item, isDetecting: false } : item
          )
        );
      });

    try {
      const uploaded = await uploadDocumentFile(
        file,
        (percent) => {
          setUploadItems((prev) =>
            prev.map((item) =>
              item.localId === localId ? { ...item, uploadProgress: percent } : item
            )
          );
        },
        scannedShopCode
      );
      setUploadItems((prev) =>
        prev.map((item) =>
          item.localId === localId
            ? {
                ...item,
                fileId: uploaded.id,
                fileName: uploaded.originalName,
                mimeType: uploaded.mimeType,
                fileSizeBytes: uploaded.sizeBytes,
                isUploading: false,
                uploadProgress: 100,
                uploadError: null,
                ...(uploaded.pages !== undefined
                  ? {
                      pages: uploaded.pages,
                      pagesInput: String(uploaded.pages),
                      sourceLabel: uploaded.converted
                        ? 'Converted to PDF · Verified'
                        : 'Verified from PDF',
                    }
                  : {}),
              }
            : item
        )
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'File upload failed. Please try again.';
      setUploadItems((prev) =>
        prev.map((item) =>
          item.localId === localId
            ? {
                ...item,
                fileId: undefined,
                isUploading: false,
                uploadProgress: 0,
                uploadError: msg,
              }
            : item
        )
      );
    }
  };

  const handleSelectedFiles = (fileList: FileList | File[]) => {
    setFormError(null);
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const remainingSlots = MAX_FILES - uploadItems.length;
    if (remainingSlots <= 0) {
      setFormError(`You can upload a maximum of ${MAX_FILES} PDFs/documents per order.`);
      return;
    }

    const accepted: Array<{ localId: string; file: File }> = [];
    let runningBytes = totalSizeBytes;
    let skippedForCount = false;
    let skippedForSize = false;

    for (const file of incoming) {
      if (accepted.length >= remainingSlots) {
        skippedForCount = true;
        break;
      }
      if (runningBytes + file.size > MAX_TOTAL_BYTES) {
        skippedForSize = true;
        continue;
      }
      runningBytes += file.size;
      accepted.push({
        localId: `up-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
      });
    }

    if (skippedForCount && skippedForSize) {
      setFormError(`Max ${MAX_FILES} files and 50 MB total allowed. Some files were skipped.`);
    } else if (skippedForCount) {
      setFormError(`Maximum ${MAX_FILES} files allowed per order. Extra files were skipped.`);
    } else if (skippedForSize) {
      setFormError('Total upload size cannot exceed 50 MB across all files.');
    }

    if (accepted.length === 0) return;

    const newEntries: UploadItem[] = accepted.map(({ localId, file }) => ({
      localId,
      fileName: file.name,
      fileSizeBytes: file.size,
      mimeType: file.type || undefined,
      pages: 1,
      pagesInput: '1',
      printMode: 'all',
      pageRange: '',
      colorMode: color,
      colorPages: '',
      sidesMode: sides,
      doubleSidedPages: '',
      sourceLabel: 'Detecting pages...',
      isDetecting: true,
      isUploading: true,
      uploadProgress: 0,
      uploadError: null,
    }));

    setUploadItems((prev) => [...prev, ...newEntries]);
    accepted.forEach(({ localId, file }) => {
      void uploadSingleItem(localId, file);
    });
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      handleSelectedFiles(e.target.files);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleSelectedFiles(e.dataTransfer.files);
    }
  };

  const handleRemoveItem = (localId: string) => {
    setUploadItems((prev) => prev.filter((i) => i.localId !== localId));
    setFormError(null);
  };

  const updateUploadItem = (localId: string, patch: Partial<UploadItem>) => {
    setUploadItems((prev) =>
      prev.map((item) => (item.localId === localId ? { ...item, ...patch } : item))
    );
    if (formError) setFormError(null);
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
    if (isAnyUploading) {
      setFormError(`Please wait — your files are still uploading (${overallUploadProgress}%).`);
      return;
    }
    const failedItems = uploadItems.filter((i) => i.uploadError || !i.fileId);
    if (failedItems.length > 0) {
      setFormError('Please remove or re-upload failed files before generating a token.');
      return;
    }
    if (uploadItems.length === 0) {
      setFormError('Please upload at least one PDF or document before generating a token.');
      return;
    }
    for (const item of uploadItems) {
      const bd = itemBreakdowns.get(item.localId);
      if (bd?.error) {
        setFormError(`${item.fileName}: ${bd.error}`);
        return;
      }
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
      const first = uploadItems[0];
      await onPlaceOrder({
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        fileName:
          uploadItems.length === 1
            ? first.fileName
            : `${uploadItems.length} PDFs (${first.fileName} +${uploadItems.length - 1})`,
        fileSizeBytes: totalSizeBytes,
        fileSourceLabel:
          uploadItems.length === 1 ? first.sourceLabel : `${uploadItems.length} documents uploaded`,
        fileId: first.fileId,
        mimeType: first.mimeType,
        files: uploadItems.map((i, idx) => {
          const bd = itemBreakdowns.get(i.localId);
          return {
            id: i.localId,
            fileId: i.fileId,
            fileLabel: letterForIndex(idx),
            originalName: i.fileName,
            mimeType: i.mimeType,
            sizeBytes: i.fileSizeBytes,
            pages: i.pages,
            printMode: i.printMode,
            pageRange: bd?.normalizedPageRange || 'all',
            colorMode: i.colorMode,
            colorPages: bd?.normalizedColorPages || '',
            sidesMode: i.sidesMode,
            doubleSidedPages: bd?.normalizedDoubleSidedPages || '',
            bwPageCount: bd?.bwCount ?? i.pages,
            colorPageCount: bd?.colorCount ?? 0,
            bwSingleCount: bd?.bwSingleCount ?? 0,
            bwDoubleCount: bd?.bwDoubleCount ?? 0,
            colorSingleCount: bd?.colorSingleCount ?? 0,
            colorDoubleCount: bd?.colorDoubleCount ?? 0,
            sortOrder: idx,
          };
        }),
        pages: totalPages,
        color,
        sides,
        paperSize: 'A4',
        binding,
        copies,
        instructions: instructions.trim(),
        neededBy: neededByIso,
      });

      clearDraft(scannedShopCode);
      setUploadItems([]);
      setInstructions('');
      setCustomDeadline('');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not place your order.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleKeySelect = (e: React.KeyboardEvent, callback: () => void) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      callback();
    }
  };

  const bwSingleLabel = formatINR(rateCard.bwSingle);
  const bwDoubleLabel = formatINR(rateCard.bwDouble, rateCard.bwDouble % 1 !== 0);
  const colorSingleLabel = formatINR(rateCard.colorSingle);
  const colorDoubleLabel = formatINR(rateCard.colorDouble, rateCard.colorDouble % 1 !== 0);

  // Frozen Live Order Tracking & Counter Invoice Screen (stays locked across refresh until Paid at Counter)
  if (activeOrder) {
    const isPaid = activeOrder.status === 'completed';
    const orderIdx = ['pending', 'printing', 'ready', 'completed'].indexOf(
      activeOrder.status
    );
    const bindingMeta = BINDING_META[activeOrder.binding];
    const orderFiles =
      activeOrder.files && activeOrder.files.length > 0
        ? activeOrder.files
        : [
            {
              id: activeOrder.id,
              fileLabel: `${activeOrder.token}A`,
              originalName: activeOrder.fileName,
              sizeBytes: activeOrder.fileSizeBytes,
              pages: activeOrder.pages,
              sortOrder: 0,
            },
          ];

    const invoiceId =
      activeOrder.invoiceId ||
      `INV-${activeOrder.token.replace(/[^A-Z0-9-]/gi, '').toUpperCase()}`;
    const orderCopies = Math.max(1, activeOrder.copies || 1);
    const paperMultiplier = rateCard.paperMultipliers[activeOrder.paperSize] ?? 1;

    // Derive exact B&W/Color × Single/Double counts across all files (with safe fallback for legacy orders)
    let invBwSingle = 0;
    let invBwDouble = 0;
    let invColorSingle = 0;
    let invColorDouble = 0;
    let hasPerFileSides = false;

    for (const f of orderFiles) {
      const fBwS = (f as { bwSingleCount?: number }).bwSingleCount ?? 0;
      const fBwD = (f as { bwDoubleCount?: number }).bwDoubleCount ?? 0;
      const fColS = (f as { colorSingleCount?: number }).colorSingleCount ?? 0;
      const fColD = (f as { colorDoubleCount?: number }).colorDoubleCount ?? 0;
      if (fBwS + fBwD + fColS + fColD > 0) {
        hasPerFileSides = true;
        invBwSingle += fBwS;
        invBwDouble += fBwD;
        invColorSingle += fColS;
        invColorDouble += fColD;
      } else {
        const fBw = (f as { bwPageCount?: number }).bwPageCount ?? 0;
        const fCol = (f as { colorPageCount?: number }).colorPageCount ?? 0;
        const isDouble = activeOrder.sides === 'double';
        if (fBw + fCol > 0) {
          if (isDouble) {
            invBwDouble += fBw;
            invColorDouble += fCol;
          } else {
            invBwSingle += fBw;
            invColorSingle += fCol;
          }
        }
      }
    }

    if (
      !hasPerFileSides &&
      invBwSingle + invBwDouble + invColorSingle + invColorDouble === 0
    ) {
      if (activeOrder.color === 'color') {
        if (activeOrder.sides === 'double') invColorDouble = activeOrder.pages;
        else invColorSingle = activeOrder.pages;
      } else {
        if (activeOrder.sides === 'double') invBwDouble = activeOrder.pages;
        else invBwSingle = activeOrder.pages;
      }
    }

    const invTotalBw = invBwSingle + invBwDouble;
    const invTotalColor = invColorSingle + invColorDouble;
    const invRows = [
      {
        label: 'B&W Single-Sided',
        pages: invBwSingle,
        rate: rateCard.bwSingle * paperMultiplier,
        amount: roundCurrency(invBwSingle * rateCard.bwSingle * paperMultiplier * orderCopies),
      },
      {
        label: 'B&W Double-Sided',
        pages: invBwDouble,
        rate: rateCard.bwDouble * paperMultiplier,
        amount: roundCurrency(invBwDouble * rateCard.bwDouble * paperMultiplier * orderCopies),
      },
      {
        label: 'Color Single-Sided',
        pages: invColorSingle,
        rate: rateCard.colorSingle * paperMultiplier,
        amount: roundCurrency(invColorSingle * rateCard.colorSingle * paperMultiplier * orderCopies),
      },
      {
        label: 'Color Double-Sided',
        pages: invColorDouble,
        rate: rateCard.colorDouble * paperMultiplier,
        amount: roundCurrency(invColorDouble * rateCard.colorDouble * paperMultiplier * orderCopies),
      },
    ].filter((row) => row.pages > 0);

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

            {/* Uploaded Files with Alphabet Token IDs */}
            <div className="pt-gutter-sm border-t border-light-outline-variant flex flex-col gap-gutter-xs">
              <span className="font-body text-label-sm text-light-on-surface-variant">
                Documents ({orderFiles.length})
              </span>
              <ul className="flex flex-col gap-1.5">
                {orderFiles.map((f) => (
                  <li
                    key={f.id}
                    className="flex items-center justify-between gap-gutter-xs rounded-sm bg-light-surface-container-low px-gutter-sm py-1.5"
                  >
                    <div className="flex items-center gap-gutter-xs min-w-0">
                      <span className="shrink-0 font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded-sm bg-light-surface-container-high text-light-primary tabular-nums">
                        {f.fileLabel}
                      </span>
                      <span className="font-body text-body-md text-light-on-surface truncate">
                        {f.originalName}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-light-on-surface-variant tabular-nums">
                      {f.pages}p
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Official Counter Bill / Invoice Card */}
            <section
              aria-label="Counter Invoice"
              className="rounded border border-light-outline bg-light-surface-container-low p-gutter-md flex flex-col gap-gutter-sm"
            >
              <div className="flex items-start justify-between gap-gutter-sm border-b border-light-outline-variant pb-gutter-xs">
                <div>
                  <span className="inline-flex items-center gap-1 font-body text-[11px] font-semibold uppercase tracking-wide text-light-primary">
                    <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                      receipt_long
                    </span>
                    Counter Invoice
                  </span>
                  <h2 className="font-headline text-title-md text-light-on-surface mt-0.5">
                    {shop.shopName}
                  </h2>
                </div>
                <div className="text-right">
                  <span className="block font-body text-[10px] uppercase tracking-wide text-light-on-surface-variant">
                    Invoice ID
                  </span>
                  <span className="font-mono text-[12px] font-bold text-light-on-surface tabular-nums">
                    {invoiceId}
                  </span>
                </div>
              </div>

              <dl className="flex flex-col gap-1 font-body text-[13px]">
                <div className="flex items-center justify-between gap-gutter-sm">
                  <dt className="text-light-on-surface-variant">Customer Name</dt>
                  <dd className="text-light-on-surface font-semibold text-right">
                    {activeOrder.customerName}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-gutter-sm">
                  <dt className="text-light-on-surface-variant">Phone Number</dt>
                  <dd className="font-mono text-[12px] text-light-on-surface tabular-nums">
                    {activeOrder.customerPhone}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-gutter-sm">
                  <dt className="text-light-on-surface-variant">Date &amp; Time</dt>
                  <dd className="font-mono text-[11px] text-light-on-surface-variant text-right">
                    {new Date(activeOrder.createdAt).toLocaleString('en-IN', {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                      hour12: true,
                    })}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-gutter-sm">
                  <dt className="text-light-on-surface-variant">Page Counts</dt>
                  <dd className="font-mono text-[12px] text-light-on-surface tabular-nums text-right">
                    B&amp;W: {invTotalBw}p · Color: {invTotalColor}p · {orderCopies}x
                  </dd>
                </div>
                {activeOrder.neededBy && (
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <dt className="text-light-on-surface-variant">Print Before</dt>
                    <dd className="font-mono text-[11px] text-light-primary text-right">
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
              </dl>

              {/* Itemized Billing Table */}
              <div className="pt-gutter-xs border-t border-dashed border-light-outline-variant flex flex-col gap-1 font-body text-[12px]">
                {invRows.map((row) => (
                  <div key={row.label} className="flex items-center justify-between gap-gutter-xs">
                    <span className="text-light-on-surface-variant">
                      {row.label} ({row.pages}p × {formatINR(row.rate, row.rate % 1 !== 0)}
                      {orderCopies > 1 ? ` × ${orderCopies}` : ''})
                    </span>
                    <span className="font-mono text-light-on-surface tabular-nums">
                      {formatINR(row.amount, true)}
                    </span>
                  </div>
                ))}
                {activeOrder.bindingCost > 0 && (
                  <div className="flex items-center justify-between gap-gutter-xs">
                    <span className="text-light-on-surface-variant">
                      {bindingMeta.name} ({orderCopies}x)
                    </span>
                    <span className="font-mono text-light-on-surface tabular-nums">
                      {formatINR(activeOrder.bindingCost, true)}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-gutter-xs pt-1.5 mt-1 border-t border-light-outline-variant">
                  <span className="font-headline text-title-md text-light-on-surface">
                    {isPaid ? 'Total Paid to Owner' : 'Pay at Counter (Owner)'}
                  </span>
                  <span
                    className={`font-mono text-mono-lg font-bold tabular-nums ${
                      isPaid ? 'text-success' : 'text-light-primary'
                    }`}
                  >
                    {formatINR(activeOrder.totalCost, true)}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => window.print()}
                className="print:hidden w-full inline-flex items-center justify-center gap-1.5 min-h-[40px] px-gutter-md py-1.5 rounded-sm bg-light-surface-container-lowest border border-light-outline text-light-on-surface font-body text-label-sm font-semibold hover:bg-light-surface-container transition-colors duration-100"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  print
                </span>
                <span>Print / Save Invoice</span>
              </button>
            </section>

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
        <span className="shrink-0 px-gutter-sm py-gutter-xs rounded-full bg-light-surface-container border border-light-outline-variant font-mono text-mono-sm text-light-on-surface tabular-nums whitespace-nowrap">
          Queue: {activeQueueCount}
        </span>
      </header>

      {/* Main Form Content */}
      <main className="flex-1 px-gutter-md py-gutter-md pb-48 flex flex-col gap-gutter-lg">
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

        {/* Section 1: Multi-PDF Upload (up to 9 files, max 50 MB total) */}
        <section aria-labelledby="upload-heading" className="flex flex-col gap-gutter-sm">
          <div className="flex items-baseline justify-between gap-gutter-sm">
            <h2 id="upload-heading" className="font-headline text-headline-md text-light-on-surface">
              1. Upload Documents
            </h2>
            <span className="font-mono text-mono-sm text-light-on-surface-variant whitespace-nowrap tabular-nums">
              {uploadItems.length}/{MAX_FILES} · Max 50 MB
            </span>
          </div>

          {/* Dropzone + Multi-File List */}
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
            {/* Header / Add Files Button */}
            <div className="flex items-center justify-between gap-gutter-sm">
              <div className="flex items-center gap-gutter-sm min-w-0">
                <div className="w-10 h-10 rounded-sm bg-light-surface-container text-light-on-surface-variant flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                    upload_file
                  </span>
                </div>
                <div className="min-w-0">
                  <p className="font-body text-title-md text-light-on-surface">
                    {uploadItems.length === 0
                      ? 'Select up to 9 files to print'
                      : `${uploadItems.length} file${uploadItems.length === 1 ? '' : 's'} added`}
                  </p>
                  <p className="font-body text-label-sm text-light-on-surface-variant">
                    PDF, DOCX, JPG, PNG, WEBP (auto-converted to PDF) · {formatFileSize(totalSizeBytes)} / 50 MB
                  </p>
                </div>
              </div>
              {uploadItems.length < MAX_FILES && (
                <label className="shrink-0 cursor-pointer px-gutter-sm py-gutter-xs rounded-sm bg-light-primary text-light-on-primary border border-light-primary font-body text-label-sm hover:bg-light-primary-container transition-colors duration-100 whitespace-nowrap">
                  <span>{uploadItems.length === 0 ? 'Choose Files' : '+ Add More'}</span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept=".pdf,.docx,.jpg,.jpeg,.png,.webp"
                    onChange={handleFileInputChange}
                    className="sr-only"
                  />
                </label>
              )}
            </div>

            {/* Uploaded / Uploading Items List */}
            {uploadItems.length > 0 && (
              <ul className="flex flex-col gap-gutter-sm pt-gutter-xs border-t border-light-outline-variant">
                {uploadItems.map((item, idx) => (
                  <li
                    key={item.localId}
                    className="rounded-sm border border-light-outline-variant bg-light-surface-container-low p-gutter-sm flex flex-col gap-gutter-xs"
                  >
                    <div className="flex items-start justify-between gap-gutter-xs">
                      <div className="flex items-start gap-gutter-xs min-w-0">
                        <span className="shrink-0 mt-0.5 font-mono text-[11px] font-bold px-1.5 py-0.5 rounded-sm bg-light-primary text-light-on-primary">
                          {letterForIndex(idx)}
                        </span>
                        <div className="min-w-0">
                          <p className="font-body text-label-lg text-light-on-surface truncate" title={item.fileName}>
                            {item.fileName}
                          </p>
                          <p className="font-body text-[11px] text-light-on-surface-variant">
                            {formatFileSize(item.fileSizeBytes)} · {item.isDetecting ? 'Detecting pages...' : item.sourceLabel}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(item.localId)}
                        aria-label={`Remove ${item.fileName}`}
                        className="shrink-0 w-7 h-7 rounded-sm bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface-variant hover:text-light-error hover:border-light-error inline-flex items-center justify-center"
                      >
                        <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                          close
                        </span>
                      </button>
                    </div>

                    {/* Per-file live upload progress bar */}
                    {item.isUploading && (
                      <div role="status" aria-live="polite" className="flex flex-col gap-1">
                        <div className="flex items-center justify-between text-[11px] text-on-info-container">
                          <span className="inline-flex items-center gap-1">
                            <span className="w-3 h-3 rounded-full border-2 border-info border-t-transparent animate-spin" aria-hidden="true" />
                            {item.uploadProgress >= 100 ? 'Saving to server...' : 'Uploading...'}
                          </span>
                          <span className="font-mono font-semibold tabular-nums">
                            {item.uploadProgress}%
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-white overflow-hidden">
                          <div
                            className="h-full bg-info transition-all duration-150"
                            style={{ width: `${item.uploadProgress}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {/* Per-file uploaded success badge + Page Range & Color Split */}
                    {!item.isUploading && item.fileId && !item.uploadError && (() => {
                      const bd = itemBreakdowns.get(item.localId);
                      return (
                        <div className="flex flex-col gap-gutter-xs pt-0.5">
                          <div className="flex items-center justify-between gap-gutter-xs">
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-success">
                              <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                                check_circle
                              </span>
                              {item.sourceLabel.startsWith('Converted')
                                ? 'Converted to PDF (100%)'
                                : 'Uploaded (100%)'}
                            </span>
                            <span className="font-mono text-mono-sm font-semibold text-light-on-surface tabular-nums">
                              {item.pages} {item.pages === 1 ? 'page' : 'pages'} in PDF
                            </span>
                          </div>

                          {/* Pages to Print: All vs Selected */}
                          <div className="flex flex-col gap-1 pt-1 border-t border-light-outline-variant/60">
                            <div className="flex items-center justify-between gap-gutter-xs">
                              <span className="font-body text-[11px] text-light-on-surface-variant">
                                Pages to Print
                              </span>
                              <div className="inline-flex rounded-sm border border-light-outline-variant bg-white overflow-hidden">
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateUploadItem(item.localId, {
                                      printMode: 'all',
                                      pageRange: '',
                                    })
                                  }
                                  className={`px-2 py-0.5 font-body text-[11px] font-semibold transition-colors ${
                                    item.printMode === 'all'
                                      ? 'bg-light-primary text-light-on-primary'
                                      : 'text-light-on-surface-variant hover:text-light-on-surface'
                                  }`}
                                >
                                  All
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateUploadItem(item.localId, {
                                      printMode: 'custom',
                                    })
                                  }
                                  className={`px-2 py-0.5 font-body text-[11px] font-semibold transition-colors ${
                                    item.printMode === 'custom'
                                      ? 'bg-light-primary text-light-on-primary'
                                      : 'text-light-on-surface-variant hover:text-light-on-surface'
                                  }`}
                                >
                                  Selected
                                </button>
                              </div>
                            </div>

                            {item.printMode === 'custom' && (
                              <input
                                type="text"
                                value={item.pageRange}
                                onChange={(e) =>
                                  updateUploadItem(item.localId, { pageRange: e.target.value })
                                }
                                placeholder={`e.g., 1-${Math.min(3, item.pages)}, ${item.pages}`}
                                className="w-full px-2 py-1 rounded-sm bg-white border border-light-outline font-mono text-[12px] text-light-on-surface focus:outline-none focus:border-light-primary"
                              />
                            )}
                          </div>

                          {/* Color vs B&W split per PDF */}
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center justify-between gap-gutter-xs">
                              <span className="font-body text-[11px] text-light-on-surface-variant">
                                Color Option
                              </span>
                              <div className="inline-flex rounded-sm border border-light-outline-variant bg-white overflow-hidden">
                                {(
                                  [
                                    { id: 'bw', label: 'B&W' },
                                    { id: 'color', label: 'Color' },
                                    { id: 'mixed', label: 'Split' },
                                  ] as const
                                ).map((opt) => (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() =>
                                      updateUploadItem(item.localId, {
                                        colorMode: opt.id,
                                        ...(opt.id !== 'mixed' ? { colorPages: '' } : {}),
                                      })
                                    }
                                    className={`px-2 py-0.5 font-body text-[11px] font-semibold transition-colors ${
                                      item.colorMode === opt.id
                                        ? 'bg-light-primary text-light-on-primary'
                                        : 'text-light-on-surface-variant hover:text-light-on-surface'
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            {item.colorMode === 'mixed' && (
                              <input
                                type="text"
                                value={item.colorPages}
                                onChange={(e) =>
                                  updateUploadItem(item.localId, { colorPages: e.target.value })
                                }
                                placeholder="Color pages (e.g., 1, 5-6) — rest B&W"
                                className="w-full px-2 py-1 rounded-sm bg-white border border-light-outline font-mono text-[12px] text-light-on-surface focus:outline-none focus:border-light-primary"
                              />
                            )}
                          </div>

                          {/* Single-Sided vs Double-Sided split per PDF */}
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center justify-between gap-gutter-xs">
                              <span className="font-body text-[11px] text-light-on-surface-variant">
                                Sides Option
                              </span>
                              <div className="inline-flex rounded-sm border border-light-outline-variant bg-white overflow-hidden">
                                {(
                                  [
                                    { id: 'single', label: 'Single' },
                                    { id: 'double', label: 'Double' },
                                    { id: 'mixed', label: 'Split' },
                                  ] as const
                                ).map((opt) => (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() =>
                                      updateUploadItem(item.localId, {
                                        sidesMode: opt.id,
                                        ...(opt.id !== 'mixed' ? { doubleSidedPages: '' } : {}),
                                      })
                                    }
                                    className={`px-2 py-0.5 font-body text-[11px] font-semibold transition-colors ${
                                      item.sidesMode === opt.id
                                        ? 'bg-light-primary text-light-on-primary'
                                        : 'text-light-on-surface-variant hover:text-light-on-surface'
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            {item.sidesMode === 'mixed' && (
                              <input
                                type="text"
                                value={item.doubleSidedPages}
                                onChange={(e) =>
                                  updateUploadItem(item.localId, {
                                    doubleSidedPages: e.target.value,
                                  })
                                }
                                placeholder="Double-sided pages (e.g., 1-4, 7) — rest single"
                                className="w-full px-2 py-1 rounded-sm bg-white border border-light-outline font-mono text-[12px] text-light-on-surface focus:outline-none focus:border-light-primary"
                              />
                            )}
                          </div>

                          {/* Live breakdown or validation error */}
                          {bd?.error ? (
                            <p role="alert" className="text-[11px] text-light-error font-semibold">
                              {bd.error}
                            </p>
                          ) : bd ? (
                            <p className="font-mono text-[11px] text-light-on-surface-variant">
                              Print: {bd.normalizedPageRange === 'all' ? `All (${bd.selectedCount}p)` : `${bd.normalizedPageRange} (${bd.selectedCount}p)`}
                              {' · '}
                              {bd.colorCount > 0 && bd.bwCount > 0
                                ? `Color: ${bd.normalizedColorPages} (${bd.colorCount}p) · B&W: ${bd.bwCount}p`
                                : bd.colorCount > 0
                                  ? `All Color (${bd.colorCount}p)`
                                  : `All B&W (${bd.bwCount}p)`}
                              {' · '}
                              {bd.doubleSidedCount > 0 && bd.singleSidedCount > 0
                                ? `Double: ${bd.normalizedDoubleSidedPages} (${bd.doubleSidedCount}p) · Single: ${bd.singleSidedCount}p`
                                : bd.doubleSidedCount > 0
                                  ? `Double (${bd.doubleSidedCount}p)`
                                  : `Single (${bd.singleSidedCount}p)`}
                            </p>
                          ) : null}
                        </div>
                      );
                    })()}

                    {/* Per-file error */}
                    {!item.isUploading && item.uploadError && (
                      <p role="alert" className="text-[11px] text-light-error font-semibold">
                        {item.uploadError}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {/* Summary row */}
            <div className="pt-gutter-xs border-t border-light-outline-variant flex items-center justify-between gap-gutter-sm font-body text-body-md">
              <span className="text-light-on-surface-variant">
                Total Pages ({uploadItems.length} {uploadItems.length === 1 ? 'file' : 'files'})
              </span>
              <span className="font-mono text-mono-md font-semibold text-light-on-surface tabular-nums">
                {uploadItems.length === 0 ? '—' : `${totalPages} ${totalPages === 1 ? 'page' : 'pages'}`}
              </span>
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
                  className="absolute left-gutter-md font-mono text-mono-md text-light-on-surface-variant pointer-events-none"
                  aria-hidden="true"
                >
                  +91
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
                  className="w-full pl-11 pr-gutter-md py-gutter-sm min-h-[44px] rounded-sm bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-on-surface-variant border border-light-outline font-body text-body-lg focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                />
              </div>
            </label>
          </div>
        </section>

        {/* Section 2: Print Specifications */}
        <section aria-labelledby="specs-heading" className="flex flex-col gap-gutter-md">
          <h2 id="specs-heading" className="font-headline text-headline-md text-light-on-surface">
            2. Print Specifications
          </h2>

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
                  {bwSingleLabel} S · {bwDoubleLabel} D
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
                <span className="font-body text-title-md text-light-on-surface">Color Print</span>
                <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                  {colorSingleLabel} S · {colorDoubleLabel} D
                </span>
              </button>
            </div>
          </div>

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
                  Front only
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

        {/* Section 5: Counter Bill / Invoice Preview */}
        <section aria-labelledby="invoice-heading" className="flex flex-col gap-gutter-sm">
          <div className="flex items-center justify-between gap-gutter-sm">
            <h2 id="invoice-heading" className="font-headline text-headline-md text-light-on-surface">
              5. Bill / Invoice Summary
            </h2>
            <button
              type="button"
              onClick={() => setShowInvoicePreview((v) => !v)}
              className="inline-flex items-center gap-1 px-gutter-sm py-1.5 rounded-sm bg-light-surface-container-lowest border border-light-primary text-light-primary font-body text-label-sm font-semibold hover:bg-light-surface-container-low transition-colors duration-100"
            >
              <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                receipt_long
              </span>
              <span>{showInvoicePreview ? 'Hide Bill' : 'Generate Bill / Invoice'}</span>
            </button>
          </div>

          {showInvoicePreview && (
            <div className="rounded border border-light-outline bg-light-surface-container-lowest p-gutter-md flex flex-col gap-gutter-sm">
              <div className="flex items-start justify-between gap-gutter-sm border-b border-light-outline-variant pb-gutter-xs">
                <div>
                  <span className="block font-body text-[10px] uppercase tracking-wide text-light-primary font-semibold">
                    Provisional Counter Bill
                  </span>
                  <h3 className="font-headline text-title-md text-light-on-surface">
                    {shop.shopName}
                  </h3>
                </div>
                <div className="text-right">
                  <span className="block font-body text-[10px] uppercase tracking-wide text-light-on-surface-variant">
                    Invoice ID
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-light-on-surface-variant">
                    Assigned on Submit
                  </span>
                </div>
              </div>

              <dl className="flex flex-col gap-1 font-body text-[13px]">
                <div className="flex items-center justify-between gap-gutter-sm">
                  <dt className="text-light-on-surface-variant">Customer Name</dt>
                  <dd className="text-light-on-surface font-semibold text-right">
                    {customerName.trim() || '—'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-gutter-sm">
                  <dt className="text-light-on-surface-variant">Phone Number</dt>
                  <dd className="font-mono text-[12px] text-light-on-surface tabular-nums">
                    {customerPhone.trim() || '—'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-gutter-sm">
                  <dt className="text-light-on-surface-variant">Total Page Count</dt>
                  <dd className="font-mono text-[12px] text-light-on-surface tabular-nums">
                    B&amp;W: {pageTotals.totalBw}p · Color: {pageTotals.totalColor}p · {copies}x
                  </dd>
                </div>
              </dl>

              <div className="pt-gutter-xs border-t border-dashed border-light-outline-variant flex flex-col gap-1 font-body text-[12px]">
                {pageTotals.totalBwSingle > 0 && (
                  <div className="flex items-center justify-between gap-gutter-xs">
                    <span className="text-light-on-surface-variant">
                      B&amp;W Single-Sided ({pageTotals.totalBwSingle}p × {bwSingleLabel}
                      {copies > 1 ? ` × ${copies}` : ''})
                    </span>
                    <span className="font-mono text-light-on-surface tabular-nums">
                      {formatINR(cost.bwSingleCost, true)}
                    </span>
                  </div>
                )}
                {pageTotals.totalBwDouble > 0 && (
                  <div className="flex items-center justify-between gap-gutter-xs">
                    <span className="text-light-on-surface-variant">
                      B&amp;W Double-Sided ({pageTotals.totalBwDouble}p × {bwDoubleLabel}
                      {copies > 1 ? ` × ${copies}` : ''})
                    </span>
                    <span className="font-mono text-light-on-surface tabular-nums">
                      {formatINR(cost.bwDoubleCost, true)}
                    </span>
                  </div>
                )}
                {pageTotals.totalColorSingle > 0 && (
                  <div className="flex items-center justify-between gap-gutter-xs">
                    <span className="text-light-on-surface-variant">
                      Color Single-Sided ({pageTotals.totalColorSingle}p × {colorSingleLabel}
                      {copies > 1 ? ` × ${copies}` : ''})
                    </span>
                    <span className="font-mono text-light-on-surface tabular-nums">
                      {formatINR(cost.colorSingleCost, true)}
                    </span>
                  </div>
                )}
                {pageTotals.totalColorDouble > 0 && (
                  <div className="flex items-center justify-between gap-gutter-xs">
                    <span className="text-light-on-surface-variant">
                      Color Double-Sided ({pageTotals.totalColorDouble}p × {colorDoubleLabel}
                      {copies > 1 ? ` × ${copies}` : ''})
                    </span>
                    <span className="font-mono text-light-on-surface tabular-nums">
                      {formatINR(cost.colorDoubleCost, true)}
                    </span>
                  </div>
                )}
                {cost.bindingCost > 0 && (
                  <div className="flex items-center justify-between gap-gutter-xs">
                    <span className="text-light-on-surface-variant">
                      {BINDING_META[binding].name} ({copies}x)
                    </span>
                    <span className="font-mono text-light-on-surface tabular-nums">
                      {formatINR(cost.bindingCost, true)}
                    </span>
                  </div>
                )}
                {uploadItems.length === 0 && (
                  <p className="text-[11px] text-light-on-surface-variant">
                    Upload your PDF(s) above to calculate your exact B&amp;W and Color bill.
                  </p>
                )}
                <div className="flex items-center justify-between gap-gutter-xs pt-1.5 mt-1 border-t border-light-outline-variant">
                  <span className="font-headline text-title-md text-light-on-surface">
                    Pay at Counter (Owner)
                  </span>
                  <span className="font-mono text-mono-lg font-bold text-light-primary tabular-nums">
                    {formatINR(cost.totalCost, true)}
                  </span>
                </div>
              </div>
              <p className="text-[11px] text-light-on-surface-variant">
                Click <strong>Generate Order Token</strong> below to lock your official Invoice ID and send your job to the shop counter.
              </p>
            </div>
          )}
        </section>

        {formError && (
          <div
            role="alert"
            className="bg-light-error-container border border-light-error rounded-sm px-gutter-md py-gutter-sm font-body text-body-md text-light-on-error-container"
          >
            {formError}
          </div>
        )}

        <p className="pt-gutter-md border-t border-light-outline-variant/60 font-body text-label-sm text-light-on-surface-variant text-center">
          No login required to order · Pay at counter on pickup
        </p>
      </main>

      {/* Sticky Bottom Live Price Calculator Bar */}
      <footer className="fixed bottom-0 left-0 right-0 z-30 max-w-md mx-auto bg-light-surface-container-lowest border-t-2 border-light-outline-variant px-gutter-md py-gutter-md flex flex-col gap-gutter-sm">
        <div className="grid grid-cols-3 gap-gutter-xs text-left">
          <div>
            <span className="block font-body text-label-sm text-light-on-surface-variant">
              Printing {uploadItems.length > 0 ? `(${pageTotals.totalBw}B/${pageTotals.totalColor}C)` : ''}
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

        {isAnyUploading && (
          <div className="flex flex-col gap-1" role="status" aria-live="polite">
            <div className="flex items-center justify-between gap-gutter-xs font-body text-label-sm text-on-info-container">
              <span>Uploading files...</span>
              <span className="font-mono text-mono-sm tabular-nums">{overallUploadProgress}%</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-light-surface-container overflow-hidden">
              <div
                className="h-full bg-info transition-all duration-150"
                style={{ width: `${overallUploadProgress}%` }}
              />
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => void handleSubmitOrder()}
          disabled={isInvalidQrLink || isSubmitting || isAnyUploading}
          className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm min-h-[48px] rounded-sm bg-light-primary text-light-on-primary border border-light-primary font-body text-label-lg transition-colors duration-100 hover:bg-light-primary-container disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-primary"
        >
          <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
            {isAnyUploading ? 'cloud_upload' : 'confirmation_number'}
          </span>
          <span>
            {isAnyUploading
              ? `Uploading... ${overallUploadProgress}%`
              : isSubmitting
                ? 'Placing Order...'
                : 'Generate Order Token'}
          </span>
        </button>
      </footer>
    </div>
  );
}
