import React, { useEffect, useMemo, useState } from 'react';
import {
  BINDING_META,
  formatDeadlineInfo,
  formatINR,
  formatOrderDateLabel,
  ORDER_STATUS_META,
} from '../lib/store';
import type {
  EarningsSummary,
  OrderStatus,
  OwnerAccount,
  PrintOrder,
  RateCard,
  ShopSettings,
} from '../types';
import { DocumentPreviewModal } from './DocumentPreviewModal';
import { ShopQrCard } from './ShopQrCard';

interface StaffDashboardViewProps {
  owner: OwnerAccount;
  ownerToken: string;
  orders: PrintOrder[];
  earnings: EarningsSummary | null;
  rateCard: RateCard;
  shop: ShopSettings;
  onAdvanceOrder: (orderId: string) => void;
  onSaveRateCard: (nextRateCard: RateCard) => void;
  onSaveProfile: (profile: {
    shopName: string;
    ownerName: string;
    ownerPhone: string;
  }) => Promise<void>;
  onResetWeek: () => Promise<{ deletedOrders: number; deletedFiles: number }>;
  onToggleCounterOpen: () => void;
  onRegenerateQr: () => void;
  onOpenCustomerOrder: (shopCode: string) => void;
  onOwnerLogout: () => void;
}

type FilterOption = 'all' | OrderStatus;

export function StaffDashboardView({
  owner,
  ownerToken,
  orders,
  earnings,
  rateCard,
  shop,
  onAdvanceOrder,
  onSaveRateCard,
  onSaveProfile,
  onResetWeek,
  onToggleCounterOpen,
  onRegenerateQr,
  onOpenCustomerOrder,
  onOwnerLogout,
}: StaffDashboardViewProps) {
  const [statusFilter, setStatusFilter] = useState<FilterOption>('all');
  const [previewOrder, setPreviewOrder] = useState<PrintOrder | null>(null);
  const [ratesSavedMsg, setRatesSavedMsg] = useState(false);

  // Weekly reset confirmation state
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [resettingWeek, setResettingWeek] = useState(false);
  const [resetResultMsg, setResetResultMsg] = useState<string | null>(null);
  const [resetErrorMsg, setResetErrorMsg] = useState<string | null>(null);

  // Editable shop & owner profile state
  const [profileShopName, setProfileShopName] = useState(shop.shopName);
  const [profileOwnerName, setProfileOwnerName] = useState(owner.name);
  const [profileOwnerPhone, setProfileOwnerPhone] = useState(owner.phone);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileSavedMsg, setProfileSavedMsg] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  useEffect(() => {
    setProfileShopName(shop.shopName);
  }, [shop.shopName]);

  useEffect(() => {
    setProfileOwnerName(owner.name);
    setProfileOwnerPhone(owner.phone);
  }, [owner.name, owner.phone]);

  // Editable rate card form state synced with saved rateCard
  const [formRates, setFormRates] = useState({
    bwSingle: String(rateCard.bwSingle),
    bwDouble: String(rateCard.bwDouble),
    colorSingle: String(rateCard.colorSingle),
    colorDouble: String(rateCard.colorDouble),
    tape: String(rateCard.binding.tape),
    spiral: String(rateCard.binding.spiral),
    staple: String(rateCard.binding.staple),
  });

  useEffect(() => {
    setFormRates({
      bwSingle: String(rateCard.bwSingle),
      bwDouble: String(rateCard.bwDouble),
      colorSingle: String(rateCard.colorSingle),
      colorDouble: String(rateCard.colorDouble),
      tape: String(rateCard.binding.tape),
      spiral: String(rateCard.binding.spiral),
      staple: String(rateCard.binding.staple),
    });
  }, [rateCard]);

  // Server returns orders sorted with urgent/upcoming neededBy deadlines at the top
  const visibleOrders = useMemo(
    () =>
      statusFilter === 'all'
        ? orders
        : orders.filter((o) => o.status === statusFilter),
    [orders, statusFilter]
  );

  const stats = useMemo(() => {
    const ordersToday = orders.length;
    const boundToday = orders.filter(
      (o) => o.binding === 'tape' || o.binding === 'spiral'
    ).length;
    const activeQueue = orders.filter(
      (o) => o.status === 'pending' || o.status === 'printing'
    ).length;
    const revenueToday = orders.reduce((sum, o) => sum + o.totalCost, 0);
    return { ordersToday, boundToday, activeQueue, revenueToday };
  }, [orders]);

  const todayLabel = useMemo(() => formatOrderDateLabel(new Date().toISOString()), []);

  const handleSaveRates = (e: React.FormEvent) => {
    e.preventDefault();
    const parseNonNeg = (val: string, fallback: number) => {
      const n = parseFloat(val);
      return Number.isNaN(n) || n < 0 ? fallback : n;
    };

    const nextRateCard: RateCard = {
      bwSingle: parseNonNeg(formRates.bwSingle, rateCard.bwSingle),
      bwDouble: parseNonNeg(formRates.bwDouble, rateCard.bwDouble),
      colorSingle: parseNonNeg(formRates.colorSingle, rateCard.colorSingle),
      colorDouble: parseNonNeg(formRates.colorDouble, rateCard.colorDouble),
      paperMultipliers: rateCard.paperMultipliers,
      binding: {
        none: 0,
        staple: parseNonNeg(formRates.staple, rateCard.binding.staple),
        tape: parseNonNeg(formRates.tape, rateCard.binding.tape),
        spiral: parseNonNeg(formRates.spiral, rateCard.binding.spiral),
      },
    };
    onSaveRateCard(nextRateCard);
    setRatesSavedMsg(true);
    window.setTimeout(() => setRatesSavedMsg(false), 2600);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    setProfileSavedMsg(false);
    setProfileSaving(true);
    try {
      await onSaveProfile({
        shopName: profileShopName.trim(),
        ownerName: profileOwnerName.trim(),
        ownerPhone: profileOwnerPhone.trim(),
      });
      setProfileSavedMsg(true);
      window.setTimeout(() => setProfileSavedMsg(false), 2600);
    } catch (err) {
      setProfileError(
        err instanceof Error ? err.message : 'Could not save shop & owner details.'
      );
    } finally {
      setProfileSaving(false);
    }
  };

  const handleConfirmResetWeek = async () => {
    setResetErrorMsg(null);
    setResetResultMsg(null);
    setResettingWeek(true);
    try {
      const res = await onResetWeek();
      setConfirmingReset(false);
      setResetResultMsg(
        `Cleared ${res.deletedOrders} completed order(s) and ${res.deletedFiles} file(s).`
      );
      window.setTimeout(() => setResetResultMsg(null), 4000);
    } catch (err) {
      setResetErrorMsg(
        err instanceof Error ? err.message : 'Could not reset weekly data.'
      );
    } finally {
      setResettingWeek(false);
    }
  };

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
      {/* Top Counter Header */}
      <header className="bg-light-surface-container-lowest border-b border-light-outline-variant px-gutter-lg py-gutter-md flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="flex items-center gap-gutter-sm min-w-0">
          <div className="w-10 h-10 rounded-sm bg-light-primary text-light-on-primary flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
              print_connect
            </span>
          </div>
          <div className="min-w-0">
            <h1 className="font-headline text-headline-md text-light-on-surface truncate">
              {shop.shopName} — Owner Dashboard
            </h1>
            <p className="font-body text-body-md text-light-on-surface-variant truncate">
              Owner: <span className="font-semibold text-light-on-surface">{owner.name}</span>
              {owner.phone ? (
                <>
                  {' · '}
                  <span className="font-mono text-mono-sm text-light-on-surface tabular-nums">
                    +91 {owner.phone}
                  </span>
                </>
              ) : null}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm shrink-0">
          <button
            type="button"
            onClick={() => onOpenCustomerOrder(shop.qrCode)}
            className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container border border-light-outline-variant font-body text-label-sm text-light-on-surface hover:bg-light-surface-container-high transition-colors duration-100 whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
              qr_code_2
            </span>
            <span>Open QR Order Link</span>
          </button>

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
            <span>{owner.name.split(' ')[0]} · Log Out</span>
          </button>
        </div>
      </header>

      {/* Main Dashboard Grid */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-lg py-gutter-lg flex flex-col gap-gutter-lg">
        {/* Daily & Weekly Summary Cards */}
        <section aria-label="Daily and Weekly Summary" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md items-stretch">
          <article className="h-full bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-md flex flex-col justify-between gap-gutter-sm">
            <header className="flex items-baseline justify-between gap-gutter-sm">
              <h2 className="font-headline text-title-lg text-light-on-surface">Orders Today</h2>
              <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                {todayLabel}
              </span>
            </header>
            <div>
              <p className="font-mono text-display-lg text-light-on-surface tabular-nums">
                {earnings ? earnings.todayOrders : stats.ordersToday}
              </p>
              <p className="font-body text-body-md text-light-on-surface-variant">
                {earnings ? `${earnings.todayPaidOrders} paid today` : `${stats.boundToday} bound`}
              </p>
            </div>
          </article>

          <article className="h-full bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-md flex flex-col justify-between gap-gutter-sm">
            <header className="flex items-baseline justify-between gap-gutter-sm">
              <h2 className="font-headline text-title-lg text-light-on-surface">Active Queue</h2>
              <span className="font-mono text-mono-sm text-light-primary tabular-nums">Live</span>
            </header>
            <div>
              <p className="font-mono text-display-lg text-light-primary tabular-nums">
                {stats.activeQueue}
              </p>
              <p className="font-body text-body-md text-light-on-surface-variant">
                Pending or currently printing
              </p>
            </div>
          </article>

          <article className="h-full bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-md flex flex-col justify-between gap-gutter-sm">
            <header className="flex items-baseline justify-between gap-gutter-sm">
              <h2 className="font-headline text-title-lg text-light-on-surface">Revenue Today</h2>
              <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                Paid
              </span>
            </header>
            <div>
              <p className="font-mono text-display-lg text-success tabular-nums">
                {formatINR(earnings ? earnings.todayRevenue : 0)}
              </p>
              <p className="font-body text-body-md text-light-on-surface-variant">
                Collected Cash / UPI today
              </p>
            </div>
          </article>

          <article className="h-full bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-md flex flex-col justify-between gap-gutter-sm">
            <header className="flex items-baseline justify-between gap-gutter-sm">
              <h2 className="font-headline text-title-lg text-light-on-surface">Weekly Revenue</h2>
              <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                Mon–Sun
              </span>
            </header>
            <div>
              <p className="font-mono text-display-lg text-success tabular-nums">
                {formatINR(earnings ? earnings.weekRevenue : 0)}
              </p>
              <p className="font-body text-body-md text-light-on-surface-variant">
                {earnings
                  ? `${earnings.weekPaidOrders} paid · ${earnings.weekOrders} orders this week`
                  : 'Auto-resets every Monday'}
              </p>
            </div>
          </article>
        </section>

        {/* Two-Column Workspace: Live Order Queue (8 cols) + QR & Rate Card (4 cols) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
          {/* Live Order Queue */}
          <section aria-labelledby="queue-heading" className="lg:col-span-8 flex flex-col gap-gutter-md">
            <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
              <div className="flex items-center gap-gutter-sm">
                <h2 id="queue-heading" className="font-headline text-headline-md text-light-on-surface">
                  Live Order Queue
                </h2>
                <span
                  role="status"
                  className="inline-flex items-center justify-center min-w-[24px] h-6 px-gutter-xs rounded-full bg-light-surface-container text-light-on-surface border border-light-outline-variant font-mono text-mono-sm tabular-nums"
                >
                  {orders.length}
                </span>
                <span className="hidden sm:inline font-body text-label-sm text-light-on-surface-variant">
                  · Urgent deadlines pinned first
                </span>
              </div>

              {/* Compact interactive filter bar */}
              <div className="flex items-center gap-1 p-0.5 bg-light-surface-container rounded-sm border border-light-outline-variant overflow-x-auto max-w-full">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'pending', label: 'Pending' },
                    { id: 'printing', label: 'Printing' },
                    { id: 'ready', label: 'Ready' },
                    { id: 'completed', label: 'Paid' },
                  ] as const
                ).map((tab) => {
                  const active = statusFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setStatusFilter(tab.id)}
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
                      Workflow Action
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
                        No orders in this status right now.
                      </td>
                    </tr>
                  ) : (
                    visibleOrders.map((order) => {
                      const statusMeta = ORDER_STATUS_META[order.status];
                      const bindingMeta = BINDING_META[order.binding];
                      const deadlineInfo = formatDeadlineInfo(order.neededBy, order.status);
                      const isCompleted = order.status === 'completed';
                      const isReady = order.status === 'ready';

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
                            {(() => {
                              const retentionLabel = getFileRetentionLabel(order);
                              const fileDeleted =
                                Boolean(order.fileDeletedAt) ||
                                (order.status === 'completed' && !order.fileId);
                              return (
                                <div className="flex flex-wrap items-center gap-gutter-sm">
                                  <span className="font-body text-title-md text-light-on-surface break-words">
                                    {order.fileName}
                                  </span>
                                  {fileDeleted ? (
                                    <span className="shrink-0 inline-flex items-center gap-1 px-gutter-sm py-0.5 rounded-full bg-light-surface-container text-light-on-surface-variant font-body text-label-sm whitespace-nowrap">
                                      <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                                        delete_outline
                                      </span>
                                      <span>File deleted</span>
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setPreviewOrder(order)}
                                      title={
                                        order.fileId
                                          ? 'Open PDF preview and download for printing'
                                          : 'Open job ticket for printing'
                                      }
                                      className={`shrink-0 inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm font-body text-label-sm transition-colors duration-100 whitespace-nowrap ${
                                        order.status === 'printing'
                                          ? 'bg-info-container text-on-info-container border border-info/40 hover:bg-info-container/80'
                                          : 'bg-light-surface-container border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container-high'
                                      }`}
                                    >
                                      <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
                                        print
                                      </span>
                                      <span>Print</span>
                                    </button>
                                  )}
                                  {retentionLabel && !fileDeleted && (
                                    <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-warning-container text-on-warning-container font-mono text-[11px] font-semibold whitespace-nowrap">
                                      <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
                                        auto_delete
                                      </span>
                                      <span>{retentionLabel}</span>
                                    </span>
                                  )}
                                </div>
                              );
                            })()}
                            <p className="font-body text-body-md text-light-on-surface-variant mt-gutter-xs">
                              {order.pages}p · {order.color === 'bw' ? 'B&W' : 'Color'}{' '}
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
                                  disabled
                                  className="px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-lowest text-light-on-surface-variant border border-light-outline-variant font-body text-label-sm opacity-60 cursor-not-allowed"
                                >
                                  Paid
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

            {/* Daily & Weekly Earnings + Clean Weekly Reset */}
            <section
              aria-labelledby="earnings-heading"
              className="bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-md flex flex-col gap-gutter-md"
            >
              <header className="flex flex-wrap items-start justify-between gap-gutter-sm border-b border-light-outline-variant pb-gutter-sm">
                <div>
                  <h2 id="earnings-heading" className="font-headline text-headline-md text-light-on-surface">
                    Daily &amp; Weekly Earnings
                  </h2>
                  <p className="font-body text-body-md text-light-on-surface-variant">
                    {earnings
                      ? `Week of ${earnings.weekStart} to ${earnings.weekEnd} · Auto-resets every Monday`
                      : 'Loading earnings breakdown...'}
                    {' · '}
                    Uploaded files auto-delete permanently 5 minutes after payment.
                  </p>
                </div>

                {!confirmingReset ? (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmingReset(true);
                      setResetErrorMsg(null);
                    }}
                    className="shrink-0 inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-lowest border border-light-error text-light-error font-body text-label-sm hover:bg-light-error-container/40 transition-colors duration-100 whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
                      delete_sweep
                    </span>
                    <span>Reset Weekly Data</span>
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-gutter-xs">
                    <span className="font-body text-label-sm text-light-error">
                      Permanently delete completed orders &amp; files?
                    </span>
                    <button
                      type="button"
                      disabled={resettingWeek}
                      onClick={() => void handleConfirmResetWeek()}
                      className="px-gutter-sm py-gutter-xs rounded-sm bg-light-error text-white font-body text-label-sm hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
                    >
                      {resettingWeek ? 'Deleting...' : 'Confirm Reset'}
                    </button>
                    <button
                      type="button"
                      disabled={resettingWeek}
                      onClick={() => setConfirmingReset(false)}
                      className="px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container border border-light-outline-variant text-light-on-surface font-body text-label-sm whitespace-nowrap"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </header>

              {resetResultMsg && (
                <p role="status" className="font-body text-label-sm text-success">
                  {resetResultMsg}
                </p>
              )}
              {resetErrorMsg && (
                <p role="alert" className="font-body text-label-sm text-light-error">
                  {resetErrorMsg}
                </p>
              )}

              {earnings && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
                      <tr>
                        <th className="px-gutter-sm py-gutter-xs font-body text-label-sm text-light-on-surface-variant">
                          Day
                        </th>
                        <th className="px-gutter-sm py-gutter-xs font-body text-label-sm text-light-on-surface-variant text-right">
                          Orders
                        </th>
                        <th className="px-gutter-sm py-gutter-xs font-body text-label-sm text-light-on-surface-variant text-right">
                          Paid
                        </th>
                        <th className="px-gutter-sm py-gutter-xs font-body text-label-sm text-light-on-surface-variant text-right">
                          Revenue
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-light-outline-variant">
                      {earnings.dailyBreakdown.map((day) => (
                        <tr key={day.date}>
                          <td className="px-gutter-sm py-gutter-xs font-body text-body-md text-light-on-surface whitespace-nowrap">
                            {day.label}
                          </td>
                          <td className="px-gutter-sm py-gutter-xs font-mono text-mono-sm text-light-on-surface text-right tabular-nums">
                            {day.ordersCount}
                          </td>
                          <td className="px-gutter-sm py-gutter-xs font-mono text-mono-sm text-light-on-surface text-right tabular-nums">
                            {day.paidCount}
                          </td>
                          <td className="px-gutter-sm py-gutter-xs font-mono text-mono-sm text-success text-right tabular-nums font-semibold">
                            {formatINR(day.revenue, true)}
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-light-surface-container-low font-semibold">
                        <td className="px-gutter-sm py-gutter-xs font-body text-body-md text-light-on-surface">
                          Week Total
                        </td>
                        <td className="px-gutter-sm py-gutter-xs font-mono text-mono-sm text-light-on-surface text-right tabular-nums">
                          {earnings.weekOrders}
                        </td>
                        <td className="px-gutter-sm py-gutter-xs font-mono text-mono-sm text-light-on-surface text-right tabular-nums">
                          {earnings.weekPaidOrders}
                        </td>
                        <td className="px-gutter-sm py-gutter-xs font-mono text-mono-md text-success text-right tabular-nums">
                          {formatINR(earnings.weekRevenue, true)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </section>

          {/* Right Sidebar: Shop Profile + Permanent Shop QR Code + Rate Card Settings */}
          <div className="lg:col-span-4 flex flex-col gap-gutter-lg">
            {/* Shop & Owner Profile Card */}
            <aside
              aria-labelledby="shop-profile-heading"
              className="bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-md flex flex-col gap-gutter-md"
            >
              <header className="border-b border-light-outline-variant pb-gutter-sm">
                <h2 id="shop-profile-heading" className="font-headline text-headline-md text-light-on-surface">
                  Shop &amp; Owner Details
                </h2>
                <p className="font-body text-body-md text-light-on-surface-variant">
                  Displayed on your dashboard and customer QR page.
                </p>
              </header>

              <form onSubmit={(e) => void handleSaveProfile(e)} className="flex flex-col gap-gutter-sm">
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-body text-label-sm text-light-on-surface-variant">
                    Shop Name
                  </span>
                  <input
                    type="text"
                    required
                    value={profileShopName}
                    onChange={(e) => setProfileShopName(e.target.value)}
                    placeholder="Enter shop name"
                    className="w-full px-gutter-sm py-gutter-xs min-h-[40px] rounded-sm bg-light-surface-container-low border border-light-outline font-body text-body-md text-light-on-surface focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                  />
                </label>

                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-body text-label-sm text-light-on-surface-variant">
                    Owner Name
                  </span>
                  <input
                    type="text"
                    required
                    value={profileOwnerName}
                    onChange={(e) => setProfileOwnerName(e.target.value)}
                    placeholder="Enter owner name"
                    className="w-full px-gutter-sm py-gutter-xs min-h-[40px] rounded-sm bg-light-surface-container-low border border-light-outline font-body text-body-md text-light-on-surface focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                  />
                </label>

                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-body text-label-sm text-light-on-surface-variant">
                    Owner Phone Number
                  </span>
                  <div className="relative flex items-center">
                    <span
                      className="absolute left-gutter-sm font-mono text-mono-sm text-light-on-surface-variant pointer-events-none"
                      aria-hidden="true"
                    >
                      +91
                    </span>
                    <input
                      type="tel"
                      inputMode="numeric"
                      value={profileOwnerPhone}
                      onChange={(e) => setProfileOwnerPhone(e.target.value)}
                      placeholder="Enter 10-digit mobile number"
                      className="w-full pl-10 pr-gutter-sm py-gutter-xs min-h-[40px] rounded-sm bg-light-surface-container-low border border-light-outline font-mono text-mono-md text-light-on-surface focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                    />
                  </div>
                </label>

                {profileError && (
                  <p role="alert" className="font-body text-label-sm text-light-error">
                    {profileError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={profileSaving}
                  className="mt-gutter-xs w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-md py-gutter-sm min-h-[42px] rounded-sm bg-light-surface-container-lowest text-light-on-surface border border-light-outline font-body text-label-lg hover:bg-light-surface-container-low disabled:opacity-50 transition-colors duration-100"
                >
                  <span>{profileSaving ? 'Saving...' : 'Save Shop & Owner Details'}</span>
                </button>

                {profileSavedMsg && (
                  <p role="status" className="font-body text-label-sm text-success text-center">
                    Shop &amp; owner details saved.
                  </p>
                )}
              </form>
            </aside>

            <ShopQrCard
              shop={shop}
              onRegenerateQr={onRegenerateQr}
              onOpenCustomerLink={(code) => onOpenCustomerOrder(code)}
            />

            {/* Rate Card & Pricing Settings Panel */}
            <aside
              aria-labelledby="rate-card-heading"
              className="bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-md flex flex-col gap-gutter-md"
            >
              <header className="border-b border-light-outline-variant pb-gutter-sm">
                <h2 id="rate-card-heading" className="font-headline text-headline-md text-light-on-surface">
                  Rate Card Settings
                </h2>
                <p className="font-body text-body-md text-light-on-surface-variant">
                  Changes apply immediately to new customer orders.
                </p>
              </header>

              <form onSubmit={handleSaveRates} className="flex flex-col gap-gutter-sm">
                {(
                  [
                    { key: 'bwSingle', label: 'B&W Single-Sided (₹/pg)', step: '0.5' },
                    { key: 'bwDouble', label: 'B&W Double-Sided (₹/pg)', step: '0.5' },
                    { key: 'colorSingle', label: 'Color Single-Sided (₹/pg)', step: '0.5' },
                    { key: 'colorDouble', label: 'Color Double-Sided (₹/pg)', step: '0.5' },
                  ] as const
                ).map((field) => (
                  <div key={field.key} className="flex items-center justify-between gap-gutter-sm">
                    <label htmlFor={`rate-${field.key}`} className="font-body text-body-md text-light-on-surface">
                      {field.label}
                    </label>
                    <input
                      id={`rate-${field.key}`}
                      type="number"
                      min="0"
                      step={field.step}
                      value={formRates[field.key]}
                      onChange={(e) =>
                        setFormRates((prev) => ({ ...prev, [field.key]: e.target.value }))
                      }
                      className="w-24 px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-low border border-light-outline font-mono text-mono-md text-right tabular-nums focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                    />
                  </div>
                ))}

                <hr className="border-light-outline-variant my-gutter-xs" />

                {(
                  [
                    { key: 'tape', label: 'Tape Binding (₹/copy)', step: '1' },
                    { key: 'spiral', label: 'Spiral Binding (₹/copy)', step: '1' },
                  ] as const
                ).map((field) => (
                  <div key={field.key} className="flex items-center justify-between gap-gutter-sm">
                    <label htmlFor={`rate-${field.key}`} className="font-body text-body-md text-light-on-surface">
                      {field.label}
                    </label>
                    <input
                      id={`rate-${field.key}`}
                      type="number"
                      min="0"
                      step={field.step}
                      value={formRates[field.key]}
                      onChange={(e) =>
                        setFormRates((prev) => ({ ...prev, [field.key]: e.target.value }))
                      }
                      className="w-24 px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-low border border-light-outline font-mono text-mono-md text-right tabular-nums focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                    />
                  </div>
                ))}

                <button
                  type="submit"
                  className="mt-gutter-sm w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-md py-gutter-sm min-h-[44px] rounded-sm bg-light-surface-container-lowest text-light-on-surface border border-light-outline font-body text-label-lg hover:bg-light-surface-container-low transition-colors duration-100"
                >
                  <span>Save Rate Card</span>
                </button>

                {ratesSavedMsg && (
                  <p role="status" className="font-body text-label-sm text-success text-center">
                    Rates updated for all new orders.
                  </p>
                )}
              </form>
            </aside>

          </div>
        </div>
      </main>

      <DocumentPreviewModal
        order={previewOrder}
        ownerToken={ownerToken}
        onClose={() => setPreviewOrder(null)}
      />
    </div>
  );
}
