import { useMemo, useState } from 'react';
import { BINDING_META, formatINR } from '../lib/store';
import type { EarningsSummary, PrintOrder } from '../types';

interface OwnerEarningsPageProps {
  orders: PrintOrder[];
  earnings: EarningsSummary | null;
  onResetWeek: () => Promise<{ deletedOrders: number; deletedFiles: number }>;
}

type EarningsViewMode = 'day' | 'week';

function getOrderDateKey(order: PrintOrder): string {
  const ref = order.paidAt || order.createdAt;
  const dt = new Date(ref);
  if (Number.isNaN(dt.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(dt);
  const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

function formatPaidTime(iso?: string): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

function getFileRetentionStatus(order: PrintOrder): {
  label: string;
  deleted: boolean;
} {
  if (order.fileDeletedAt || !order.fileId) {
    return { label: 'File deleted', deleted: true };
  }
  if (order.paidAt) {
    const deleteAtMs = new Date(order.paidAt).getTime() + 5 * 60 * 1000;
    const diffMs = deleteAtMs - Date.now();
    if (diffMs <= 0) {
      return { label: 'Deleting file...', deleted: false };
    }
    const mins = Math.ceil(diffMs / 60000);
    return { label: `Deletes in ${mins}m`, deleted: false };
  }
  return { label: 'Scheduled', deleted: false };
}

export function OwnerEarningsPage({
  orders,
  earnings,
  onResetWeek,
}: OwnerEarningsPageProps) {
  const [viewMode, setViewMode] = useState<EarningsViewMode>('day');
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [resettingWeek, setResettingWeek] = useState(false);
  const [resetResultMsg, setResetResultMsg] = useState<string | null>(null);
  const [resetErrorMsg, setResetErrorMsg] = useState<string | null>(null);

  const paidOrders = useMemo(
    () =>
      orders
        .filter((o) => o.status === 'completed')
        .sort(
          (a, b) =>
            new Date(b.paidAt || b.createdAt).getTime() -
            new Date(a.paidAt || a.createdAt).getTime()
        ),
    [orders]
  );

  const paidByDate = useMemo(() => {
    const map = new Map<string, PrintOrder[]>();
    for (const order of paidOrders) {
      const key = getOrderDateKey(order);
      if (!key) continue;
      const list = map.get(key) ?? [];
      list.push(order);
      map.set(key, list);
    }
    return map;
  }, [paidOrders]);

  const handleConfirmResetWeek = async () => {
    setResetErrorMsg(null);
    setResetResultMsg(null);
    setResettingWeek(true);
    try {
      const res = await onResetWeek();
      setConfirmingReset(false);
      setResetResultMsg(
        `Reset complete: cleared ${res.deletedOrders} completed order(s) and ${res.deletedFiles} file(s).`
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

  const renderPaidCustomersTable = (list: PrintOrder[]) => {
    if (list.length === 0) {
      return (
        <p className="px-gutter-md py-gutter-md font-body text-body-md text-light-on-surface-variant text-center">
          No paid customer orders recorded for this period yet.
        </p>
      );
    }

    return (
      <div className="w-full overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
            <tr>
              <th className="px-gutter-md py-gutter-xs font-body text-label-sm text-light-on-surface-variant whitespace-nowrap">
                Token &amp; Customer
              </th>
              <th className="px-gutter-md py-gutter-xs font-body text-label-sm text-light-on-surface-variant whitespace-nowrap">
                Phone Number
              </th>
              <th className="px-gutter-md py-gutter-xs font-body text-label-sm text-light-on-surface-variant whitespace-nowrap">
                Order &amp; File Status
              </th>
              <th className="px-gutter-md py-gutter-xs font-body text-label-sm text-light-on-surface-variant whitespace-nowrap">
                Paid Time
              </th>
              <th className="px-gutter-md py-gutter-xs font-body text-label-sm text-light-on-surface-variant text-right whitespace-nowrap">
                Amount Paid
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-light-outline-variant">
            {list.map((order) => {
              const fileStatus = getFileRetentionStatus(order);
              const bindingMeta = BINDING_META[order.binding];
              return (
                <tr key={order.id} className="hover:bg-light-surface-container-low/60">
                  <td className="px-gutter-md py-gutter-sm align-top">
                    <span className="block font-mono text-mono-sm text-light-primary tabular-nums whitespace-nowrap">
                      {order.token}
                    </span>
                    <span className="block font-body text-title-md text-light-on-surface whitespace-nowrap">
                      {order.customerName}
                    </span>
                  </td>
                  <td className="px-gutter-md py-gutter-sm align-top font-mono text-mono-sm text-light-on-surface tabular-nums whitespace-nowrap">
                    {order.customerPhone}
                  </td>
                  <td className="px-gutter-md py-gutter-sm align-top">
                    <div className="flex flex-wrap items-center gap-gutter-xs">
                      <span className="font-body text-body-md text-light-on-surface break-words">
                        {order.files && order.files.length > 1
                          ? order.files.map((f) => `${f.fileLabel}`).join(', ')
                          : order.fileName}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-body text-[11px] font-semibold whitespace-nowrap ${
                          fileStatus.deleted
                            ? 'bg-light-surface-container text-light-on-surface-variant'
                            : 'bg-warning-container text-on-warning-container'
                        }`}
                      >
                        <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
                          {fileStatus.deleted ? 'delete_outline' : 'auto_delete'}
                        </span>
                        {fileStatus.label}
                      </span>
                    </div>
                    <p className="font-body text-label-sm text-light-on-surface-variant">
                      {order.pages}p · {order.color === 'bw' ? 'B&W' : 'Color'}{' '}
                      {order.sides === 'double' ? 'Double-Sided' : 'Single-Sided'} ·{' '}
                      {order.copies}x · {bindingMeta.shortBadge}
                    </p>
                  </td>
                  <td className="px-gutter-md py-gutter-sm align-top font-mono text-mono-sm text-light-on-surface-variant tabular-nums whitespace-nowrap">
                    {formatPaidTime(order.paidAt || order.createdAt)}
                  </td>
                  <td className="px-gutter-md py-gutter-sm align-top text-right font-mono text-mono-md text-success tabular-nums font-semibold whitespace-nowrap">
                    {formatINR(order.totalCost, true)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-gutter-lg">
      {/* Top Revenue Summary Cards */}
      <section aria-label="Earnings Summary" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-gutter-md">
        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-md flex flex-col justify-between gap-gutter-sm">
          <header className="flex items-baseline justify-between gap-gutter-sm">
            <h2 className="font-headline text-title-lg text-light-on-surface">Today&apos;s Earnings</h2>
            <span className="font-mono text-mono-sm text-light-on-surface-variant">Paid</span>
          </header>
          <div>
            <p className="font-mono text-display-lg text-success tabular-nums">
              {formatINR(earnings ? earnings.todayRevenue : 0, true)}
            </p>
            <p className="font-body text-body-md text-light-on-surface-variant">
              {earnings ? `${earnings.todayPaidOrders} paid customer(s) today` : 'Loading...'}
            </p>
          </div>
        </article>

        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-md flex flex-col justify-between gap-gutter-sm">
          <header className="flex items-baseline justify-between gap-gutter-sm">
            <h2 className="font-headline text-title-lg text-light-on-surface">This Week&apos;s Earnings</h2>
            <span className="font-mono text-mono-sm text-light-on-surface-variant">Mon–Sun</span>
          </header>
          <div>
            <p className="font-mono text-display-lg text-success tabular-nums">
              {formatINR(earnings ? earnings.weekRevenue : 0, true)}
            </p>
            <p className="font-body text-body-md text-light-on-surface-variant">
              {earnings
                ? `${earnings.weekPaidOrders} paid customer(s) · ${earnings.weekStart} to ${earnings.weekEnd}`
                : 'Auto-resets every Monday'}
            </p>
          </div>
        </article>

        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-md flex flex-col justify-between gap-gutter-sm">
          <header className="flex items-baseline justify-between gap-gutter-sm">
            <h2 className="font-headline text-title-lg text-light-on-surface">Data Cleanup</h2>
            <span className="font-mono text-mono-sm text-light-primary">Auto</span>
          </header>
          <div className="flex flex-col gap-gutter-xs">
            <p className="font-body text-body-md text-light-on-surface-variant">
              PDFs delete permanently 5 min after payment. Customer name, phone &amp; amount stay here until weekly reset.
            </p>
            {!confirmingReset ? (
              <button
                type="button"
                onClick={() => {
                  setConfirmingReset(true);
                  setResetErrorMsg(null);
                }}
                className="self-start inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-lowest border border-light-error text-light-error font-body text-label-sm hover:bg-light-error-container/40 transition-colors duration-100 whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
                  delete_sweep
                </span>
                <span>Reset Weekly Data</span>
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-gutter-xs pt-1">
                <button
                  type="button"
                  disabled={resettingWeek}
                  onClick={() => void handleConfirmResetWeek()}
                  className="px-gutter-sm py-gutter-xs rounded-sm bg-light-error text-white font-body text-label-sm hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
                >
                  {resettingWeek ? 'Deleting...' : 'Confirm Permanent Reset'}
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
          </div>
        </article>
      </section>

      {resetResultMsg && (
        <p role="status" className="bg-success-container border border-success/30 rounded-sm px-gutter-md py-gutter-sm font-body text-label-sm text-on-success-container">
          {resetResultMsg}
        </p>
      )}
      {resetErrorMsg && (
        <p role="alert" className="bg-light-error-container border border-light-error rounded-sm px-gutter-md py-gutter-sm font-body text-label-sm text-light-on-error-container">
          {resetErrorMsg}
        </p>
      )}

      {/* Per Day / Per Week Switch */}
      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
        <div>
          <h2 className="font-headline text-headline-md text-light-on-surface">
            Paid Customer Records &amp; Earnings
          </h2>
          <p className="font-body text-body-md text-light-on-surface-variant">
            Every order marked &ldquo;Paid at Counter&rdquo; moves here automatically.
          </p>
        </div>
        <div className="flex items-center gap-1 p-0.5 bg-light-surface-container rounded-sm border border-light-outline-variant">
          <button
            type="button"
            onClick={() => setViewMode('day')}
            className={`px-gutter-md py-1.5 rounded-sm font-body text-label-sm transition-colors duration-100 whitespace-nowrap ${
              viewMode === 'day'
                ? 'bg-light-surface-container-lowest text-light-on-surface border border-light-outline-variant'
                : 'text-light-on-surface-variant hover:text-light-on-surface border border-transparent'
            }`}
          >
            Per Day
          </button>
          <button
            type="button"
            onClick={() => setViewMode('week')}
            className={`px-gutter-md py-1.5 rounded-sm font-body text-label-sm transition-colors duration-100 whitespace-nowrap ${
              viewMode === 'week'
                ? 'bg-light-surface-container-lowest text-light-on-surface border border-light-outline-variant'
                : 'text-light-on-surface-variant hover:text-light-on-surface border border-transparent'
            }`}
          >
            Per Week
          </button>
        </div>
      </div>

      {/* Divided Per Day View */}
      {viewMode === 'day' && (
        <div className="flex flex-col gap-gutter-md">
          {earnings
            ? [...earnings.dailyBreakdown].reverse().map((day) => {
                const dayOrders = paidByDate.get(day.date) ?? [];
                return (
                  <section
                    key={day.date}
                    className="bg-light-surface-container-lowest border border-light-outline-variant rounded overflow-hidden"
                  >
                    <header className="px-gutter-md py-gutter-sm bg-light-surface-container-low border-b border-light-outline-variant flex flex-wrap items-center justify-between gap-gutter-sm">
                      <div className="flex items-center gap-gutter-sm">
                        <h3 className="font-headline text-title-lg text-light-on-surface">
                          {day.label}
                        </h3>
                        <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                          {day.paidCount} paid
                        </span>
                      </div>
                      <span className="font-mono text-mono-lg text-success tabular-nums">
                        {formatINR(day.revenue, true)}
                      </span>
                    </header>
                    {renderPaidCustomersTable(dayOrders)}
                  </section>
                );
              })
            : (
              <p className="font-body text-body-md text-light-on-surface-variant">
                Loading daily earnings...
              </p>
            )}
        </div>
      )}

      {/* Divided Per Week View */}
      {viewMode === 'week' && (
        <div className="flex flex-col gap-gutter-md">
          {earnings && (
            <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded overflow-hidden">
              <header className="px-gutter-md py-gutter-sm bg-light-surface-container-low border-b border-light-outline-variant flex flex-wrap items-center justify-between gap-gutter-sm">
                <h3 className="font-headline text-title-lg text-light-on-surface">
                  Week Breakdown ({earnings.weekStart} to {earnings.weekEnd})
                </h3>
                <span className="font-mono text-mono-lg text-success tabular-nums">
                  {formatINR(earnings.weekRevenue, true)}
                </span>
              </header>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-light-surface-container-low/60 border-b border-light-outline-variant">
                    <tr>
                      <th className="px-gutter-md py-gutter-xs font-body text-label-sm text-light-on-surface-variant">
                        Day
                      </th>
                      <th className="px-gutter-md py-gutter-xs font-body text-label-sm text-light-on-surface-variant text-right">
                        Total Orders
                      </th>
                      <th className="px-gutter-md py-gutter-xs font-body text-label-sm text-light-on-surface-variant text-right">
                        Paid Customers
                      </th>
                      <th className="px-gutter-md py-gutter-xs font-body text-label-sm text-light-on-surface-variant text-right">
                        Revenue
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant">
                    {earnings.dailyBreakdown.map((day) => (
                      <tr key={day.date}>
                        <td className="px-gutter-md py-gutter-xs font-body text-body-md text-light-on-surface whitespace-nowrap">
                          {day.label}
                        </td>
                        <td className="px-gutter-md py-gutter-xs font-mono text-mono-sm text-light-on-surface text-right tabular-nums">
                          {day.ordersCount}
                        </td>
                        <td className="px-gutter-md py-gutter-xs font-mono text-mono-sm text-light-on-surface text-right tabular-nums">
                          {day.paidCount}
                        </td>
                        <td className="px-gutter-md py-gutter-xs font-mono text-mono-sm text-success text-right tabular-nums font-semibold">
                          {formatINR(day.revenue, true)}
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-light-surface-container-low font-semibold">
                      <td className="px-gutter-md py-gutter-sm font-body text-body-md text-light-on-surface">
                        Week Total
                      </td>
                      <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-light-on-surface text-right tabular-nums">
                        {earnings.weekOrders}
                      </td>
                      <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-light-on-surface text-right tabular-nums">
                        {earnings.weekPaidOrders}
                      </td>
                      <td className="px-gutter-md py-gutter-sm font-mono text-mono-md text-success text-right tabular-nums">
                        {formatINR(earnings.weekRevenue, true)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded overflow-hidden">
            <header className="px-gutter-md py-gutter-sm bg-light-surface-container-low border-b border-light-outline-variant flex items-center justify-between gap-gutter-sm">
              <h3 className="font-headline text-title-lg text-light-on-surface">
                All Paid Customers This Week
              </h3>
              <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                {paidOrders.length} total
              </span>
            </header>
            {renderPaidCustomersTable(paidOrders)}
          </section>
        </div>
      )}
    </div>
  );
}
