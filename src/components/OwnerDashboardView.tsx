import { useMemo, useState } from 'react';
import {
  BINDING_META,
  formatDeadlineInfo,
  formatINR,
  ORDER_STATUS_META,
} from '../lib/store';
import type {
  EarningsSummary,
  OrderFileItem,
  OrderStatus,
  OwnerAccount,
  PrintOrder,
  RateCard,
  ShopSettings,
} from '../types';
import { DocumentPreviewModal } from './DocumentPreviewModal';
import { OwnerEarningsPage } from './OwnerEarningsPage';
import { OwnerProfileHeroPage } from './OwnerProfileHeroPage';
import { OwnerQrPage } from './OwnerQrPage';

export type OwnerTab = 'queue' | 'qr' | 'earnings' | 'profile';

interface OwnerDashboardViewProps {
  activeTab: OwnerTab;
  owner: OwnerAccount;
  ownerToken: string;
  orders: PrintOrder[];
  earnings: EarningsSummary | null;
  rateCard: RateCard;
  shop: ShopSettings;
  onChangeTab: (tab: OwnerTab) => void;
  onAdvanceOrder: (orderId: string) => void;
  onSaveRateCard: (nextRateCard: RateCard) => Promise<void>;
  onSaveProfile: (profile: {
    shopName: string;
    shopAddress: string;
    ownerName: string;
    ownerPhone: string;
  }) => Promise<void>;
  onResetWeek: () => Promise<{ deletedOrders: number; deletedFiles: number }>;
  onToggleCounterOpen: () => void;
  onRegenerateQr: () => void;
  onOpenCustomerOrder: (shopCode: string) => void;
  onOwnerLogout: () => void;
}

type QueueFilter = 'active' | 'pending' | 'printing' | 'ready' | 'completed';

const NAV_TABS: Array<{ id: OwnerTab; label: string; icon: string }> = [
  { id: 'queue', label: 'Queue', icon: 'queue' },
  { id: 'qr', label: 'Shop QR', icon: 'qr_code_2' },
  { id: 'earnings', label: 'Earnings', icon: 'payments' },
  { id: 'profile', label: 'Shop Profile', icon: 'storefront' },
];

export function OwnerDashboardView({
  activeTab,
  owner,
  ownerToken,
  orders,
  earnings,
  rateCard,
  shop,
  onChangeTab,
  onAdvanceOrder,
  onSaveRateCard,
  onSaveProfile,
  onResetWeek,
  onToggleCounterOpen,
  onRegenerateQr,
  onOpenCustomerOrder,
  onOwnerLogout,
}: OwnerDashboardViewProps) {
  const [queueFilter, setQueueFilter] = useState<QueueFilter>('active');
  const [previewTarget, setPreviewTarget] = useState<{
    order: PrintOrder;
    file?: OrderFileItem | null;
  } | null>(null);

  const queueCounts = useMemo(() => {
    const waiting = orders.filter((o) => o.status === 'pending').length;
    const activeInQueue = orders.filter(
      (o) => o.status === 'pending' || o.status === 'printing' || o.status === 'ready'
    ).length;
    const printing = orders.filter((o) => o.status === 'printing').length;
    const ready = orders.filter((o) => o.status === 'ready').length;
    const completed = orders.filter((o) => o.status === 'completed').length;
    return { waiting, activeInQueue, printing, ready, completed };
  }, [orders]);

  const visibleOrders = useMemo(() => {
    if (queueFilter === 'active') {
      return orders.filter((o) => o.status !== 'completed');
    }
    return orders.filter((o) => o.status === (queueFilter as OrderStatus));
  }, [orders, queueFilter]);

  const getFileRetentionLabel = (order: PrintOrder): string | null => {
    if (order.fileDeletedAt || (order.status === 'completed' && !order.fileId)) {
      return 'File deleted';
    }
    if (order.status === 'completed' && order.fileId && order.paidAt) {
      const deleteAtMs = new Date(order.paidAt).getTime() + 5 * 60 * 1000;
      const diffMs = deleteAtMs - Date.now();
      if (diffMs <= 0) return 'Deleting file...';
      const mins = Math.ceil(diffMs / 60000);
      return `File deletes in ${mins}m`;
    }
    return null;
  };

  return (
    <div className="min-h-screen flex flex-col bg-light-surface">
      {/* Top Owner Portal Header */}
      <header className="sticky top-0 z-20 bg-light-surface-container-lowest border-b border-light-outline-variant print:hidden">
        <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg py-gutter-sm sm:py-gutter-md flex flex-wrap items-center justify-between gap-gutter-sm">
          <div className="flex items-center gap-gutter-sm min-w-0">
            <div className="w-10 h-10 rounded-sm bg-light-primary text-light-on-primary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                print_connect
              </span>
            </div>
            <div className="min-w-0">
              <h1 className="font-headline text-title-lg sm:text-headline-md text-light-on-surface truncate">
                {shop.shopName}
              </h1>
              <p className="font-body text-label-sm sm:text-body-md text-light-on-surface-variant truncate">
                {owner.name}
                {owner.phone ? ` · +91 ${owner.phone}` : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-gutter-xs sm:gap-gutter-sm shrink-0">
            <button
              type="button"
              onClick={onToggleCounterOpen}
              className={`inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full font-body text-label-sm transition-colors duration-100 whitespace-nowrap ${
                shop.counterOpen
                  ? 'bg-success-container text-on-success-container'
                  : 'bg-warning-container text-on-warning-container'
              }`}
            >
              <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
                {shop.counterOpen ? 'storefront' : 'pause_circle'}
              </span>
              <span>{shop.counterOpen ? 'Counter Open' : 'Counter Paused'}</span>
            </button>

            <button
              type="button"
              onClick={onOwnerLogout}
              title={`Signed in as ${owner.email}`}
              className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-lowest border border-light-outline font-body text-label-sm text-light-primary hover:bg-light-surface-container-low transition-colors duration-100 whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
                logout
              </span>
              <span>Log Out</span>
            </button>
          </div>
        </div>

        {/* Dedicated Owner Portal Page Navigation */}
        <nav
          aria-label="Owner Portal Pages"
          className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg border-t border-light-outline-variant/60 flex items-center gap-1 overflow-x-auto"
        >
          {NAV_TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onChangeTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-gutter-md py-gutter-sm font-body text-label-lg border-b-2 transition-colors duration-100 whitespace-nowrap ${
                  isActive
                    ? 'border-light-primary text-light-primary'
                    : 'border-transparent text-light-on-surface-variant hover:text-light-on-surface'
                }`}
              >
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                  {tab.icon}
                </span>
                <span>{tab.label}</span>
                {tab.id === 'queue' && queueCounts.activeInQueue > 0 && (
                  <span className="ml-0.5 inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-light-primary text-light-on-primary font-mono text-[11px] tabular-nums">
                    {queueCounts.activeInQueue}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Active Page Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-md sm:px-gutter-lg py-gutter-lg flex flex-col gap-gutter-lg">
        {/* PAGE 1: QUEUE ONLY (Waiting, Active in Queue, Completed) */}
        {activeTab === 'queue' && (
          <>
            <section
              aria-label="Queue Status Counts"
              className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md items-stretch"
            >
              <article className="h-full bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-md flex flex-col justify-between gap-gutter-sm">
                <header className="flex items-baseline justify-between gap-gutter-sm">
                  <h2 className="font-headline text-title-lg text-light-on-surface">Waiting</h2>
                  <span className="font-mono text-mono-sm text-light-on-surface-variant">
                    Pending
                  </span>
                </header>
                <div>
                  <p className="font-mono text-display-lg text-light-on-surface tabular-nums">
                    {queueCounts.waiting}
                  </p>
                  <p className="font-body text-body-md text-light-on-surface-variant">
                    Waiting to start printing
                  </p>
                </div>
              </article>

              <article className="h-full bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-md flex flex-col justify-between gap-gutter-sm">
                <header className="flex items-baseline justify-between gap-gutter-sm">
                  <h2 className="font-headline text-title-lg text-light-on-surface">
                    Active in Queue
                  </h2>
                  <span className="font-mono text-mono-sm text-light-primary">Live</span>
                </header>
                <div>
                  <p className="font-mono text-display-lg text-light-primary tabular-nums">
                    {queueCounts.activeInQueue}
                  </p>
                  <p className="font-body text-body-md text-light-on-surface-variant">
                    {queueCounts.printing} printing · {queueCounts.ready} ready for pickup
                  </p>
                </div>
              </article>

              <article className="h-full bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-md flex flex-col justify-between gap-gutter-sm">
                <header className="flex items-baseline justify-between gap-gutter-sm">
                  <h2 className="font-headline text-title-lg text-light-on-surface">Completed</h2>
                  <span className="font-mono text-mono-sm text-success">Paid</span>
                </header>
                <div>
                  <p className="font-mono text-display-lg text-success tabular-nums">
                    {queueCounts.completed}
                  </p>
                  <p className="font-body text-body-md text-light-on-surface-variant">
                    <button
                      type="button"
                      onClick={() => onChangeTab('earnings')}
                      className="text-light-primary hover:underline font-semibold"
                    >
                      View paid records in Earnings →
                    </button>
                  </p>
                </div>
              </article>
            </section>

            {/* Live Queue Table */}
            <section aria-labelledby="queue-heading" className="flex flex-col gap-gutter-md">
              <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                <div className="flex items-center gap-gutter-sm">
                  <h2 id="queue-heading" className="font-headline text-headline-md text-light-on-surface">
                    Print Queue
                  </h2>
                  <span
                    role="status"
                    className="inline-flex items-center justify-center min-w-[24px] h-6 px-gutter-xs rounded-full bg-light-surface-container text-light-on-surface border border-light-outline-variant font-mono text-mono-sm tabular-nums"
                  >
                    {visibleOrders.length}
                  </span>
                </div>

                <div className="flex items-center gap-1 p-0.5 bg-light-surface-container rounded-sm border border-light-outline-variant overflow-x-auto max-w-full">
                  {(
                    [
                      { id: 'active', label: `Active (${queueCounts.activeInQueue})` },
                      { id: 'pending', label: `Waiting (${queueCounts.waiting})` },
                      { id: 'printing', label: `Printing (${queueCounts.printing})` },
                      { id: 'ready', label: `Ready (${queueCounts.ready})` },
                      { id: 'completed', label: `Completed (${queueCounts.completed})` },
                    ] as const
                  ).map((tab) => {
                    const active = queueFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setQueueFilter(tab.id)}
                        className={`px-2.5 py-1 rounded-sm font-body text-label-sm transition-colors duration-100 whitespace-nowrap ${
                          active
                            ? 'bg-light-surface-container-lowest text-light-on-surface border border-light-outline-variant'
                            : 'text-light-on-surface-variant hover:text-light-on-surface border border-transparent'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="w-full overflow-x-auto bg-light-surface-container-lowest border border-light-outline-variant rounded">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
                    <tr>
                      <th scope="col" className="px-gutter-md py-gutter-sm font-body text-label-sm text-light-on-surface-variant whitespace-nowrap">
                        Token &amp; Customer
                      </th>
                      <th scope="col" className="px-gutter-md py-gutter-sm font-body text-label-sm text-light-on-surface-variant whitespace-nowrap">
                        Document &amp; Specs
                      </th>
                      <th scope="col" className="px-gutter-md py-gutter-sm font-body text-label-sm text-light-on-surface-variant whitespace-nowrap">
                        Binding
                      </th>
                      <th scope="col" className="px-gutter-md py-gutter-sm font-body text-label-sm text-light-on-surface-variant text-right whitespace-nowrap">
                        Collect
                      </th>
                      <th scope="col" className="px-gutter-md py-gutter-sm font-body text-label-sm text-light-on-surface-variant whitespace-nowrap">
                        Action
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant">
                    {visibleOrders.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="px-gutter-md py-gutter-xl text-center font-body text-body-md text-light-on-surface-variant"
                        >
                          {queueFilter === 'active'
                            ? 'No active orders in the queue right now.'
                            : 'No orders in this status right now.'}
                        </td>
                      </tr>
                    ) : (
                      visibleOrders.map((order) => {
                        const statusMeta = ORDER_STATUS_META[order.status];
                        const bindingMeta = BINDING_META[order.binding];
                        const deadlineInfo = formatDeadlineInfo(order.neededBy, order.status);
                        const isCompleted = order.status === 'completed';
                        const isReady = order.status === 'ready';
                        const retentionLabel = getFileRetentionLabel(order);
                        const fileDeleted =
                          Boolean(order.fileDeletedAt) ||
                          (order.status === 'completed' && !order.fileId);

                        return (
                          <tr
                            key={order.id}
                            className={`transition-colors duration-100 ${
                              deadlineInfo?.isUrgent
                                ? 'bg-warning-container/25 hover:bg-warning-container/40'
                                : 'hover:bg-light-surface-container-low'
                            }`}
                          >
                            <td className="px-gutter-md py-gutter-md align-top">
                              <span className="block font-mono text-mono-md text-light-primary tabular-nums whitespace-nowrap">
                                {order.token}
                              </span>
                              <span className="block font-body text-title-md text-light-on-surface whitespace-nowrap">
                                {order.customerName}
                              </span>
                              <span className="block font-mono text-mono-sm text-light-on-surface-variant tabular-nums whitespace-nowrap">
                                {order.customerPhone}
                              </span>
                              {deadlineInfo && (
                                <span
                                  className={`mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[11px] font-semibold whitespace-nowrap ${
                                    deadlineInfo.isOverdue
                                      ? 'bg-light-error-container text-light-on-error-container'
                                      : deadlineInfo.isUrgent
                                        ? 'bg-warning-container text-on-warning-container'
                                        : 'bg-light-surface-container text-light-on-surface-variant'
                                  }`}
                                >
                                  <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
                                    schedule
                                  </span>
                                  {deadlineInfo.label}
                                </span>
                              )}
                            </td>

                            <td className="px-gutter-md py-gutter-md align-top">
                              <div className="flex flex-col gap-1.5">
                                {(order.files && order.files.length > 0
                                  ? order.files
                                  : [
                                      {
                                        id: order.id,
                                        fileId: order.fileId,
                                        fileLabel: `${order.token}A`,
                                        originalName: order.fileName,
                                        mimeType: order.mimeType,
                                        sizeBytes: order.fileSizeBytes,
                                        pages: order.pages,
                                        sortOrder: 0,
                                        fileDeletedAt: order.fileDeletedAt,
                                      },
                                    ]
                                ).map((file) => {
                                  const isFileDeleted =
                                    Boolean(file.fileDeletedAt) ||
                                    (order.status === 'completed' && !file.fileId);
                                  return (
                                    <div key={file.id} className="flex flex-col gap-0.5">
                                      <div className="flex flex-wrap items-center gap-gutter-xs">
                                        <span className="shrink-0 font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded-sm bg-light-surface-container-high text-light-primary tabular-nums">
                                          {file.fileLabel}
                                        </span>
                                        <span className="font-body text-body-md font-semibold text-light-on-surface break-words">
                                          {file.originalName}
                                        </span>
                                        <span className="font-mono text-[11px] text-light-on-surface-variant tabular-nums">
                                          ({file.pages}p)
                                        </span>
                                        {isFileDeleted ? (
                                          <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-light-surface-container text-light-on-surface-variant font-body text-[11px] whitespace-nowrap">
                                            <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
                                              delete_outline
                                            </span>
                                            <span>Deleted</span>
                                          </span>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => setPreviewTarget({ order, file })}
                                            className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-sm font-body text-label-sm transition-colors duration-100 whitespace-nowrap ${
                                              order.status === 'printing'
                                                ? 'bg-info-container text-on-info-container border border-info/40 hover:bg-info-container/80'
                                                : 'bg-light-surface-container border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container-high'
                                            }`}
                                          >
                                            <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                                              print
                                            </span>
                                            <span>Print</span>
                                          </button>
                                        )}
                                      </div>
                                      <div className="flex flex-wrap items-center gap-1.5 pl-1">
                                        <span className="font-mono text-[11px] px-1.5 py-0.5 rounded-sm bg-light-surface-container text-light-on-surface">
                                          Pages:{' '}
                                          {!file.pageRange || file.pageRange === 'all'
                                            ? 'All'
                                            : file.pageRange}
                                        </span>
                                        {file.colorMode === 'mixed' && (file.colorPageCount ?? 0) > 0 ? (
                                          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded-sm bg-warning-container text-on-warning-container">
                                            Color: {file.colorPages} ({file.colorPageCount}p) · B&amp;W: {file.bwPageCount}p
                                          </span>
                                        ) : file.colorMode === 'color' ? (
                                          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded-sm bg-info-container text-on-info-container">
                                            Color ({file.colorPageCount || file.pages}p)
                                          </span>
                                        ) : (
                                          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded-sm bg-light-surface-container text-light-on-surface-variant">
                                            B&amp;W ({file.bwPageCount || file.pages}p)
                                          </span>
                                        )}
                                        {file.sidesMode === 'mixed' && file.doubleSidedPages ? (
                                          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded-sm bg-warning-container text-on-warning-container">
                                            Double: {file.doubleSidedPages} · Rest Single
                                          </span>
                                        ) : file.sidesMode === 'single' ? (
                                          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded-sm bg-light-surface-container text-light-on-surface-variant">
                                            Single-Sided
                                          </span>
                                        ) : (
                                          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded-sm bg-light-surface-container text-light-on-surface-variant">
                                            Double-Sided
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                                {retentionLabel && !fileDeleted && (
                                  <span className="self-start inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-warning-container text-on-warning-container font-mono text-[11px] font-semibold whitespace-nowrap">
                                    <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
                                      auto_delete
                                    </span>
                                    <span>{retentionLabel}</span>
                                  </span>
                                )}
                              </div>
                              <p className="font-body text-body-md text-light-on-surface-variant mt-gutter-xs">
                                {order.invoiceId ? (
                                  <>
                                    <span className="font-mono text-[11px] text-light-on-surface">
                                      {order.invoiceId}
                                    </span>
                                    {' · '}
                                  </>
                                ) : null}
                                {order.pages}p total · {order.color === 'bw' ? 'B&W' : 'Color'}{' '}
                                {order.sides === 'double' ? 'Double-Sided' : 'Single-Sided'} ·{' '}
                                {order.paperSize} · {order.copies}{' '}
                                {order.copies === 1 ? 'copy' : 'copies'}
                              </p>
                              {order.instructions && (
                                <p className="font-body text-label-sm text-light-on-surface-variant mt-1 line-clamp-1">
                                  Note: {order.instructions}
                                </p>
                              )}
                            </td>

                            <td className="px-gutter-md py-gutter-md align-top whitespace-nowrap">
                              <span
                                className={`inline-flex items-center px-gutter-sm py-gutter-xs rounded-full font-body text-label-sm ${bindingMeta.badgeClass}`}
                              >
                                {bindingMeta.shortBadge}
                              </span>
                            </td>

                            <td className="px-gutter-md py-gutter-md align-top text-right whitespace-nowrap">
                              <span className="font-mono text-mono-md text-light-on-surface tabular-nums">
                                {formatINR(order.totalCost)}
                              </span>
                            </td>

                            <td className="px-gutter-md py-gutter-md align-top whitespace-nowrap">
                              <div className="flex flex-col gap-gutter-xs items-start">
                                <span
                                  className={`inline-flex items-center px-gutter-sm py-gutter-xs rounded-full font-body text-label-sm ${statusMeta.pillClass}`}
                                >
                                  {statusMeta.label}
                                </span>

                                {isCompleted ? (
                                  <button
                                    type="button"
                                    onClick={() => onChangeTab('earnings')}
                                    className="px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-lowest text-light-primary border border-light-outline-variant font-body text-label-sm hover:bg-light-surface-container"
                                  >
                                    See in Earnings
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => onAdvanceOrder(order.id)}
                                    className={`px-gutter-sm py-gutter-xs rounded-sm font-body text-label-sm transition-colors duration-100 whitespace-nowrap ${
                                      isReady
                                        ? 'bg-light-surface-container-lowest text-light-on-surface border border-light-outline hover:bg-light-surface-container'
                                        : 'bg-light-primary text-light-on-primary hover:bg-light-primary-container'
                                    }`}
                                  >
                                    {statusMeta.actionLabel}
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}

        {/* PAGE 2: DEDICATED SHOP QR PAGE */}
        {activeTab === 'qr' && (
          <OwnerQrPage
            owner={owner}
            shop={shop}
            onRegenerateQr={onRegenerateQr}
            onOpenCustomerLink={(code) => onOpenCustomerOrder(code)}
          />
        )}

        {/* PAGE 3: EARNINGS & PAID CUSTOMERS (PER DAY / PER WEEK) */}
        {activeTab === 'earnings' && (
          <OwnerEarningsPage
            orders={orders}
            earnings={earnings}
            onResetWeek={onResetWeek}
          />
        )}

        {/* PAGE 4: SHOP & OWNER HERO PROFILE PAGE */}
        {activeTab === 'profile' && (
          <OwnerProfileHeroPage
            owner={owner}
            shop={shop}
            rateCard={rateCard}
            onSaveProfile={onSaveProfile}
            onSaveRateCard={onSaveRateCard}
            onNavigateTab={(tab) => onChangeTab(tab)}
          />
        )}
      </main>

      <DocumentPreviewModal
        order={previewTarget?.order ?? null}
        selectedFile={previewTarget?.file ?? null}
        ownerToken={ownerToken}
        onClose={() => setPreviewTarget(null)}
      />
    </div>
  );
}
