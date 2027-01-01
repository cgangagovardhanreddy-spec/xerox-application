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

export type FilePrintMode = 'all' | 'custom';
export type FileColorMode = 'bw' | 'color' | 'mixed';
export type FileSidesMode = 'single' | 'double' | 'mixed';

export interface OrderFileItem {
  id: string;
  fileId?: string;
  fileLabel: string; // e.g. #XRX-001A, #XRX-001B
  originalName: string;
  mimeType?: string;
  sizeBytes: number;
  pages: number;
  printMode?: FilePrintMode;
  pageRange?: string; // 'all' or '1-5, 8'
  colorMode?: FileColorMode;
  colorPages?: string; // '' or '1, 5-6'
  sidesMode?: FileSidesMode;
  doubleSidedPages?: string; // '' or '1-4, 7'
  bwPageCount?: number;
  colorPageCount?: number;
  bwSingleCount?: number;
  bwDoubleCount?: number;
  colorSingleCount?: number;
  colorDoubleCount?: number;
  sortOrder: number;
  fileDeletedAt?: string;
}

export interface PrintOrder {
  id: string;
  token: string;
  invoiceId?: string;
  customerName: string;
  customerPhone: string;
  fileName: string;
  fileSizeBytes: number;
  fileSourceLabel: string;
  fileId?: string;
  mimeType?: string;
  files?: OrderFileItem[];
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

export interface HostAccount {
  username: string;
  updatedAt: string;
}

export interface HostOwnerOverview {
  ownerId: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string;
  isPaused: boolean;
  shopName: string;
  shopAddress: string;
  joinedAt: string;
  totalOrders: number;
  activeOrders: number;
  completedOrders: number;
  dbUsageBytes: number;
  fileUsageBytes: number;
  totalUsageMb: number;
}

export interface HostOverviewPayload {
  host: HostAccount;
  databaseTotalBytes: number;
  databaseTotalMb: number;
  filesTotalBytes: number;
  filesTotalMb: number;
  totalOwners: number;
  totalOrders: number;
  owners: HostOwnerOverview[];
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
