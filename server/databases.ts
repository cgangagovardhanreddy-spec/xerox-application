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
  paymentMethod?: 'Cash' | 'UPI';
}

export interface StoredFileMeta {
  id: string;
  originalName: string;
  storedName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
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
  // Purge expired owner sessions on startup
  await pool.query('DELETE FROM quickcopy.owner_sessions WHERE expires_at <= NOW()');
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

  async insert(owner: StoredOwner): Promise<StoredOwner> {
    const res = await pool.query(
      `INSERT INTO quickcopy.owners (id, name, email, phone, password_hash, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [owner.id, owner.name, owner.email, owner.phone, owner.passwordHash, owner.createdAt]
    );
    return mapOwnerRow(res.rows[0]);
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

  async setShopName(shopName: string): Promise<ShopDatabaseState> {
    await pool.query(
      'UPDATE quickcopy.shop_settings SET shop_name = $1 WHERE id = 1',
      [shopName]
    );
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
    return res.rows.map(mapOrderRow);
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
    return res.rows[0] ? mapOrderRow(res.rows[0]) : null;
  },

  async findById(id: string): Promise<PrintOrder | null> {
    const res = await pool.query('SELECT * FROM quickcopy.orders WHERE id = $1 LIMIT 1', [id]);
    return res.rows[0] ? mapOrderRow(res.rows[0]) : null;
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

      await client.query('COMMIT');
      return mapOrderRow(res.rows[0]);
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
    return res.rows[0] ? mapOrderRow(res.rows[0]) : null;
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
};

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
