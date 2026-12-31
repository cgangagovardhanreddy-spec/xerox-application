export type PrintColor = 'bw' | 'color';
export type PrintSides = 'single' | 'double';
export type PaperSize = 'A4' | 'A3' | 'Legal';
export type BindingType = 'none' | 'staple' | 'tape' | 'spiral';
export type OrderStatus = 'pending' | 'printing' | 'ready' | 'completed';

export interface RateCard {
  bwSingle: number;
  bwDouble: number;
  colorSingle: number;
  colorDouble: number;
  paperMultipliers: Record<PaperSize, number>;
  binding: Record<BindingType, number>;
}

export interface OwnerAccount {
  id: string;
  name: string;
  email: string;
  phone: string;
  createdAt: string;
}

export interface PrintOrder {
  id: string;
  token: string;
  customerName: string;
  customerPhone: string;
  fileName: string;
  fileSizeBytes: number;
  fileSourceLabel: string;
  fileId?: string;
  mimeType?: string;
  pages: number;
  color: PrintColor;
  sides: PrintSides;
  paperSize: PaperSize;
  binding: BindingType;
  copies: number;
  instructions: string;
  neededBy?: string;
  printCost: number;
  bindingCost: number;
  totalCost: number;
  status: OrderStatus;
  createdAt: string;
  paidAt?: string;
  fileDeletedAt?: string;
  paymentMethod?: 'Cash' | 'UPI';
}

export interface DailyEarningsRow {
  date: string;
  label: string;
  ordersCount: number;
  paidCount: number;
  revenue: number;
}

export interface EarningsSummary {
  weekStart: string;
  weekEnd: string;
  todayOrders: number;
  todayPaidOrders: number;
  todayRevenue: number;
  weekOrders: number;
  weekPaidOrders: number;
  weekRevenue: number;
  dailyBreakdown: DailyEarningsRow[];
  lastWeeklyResetKey: string;
}

export interface ShopSettings {
  shopName: string;
  shopAddress: string;
  qrCode: string;
  qrVersion: number;
  counterOpen: boolean;
}

export interface AppState {
  orders: PrintOrder[];
  rateCard: RateCard;
  shop: ShopSettings;
}
