import type {
  AppState,
  BindingType,
  OrderStatus,
  PaperSize,
  PrintColor,
  PrintSides,
  RateCard,
} from '../types';

export const DEFAULT_RATE_CARD: RateCard = {
  bwSingle: 2.0,
  bwDouble: 1.5,
  colorSingle: 10.0,
  colorDouble: 8.0,
  paperMultipliers: {
    A4: 1,
    A3: 2,
    Legal: 1.2,
  },
  binding: {
    none: 0,
    staple: 5,
    tape: 25,
    spiral: 40,
  },
};

export function calculateOrderCost(
  params: {
    pages: number;
    color: PrintColor;
    sides: PrintSides;
    paperSize: PaperSize;
    binding: BindingType;
    copies: number;
  },
  rateCard: RateCard
): { ratePerPage: number; printCost: number; bindingCost: number; totalCost: number } {
  const safePages = Math.max(1, Math.floor(params.pages || 1));
  const safeCopies = Math.max(1, Math.floor(params.copies || 1));
  const baseRate =
    params.color === 'bw'
      ? params.sides === 'single'
        ? rateCard.bwSingle
        : rateCard.bwDouble
      : params.sides === 'single'
        ? rateCard.colorSingle
        : rateCard.colorDouble;
  const ratePerPage = baseRate * (rateCard.paperMultipliers[params.paperSize] ?? 1);
  const printCost = roundCurrency(safePages * ratePerPage * safeCopies);
  const bindingCost = roundCurrency((rateCard.binding[params.binding] ?? 0) * safeCopies);
  const totalCost = roundCurrency(printCost + bindingCost);
  return { ratePerPage, printCost, bindingCost, totalCost };
}

export function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100;
}

export function formatINR(value: number, showDecimals = false): string {
  const rounded = roundCurrency(value);
  if (!showDecimals && Number.isInteger(rounded)) {
    return `₹${rounded.toLocaleString('en-IN')}`;
  }
  return `₹${rounded.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatOrderDateLabel(isoOrDate?: string): string {
  const date = isoOrDate ? new Date(isoOrDate) : new Date();
  if (Number.isNaN(date.getTime())) return 'Today';
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

export const ORDER_STATUS_META: Record<
  OrderStatus,
  {
    label: string;
    shortLabel: string;
    pillClass: string;
    nextStatus?: OrderStatus;
    actionLabel?: string;
    customerNote: string;
  }
> = {
  pending: {
    label: 'Pending',
    shortLabel: 'Pending',
    pillClass: 'bg-light-surface-container text-light-on-surface border border-light-outline-variant',
    nextStatus: 'printing',
    actionLabel: 'Start Printing',
    customerNote: 'Your job is in the queue. Show this token at the counter once ready.',
  },
  printing: {
    label: 'Printing',
    shortLabel: 'Printing',
    pillClass: 'bg-info-container text-on-info-container border border-transparent',
    nextStatus: 'ready',
    actionLabel: 'Mark Ready',
    customerNote: 'Your copies are being printed and finished right now.',
  },
  ready: {
    label: 'Ready for Pickup',
    shortLabel: 'Ready',
    pillClass: 'bg-success-container text-on-success-container border border-transparent',
    nextStatus: 'completed',
    actionLabel: 'Paid at Counter',
    customerNote: 'Ready at the pickup counter! Pay Cash or UPI when collecting.',
  },
  completed: {
    label: 'Completed',
    shortLabel: 'Paid',
    pillClass: 'bg-light-surface-container text-light-on-surface-variant border border-transparent',
    customerNote: 'Collected and paid at counter. Thank you for using QuickCopy Express.',
  },
};

export const BINDING_META: Record<
  BindingType,
  {
    name: string;
    shortBadge: string;
    description: string;
    badgeClass: string;
    popular?: boolean;
  }
> = {
  none: {
    name: 'No Binding (Loose Sheets)',
    shortBadge: 'NO BINDING',
    description: 'Stacked neatly without binding or fasteners',
    badgeClass: 'bg-light-surface-container text-light-on-surface-variant',
  },
  staple: {
    name: 'Corner Staple',
    shortBadge: 'CORNER STAPLE',
    description: 'Heavy-duty top-left staple per copy',
    badgeClass: 'bg-light-surface-container-high text-light-on-surface',
  },
  tape: {
    name: 'Tape Binding',
    shortBadge: 'TAPE BINDING',
    description: 'Cloth spine tape + clear front sheet',
    badgeClass: 'bg-warning-container text-on-warning-container',
    popular: true,
  },
  spiral: {
    name: 'Spiral Binding',
    shortBadge: 'SPIRAL BINDING',
    description: 'Lay-flat PVC coil + transparent covers',
    badgeClass: 'bg-info-container text-on-info-container',
  },
};

export function createInitialState(): AppState {
  return {
    orders: [],
    rateCard: DEFAULT_RATE_CARD,
    shop: {
      shopName: 'QuickCopy Express',
      shopAddress: '',
      qrCode: 'XRX-MAIN',
      qrVersion: 1,
      counterOpen: true,
    },
  };
}

export function formatDeadlineInfo(
  neededBy?: string,
  status?: OrderStatus
): { label: string; isUrgent: boolean; isOverdue: boolean } | null {
  if (!neededBy || status === 'completed') return null;
  const due = new Date(neededBy);
  if (Number.isNaN(due.getTime())) return null;

  const diffMin = Math.round((due.getTime() - Date.now()) / 60000);
  const timeStr = due.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });

  if (diffMin < 0) {
    return { label: `OVERDUE · ${timeStr}`, isUrgent: true, isOverdue: true };
  }
  if (diffMin <= 60) {
    return { label: `DUE IN ${diffMin}m · ${timeStr}`, isUrgent: true, isOverdue: false };
  }
  const now = new Date();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const sameDay = due.toDateString() === now.toDateString();
  const isTomorrow = due.toDateString() === tomorrow.toDateString();
  const dayPrefix = sameDay
    ? 'Today · '
    : isTomorrow
      ? 'Tmrw · '
      : `${due.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} · `;
  return { label: `PRINT BEFORE ${dayPrefix}${timeStr}`, isUrgent: false, isOverdue: false };
}
