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

export interface ShopDatabaseState {
  shop: ShopSettings;
  rateCard: RateCard;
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
  originalName: string;
  storedName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface OrderFileItem {
  id: string;
  fileId?: string;
  fileLabel: string;
  originalName: string;
  mimeType?: string;
  sizeBytes: number;
  pages: number;
  sortOrder: number;
  fileDeletedAt?: string;
}

export interface CreateOrderFileInput {
  fileId: string;
  originalName: string;
  mimeType?: string;
  sizeBytes: number;
  pages: number;
}

export interface CreateOrderInput {
  id: string;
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

const DATABASE_URL = process.env.DATABASE_URL?.trim();
if (!DATABASE_URL) {
  console.warn(
    'Warning: DATABASE_URL is not set. Set DATABASE_URL in .env to connect to PostgreSQL.'
  );
}

const requiresSsl =
  process.env.DB_SSL === 'true' ||
  Boolean(DATABASE_URL && (DATABASE_URL.includes('sslmode=require') || DATABASE_URL.includes('.render.com')));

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
  // Purge expired owner and host sessions on startup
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

function mapOrderRow(row: Record<string, unknown>): PrintOrder {
  return {
    id: String(row.id),
    token: String(row.token),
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

function mapFileMetaRow(row: Record<string, unknown>): StoredFileMeta {
  return {
    id: String(row.id),
    originalName: String(row.original_name),
    storedName: String(row.stored_name),
    mimeType: String(row.mime_type),
    sizeBytes: Number(row.size_bytes),
    createdAt: new Date(row.created_at as string | Date).toISOString(),
  };
}

function mapShopRow(row: Record<string, unknown>): ShopSettings {
  return {
    shopName: String(row.shop_name),
    shopAddress: String(row.shop_address ?? ''),
    qrCode: String(row.qr_code),
    qrVersion: Number(row.qr_version),
    counterOpen: Boolean(row.counter_open),
  };
}

function mapRateCardRow(row: Record<string, unknown>): RateCard {
  return {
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

  async insert(owner: Omit<StoredOwner, 'isPaused'> & { isPaused?: boolean }): Promise<StoredOwner> {
    const res = await pool.query(
      `INSERT INTO quickcopy.owners (id, name, email, phone, is_paused, password_hash, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        owner.id,
        owner.name,
        owner.email,
        owner.phone,
        Boolean(owner.isPaused),
        owner.passwordHash,
        owner.createdAt,
      ]
    );
    return mapOwnerRow(res.rows[0]);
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
    // owner_sessions rows cascade-delete via FK ON DELETE CASCADE
    const res = await pool.query('DELETE FROM quickcopy.owners WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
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
// 3. Shop & Rate Card Repository (quickcopy.shop_settings + quickcopy.rate_card)
// ---------------------------------------------------------------------------
export const shopDb = {
  async get(): Promise<ShopDatabaseState> {
    const [shopRes, rateRes] = await Promise.all([
      pool.query('SELECT * FROM quickcopy.shop_settings WHERE id = 1'),
      pool.query('SELECT * FROM quickcopy.rate_card WHERE id = 1'),
    ]);
    if (!shopRes.rows[0] || !rateRes.rows[0]) {
      throw new Error('Shop configuration rows missing. Run database migration.');
    }
    return {
      shop: mapShopRow(shopRes.rows[0]),
      rateCard: mapRateCardRow(rateRes.rows[0]),
    };
  },

  async saveRateCard(rateCard: RateCard): Promise<ShopDatabaseState> {
    await pool.query(
      `UPDATE quickcopy.rate_card
          SET bw_single = $1,
              bw_double = $2,
              color_single = $3,
              color_double = $4,
              paper_a4 = $5,
              paper_a3 = $6,
              paper_legal = $7,
              binding_none = $8,
              binding_staple = $9,
              binding_tape = $10,
              binding_spiral = $11
        WHERE id = 1`,
      [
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
    return this.get();
  },

  async setShopDetails(details: {
    shopName: string;
    shopAddress?: string;
  }): Promise<ShopDatabaseState> {
    if (details.shopAddress !== undefined) {
      await pool.query(
        'UPDATE quickcopy.shop_settings SET shop_name = $1, shop_address = $2 WHERE id = 1',
        [details.shopName, details.shopAddress]
      );
    } else {
      await pool.query(
        'UPDATE quickcopy.shop_settings SET shop_name = $1 WHERE id = 1',
        [details.shopName]
      );
    }
    return this.get();
  },

  async setCounterOpen(counterOpen: boolean): Promise<ShopDatabaseState> {
    await pool.query(
      'UPDATE quickcopy.shop_settings SET counter_open = $1 WHERE id = 1',
      [counterOpen]
    );
    return this.get();
  },

  async regenerateQr(): Promise<ShopDatabaseState> {
    await pool.query(
      `UPDATE quickcopy.shop_settings
          SET qr_version = qr_version + 1,
              qr_code = 'XRX-' || (100 + (qr_version + 1) * 7)::TEXT
        WHERE id = 1`
    );
    return this.get();
  },
};

// ---------------------------------------------------------------------------
// 4. Orders Repository (quickcopy.orders + quickcopy.token_counters)
// ---------------------------------------------------------------------------
async function allocateTokenInTx(
  client: PoolClient
): Promise<{ token: string; businessDate: string }> {
  const cfgRes = await client.query(
    `SELECT token_prefix,
            reset_token_daily,
            (NOW() AT TIME ZONE shop_timezone)::DATE::TEXT AS business_date
       FROM quickcopy.shop_settings
      WHERE id = 1`
  );
  const cfg = cfgRes.rows[0];
  const prefix = String(cfg?.token_prefix || 'XRX');
  const resetDaily = Boolean(cfg?.reset_token_daily);
  const businessDate = String(cfg?.business_date);
  const counterKey = resetDaily ? businessDate : '1970-01-01';

  const counterRes = await client.query(
    `INSERT INTO quickcopy.token_counters (counter_date, last_value, updated_at)
     VALUES ($1::DATE, 1, NOW())
     ON CONFLICT (counter_date)
     DO UPDATE SET
       last_value = quickcopy.token_counters.last_value + 1,
       updated_at = NOW()
     RETURNING last_value`,
    [counterKey]
  );

  const seq = Number(counterRes.rows[0].last_value);
  const token = `#${prefix}-${String(seq).padStart(3, '0')}`;
  return { token, businessDate };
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
    sortOrder: Number(row.sort_order),
    fileDeletedAt: row.file_deleted_at
      ? new Date(row.file_deleted_at as string | Date).toISOString()
      : undefined,
  };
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
  async getAll(): Promise<PrintOrder[]> {
    const res = await pool.query(
      `SELECT *
         FROM quickcopy.orders
        ORDER BY
          CASE status
            WHEN 'printing' THEN 0
            WHEN 'pending'  THEN 0
            WHEN 'ready'    THEN 1
            ELSE 2
          END,
          CASE WHEN status IN ('pending', 'printing') THEN needed_by ELSE NULL END ASC NULLS LAST,
          created_at DESC`
    );
    return attachOrderFiles(res.rows.map(mapOrderRow));
  },

  async countActive(): Promise<number> {
    const res = await pool.query(
      `SELECT COUNT(*)::INTEGER AS count
         FROM quickcopy.orders
        WHERE status <> 'completed'`
    );
    return Number(res.rows[0]?.count ?? 0);
  },

  async findByToken(token: string): Promise<PrintOrder | null> {
    const res = await pool.query(
      'SELECT * FROM quickcopy.orders WHERE UPPER(token) = UPPER($1) ORDER BY created_at DESC LIMIT 1',
      [token]
    );
    if (!res.rows[0]) return null;
    const [order] = await attachOrderFiles([mapOrderRow(res.rows[0])]);
    return order;
  },

  async findById(id: string): Promise<PrintOrder | null> {
    const res = await pool.query('SELECT * FROM quickcopy.orders WHERE id = $1 LIMIT 1', [id]);
    if (!res.rows[0]) return null;
    const [order] = await attachOrderFiles([mapOrderRow(res.rows[0])]);
    return order;
  },

  async createWithToken(input: CreateOrderInput): Promise<PrintOrder> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { token, businessDate } = await allocateTokenInTx(client);

      const res = await client.query(
        `INSERT INTO quickcopy.orders (
           id, token, business_date, customer_name, customer_phone,
           file_id, file_name, file_size_bytes, file_source_label, mime_type,
           pages, color, sides, paper_size, binding, copies,
           instructions, needed_by, print_cost, binding_cost, total_cost,
           status
         )
         VALUES (
           $1, $2, $3::DATE, $4, $5,
           $6, $7, $8, $9, $10,
           $11, $12, $13, $14, $15, $16,
           $17, $18, $19, $20, $21,
           'pending'
         )
         RETURNING *`,
        [
          input.id,
          token,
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
        const letter = String.fromCharCode(65 + idx); // A..I
        const fileLabel = `${token}${letter}`;
        const ofRes = await client.query(
          `INSERT INTO quickcopy.order_files (
             id, order_id, file_id, file_label, original_name,
             mime_type, size_bytes, pages, sort_order
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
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

  async advanceStatus(id: string, nextStatus: OrderStatus): Promise<PrintOrder | null> {
    const paidAt = nextStatus === 'completed' ? new Date().toISOString() : null;
    const res = await pool.query(
      `UPDATE quickcopy.orders
          SET status = $2,
              paid_at = COALESCE($3::TIMESTAMPTZ, paid_at)
        WHERE id = $1
        RETURNING *`,
      [id, nextStatus, paidAt]
    );
    if (!res.rows[0]) return null;
    const [order] = await attachOrderFiles([mapOrderRow(res.rows[0])]);
    return order;
  },
};

// ---------------------------------------------------------------------------
// 5. Uploaded Files Repository (quickcopy.uploaded_files + .data/files/*)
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
    originalName: string;
    mimeType: string;
    buffer: Buffer;
  }): Promise<StoredFileMeta> {
    ensureDir(FILES_STORAGE_DIR);
    const cleanName = sanitizeDisplayFileName(params.originalName);
    const rawExt = path.extname(cleanName).toLowerCase();
    const safeExt = ALLOWED_EXTENSIONS.has(rawExt) ? rawExt : '';
    if (!safeExt) {
      throw new Error('Only PDF, DOC, DOCX, JPG, PNG, and WEBP files are allowed.');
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
        `INSERT INTO quickcopy.uploaded_files (id, original_name, stored_name, mime_type, size_bytes)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [id, cleanName, storedName, params.mimeType, params.buffer.length]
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
// 6. Retention & Earnings Utilities (5-min file purge + daily/weekly tracking)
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
  const day = dt.getUTCDay(); // 0=Sun, 1=Mon, ...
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

/**
 * Permanently deletes uploaded files (both DB row and disk binary, zero backup)
 * 5 minutes after an order is marked Paid at Counter (status = 'completed'),
 * while keeping customer name, phone number, order specs, and amount paid.
 */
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

    // Collect every attached uploaded_files ID from both orders and order_files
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

    // Detach file_id first (FK ON DELETE RESTRICT) and mark file_deleted_at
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

/**
 * Deletes completed orders and their files for a clean weekly reset.
 * When onlyBeforeWeekStart is provided, only orders prior to that Monday are purged.
 * Active (pending / printing / ready) orders are always kept safe.
 */
export async function resetCompletedOrdersData(options?: {
  onlyBeforeWeekStart?: string;
  setWeekResetKey?: string;
}): Promise<{ deletedOrders: number; deletedFiles: number }> {
  const client = await pool.connect();
  const storedNamesToDelete: string[] = [];
  let deletedOrders = 0;

  try {
    await client.query('BEGIN');

    const params: unknown[] = [];
    let whereClause = "WHERE o.status = 'completed'";
    if (options?.onlyBeforeWeekStart) {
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
      // order_files rows cascade-delete via FK ON DELETE CASCADE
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

    if (options?.setWeekResetKey) {
      await client.query(
        'UPDATE quickcopy.shop_settings SET last_weekly_reset_key = $1 WHERE id = 1',
        [options.setWeekResetKey]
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

/**
 * Automatically resets previous weeks' completed order history once each new week
 * (Monday 00:00 in the shop's timezone) begins.
 */
export async function checkAndRunWeeklyReset(): Promise<{
  didReset: boolean;
  deletedOrders: number;
  deletedFiles: number;
}> {
  const cfgRes = await pool.query(
    'SELECT shop_timezone, last_weekly_reset_key FROM quickcopy.shop_settings WHERE id = 1'
  );
  const cfg = cfgRes.rows[0];
  const tz = String(cfg?.shop_timezone || 'Asia/Kolkata');
  const lastKey = String(cfg?.last_weekly_reset_key || '');
  const todayStr = getShopTimezoneDate(new Date(), tz);
  const currentWeekStart = getMondayKey(todayStr);

  if (!lastKey) {
    await pool.query(
      'UPDATE quickcopy.shop_settings SET last_weekly_reset_key = $1 WHERE id = 1',
      [currentWeekStart]
    );
    return { didReset: false, deletedOrders: 0, deletedFiles: 0 };
  }

  if (lastKey === currentWeekStart) {
    return { didReset: false, deletedOrders: 0, deletedFiles: 0 };
  }

  const result = await resetCompletedOrdersData({
    onlyBeforeWeekStart: currentWeekStart,
    setWeekResetKey: currentWeekStart,
  });
  return { didReset: true, ...result };
}

export async function getEarningsSummary(): Promise<EarningsSummary> {
  const cfgRes = await pool.query(
    'SELECT shop_timezone, last_weekly_reset_key FROM quickcopy.shop_settings WHERE id = 1'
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
      WHERE business_date >= $1::DATE
        AND business_date <= $2::DATE
      GROUP BY business_date
      ORDER BY business_date ASC`,
    [weekStart, weekEnd]
  );

  const byDate = new Map<
    string,
    { ordersCount: number; paidCount: number; revenue: number }
  >();
  for (const row of res.rows) {
    byDate.set(String(row.date), {
      ordersCount: Number(row.orders_count),
      paidCount: Number(row.paid_count),
      revenue: Math.round(Number(row.revenue) * 100) / 100,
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
    weekRevenue = Math.round((weekRevenue + stats.revenue) * 100) / 100;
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

function statsNumber(n: number): number {
  return Math.round(n * 100) / 100;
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

/**
 * Permanently deletes ALL previous orders, uploaded file metadata, disk binaries,
 * and token counters (used by the Host Admin Console for a clean reset).
 * Keeps owner accounts, host account, shop settings, and rate card intact.
 */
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
      if (row.stored_name) {
        storedNamesToDelete.push(String(row.stored_name));
      }
    }

    const delOrders = await client.query('DELETE FROM quickcopy.orders');
    deletedOrders = delOrders.rowCount ?? 0;

    await client.query('DELETE FROM quickcopy.uploaded_files');
    await client.query('DELETE FROM quickcopy.token_counters');
    await client.query("UPDATE quickcopy.shop_settings SET last_weekly_reset_key = '' WHERE id = 1");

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
  const [host, dbSizeRes, shopRes, ownersRes, orderStatsRes, filesRes] = await Promise.all([
    hostDb.get(),
    pool.query('SELECT pg_database_size(current_database())::BIGINT AS db_bytes'),
    pool.query(
      `SELECT shop_name, shop_address,
              pg_column_size(shop_settings.*)::BIGINT AS row_bytes
         FROM quickcopy.shop_settings
        WHERE id = 1`
    ),
    pool.query(
      `SELECT id, name, email, phone, is_paused, created_at,
              pg_column_size(owners.*)::BIGINT AS row_bytes
         FROM quickcopy.owners
        ORDER BY created_at DESC`
    ),
    pool.query(
      `SELECT COUNT(*)::INTEGER AS total_orders,
              COUNT(*) FILTER (WHERE status <> 'completed')::INTEGER AS active_orders,
              COUNT(*) FILTER (WHERE status = 'completed')::INTEGER AS completed_orders,
              COALESCE(SUM(pg_column_size(orders.*)), 0)::BIGINT AS orders_row_bytes
         FROM quickcopy.orders`
    ),
    pool.query(
      `SELECT COALESCE(SUM(size_bytes), 0)::BIGINT AS file_bytes,
              COALESCE(SUM(pg_column_size(uploaded_files.*)), 0)::BIGINT AS file_meta_bytes
         FROM quickcopy.uploaded_files`
    ),
  ]);

  const databaseTotalBytes = Number(dbSizeRes.rows[0]?.db_bytes ?? 0);
  const filesTotalBytes = Number(filesRes.rows[0]?.file_bytes ?? 0);
  const filesMetaBytes = Number(filesRes.rows[0]?.file_meta_bytes ?? 0);
  const shopRow = shopRes.rows[0];
  const shopName = String(shopRow?.shop_name ?? 'QuickCopy Express');
  const shopAddress = String(shopRow?.shop_address ?? '');
  const shopRowBytes = Number(shopRow?.row_bytes ?? 0);

  const statsRow = orderStatsRes.rows[0];
  const totalOrders = Number(statsRow?.total_orders ?? 0);
  const activeOrders = Number(statsRow?.active_orders ?? 0);
  const completedOrders = Number(statsRow?.completed_orders ?? 0);
  const ordersRowBytes = Number(statsRow?.orders_row_bytes ?? 0);

  const ownersCount = ownersRes.rows.length;
  const toMb = (bytes: number) => Math.round((bytes / (1024 * 1024)) * 1000) / 1000;

  // Attribute real PostgreSQL row bytes + real stored file bytes to each shop/owner
  // (current schema shares shop_settings/orders across owners; split cleanly if multiple exist)
  const shareDivisor = Math.max(1, ownersCount);
  const owners: HostOwnerOverview[] = ownersRes.rows.map((row) => {
    const ownerRowBytes = Number(row.row_bytes ?? 0);
    const dbUsageBytes =
      ownerRowBytes + Math.round((shopRowBytes + ordersRowBytes + filesMetaBytes) / shareDivisor);
    const fileUsageBytes = Math.round(filesTotalBytes / shareDivisor);
    return {
      ownerId: String(row.id),
      ownerName: String(row.name),
      ownerEmail: String(row.email),
      ownerPhone: String(row.phone ?? ''),
      isPaused: Boolean(row.is_paused),
      shopName,
      shopAddress,
      joinedAt: new Date(row.created_at as string | Date).toISOString(),
      totalOrders,
      activeOrders,
      completedOrders,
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
    totalOwners: ownersCount,
    totalOrders,
    owners,
  };
}

export function calculateAuthoritativeOrderCost(
  params: {
    pages: number;
    color: PrintColor;
    sides: PrintSides;
    paperSize: PaperSize;
    binding: BindingType;
    copies: number;
  },
  rateCard: RateCard
): { printCost: number; bindingCost: number; totalCost: number } {
  const baseRate =
    params.color === 'bw'
      ? params.sides === 'single'
        ? rateCard.bwSingle
        : rateCard.bwDouble
      : params.sides === 'single'
        ? rateCard.colorSingle
        : rateCard.colorDouble;
  const multiplier = rateCard.paperMultipliers[params.paperSize] ?? 1;
  const printCost = Math.round(params.pages * baseRate * multiplier * params.copies * 100) / 100;
  const bindingCost = Math.round((rateCard.binding[params.binding] ?? 0) * params.copies * 100) / 100;
  const totalCost = Math.round((printCost + bindingCost) * 100) / 100;
  return { printCost, bindingCost, totalCost };
}
