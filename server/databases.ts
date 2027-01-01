import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Pool, type PoolClient } from 'pg';

export type PrintColor = 'bw' | 'color';
export type PrintSides = 'single' | 'double';
export type PaperSize = 'A4' | 'A3' | 'Legal';
export type BindingType = 'none' | 'staple' | 'tape' | 'spiral';
export type OrderStatus = 'pending' | 'printing' | 'ready' | 'completed';

export interface StoredOwner {
  id: string;
  name: string;
  email: string;
  phone: string;
  isPaused: boolean;
  passwordHash: string;
  createdAt: string;
}

export interface RateCard {
  bwSingle: number;
  bwDouble: number;
  colorSingle: number;
  colorDouble: number;
  paperMultipliers: Record<PaperSize, number>;
  binding: Record<BindingType, number>;
}

export interface ShopSettings {
  shopName: string;
  shopAddress: string;
  qrCode: string;
  qrVersion: number;
  counterOpen: boolean;
}

export interface StoredShop {
  id: string;
  ownerId: string;
  shop: ShopSettings;
  rateCard: RateCard;
  tokenPrefix: string;
  resetTokenDaily: boolean;
  shopTimezone: string;
  lastWeeklyResetKey: string;
}

export interface ShopDatabaseState {
  shop: ShopSettings;
  rateCard: RateCard;
}

export type FilePrintMode = 'all' | 'custom';
export type FileColorMode = 'bw' | 'color' | 'mixed';
export type FileSidesMode = 'single' | 'double' | 'mixed';

export interface OrderFileItem {
  id: string;
  fileId?: string;
  fileLabel: string;
  originalName: string;
  mimeType?: string;
  sizeBytes: number;
  pages: number;
  printMode?: FilePrintMode;
  pageRange?: string;
  colorMode?: FileColorMode;
  colorPages?: string;
  sidesMode?: FileSidesMode;
  doubleSidedPages?: string;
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
  shopId?: string;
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

export interface StoredFileMeta {
  id: string;
  shopId?: string;
  originalName: string;
  storedName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface CreateOrderFileInput {
  fileId: string;
  originalName: string;
  mimeType?: string;
  sizeBytes: number;
  pages: number;
  printMode: FilePrintMode;
  pageRange: string;
  colorMode: FileColorMode;
  colorPages: string;
  sidesMode: FileSidesMode;
  doubleSidedPages: string;
  bwPageCount: number;
  colorPageCount: number;
  bwSingleCount: number;
  bwDoubleCount: number;
  colorSingleCount: number;
  colorDoubleCount: number;
}

export interface CreateOrderInput {
  id: string;
  shopId: string;
  customerName: string;
  customerPhone: string;
  fileId: string;
  fileName: string;
  fileSizeBytes: number;
  fileSourceLabel: string;
  mimeType?: string;
  files: CreateOrderFileInput[];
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
}

export interface StoredHost {
  username: string;
  passwordHash: string;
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
  host: { username: string; updatedAt: string };
  databaseTotalBytes: number;
  databaseTotalMb: number;
  filesTotalBytes: number;
  filesTotalMb: number;
  totalOwners: number;
  totalOrders: number;
  owners: HostOwnerOverview[];
}

const DATABASE_URL = process.env.DATABASE_URL?.trim();
if (!DATABASE_URL) {
  console.warn(
    'Warning: DATABASE_URL is not set. Set DATABASE_URL in .env to connect to PostgreSQL.'
  );
}

const requiresSsl =
  process.env.DB_SSL === 'true' ||
  Boolean(
    DATABASE_URL &&
      (DATABASE_URL.includes('sslmode=require') || DATABASE_URL.includes('.render.com'))
  );

export const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: requiresSsl ? { rejectUnauthorized: false } : undefined,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

const DATA_DIR = path.resolve(process.cwd(), '.data');
export const FILES_STORAGE_DIR = process.env.FILES_DIR
  ? path.resolve(process.env.FILES_DIR)
  : path.join(DATA_DIR, 'files');

function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}

function generateUniqueQrCode(): string {
  return `XRX-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

async function allocateUniqueQrCode(client?: Pool | PoolClient): Promise<string> {
  const db = client ?? pool;
  for (let i = 0; i < 10; i += 1) {
    const code = generateUniqueQrCode();
    const res = await db.query('SELECT 1 FROM quickcopy.shops WHERE UPPER(qr_code) = UPPER($1)', [
      code,
    ]);
    if (!res.rows[0]) return code;
  }
  return `XRX-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
}

/**
 * Automatically backfills any pre-existing single-shop owner, orders, uploaded_files,
 * and token_counters into quickcopy.shops with zero data loss.
 */
async function backfillLegacySingleShop(): Promise<void> {
  const ownersWithoutShop = await pool.query(
    `SELECT o.id
       FROM quickcopy.owners AS o
      LEFT JOIN quickcopy.shops AS s ON s.owner_id = o.id
      WHERE s.id IS NULL
      ORDER BY o.created_at ASC`
  );

  if (ownersWithoutShop.rows.length > 0) {
    const [legacyShopRes, legacyRateRes] = await Promise.all([
      pool.query('SELECT * FROM quickcopy.shop_settings WHERE id = 1'),
      pool.query('SELECT * FROM quickcopy.rate_card WHERE id = 1'),
    ]);
    const legacyShop = legacyShopRes.rows[0];
    const legacyRate = legacyRateRes.rows[0];

    for (let i = 0; i < ownersWithoutShop.rows.length; i += 1) {
      const ownerId = String(ownersWithoutShop.rows[i].id);
      const shopId = `shp-${crypto.randomUUID()}`;
      let qrCode =
        i === 0 && legacyShop?.qr_code
          ? String(legacyShop.qr_code)
          : await allocateUniqueQrCode();

      // Guard in case the legacy QR code already exists
      const existsQr = await pool.query(
        'SELECT 1 FROM quickcopy.shops WHERE UPPER(qr_code) = UPPER($1)',
        [qrCode]
      );
      if (existsQr.rows[0]) {
        qrCode = await allocateUniqueQrCode();
      }

      await pool.query(
        `INSERT INTO quickcopy.shops (
           id, owner_id, shop_name, shop_address, qr_code, qr_version, counter_open,
           token_prefix, reset_token_daily, shop_timezone, last_weekly_reset_key,
           bw_single, bw_double, color_single, color_double,
           paper_a4, paper_a3, paper_legal,
           binding_none, binding_staple, binding_tape, binding_spiral
         )
         VALUES (
           $1, $2, $3, $4, $5, $6, $7,
           $8, $9, $10, $11,
           $12, $13, $14, $15,
           $16, $17, $18,
           $19, $20, $21, $22
         )
         ON CONFLICT (owner_id) DO NOTHING`,
        [
          shopId,
          ownerId,
          i === 0 ? String(legacyShop?.shop_name ?? 'QuickCopy Express') : 'QuickCopy Express',
          i === 0 ? String(legacyShop?.shop_address ?? '') : '',
          qrCode,
          i === 0 ? Number(legacyShop?.qr_version ?? 1) : 1,
          i === 0 ? Boolean(legacyShop?.counter_open ?? true) : true,
          String(legacyShop?.token_prefix ?? 'XRX'),
          Boolean(legacyShop?.reset_token_daily ?? false),
          String(legacyShop?.shop_timezone ?? 'Asia/Kolkata'),
          i === 0 ? String(legacyShop?.last_weekly_reset_key ?? '') : '',
          Number(legacyRate?.bw_single ?? 2),
          Number(legacyRate?.bw_double ?? 1.5),
          Number(legacyRate?.color_single ?? 10),
          Number(legacyRate?.color_double ?? 8),
          Number(legacyRate?.paper_a4 ?? 1),
          Number(legacyRate?.paper_a3 ?? 2),
          Number(legacyRate?.paper_legal ?? 1.2),
          Number(legacyRate?.binding_none ?? 0),
          Number(legacyRate?.binding_staple ?? 5),
          Number(legacyRate?.binding_tape ?? 25),
          Number(legacyRate?.binding_spiral ?? 40),
        ]
      );
    }
  }

  // Attach any orphaned legacy orders/files/counters to the earliest shop
  const firstShopRes = await pool.query(
    'SELECT id FROM quickcopy.shops ORDER BY created_at ASC LIMIT 1'
  );
  const firstShopId = firstShopRes.rows[0]?.id ? String(firstShopRes.rows[0].id) : null;
  if (!firstShopId) return;

  await pool.query(
    'UPDATE quickcopy.orders SET shop_id = $1 WHERE shop_id IS NULL',
    [firstShopId]
  );
  await pool.query(
    'UPDATE quickcopy.uploaded_files SET shop_id = $1 WHERE shop_id IS NULL',
    [firstShopId]
  );

  // Copy legacy token_counters into shop_token_counters if missing
  await pool.query(
    `INSERT INTO quickcopy.shop_token_counters (shop_id, counter_date, last_value, updated_at)
     SELECT $1, counter_date, last_value, updated_at
       FROM quickcopy.token_counters
     ON CONFLICT (shop_id, counter_date) DO NOTHING`,
    [firstShopId]
  );
}

export async function initDatabase(): Promise<void> {
  if (!process.env.DATABASE_URL?.trim()) {
    throw new Error(
      'Missing DATABASE_URL environment variable. Add your PostgreSQL connection string to .env.'
    );
  }
  const migrationPath = path.resolve(
    process.cwd(),
    'database',
    'migrations',
    '004_full_app_schema.sql'
  );
  const sql = fs.readFileSync(migrationPath, 'utf8');
  await pool.query(sql);
  await backfillLegacySingleShop();
  await pool.query('DELETE FROM quickcopy.owner_sessions WHERE expires_at <= NOW()');
  await pool.query('DELETE FROM quickcopy.host_sessions WHERE expires_at <= NOW()');
}

export async function closeDatabase(): Promise<void> {
  await pool.end();
}

function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function mapOwnerRow(row: Record<string, unknown>): StoredOwner {
  return {
    id: String(row.id),
    name: String(row.name),
    email: String(row.email),
    phone: String(row.phone ?? ''),
    isPaused: Boolean(row.is_paused),
    passwordHash: String(row.password_hash ?? ''),
    createdAt: new Date(row.created_at as string | Date).toISOString(),
  };
}

function mapStoredShopRow(row: Record<string, unknown>): StoredShop {
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    shop: {
      shopName: String(row.shop_name),
      shopAddress: String(row.shop_address ?? ''),
      qrCode: String(row.qr_code),
      qrVersion: Number(row.qr_version),
      counterOpen: Boolean(row.counter_open),
    },
    rateCard: {
      bwSingle: Number(row.bw_single),
      bwDouble: Number(row.bw_double),
      colorSingle: Number(row.color_single),
      colorDouble: Number(row.color_double),
      paperMultipliers: {
        A4: Number(row.paper_a4),
        A3: Number(row.paper_a3),
        Legal: Number(row.paper_legal),
      },
      binding: {
        none: Number(row.binding_none),
        staple: Number(row.binding_staple),
        tape: Number(row.binding_tape),
        spiral: Number(row.binding_spiral),
      },
    },
    tokenPrefix: String(row.token_prefix || 'XRX'),
    resetTokenDaily: Boolean(row.reset_token_daily),
    shopTimezone: String(row.shop_timezone || 'Asia/Kolkata'),
    lastWeeklyResetKey: String(row.last_weekly_reset_key || ''),
  };
}

function formatFallbackInvoiceId(token: string, businessDate?: unknown): string {
  const cleanToken = String(token || '').replace(/[^A-Z0-9-]/gi, '').toUpperCase();
  const datePart =
    businessDate instanceof Date
      ? businessDate.toISOString().slice(0, 10).replace(/-/g, '')
      : typeof businessDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(businessDate)
        ? businessDate.slice(0, 10).replace(/-/g, '')
        : '';
  return datePart ? `INV-${datePart}-${cleanToken}` : `INV-${cleanToken}`;
}

function mapOrderRow(row: Record<string, unknown>): PrintOrder {
  const token = String(row.token);
  const storedInvoiceId = row.invoice_id ? String(row.invoice_id).trim() : '';
  return {
    id: String(row.id),
    shopId: row.shop_id ? String(row.shop_id) : undefined,
    token,
    invoiceId: storedInvoiceId || formatFallbackInvoiceId(token, row.business_date),
    customerName: String(row.customer_name),
    customerPhone: String(row.customer_phone),
    fileName: String(row.file_name),
    fileSizeBytes: Number(row.file_size_bytes),
    fileSourceLabel: String(row.file_source_label),
    fileId: row.file_id ? String(row.file_id) : undefined,
    mimeType: row.mime_type ? String(row.mime_type) : undefined,
    pages: Number(row.pages),
    color: row.color as PrintColor,
    sides: row.sides as PrintSides,
    paperSize: row.paper_size as PaperSize,
    binding: row.binding as BindingType,
    copies: Number(row.copies),
    instructions: String(row.instructions ?? ''),
    neededBy: row.needed_by
      ? new Date(row.needed_by as string | Date).toISOString()
      : undefined,
    printCost: Number(row.print_cost),
    bindingCost: Number(row.binding_cost),
    totalCost: Number(row.total_cost),
    status: row.status as OrderStatus,
    createdAt: new Date(row.created_at as string | Date).toISOString(),
    paidAt: row.paid_at
      ? new Date(row.paid_at as string | Date).toISOString()
      : undefined,
    fileDeletedAt: row.file_deleted_at
      ? new Date(row.file_deleted_at as string | Date).toISOString()
      : undefined,
    paymentMethod: row.payment_method
      ? (row.payment_method as 'Cash' | 'UPI')
      : undefined,
  };
}

function mapOrderFileRow(row: Record<string, unknown>): OrderFileItem {
  return {
    id: String(row.id),
    fileId: row.file_id ? String(row.file_id) : undefined,
    fileLabel: String(row.file_label),
    originalName: String(row.original_name),
    mimeType: row.mime_type ? String(row.mime_type) : undefined,
    sizeBytes: Number(row.size_bytes),
    pages: Number(row.pages),
    printMode: (row.print_mode as FilePrintMode) || 'all',
    pageRange: String(row.page_range || 'all'),
    colorMode: (row.color_mode as FileColorMode) || 'bw',
    colorPages: String(row.color_pages || ''),
    sidesMode: (row.sides_mode as FileSidesMode) || 'double',
    doubleSidedPages: String(row.double_sided_pages || ''),
    bwPageCount: Number(row.bw_page_count ?? 0),
    colorPageCount: Number(row.color_page_count ?? 0),
    bwSingleCount: Number(row.bw_single_count ?? 0),
    bwDoubleCount: Number(row.bw_double_count ?? 0),
    colorSingleCount: Number(row.color_single_count ?? 0),
    colorDoubleCount: Number(row.color_double_count ?? 0),
    sortOrder: Number(row.sort_order),
    fileDeletedAt: row.file_deleted_at
      ? new Date(row.file_deleted_at as string | Date).toISOString()
      : undefined,
  };
}

function mapFileMetaRow(row: Record<string, unknown>): StoredFileMeta {
  return {
    id: String(row.id),
    shopId: row.shop_id ? String(row.shop_id) : undefined,
    originalName: String(row.original_name),
    storedName: String(row.stored_name),
    mimeType: String(row.mime_type),
    sizeBytes: Number(row.size_bytes),
    createdAt: new Date(row.created_at as string | Date).toISOString(),
  };
}

// ---------------------------------------------------------------------------
// 1. Owner Accounts Repository (quickcopy.owners)
// ---------------------------------------------------------------------------
export const ownersDb = {
  async hasAny(): Promise<boolean> {
    const res = await pool.query('SELECT EXISTS (SELECT 1 FROM quickcopy.owners) AS exists');
    return Boolean(res.rows[0]?.exists);
  },

  async findById(id: string): Promise<StoredOwner | null> {
    const res = await pool.query('SELECT * FROM quickcopy.owners WHERE id = $1 LIMIT 1', [id]);
    return res.rows[0] ? mapOwnerRow(res.rows[0]) : null;
  },

  async findByEmail(email: string): Promise<StoredOwner | null> {
    const res = await pool.query(
      'SELECT * FROM quickcopy.owners WHERE LOWER(email) = LOWER($1) LIMIT 1',
      [email]
    );
    return res.rows[0] ? mapOwnerRow(res.rows[0]) : null;
  },

  async createWithShop(params: {
    owner: Omit<StoredOwner, 'isPaused'>;
    shopName: string;
    shopAddress: string;
  }): Promise<{ owner: StoredOwner; shop: StoredShop }> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const ownerRes = await client.query(
        `INSERT INTO quickcopy.owners (id, name, email, phone, is_paused, password_hash, created_at)
         VALUES ($1, $2, $3, $4, FALSE, $5, $6)
         RETURNING *`,
        [
          params.owner.id,
          params.owner.name,
          params.owner.email,
          params.owner.phone,
          params.owner.passwordHash,
          params.owner.createdAt,
        ]
      );
      const qrCode = await allocateUniqueQrCode(client);
      const shopId = `shp-${crypto.randomUUID()}`;
      const shopRes = await client.query(
        `INSERT INTO quickcopy.shops (id, owner_id, shop_name, shop_address, qr_code)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [shopId, params.owner.id, params.shopName, params.shopAddress, qrCode]
      );
      await client.query('COMMIT');
      return {
        owner: mapOwnerRow(ownerRes.rows[0]),
        shop: mapStoredShopRow(shopRes.rows[0]),
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  },

  async updateProfile(
    id: string,
    profile: { name: string; phone: string }
  ): Promise<StoredOwner | null> {
    const res = await pool.query(
      `UPDATE quickcopy.owners
          SET name = $2,
              phone = $3
        WHERE id = $1
        RETURNING *`,
      [id, profile.name, profile.phone]
    );
    return res.rows[0] ? mapOwnerRow(res.rows[0]) : null;
  },

  async setPaused(id: string, paused: boolean): Promise<StoredOwner | null> {
    const res = await pool.query(
      `UPDATE quickcopy.owners
          SET is_paused = $2
        WHERE id = $1
        RETURNING *`,
      [id, paused]
    );
    if (paused) {
      await pool.query('DELETE FROM quickcopy.owner_sessions WHERE owner_id = $1', [id]);
    }
    return res.rows[0] ? mapOwnerRow(res.rows[0]) : null;
  },

  async deleteById(id: string): Promise<boolean> {
    const storedNames: string[] = [];
    const client = await pool.connect();
    let deleted = false;
    try {
      await client.query('BEGIN');
      const shopRes = await client.query(
        'SELECT id FROM quickcopy.shops WHERE owner_id = $1',
        [id]
      );
      const shopId = shopRes.rows[0]?.id ? String(shopRes.rows[0].id) : null;
      if (shopId) {
        const filesRes = await client.query(
          'SELECT stored_name FROM quickcopy.uploaded_files WHERE shop_id = $1',
          [shopId]
        );
        for (const row of filesRes.rows) {
          if (row.stored_name) storedNames.push(String(row.stored_name));
        }
      }
      // Cascades owner_sessions -> shops -> orders -> order_files -> uploaded_files -> shop_token_counters
      const res = await client.query('DELETE FROM quickcopy.owners WHERE id = $1', [id]);
      deleted = (res.rowCount ?? 0) > 0;
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    for (const storedName of storedNames) {
      filesDb.deleteStoredBinary(storedName);
    }
    return deleted;
  },
};

// ---------------------------------------------------------------------------
// 2. Owner Sessions Repository (quickcopy.owner_sessions)
// ---------------------------------------------------------------------------
export const sessionsDb = {
  async create(ownerId: string, ttlMs: number): Promise<string> {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashSessionToken(rawToken);
    const expiresAt = new Date(Date.now() + ttlMs);
    await pool.query(
      `INSERT INTO quickcopy.owner_sessions (token_hash, owner_id, expires_at)
       VALUES ($1, $2, $3)`,
      [tokenHash, ownerId, expiresAt]
    );
    return rawToken;
  },

  async findOwnerByToken(rawToken: string): Promise<StoredOwner | null> {
    const tokenHash = hashSessionToken(rawToken);
    const res = await pool.query(
      `SELECT o.*
         FROM quickcopy.owner_sessions AS s
         JOIN quickcopy.owners AS o ON o.id = s.owner_id
        WHERE s.token_hash = $1
          AND s.expires_at > NOW()
          AND o.is_paused = FALSE
        LIMIT 1`,
      [tokenHash]
    );
    return res.rows[0] ? mapOwnerRow(res.rows[0]) : null;
  },

  async deleteByToken(rawToken: string): Promise<void> {
    const tokenHash = hashSessionToken(rawToken);
    await pool.query('DELETE FROM quickcopy.owner_sessions WHERE token_hash = $1', [tokenHash]);
  },
};

// ---------------------------------------------------------------------------
// 3. Multi-Shop Repository (quickcopy.shops)
// ---------------------------------------------------------------------------
export const shopDb = {
  async findByOwnerId(ownerId: string): Promise<StoredShop | null> {
    const res = await pool.query(
      'SELECT * FROM quickcopy.shops WHERE owner_id = $1 LIMIT 1',
      [ownerId]
    );
    return res.rows[0] ? mapStoredShopRow(res.rows[0]) : null;
  },

  async findByQrCode(qrCode: string): Promise<StoredShop | null> {
    const res = await pool.query(
      'SELECT * FROM quickcopy.shops WHERE UPPER(qr_code) = UPPER($1) LIMIT 1',
      [qrCode]
    );
    return res.rows[0] ? mapStoredShopRow(res.rows[0]) : null;
  },

  async findById(shopId: string): Promise<StoredShop | null> {
    const res = await pool.query('SELECT * FROM quickcopy.shops WHERE id = $1 LIMIT 1', [shopId]);
    return res.rows[0] ? mapStoredShopRow(res.rows[0]) : null;
  },

  async ensureShopForOwner(ownerId: string): Promise<StoredShop> {
    const existing = await this.findByOwnerId(ownerId);
    if (existing) return existing;
    const qrCode = await allocateUniqueQrCode();
    const res = await pool.query(
      `INSERT INTO quickcopy.shops (id, owner_id, shop_name, shop_address, qr_code)
       VALUES ($1, $2, 'QuickCopy Express', '', $3)
       RETURNING *`,
      [`shp-${crypto.randomUUID()}`, ownerId, qrCode]
    );
    return mapStoredShopRow(res.rows[0]);
  },

  async saveRateCard(shopId: string, rateCard: RateCard): Promise<ShopDatabaseState> {
    const res = await pool.query(
      `UPDATE quickcopy.shops
          SET bw_single = $2,
              bw_double = $3,
              color_single = $4,
              color_double = $5,
              paper_a4 = $6,
              paper_a3 = $7,
              paper_legal = $8,
              binding_none = $9,
              binding_staple = $10,
              binding_tape = $11,
              binding_spiral = $12
        WHERE id = $1
        RETURNING *`,
      [
        shopId,
        rateCard.bwSingle,
        rateCard.bwDouble,
        rateCard.colorSingle,
        rateCard.colorDouble,
        rateCard.paperMultipliers.A4,
        rateCard.paperMultipliers.A3,
        rateCard.paperMultipliers.Legal,
        rateCard.binding.none,
        rateCard.binding.staple,
        rateCard.binding.tape,
        rateCard.binding.spiral,
      ]
    );
    const mapped = mapStoredShopRow(res.rows[0]);
    return { shop: mapped.shop, rateCard: mapped.rateCard };
  },

  async setShopDetails(
    shopId: string,
    details: { shopName: string; shopAddress?: string }
  ): Promise<ShopDatabaseState> {
    const res =
      details.shopAddress !== undefined
        ? await pool.query(
            `UPDATE quickcopy.shops
                SET shop_name = $2,
                    shop_address = $3
              WHERE id = $1
              RETURNING *`,
            [shopId, details.shopName, details.shopAddress]
          )
        : await pool.query(
            'UPDATE quickcopy.shops SET shop_name = $2 WHERE id = $1 RETURNING *',
            [shopId, details.shopName]
          );
    const mapped = mapStoredShopRow(res.rows[0]);
    return { shop: mapped.shop, rateCard: mapped.rateCard };
  },

  async setCounterOpen(shopId: string, counterOpen: boolean): Promise<ShopDatabaseState> {
    const res = await pool.query(
      'UPDATE quickcopy.shops SET counter_open = $2 WHERE id = $1 RETURNING *',
      [shopId, counterOpen]
    );
    const mapped = mapStoredShopRow(res.rows[0]);
    return { shop: mapped.shop, rateCard: mapped.rateCard };
  },

  async regenerateQr(shopId: string): Promise<ShopDatabaseState> {
    const nextCode = await allocateUniqueQrCode();
    const res = await pool.query(
      `UPDATE quickcopy.shops
          SET qr_version = qr_version + 1,
              qr_code = $2
        WHERE id = $1
        RETURNING *`,
      [shopId, nextCode]
    );
    const mapped = mapStoredShopRow(res.rows[0]);
    return { shop: mapped.shop, rateCard: mapped.rateCard };
  },
};

// ---------------------------------------------------------------------------
// 4. Orders Repository (strictly scoped by shop_id)
// ---------------------------------------------------------------------------
async function allocateTokenInTx(
  client: PoolClient,
  shopId: string
): Promise<{ token: string; businessDate: string }> {
  const cfgRes = await client.query(
    `SELECT token_prefix,
            reset_token_daily,
            (NOW() AT TIME ZONE shop_timezone)::DATE::TEXT AS business_date
       FROM quickcopy.shops
      WHERE id = $1`,
    [shopId]
  );
  const cfg = cfgRes.rows[0];
  const prefix = String(cfg?.token_prefix || 'XRX');
  const resetDaily = Boolean(cfg?.reset_token_daily);
  const businessDate = String(cfg?.business_date);
  const counterKey = resetDaily ? businessDate : '1970-01-01';

  const counterRes = await client.query(
    `INSERT INTO quickcopy.shop_token_counters (shop_id, counter_date, last_value, updated_at)
     VALUES ($1, $2::DATE, 1, NOW())
     ON CONFLICT (shop_id, counter_date)
     DO UPDATE SET
       last_value = quickcopy.shop_token_counters.last_value + 1,
       updated_at = NOW()
     RETURNING last_value`,
    [shopId, counterKey]
  );

  const seq = Number(counterRes.rows[0].last_value);
  const token = `#${prefix}-${String(seq).padStart(3, '0')}`;
  return { token, businessDate };
}

async function attachOrderFiles(orders: PrintOrder[]): Promise<PrintOrder[]> {
  if (orders.length === 0) return orders;
  const orderIds = orders.map((o) => o.id);
  const res = await pool.query(
    `SELECT *
       FROM quickcopy.order_files
      WHERE order_id = ANY($1::TEXT[])
      ORDER BY sort_order ASC`,
    [orderIds]
  );

  const byOrder = new Map<string, OrderFileItem[]>();
  for (const row of res.rows) {
    const orderId = String(row.order_id);
    const list = byOrder.get(orderId) ?? [];
    list.push(mapOrderFileRow(row));
    byOrder.set(orderId, list);
  }

  return orders.map((order) => {
    const attached = byOrder.get(order.id);
    if (attached && attached.length > 0) {
      return { ...order, files: attached };
    }
    return {
      ...order,
      files: [
        {
          id: `legacy-${order.id}`,
          fileId: order.fileId,
          fileLabel: `${order.token}A`,
          originalName: order.fileName,
          mimeType: order.mimeType,
          sizeBytes: order.fileSizeBytes,
          pages: order.pages,
          sortOrder: 0,
          fileDeletedAt: order.fileDeletedAt,
        },
      ],
    };
  });
}

export const ordersDb = {
  async getAllByShop(shopId: string): Promise<PrintOrder[]> {
    const res = await pool.query(
      `SELECT *
         FROM quickcopy.orders
        WHERE shop_id = $1
        ORDER BY
          CASE status
            WHEN 'printing' THEN 0
            WHEN 'pending'  THEN 0
            WHEN 'ready'    THEN 1
            ELSE 2
          END,
          CASE WHEN status IN ('pending', 'printing') THEN needed_by ELSE NULL END ASC NULLS LAST,
          created_at DESC`,
      [shopId]
    );
    return attachOrderFiles(res.rows.map(mapOrderRow));
  },

  async countActiveByShop(shopId: string): Promise<number> {
    const res = await pool.query(
      `SELECT COUNT(*)::INTEGER AS count
         FROM quickcopy.orders
        WHERE shop_id = $1
          AND status <> 'completed'`,
      [shopId]
    );
    return Number(res.rows[0]?.count ?? 0);
  },

  async findByTokenAndShop(token: string, shopId: string): Promise<PrintOrder | null> {
    const res = await pool.query(
      `SELECT * FROM quickcopy.orders
        WHERE shop_id = $2
          AND UPPER(token) = UPPER($1)
        ORDER BY created_at DESC
        LIMIT 1`,
      [token, shopId]
    );
    if (!res.rows[0]) return null;
    const [order] = await attachOrderFiles([mapOrderRow(res.rows[0])]);
    return order;
  },

  async findByIdAndShop(id: string, shopId: string): Promise<PrintOrder | null> {
    const res = await pool.query(
      'SELECT * FROM quickcopy.orders WHERE id = $1 AND shop_id = $2 LIMIT 1',
      [id, shopId]
    );
    if (!res.rows[0]) return null;
    const [order] = await attachOrderFiles([mapOrderRow(res.rows[0])]);
    return order;
  },

  async createWithToken(input: CreateOrderInput): Promise<PrintOrder> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { token, businessDate } = await allocateTokenInTx(client, input.shopId);
      const invoiceId = formatFallbackInvoiceId(token, businessDate);

      // Claim uploaded files under this shop_id (prevents cross-shop file hijacking)
      const fileIds = input.files.map((f) => f.fileId);
      const claimRes = await client.query(
        `UPDATE quickcopy.uploaded_files
            SET shop_id = $1
          WHERE id = ANY($2::TEXT[])
            AND (shop_id IS NULL OR shop_id = $1)
          RETURNING id`,
        [input.shopId, fileIds]
      );
      if (claimRes.rowCount !== fileIds.length) {
        throw new Error('One or more uploaded documents belong to another shop or are unavailable.');
      }

      const res = await client.query(
        `INSERT INTO quickcopy.orders (
           id, shop_id, token, invoice_id, business_date, customer_name, customer_phone,
           file_id, file_name, file_size_bytes, file_source_label, mime_type,
           pages, color, sides, paper_size, binding, copies,
           instructions, needed_by, print_cost, binding_cost, total_cost,
           status
         )
         VALUES (
           $1, $2, $3, $4, $5::DATE, $6, $7,
           $8, $9, $10, $11, $12,
           $13, $14, $15, $16, $17, $18,
           $19, $20, $21, $22, $23,
           'pending'
         )
         RETURNING *`,
        [
          input.id,
          input.shopId,
          token,
          invoiceId,
          businessDate,
          input.customerName,
          input.customerPhone,
          input.fileId,
          input.fileName,
          input.fileSizeBytes,
          input.fileSourceLabel,
          input.mimeType ?? null,
          input.pages,
          input.color,
          input.sides,
          input.paperSize,
          input.binding,
          input.copies,
          input.instructions,
          input.neededBy ?? null,
          input.printCost,
          input.bindingCost,
          input.totalCost,
        ]
      );

      const insertedFiles: OrderFileItem[] = [];
      for (let idx = 0; idx < input.files.length; idx += 1) {
        const f = input.files[idx];
        const letter = String.fromCharCode(65 + idx);
        const fileLabel = `${token}${letter}`;
        const ofRes = await client.query(
          `INSERT INTO quickcopy.order_files (
             id, order_id, file_id, file_label, original_name,
             mime_type, size_bytes, pages, print_mode, page_range,
             color_mode, color_pages, sides_mode, double_sided_pages,
             bw_page_count, color_page_count,
             bw_single_count, bw_double_count, color_single_count, color_double_count,
             sort_order
           )
           VALUES (
             $1, $2, $3, $4, $5,
             $6, $7, $8, $9, $10,
             $11, $12, $13, $14,
             $15, $16,
             $17, $18, $19, $20,
             $21
           )
           RETURNING *`,
          [
            `of-${crypto.randomUUID()}`,
            input.id,
            f.fileId,
            fileLabel,
            f.originalName,
            f.mimeType ?? null,
            f.sizeBytes,
            f.pages,
            f.printMode,
            f.pageRange,
            f.colorMode,
            f.colorPages,
            f.sidesMode,
            f.doubleSidedPages,
            f.bwPageCount,
            f.colorPageCount,
            f.bwSingleCount,
            f.bwDoubleCount,
            f.colorSingleCount,
            f.colorDoubleCount,
            idx,
          ]
        );
        insertedFiles.push(mapOrderFileRow(ofRes.rows[0]));
      }

      await client.query('COMMIT');
      return { ...mapOrderRow(res.rows[0]), files: insertedFiles };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  },

  async advanceStatus(
    id: string,
    shopId: string,
    nextStatus: OrderStatus
  ): Promise<PrintOrder | null> {
    const paidAt = nextStatus === 'completed' ? new Date().toISOString() : null;
    const res = await pool.query(
      `UPDATE quickcopy.orders
          SET status = $3,
              paid_at = COALESCE($4::TIMESTAMPTZ, paid_at)
        WHERE id = $1
          AND shop_id = $2
        RETURNING *`,
      [id, shopId, nextStatus, paidAt]
    );
    if (!res.rows[0]) return null;
    const [order] = await attachOrderFiles([mapOrderRow(res.rows[0])]);
    return order;
  },
};

// ---------------------------------------------------------------------------
// 5. Uploaded Files Repository (quickcopy.uploaded_files + disk)
// ---------------------------------------------------------------------------
const ALLOWED_EXTENSIONS = new Set(['.pdf', '.doc', '.docx', '.jpg', '.jpeg', '.png', '.webp']);

function sanitizeDisplayFileName(raw: string): string {
  const base = path.basename(raw).replace(/[\r\n\t\0]/g, '').trim();
  return base.slice(0, 120) || 'document';
}

export const filesDb = {
  async findMetaById(id: string): Promise<StoredFileMeta | null> {
    const res = await pool.query(
      'SELECT * FROM quickcopy.uploaded_files WHERE id = $1 LIMIT 1',
      [id]
    );
    return res.rows[0] ? mapFileMetaRow(res.rows[0]) : null;
  },

  async findOrderFileLabel(fileId: string): Promise<string | null> {
    const res = await pool.query(
      'SELECT file_label FROM quickcopy.order_files WHERE file_id = $1 LIMIT 1',
      [fileId]
    );
    return res.rows[0]?.file_label ? String(res.rows[0].file_label) : null;
  },

  async saveFileBuffer(params: {
    shopId?: string | null;
    originalName: string;
    mimeType: string;
    buffer: Buffer;
  }): Promise<StoredFileMeta> {
    ensureDir(FILES_STORAGE_DIR);
    const cleanName = sanitizeDisplayFileName(params.originalName);
    const rawExt = path.extname(cleanName).toLowerCase();
    const safeExt = ALLOWED_EXTENSIONS.has(rawExt) ? rawExt : '';
    if (!safeExt) {
      throw new Error('Only PDF, DOCX, JPG, PNG, and WEBP files are allowed.');
    }

    const id = `file-${crypto.randomUUID()}`;
    const storedName = `${id}${safeExt}`;
    const resolvedPath = path.resolve(FILES_STORAGE_DIR, storedName);
    if (!resolvedPath.startsWith(FILES_STORAGE_DIR + path.sep)) {
      throw new Error('Invalid file storage path.');
    }

    fs.writeFileSync(resolvedPath, params.buffer, { mode: 0o600 });
    try {
      const res = await pool.query(
        `INSERT INTO quickcopy.uploaded_files (id, shop_id, original_name, stored_name, mime_type, size_bytes)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [id, params.shopId ?? null, cleanName, storedName, params.mimeType, params.buffer.length]
      );
      return mapFileMetaRow(res.rows[0]);
    } catch (err) {
      fs.rmSync(resolvedPath, { force: true });
      throw err;
    }
  },

  resolveSafePath(meta: StoredFileMeta): string | null {
    const safeBase = path.basename(meta.storedName);
    const resolvedPath = path.resolve(FILES_STORAGE_DIR, safeBase);
    if (!resolvedPath.startsWith(FILES_STORAGE_DIR + path.sep)) {
      return null;
    }
    if (!fs.existsSync(resolvedPath)) {
      return null;
    }
    return resolvedPath;
  },

  deleteStoredBinary(storedName: string): void {
    const safeBase = path.basename(storedName);
    const resolvedPath = path.resolve(FILES_STORAGE_DIR, safeBase);
    if (!resolvedPath.startsWith(FILES_STORAGE_DIR + path.sep)) {
      return;
    }
    fs.rmSync(resolvedPath, { force: true });
  },
};

// ---------------------------------------------------------------------------
// 6. Retention & Earnings Utilities (5-min file purge + per-shop daily/weekly)
// ---------------------------------------------------------------------------
const FILE_RETENTION_MINUTES = 5;

function getShopTimezoneDate(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

function getMondayKey(dateStr: string): string {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  const day = dt.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

function addDays(dateStr: string, days: number): string {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function formatDayLabel(dateStr: string): string {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  return dt.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
  });
}

function statsNumber(n: number): number {
  return Math.round(n * 100) / 100;
}

export async function purgeExpiredPaidFiles(): Promise<number> {
  const client = await pool.connect();
  const storedNamesSet = new Set<string>();

  try {
    await client.query('BEGIN');

    const expiredOrdersRes = await client.query(
      `SELECT o.id AS order_id, o.file_id
         FROM quickcopy.orders AS o
        WHERE o.status = 'completed'
          AND o.paid_at IS NOT NULL
          AND o.paid_at <= NOW() - ($1::INTEGER * INTERVAL '1 minute')
          AND (
            o.file_id IS NOT NULL
            OR o.file_deleted_at IS NULL
            OR EXISTS (
              SELECT 1 FROM quickcopy.order_files AS of2
               WHERE of2.order_id = o.id AND of2.file_id IS NOT NULL
            )
          )
        FOR UPDATE OF o`,
      [FILE_RETENTION_MINUTES]
    );

    if (expiredOrdersRes.rows.length === 0) {
      await client.query('COMMIT');
      return 0;
    }

    const orderIds = expiredOrdersRes.rows.map((r) => String(r.order_id));
    const fileIdSet = new Set<string>();
    for (const row of expiredOrdersRes.rows) {
      if (row.file_id) fileIdSet.add(String(row.file_id));
    }

    const ofRes = await client.query(
      `SELECT file_id FROM quickcopy.order_files
        WHERE order_id = ANY($1::TEXT[]) AND file_id IS NOT NULL`,
      [orderIds]
    );
    for (const row of ofRes.rows) {
      if (row.file_id) fileIdSet.add(String(row.file_id));
    }

    const fileIds = Array.from(fileIdSet);
    if (fileIds.length > 0) {
      const filesRes = await client.query(
        'SELECT stored_name FROM quickcopy.uploaded_files WHERE id = ANY($1::TEXT[])',
        [fileIds]
      );
      for (const row of filesRes.rows) {
        if (row.stored_name) storedNamesSet.add(String(row.stored_name));
      }
    }

    await client.query(
      `UPDATE quickcopy.order_files
          SET file_id = NULL,
              file_deleted_at = COALESCE(file_deleted_at, NOW())
        WHERE order_id = ANY($1::TEXT[])`,
      [orderIds]
    );

    await client.query(
      `UPDATE quickcopy.orders
          SET file_id = NULL,
              file_deleted_at = COALESCE(file_deleted_at, NOW())
        WHERE id = ANY($1::TEXT[])`,
      [orderIds]
    );

    if (fileIds.length > 0) {
      await client.query(
        'DELETE FROM quickcopy.uploaded_files WHERE id = ANY($1::TEXT[])',
        [fileIds]
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  for (const storedName of storedNamesSet) {
    filesDb.deleteStoredBinary(storedName);
  }
  return storedNamesSet.size;
}

export async function resetCompletedOrdersData(options: {
  shopId: string;
  onlyBeforeWeekStart?: string;
  setWeekResetKey?: string;
}): Promise<{ deletedOrders: number; deletedFiles: number }> {
  const client = await pool.connect();
  const storedNamesToDelete: string[] = [];
  let deletedOrders = 0;

  try {
    await client.query('BEGIN');

    const params: unknown[] = [options.shopId];
    let whereClause = "WHERE o.status = 'completed' AND o.shop_id = $1";
    if (options.onlyBeforeWeekStart) {
      params.push(options.onlyBeforeWeekStart);
      whereClause += ` AND o.business_date < $${params.length}::DATE`;
    }

    const targetRes = await client.query(
      `SELECT o.id AS order_id, o.file_id
         FROM quickcopy.orders AS o
        ${whereClause}
        FOR UPDATE OF o`,
      params
    );

    const orderIds = targetRes.rows.map((r) => String(r.order_id));
    const fileIdSet = new Set<string>();
    for (const row of targetRes.rows) {
      if (row.file_id) fileIdSet.add(String(row.file_id));
    }

    if (orderIds.length > 0) {
      const ofRes = await client.query(
        `SELECT file_id FROM quickcopy.order_files
          WHERE order_id = ANY($1::TEXT[]) AND file_id IS NOT NULL`,
        [orderIds]
      );
      for (const row of ofRes.rows) {
        if (row.file_id) fileIdSet.add(String(row.file_id));
      }
    }

    const fileIds = Array.from(fileIdSet);
    if (fileIds.length > 0) {
      const filesRes = await client.query(
        'SELECT stored_name FROM quickcopy.uploaded_files WHERE id = ANY($1::TEXT[])',
        [fileIds]
      );
      for (const row of filesRes.rows) {
        if (row.stored_name) storedNamesToDelete.push(String(row.stored_name));
      }
    }

    if (orderIds.length > 0) {
      const delOrdersRes = await client.query(
        'DELETE FROM quickcopy.orders WHERE id = ANY($1::TEXT[])',
        [orderIds]
      );
      deletedOrders = delOrdersRes.rowCount ?? 0;
    }

    if (fileIds.length > 0) {
      await client.query(
        'DELETE FROM quickcopy.uploaded_files WHERE id = ANY($1::TEXT[])',
        [fileIds]
      );
    }

    if (options.setWeekResetKey) {
      await client.query(
        'UPDATE quickcopy.shops SET last_weekly_reset_key = $2 WHERE id = $1',
        [options.shopId, options.setWeekResetKey]
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  for (const storedName of storedNamesToDelete) {
    filesDb.deleteStoredBinary(storedName);
  }
  return { deletedOrders, deletedFiles: storedNamesToDelete.length };
}

export async function checkAndRunWeeklyReset(): Promise<{
  didReset: boolean;
  deletedOrders: number;
  deletedFiles: number;
}> {
  const shopsRes = await pool.query(
    'SELECT id, shop_timezone, last_weekly_reset_key FROM quickcopy.shops'
  );
  let totalDeletedOrders = 0;
  let totalDeletedFiles = 0;
  let didReset = false;

  for (const cfg of shopsRes.rows) {
    const shopId = String(cfg.id);
    const tz = String(cfg.shop_timezone || 'Asia/Kolkata');
    const lastKey = String(cfg.last_weekly_reset_key || '');
    const todayStr = getShopTimezoneDate(new Date(), tz);
    const currentWeekStart = getMondayKey(todayStr);

    if (!lastKey) {
      await pool.query(
        'UPDATE quickcopy.shops SET last_weekly_reset_key = $2 WHERE id = $1',
        [shopId, currentWeekStart]
      );
      continue;
    }

    if (lastKey === currentWeekStart) continue;

    const result = await resetCompletedOrdersData({
      shopId,
      onlyBeforeWeekStart: currentWeekStart,
      setWeekResetKey: currentWeekStart,
    });
    didReset = true;
    totalDeletedOrders += result.deletedOrders;
    totalDeletedFiles += result.deletedFiles;
  }

  return { didReset, deletedOrders: totalDeletedOrders, deletedFiles: totalDeletedFiles };
}

export async function getEarningsSummaryByShop(shopId: string): Promise<EarningsSummary> {
  const cfgRes = await pool.query(
    'SELECT shop_timezone, last_weekly_reset_key FROM quickcopy.shops WHERE id = $1',
    [shopId]
  );
  const cfg = cfgRes.rows[0];
  const tz = String(cfg?.shop_timezone || 'Asia/Kolkata');
  const lastWeeklyResetKey = String(cfg?.last_weekly_reset_key || '');

  const todayStr = getShopTimezoneDate(new Date(), tz);
  const weekStart = getMondayKey(todayStr);
  const weekEnd = addDays(weekStart, 6);

  const res = await pool.query(
    `SELECT business_date::TEXT AS date,
            COUNT(*)::INTEGER AS orders_count,
            COUNT(*) FILTER (WHERE status = 'completed')::INTEGER AS paid_count,
            COALESCE(SUM(total_cost) FILTER (WHERE status = 'completed'), 0)::NUMERIC AS revenue
       FROM quickcopy.orders
      WHERE shop_id = $1
        AND business_date >= $2::DATE
        AND business_date <= $3::DATE
      GROUP BY business_date
      ORDER BY business_date ASC`,
    [shopId, weekStart, weekEnd]
  );

  const byDate = new Map<
    string,
    { ordersCount: number; paidCount: number; revenue: number }
  >();
  for (const row of res.rows) {
    byDate.set(String(row.date), {
      ordersCount: Number(row.orders_count),
      paidCount: Number(row.paid_count),
      revenue: statsNumber(Number(row.revenue)),
    });
  }

  const dailyBreakdown: DailyEarningsRow[] = [];
  let weekOrders = 0;
  let weekPaidOrders = 0;
  let weekRevenue = 0;

  for (let i = 0; i < 7; i += 1) {
    const date = addDays(weekStart, i);
    const stats = byDate.get(date) ?? { ordersCount: 0, paidCount: 0, revenue: 0 };
    weekOrders += stats.ordersCount;
    weekPaidOrders += stats.paidCount;
    weekRevenue = statsNumber(weekRevenue + stats.revenue);
    dailyBreakdown.push({
      date,
      label: formatDayLabel(date),
      ordersCount: stats.ordersCount,
      paidCount: stats.paidCount,
      revenue: stats.revenue,
    });
  }

  const todayStats = byDate.get(todayStr) ?? { ordersCount: 0, paidCount: 0, revenue: 0 };

  return {
    weekStart,
    weekEnd,
    todayOrders: todayStats.ordersCount,
    todayPaidOrders: todayStats.paidCount,
    todayRevenue: statsNumber(todayStats.revenue),
    weekOrders,
    weekPaidOrders,
    weekRevenue: statsNumber(weekRevenue),
    dailyBreakdown,
    lastWeeklyResetKey,
  };
}

// ---------------------------------------------------------------------------
// 7. Host Admin Repository (quickcopy.host_account + quickcopy.host_sessions)
// ---------------------------------------------------------------------------
export const hostDb = {
  async ensureInitial(defaultUsername: string, defaultPasswordHash: string): Promise<void> {
    await pool.query(
      `INSERT INTO quickcopy.host_account (id, username, password_hash)
       VALUES (1, $1, $2)
       ON CONFLICT (id) DO NOTHING`,
      [defaultUsername, defaultPasswordHash]
    );
  },

  async get(): Promise<StoredHost | null> {
    const res = await pool.query('SELECT * FROM quickcopy.host_account WHERE id = 1 LIMIT 1');
    const row = res.rows[0];
    if (!row) return null;
    return {
      username: String(row.username),
      passwordHash: String(row.password_hash),
      updatedAt: new Date(row.updated_at as string | Date).toISOString(),
    };
  },

  async updateCredentials(username: string, passwordHash: string): Promise<StoredHost> {
    const res = await pool.query(
      `UPDATE quickcopy.host_account
          SET username = $1,
              password_hash = $2
        WHERE id = 1
        RETURNING *`,
      [username, passwordHash]
    );
    const row = res.rows[0];
    return {
      username: String(row.username),
      passwordHash: String(row.password_hash),
      updatedAt: new Date(row.updated_at as string | Date).toISOString(),
    };
  },
};

export const hostSessionsDb = {
  async create(ttlMs: number): Promise<string> {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashSessionToken(rawToken);
    const expiresAt = new Date(Date.now() + ttlMs);
    await pool.query(
      'INSERT INTO quickcopy.host_sessions (token_hash, expires_at) VALUES ($1, $2)',
      [tokenHash, expiresAt]
    );
    return rawToken;
  },

  async verify(rawToken: string): Promise<boolean> {
    const tokenHash = hashSessionToken(rawToken);
    const res = await pool.query(
      `SELECT 1 FROM quickcopy.host_sessions
        WHERE token_hash = $1 AND expires_at > NOW()
        LIMIT 1`,
      [tokenHash]
    );
    return Boolean(res.rows[0]);
  },

  async deleteByToken(rawToken: string): Promise<void> {
    const tokenHash = hashSessionToken(rawToken);
    await pool.query('DELETE FROM quickcopy.host_sessions WHERE token_hash = $1', [tokenHash]);
  },

  async deleteAll(): Promise<void> {
    await pool.query('DELETE FROM quickcopy.host_sessions');
  },
};

export async function purgeAllOrdersAndFiles(): Promise<{
  deletedOrders: number;
  deletedFiles: number;
}> {
  const client = await pool.connect();
  const storedNamesToDelete: string[] = [];
  let deletedOrders = 0;

  try {
    await client.query('BEGIN');
    const filesRes = await client.query('SELECT stored_name FROM quickcopy.uploaded_files');
    for (const row of filesRes.rows) {
      if (row.stored_name) storedNamesToDelete.push(String(row.stored_name));
    }
    const delOrders = await client.query('DELETE FROM quickcopy.orders');
    deletedOrders = delOrders.rowCount ?? 0;
    await client.query('DELETE FROM quickcopy.uploaded_files');
    await client.query('DELETE FROM quickcopy.shop_token_counters');
    await client.query('DELETE FROM quickcopy.token_counters');
    await client.query("UPDATE quickcopy.shops SET last_weekly_reset_key = ''");
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  for (const storedName of storedNamesToDelete) {
    filesDb.deleteStoredBinary(storedName);
  }
  return { deletedOrders, deletedFiles: storedNamesToDelete.length };
}

export async function getHostOverview(): Promise<HostOverviewPayload> {
  const [host, dbSizeRes, ownersRes, filesTotalRes, ordersTotalRes] = await Promise.all([
    hostDb.get(),
    pool.query('SELECT pg_database_size(current_database())::BIGINT AS db_bytes'),
    pool.query(
      `SELECT o.id, o.name, o.email, o.phone, o.is_paused, o.created_at,
              pg_column_size(o.*)::BIGINT AS owner_bytes,
              s.id AS shop_id, s.shop_name, s.shop_address,
              COALESCE(pg_column_size(s.*), 0)::BIGINT AS shop_bytes,
              COALESCE(ord.total_orders, 0)::INTEGER AS total_orders,
              COALESCE(ord.active_orders, 0)::INTEGER AS active_orders,
              COALESCE(ord.completed_orders, 0)::INTEGER AS completed_orders,
              COALESCE(ord.orders_bytes, 0)::BIGINT AS orders_bytes,
              COALESCE(uf.file_bytes, 0)::BIGINT AS file_bytes,
              COALESCE(uf.file_meta_bytes, 0)::BIGINT AS file_meta_bytes
         FROM quickcopy.owners AS o
         LEFT JOIN quickcopy.shops AS s ON s.owner_id = o.id
         LEFT JOIN LATERAL (
           SELECT COUNT(*)::INTEGER AS total_orders,
                  COUNT(*) FILTER (WHERE status <> 'completed')::INTEGER AS active_orders,
                  COUNT(*) FILTER (WHERE status = 'completed')::INTEGER AS completed_orders,
                  COALESCE(SUM(pg_column_size(orders.*)), 0)::BIGINT AS orders_bytes
             FROM quickcopy.orders
            WHERE shop_id = s.id
         ) AS ord ON TRUE
         LEFT JOIN LATERAL (
           SELECT COALESCE(SUM(size_bytes), 0)::BIGINT AS file_bytes,
                  COALESCE(SUM(pg_column_size(uploaded_files.*)), 0)::BIGINT AS file_meta_bytes
             FROM quickcopy.uploaded_files
            WHERE shop_id = s.id
         ) AS uf ON TRUE
        ORDER BY o.created_at DESC`
    ),
    pool.query('SELECT COALESCE(SUM(size_bytes), 0)::BIGINT AS file_bytes FROM quickcopy.uploaded_files'),
    pool.query('SELECT COUNT(*)::INTEGER AS total_orders FROM quickcopy.orders'),
  ]);

  const toMb = (bytes: number) => Math.round((bytes / (1024 * 1024)) * 1000) / 1000;
  const databaseTotalBytes = Number(dbSizeRes.rows[0]?.db_bytes ?? 0);
  const filesTotalBytes = Number(filesTotalRes.rows[0]?.file_bytes ?? 0);
  const totalOrders = Number(ordersTotalRes.rows[0]?.total_orders ?? 0);

  const owners: HostOwnerOverview[] = ownersRes.rows.map((row) => {
    const dbUsageBytes =
      Number(row.owner_bytes ?? 0) +
      Number(row.shop_bytes ?? 0) +
      Number(row.orders_bytes ?? 0) +
      Number(row.file_meta_bytes ?? 0);
    const fileUsageBytes = Number(row.file_bytes ?? 0);
    return {
      ownerId: String(row.id),
      ownerName: String(row.name),
      ownerEmail: String(row.email),
      ownerPhone: String(row.phone ?? ''),
      isPaused: Boolean(row.is_paused),
      shopName: String(row.shop_name ?? 'QuickCopy Express'),
      shopAddress: String(row.shop_address ?? ''),
      joinedAt: new Date(row.created_at as string | Date).toISOString(),
      totalOrders: Number(row.total_orders ?? 0),
      activeOrders: Number(row.active_orders ?? 0),
      completedOrders: Number(row.completed_orders ?? 0),
      dbUsageBytes,
      fileUsageBytes,
      totalUsageMb: toMb(dbUsageBytes + fileUsageBytes),
    };
  });

  return {
    host: {
      username: host?.username ?? 'Cole',
      updatedAt: host?.updatedAt ?? new Date().toISOString(),
    },
    databaseTotalBytes,
    databaseTotalMb: toMb(databaseTotalBytes),
    filesTotalBytes,
    filesTotalMb: toMb(filesTotalBytes),
    totalOwners: owners.length,
    totalOrders,
    owners,
  };
}

export function calculateAuthoritativeOrderCost(
  params: {
    pages: number;
    bwPages?: number;
    colorPages?: number;
    bwSinglePages?: number;
    bwDoublePages?: number;
    colorSinglePages?: number;
    colorDoublePages?: number;
    color: PrintColor;
    sides: PrintSides;
    paperSize: PaperSize;
    binding: BindingType;
    copies: number;
  },
  rateCard: RateCard
): { printCost: number; bindingCost: number; totalCost: number } {
  const multiplier = rateCard.paperMultipliers[params.paperSize] ?? 1;
  const bwRate = params.sides === 'single' ? rateCard.bwSingle : rateCard.bwDouble;
  const colorRate = params.sides === 'single' ? rateCard.colorSingle : rateCard.colorDouble;

  let printCostPerCopy: number;
  if (
    params.bwSinglePages !== undefined ||
    params.bwDoublePages !== undefined ||
    params.colorSinglePages !== undefined ||
    params.colorDoublePages !== undefined
  ) {
    const bwS = Math.max(0, params.bwSinglePages ?? 0);
    const bwD = Math.max(0, params.bwDoublePages ?? 0);
    const colorS = Math.max(0, params.colorSinglePages ?? 0);
    const colorD = Math.max(0, params.colorDoublePages ?? 0);
    printCostPerCopy =
      (bwS * rateCard.bwSingle +
        bwD * rateCard.bwDouble +
        colorS * rateCard.colorSingle +
        colorD * rateCard.colorDouble) *
      multiplier;
  } else if (params.bwPages !== undefined || params.colorPages !== undefined) {
    const bwCount = Math.max(0, params.bwPages ?? 0);
    const colorCount = Math.max(0, params.colorPages ?? 0);
    printCostPerCopy = (bwCount * bwRate + colorCount * colorRate) * multiplier;
  } else {
    const baseRate = params.color === 'bw' ? bwRate : colorRate;
    printCostPerCopy = params.pages * baseRate * multiplier;
  }

  const printCost = Math.round(printCostPerCopy * params.copies * 100) / 100;
  const bindingCost = Math.round((rateCard.binding[params.binding] ?? 0) * params.copies * 100) / 100;
  const totalCost = Math.round((printCost + bindingCost) * 100) / 100;
  return { printCost, bindingCost, totalCost };
}
