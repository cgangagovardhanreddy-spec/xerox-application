import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { convertUploadToPdf, countPdfPagesStrict } from './server/convertToPdf';
import {
  resolveFilePageBreakdown,
  type FileColorMode,
  type FilePrintMode,
  type FileSidesMode,
} from './src/lib/pageRanges';
import {
  calculateAuthoritativeOrderCost,
  checkAndRunWeeklyReset,
  filesDb,
  getEarningsSummaryByShop,
  getHostOverview,
  hostDb,
  hostSessionsDb,
  initDatabase,
  ordersDb,
  ownersDb,
  pool,
  purgeAllOrdersAndFiles,
  purgeExpiredPaidFiles,
  resetCompletedOrdersData,
  sessionsDb,
  shopDb,
  type BindingType,
  type OrderStatus,
  type PaperSize,
  type PrintColor,
  type PrintSides,
  type StoredOwner,
  type StoredShop,
} from './server/databases';

const PORT = Number(process.env.PORT) || 3000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days (stays signed in until logout or host revoke)
const MAX_AUTH_ATTEMPTS_PER_WINDOW = 20;
const RATE_WINDOW_MS = 60 * 1000;
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB (single or combined multi-PDF orders)
const MAX_FILES_PER_ORDER = 9;

interface PublicOwner {
  id: string;
  name: string;
  email: string;
  phone: string;
  createdAt: string;
}

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

const VALID_COLORS = new Set<PrintColor>(['bw', 'color']);
const VALID_SIDES = new Set<PrintSides>(['single', 'double']);
const VALID_PAPERS = new Set<PaperSize>(['A4', 'A3', 'Legal']);
const VALID_BINDINGS = new Set<BindingType>(['none', 'staple', 'tape', 'spiral']);
const NEXT_STATUS_MAP: Partial<Record<OrderStatus, OrderStatus>> = {
  pending: 'printing',
  printing: 'ready',
  ready: 'completed',
};

const INLINE_SAFE_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

function toPublicOwner(owner: StoredOwner): PublicOwner {
  return {
    id: owner.id,
    name: owner.name,
    email: owner.email,
    phone: owner.phone,
    createdAt: owner.createdAt,
  };
}

function normalizeEmail(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 120;
}

/**
 * If OWNER_EMAIL is configured (single email or comma-separated list), restrict new
 * shop account creation to those emails. If unset, open multi-shop signup is enabled.
 */
function isEmailAllowedForSignup(email: string): boolean {
  const raw = process.env.OWNER_EMAIL?.trim() ?? '';
  if (!raw) return true;
  const allowList = raw
    .split(',')
    .map((e) => normalizeEmail(e))
    .filter(Boolean);
  if (allowList.length === 0) return true;
  return allowList.includes(normalizeEmail(email));
}

function normalizePhoneDigits(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  }
  return digits;
}

function formatIndianPhone(digits: string): string {
  if (digits.length === 10) {
    return `${digits.slice(0, 5)} ${digits.slice(5)}`;
  }
  return digits;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const keyBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== keyBuf.length) return false;
    return crypto.timingSafeEqual(derived, keyBuf);
  } catch {
    return false;
  }
}

function getBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length >= 32 ? token : null;
}

async function getAuthenticatedOwnerWithShop(
  req: Request
): Promise<{ token: string; owner: StoredOwner; shop: StoredShop } | null> {
  const token = getBearerToken(req);
  if (!token) return null;
  const owner = await sessionsDb.findOwnerByToken(token);
  if (!owner) return null;
  const shop = await shopDb.ensureShopForOwner(owner.id);
  return { token, owner, shop };
}

function requireOwner(req: Request, res: Response, next: NextFunction): void {
  void getAuthenticatedOwnerWithShop(req)
    .then((auth) => {
      if (!auth) {
        res.status(401).json({ error: 'Owner sign-in required.' });
        return;
      }
      next();
    })
    .catch(next);
}

function requireHost(req: Request, res: Response, next: NextFunction): void {
  const token = getBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Host sign-in required.' });
    return;
  }
  void hostSessionsDb
    .verify(token)
    .then((valid) => {
      if (!valid) {
        res.status(401).json({ error: 'Host sign-in required.' });
        return;
      }
      next();
    })
    .catch(next);
}

function rateLimitAuth(req: Request, res: Response, next: NextFunction): void {
  const key = req.ip || 'unknown';
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    next();
    return;
  }
  if (bucket.count >= MAX_AUTH_ATTEMPTS_PER_WINDOW) {
    res.status(429).json({ error: 'Too many attempts. Please wait a minute and try again.' });
    return;
  }
  bucket.count += 1;
  next();
}

function sanitizeRateValue(raw: unknown, fallback: number): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > 100000) {
    return fallback;
  }
  return Math.round(num * 100) / 100;
}

async function verifyGoogleAccessToken(
  accessToken: string
): Promise<{ email: string; name: string } | null> {
  try {
    const response = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) return null;
    const data = (await response.json()) as {
      email?: unknown;
      email_verified?: unknown;
      name?: unknown;
    };
    const email = normalizeEmail(data.email);
    if (!email || data.email_verified !== true) return null;
    const rawName =
      typeof data.name === 'string' && data.name.trim() ? data.name.trim() : email.split('@')[0];
    return { email, name: rawName.slice(0, 80) };
  } catch {
    return null;
  }
}

function parseNeededBy(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return undefined;
  const diffMs = parsed.getTime() - Date.now();
  if (diffMs < -5 * 60 * 1000 || diffMs > 14 * 24 * 60 * 60 * 1000) return undefined;
  return parsed.toISOString();
}

function wrapAsync(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void handler(req, res, next).catch(next);
  };
}

async function runMaintenanceJobs(): Promise<void> {
  try {
    const deletedCount = await purgeExpiredPaidFiles();
    if (deletedCount > 0) {
      console.log(`Purged ${deletedCount} expired paid file(s) (5-min retention).`);
    }
    const weekly = await checkAndRunWeeklyReset();
    if (weekly.didReset) {
      console.log(
        `Weekly reset completed: removed ${weekly.deletedOrders} completed order(s) and ${weekly.deletedFiles} file(s).`
      );
    }
  } catch (err) {
    console.error('Maintenance job error:', err);
  }
}

async function startServer(): Promise<void> {
  await initDatabase();
  const initialHostUser = (process.env.HOST_INITIAL_USERNAME || 'Cole').trim();
  const initialHostPass = process.env.HOST_INITIAL_PASSWORD || 'Cole@123';
  await hostDb.ensureInitial(initialHostUser, hashPassword(initialHostPass));
  await runMaintenanceJobs();

  let maintenanceRunning = false;
  const maintenanceTimer = setInterval(() => {
    if (maintenanceRunning) return;
    maintenanceRunning = true;
    void runMaintenanceJobs().finally(() => {
      maintenanceRunning = false;
    });
  }, 30_000);
  maintenanceTimer.unref?.();

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '24kb' }));

  // -------------------------------------------------------------------------
  // Health Check
  // -------------------------------------------------------------------------
  app.get(
    '/api/health',
    wrapAsync(async (_req, res) => {
      await pool.query('SELECT 1');
      res.json({ ok: true, database: 'postgresql' });
    })
  );

  // -------------------------------------------------------------------------
  // Multi-Shop Owner Authentication Routes (PostgreSQL-backed)
  // -------------------------------------------------------------------------
  app.get('/api/owner/status', (_req, res) => {
    res.json({ hasOwner: false, allowMultiShop: true });
  });

  // Create a new independent shop owner account (email + password)
  app.post(
    '/api/owner/setup',
    rateLimitAuth,
    wrapAsync(async (req, res) => {
      const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const rawShopName = typeof req.body?.shopName === 'string' ? req.body.shopName.trim() : '';
      const rawShopAddress =
        typeof req.body?.shopAddress === 'string' ? req.body.shopAddress.trim().slice(0, 300) : '';
      const phoneDigits = normalizePhoneDigits(req.body?.phone);
      const email = normalizeEmail(req.body?.email);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!rawName || rawName.length < 2 || rawName.length > 80) {
        res.status(400).json({ error: 'Please enter the owner name (2–80 characters).' });
        return;
      }
      if (!rawShopName || rawShopName.length < 2 || rawShopName.length > 120) {
        res.status(400).json({ error: 'Please enter your shop name (2–120 characters).' });
        return;
      }
      if (!phoneDigits || phoneDigits.length < 7) {
        res.status(400).json({ error: 'Please enter a valid owner phone number.' });
        return;
      }
      if (!rawShopAddress || rawShopAddress.length < 5) {
        res.status(400).json({ error: 'Please enter your shop address.' });
        return;
      }
      if (!isValidEmail(email)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }
      if (!isEmailAllowedForSignup(email)) {
        res.status(403).json({
          error: 'This email address is not authorized to create a shop owner account.',
        });
        return;
      }
      if (password.length < 6 || password.length > 128) {
        res.status(400).json({ error: 'Password must be at least 6 characters.' });
        return;
      }

      const existing = await ownersDb.findByEmail(email);
      if (existing) {
        res.status(409).json({
          error: 'An account with this email already exists. Please log in instead.',
        });
        return;
      }

      const { owner, shop } = await ownersDb.createWithShop({
        owner: {
          id: `own-${crypto.randomUUID()}`,
          name: rawName,
          email,
          phone: formatIndianPhone(phoneDigits),
          passwordHash: hashPassword(password),
          createdAt: new Date().toISOString(),
        },
        shopName: rawShopName,
        shopAddress: rawShopAddress,
      });

      const token = await sessionsDb.create(owner.id, SESSION_TTL_MS);
      res.status(201).json({
        token,
        owner: toPublicOwner(owner),
        shop: shop.shop,
        rateCard: shop.rateCard,
      });
    })
  );

  app.post(
    '/api/owner/login',
    rateLimitAuth,
    wrapAsync(async (req, res) => {
      const email = normalizeEmail(req.body?.email);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!isValidEmail(email) || !password) {
        res.status(400).json({ error: 'Please enter your owner email and password.' });
        return;
      }

      const matched = await ownersDb.findByEmail(email);
      if (!matched || !matched.passwordHash || !verifyPassword(password, matched.passwordHash)) {
        res.status(401).json({ error: 'Invalid owner email or password.' });
        return;
      }
      if (matched.isPaused) {
        res.status(403).json({
          error: 'Your owner account has been paused by the host. Please contact support.',
        });
        return;
      }

      const shop = await shopDb.ensureShopForOwner(matched.id);
      const token = await sessionsDb.create(matched.id, SESSION_TTL_MS);
      res.json({
        token,
        owner: toPublicOwner(matched),
        shop: shop.shop,
        rateCard: shop.rateCard,
      });
    })
  );

  // Google Sign-In works for ANY existing owner OR creates a brand-new isolated shop account
  app.post(
    '/api/owner/google',
    rateLimitAuth,
    wrapAsync(async (req, res) => {
      const accessToken =
        typeof req.body?.accessToken === 'string' ? req.body.accessToken.trim() : '';
      if (!accessToken) {
        res.status(400).json({ error: 'Missing Google sign-in token.' });
        return;
      }

      const googleProfile = await verifyGoogleAccessToken(accessToken);
      if (!googleProfile) {
        res.status(401).json({ error: 'Could not verify your Google account. Please try again.' });
        return;
      }

      let owner = await ownersDb.findByEmail(googleProfile.email);
      let shop: StoredShop;

      if (!owner) {
        if (!isEmailAllowedForSignup(googleProfile.email)) {
          res.status(403).json({
            error: 'This Google account is not authorized to create a shop owner account.',
          });
          return;
        }

        const rawOwnerName =
          typeof req.body?.name === 'string' && req.body.name.trim()
            ? req.body.name.trim()
            : googleProfile.name;
        const rawShopName =
          typeof req.body?.shopName === 'string' ? req.body.shopName.trim() : '';
        const rawShopAddress =
          typeof req.body?.shopAddress === 'string'
            ? req.body.shopAddress.trim().slice(0, 300)
            : '';
        const phoneDigits = normalizePhoneDigits(req.body?.phone);

        if (
          rawOwnerName.length < 2 ||
          rawOwnerName.length > 80 ||
          rawShopName.length < 2 ||
          rawShopName.length > 120 ||
          phoneDigits.length < 7 ||
          rawShopAddress.length < 5
        ) {
          res.status(400).json({
            needsProfile: true,
            error:
              'To create your shop account with Google, please enter your Shop Name, Owner Name, Phone Number, and Shop Address.',
            googleProfile: {
              name: rawOwnerName.slice(0, 80),
              email: googleProfile.email,
            },
          });
          return;
        }

        const created = await ownersDb.createWithShop({
          owner: {
            id: `own-${crypto.randomUUID()}`,
            name: rawOwnerName.slice(0, 80),
            email: googleProfile.email,
            phone: formatIndianPhone(phoneDigits),
            passwordHash: '',
            createdAt: new Date().toISOString(),
          },
          shopName: rawShopName,
          shopAddress: rawShopAddress,
        });
        owner = created.owner;
        shop = created.shop;
      } else {
        if (owner.isPaused) {
          res.status(403).json({
            error: 'Your owner account has been paused by the host. Please contact support.',
          });
          return;
        }
        shop = await shopDb.ensureShopForOwner(owner.id);
      }

      const token = await sessionsDb.create(owner.id, SESSION_TTL_MS);
      res.json({
        token,
        owner: toPublicOwner(owner),
        shop: shop.shop,
        rateCard: shop.rateCard,
      });
    })
  );

  app.get(
    '/api/owner/me',
    wrapAsync(async (req, res) => {
      const auth = await getAuthenticatedOwnerWithShop(req);
      if (!auth) {
        res.status(401).json({ error: 'Not signed in as owner.' });
        return;
      }
      res.json({
        owner: toPublicOwner(auth.owner),
        shop: auth.shop.shop,
        rateCard: auth.shop.rateCard,
      });
    })
  );

  app.put(
    '/api/owner/profile',
    requireOwner,
    wrapAsync(async (req, res) => {
      const auth = await getAuthenticatedOwnerWithShop(req);
      if (!auth) {
        res.status(401).json({ error: 'Owner sign-in required.' });
        return;
      }

      const ownerName =
        typeof req.body?.ownerName === 'string' ? req.body.ownerName.trim() : '';
      const shopName =
        typeof req.body?.shopName === 'string' ? req.body.shopName.trim() : '';
      const shopAddress =
        typeof req.body?.shopAddress === 'string' ? req.body.shopAddress.trim().slice(0, 300) : '';
      const rawPhone = typeof req.body?.ownerPhone === 'string' ? req.body.ownerPhone.trim() : '';
      const phoneDigits = normalizePhoneDigits(rawPhone);

      if (ownerName.length < 2 || ownerName.length > 80) {
        res.status(400).json({ error: 'Owner name must be between 2 and 80 characters.' });
        return;
      }
      if (shopName.length < 2 || shopName.length > 120) {
        res.status(400).json({ error: 'Shop name must be between 2 and 120 characters.' });
        return;
      }
      if (rawPhone && phoneDigits.length < 7) {
        res.status(400).json({ error: 'Please enter a valid owner phone number.' });
        return;
      }

      const formattedPhone = phoneDigits ? formatIndianPhone(phoneDigits) : '';
      const [updatedOwner, updatedShopState] = await Promise.all([
        ownersDb.updateProfile(auth.owner.id, { name: ownerName, phone: formattedPhone }),
        shopDb.setShopDetails(auth.shop.id, { shopName, shopAddress }),
      ]);

      if (!updatedOwner) {
        res.status(404).json({ error: 'Owner account not found.' });
        return;
      }

      res.json({
        owner: toPublicOwner(updatedOwner),
        shop: updatedShopState.shop,
        rateCard: updatedShopState.rateCard,
      });
    })
  );

  app.post(
    '/api/owner/logout',
    wrapAsync(async (req, res) => {
      const token = getBearerToken(req);
      if (token) {
        await sessionsDb.deleteByToken(token);
      }
      res.json({ ok: true });
    })
  );

  // -------------------------------------------------------------------------
  // Host Admin Routes (Protected, PostgreSQL-backed credentials)
  // -------------------------------------------------------------------------
  app.post(
    '/api/host/login',
    rateLimitAuth,
    wrapAsync(async (req, res) => {
      const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!username || !password) {
        res.status(400).json({ error: 'Please enter host username and password.' });
        return;
      }

      const host = await hostDb.get();
      if (
        !host ||
        host.username.toLowerCase() !== username.toLowerCase() ||
        !verifyPassword(password, host.passwordHash)
      ) {
        res.status(401).json({ error: 'Invalid host username or password.' });
        return;
      }

      const token = await hostSessionsDb.create(SESSION_TTL_MS);
      res.json({
        token,
        host: { username: host.username, updatedAt: host.updatedAt },
      });
    })
  );

  app.post(
    '/api/host/logout',
    wrapAsync(async (req, res) => {
      const token = getBearerToken(req);
      if (token) {
        await hostSessionsDb.deleteByToken(token);
      }
      res.json({ ok: true });
    })
  );

  app.get(
    '/api/host/overview',
    requireHost,
    wrapAsync(async (_req, res) => {
      const overview = await getHostOverview();
      res.json(overview);
    })
  );

  app.post(
    '/api/host/purge-orders',
    requireHost,
    wrapAsync(async (_req, res) => {
      const result = await purgeAllOrdersAndFiles();
      const overview = await getHostOverview();
      res.json({
        deletedOrders: result.deletedOrders,
        deletedFiles: result.deletedFiles,
        overview,
      });
    })
  );

  app.patch(
    '/api/host/owners/:id/pause',
    requireHost,
    wrapAsync(async (req, res) => {
      const ownerId = String(req.params.id || '');
      const paused = Boolean(req.body?.paused);
      const updated = await ownersDb.setPaused(ownerId, paused);
      if (!updated) {
        res.status(404).json({ error: 'Owner account not found.' });
        return;
      }
      const overview = await getHostOverview();
      res.json({ owner: toPublicOwner(updated), paused: updated.isPaused, overview });
    })
  );

  app.delete(
    '/api/host/owners/:id',
    requireHost,
    wrapAsync(async (req, res) => {
      const ownerId = String(req.params.id || '');
      const deleted = await ownersDb.deleteById(ownerId);
      if (!deleted) {
        res.status(404).json({ error: 'Owner account not found.' });
        return;
      }
      const overview = await getHostOverview();
      res.json({ deletedOwnerId: ownerId, overview });
    })
  );

  app.put(
    '/api/host/credentials',
    requireHost,
    rateLimitAuth,
    wrapAsync(async (req, res) => {
      const currentPassword =
        typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
      const newUsername =
        typeof req.body?.newUsername === 'string' ? req.body.newUsername.trim() : '';
      const newPassword =
        typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

      const host = await hostDb.get();
      if (!host || !verifyPassword(currentPassword, host.passwordHash)) {
        res.status(401).json({ error: 'Current host password is incorrect.' });
        return;
      }
      if (newUsername.length < 2 || newUsername.length > 80) {
        res.status(400).json({ error: 'New username must be between 2 and 80 characters.' });
        return;
      }
      if (newPassword.length < 6 || newPassword.length > 128) {
        res.status(400).json({ error: 'New password must be at least 6 characters.' });
        return;
      }

      const updated = await hostDb.updateCredentials(newUsername, hashPassword(newPassword));
      await hostSessionsDb.deleteAll();
      const token = await hostSessionsDb.create(SESSION_TTL_MS);

      res.json({
        token,
        host: { username: updated.username, updatedAt: updated.updatedAt },
      });
    })
  );

  // -------------------------------------------------------------------------
  // Shop & Rate Card Routes (scoped per shop / QR code)
  // -------------------------------------------------------------------------
  app.get(
    '/api/shop',
    wrapAsync(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const qrParam = typeof req.query.shop === 'string' ? req.query.shop.trim() : '';
      if (qrParam) {
        const shop = await shopDb.findByQrCode(qrParam);
        if (!shop) {
          res.status(404).json({ error: 'This QR code is inactive or does not exist.' });
          return;
        }
        res.json({ shop: shop.shop, rateCard: shop.rateCard });
        return;
      }

      const auth = await getAuthenticatedOwnerWithShop(req);
      if (auth) {
        res.json({ shop: auth.shop.shop, rateCard: auth.shop.rateCard });
        return;
      }

      res.status(400).json({ error: 'Missing shop QR code.' });
    })
  );

  app.put(
    '/api/shop/rate-card',
    requireOwner,
    wrapAsync(async (req, res) => {
      const auth = await getAuthenticatedOwnerWithShop(req);
      if (!auth) {
        res.status(401).json({ error: 'Owner sign-in required.' });
        return;
      }
      const current = auth.shop;
      const rc = req.body ?? {};
      const nextRateCard = {
        bwSingle: sanitizeRateValue(rc.bwSingle, current.rateCard.bwSingle),
        bwDouble: sanitizeRateValue(rc.bwDouble, current.rateCard.bwDouble),
        colorSingle: sanitizeRateValue(rc.colorSingle, current.rateCard.colorSingle),
        colorDouble: sanitizeRateValue(rc.colorDouble, current.rateCard.colorDouble),
        paperMultipliers: {
          A4: sanitizeRateValue(rc.paperMultipliers?.A4, current.rateCard.paperMultipliers.A4),
          A3: sanitizeRateValue(rc.paperMultipliers?.A3, current.rateCard.paperMultipliers.A3),
          Legal: sanitizeRateValue(
            rc.paperMultipliers?.Legal,
            current.rateCard.paperMultipliers.Legal
          ),
        },
        binding: {
          none: 0,
          staple: current.rateCard.binding.staple,
          tape: sanitizeRateValue(rc.binding?.tape, current.rateCard.binding.tape),
          spiral: sanitizeRateValue(rc.binding?.spiral, current.rateCard.binding.spiral),
        },
      };
      const updated = await shopDb.saveRateCard(current.id, nextRateCard);
      res.json(updated);
    })
  );

  app.patch(
    '/api/shop/counter',
    requireOwner,
    wrapAsync(async (req, res) => {
      const auth = await getAuthenticatedOwnerWithShop(req);
      if (!auth) {
        res.status(401).json({ error: 'Owner sign-in required.' });
        return;
      }
      const counterOpen =
        typeof req.body?.counterOpen === 'boolean'
          ? req.body.counterOpen
          : !auth.shop.shop.counterOpen;
      const updated = await shopDb.setCounterOpen(auth.shop.id, counterOpen);
      res.json(updated);
    })
  );

  app.post(
    '/api/shop/qr/regenerate',
    requireOwner,
    wrapAsync(async (req, res) => {
      const auth = await getAuthenticatedOwnerWithShop(req);
      if (!auth) {
        res.status(401).json({ error: 'Owner sign-in required.' });
        return;
      }
      const updated = await shopDb.regenerateQr(auth.shop.id);
      res.json(updated);
    })
  );

  // -------------------------------------------------------------------------
  // Orders Routes (strictly scoped by shop_id)
  // -------------------------------------------------------------------------
  app.get(
    '/api/orders/summary',
    wrapAsync(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const qrParam = typeof req.query.shop === 'string' ? req.query.shop.trim() : '';
      if (qrParam) {
        const shop = await shopDb.findByQrCode(qrParam);
        if (!shop) {
          res.json({ activeCount: 0 });
          return;
        }
        res.json({ activeCount: await ordersDb.countActiveByShop(shop.id) });
        return;
      }

      const auth = await getAuthenticatedOwnerWithShop(req);
      if (!auth) {
        res.json({ activeCount: 0 });
        return;
      }
      res.json({ activeCount: await ordersDb.countActiveByShop(auth.shop.id) });
    })
  );

  app.get(
    '/api/orders/status/:token',
    wrapAsync(async (req, res) => {
      const qrParam = typeof req.query.shop === 'string' ? req.query.shop.trim() : '';
      if (!qrParam) {
        res.status(400).json({ error: 'Missing shop QR code.' });
        return;
      }
      const shop = await shopDb.findByQrCode(qrParam);
      if (!shop) {
        res.status(404).json({ error: 'Shop not found.' });
        return;
      }
      const tokenParam = decodeURIComponent(String(req.params.token || '')).toUpperCase();
      const match = await ordersDb.findByTokenAndShop(tokenParam, shop.id);
      if (!match) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      res.json({
        order: {
          id: match.id,
          token: match.token,
          status: match.status,
          pages: match.pages,
          copies: match.copies,
          totalCost: match.totalCost,
          neededBy: match.neededBy,
          createdAt: match.createdAt,
        },
      });
    })
  );

  app.get(
    '/api/owner/orders',
    requireOwner,
    wrapAsync(async (req, res) => {
      const auth = await getAuthenticatedOwnerWithShop(req);
      if (!auth) {
        res.status(401).json({ error: 'Owner sign-in required.' });
        return;
      }
      await purgeExpiredPaidFiles();
      const orders = await ordersDb.getAllByShop(auth.shop.id);
      res.json({ orders });
    })
  );

  app.get(
    '/api/owner/earnings',
    requireOwner,
    wrapAsync(async (req, res) => {
      const auth = await getAuthenticatedOwnerWithShop(req);
      if (!auth) {
        res.status(401).json({ error: 'Owner sign-in required.' });
        return;
      }
      const earnings = await getEarningsSummaryByShop(auth.shop.id);
      res.json({ earnings });
    })
  );

  app.post(
    '/api/owner/reset-week',
    requireOwner,
    wrapAsync(async (req, res) => {
      const auth = await getAuthenticatedOwnerWithShop(req);
      if (!auth) {
        res.status(401).json({ error: 'Owner sign-in required.' });
        return;
      }
      const result = await resetCompletedOrdersData({ shopId: auth.shop.id });
      const earnings = await getEarningsSummaryByShop(auth.shop.id);
      res.json({
        deletedOrders: result.deletedOrders,
        deletedFiles: result.deletedFiles,
        earnings,
      });
    })
  );

  app.post(
    '/api/orders',
    wrapAsync(async (req, res) => {
      const body = req.body ?? {};
      const scannedCode = typeof body.qrCode === 'string' ? body.qrCode.trim() : '';
      if (!scannedCode) {
        res.status(400).json({ error: 'Please scan a valid shop QR code to place an order.' });
        return;
      }

      const shopState = await shopDb.findByQrCode(scannedCode);
      if (!shopState) {
        res.status(400).json({ error: 'This QR code is no longer active.' });
        return;
      }
      if (!shopState.shop.counterOpen) {
        res.status(409).json({ error: 'The shop counter is temporarily paused.' });
        return;
      }

      const customerName =
        typeof body.customerName === 'string' ? body.customerName.trim().slice(0, 80) : '';
      const phoneDigits = normalizePhoneDigits(body.customerPhone);
      const copies = Math.floor(Number(body.copies));
      const color = body.color as PrintColor;
      const sides = body.sides as PrintSides;
      const paperSize = body.paperSize as PaperSize;
      const binding = (body.binding || 'none') as BindingType;
      const neededBy = parseNeededBy(body.neededBy);

      if (!customerName) {
        res.status(400).json({ error: 'Customer name is required.' });
        return;
      }
      if (phoneDigits.length < 7) {
        res.status(400).json({ error: 'Please enter a valid phone number.' });
        return;
      }
      if (!Number.isFinite(copies) || copies < 1 || copies > 200) {
        res.status(400).json({ error: 'Copies must be between 1 and 200.' });
        return;
      }
      if (
        !VALID_COLORS.has(color) ||
        !VALID_SIDES.has(sides) ||
        !VALID_PAPERS.has(paperSize) ||
        !VALID_BINDINGS.has(binding)
      ) {
        res.status(400).json({ error: 'Invalid print or binding options.' });
        return;
      }

      const rawFilesList: Array<{
        fileId: string;
        printMode: FilePrintMode;
        pageRange: string;
        colorMode: FileColorMode;
        colorPages: string;
        sidesMode: FileSidesMode;
        doubleSidedPages: string;
      }> = Array.isArray(body.files)
        ? body.files.map(
            (item: {
              fileId?: unknown;
              printMode?: unknown;
              pageRange?: unknown;
              colorMode?: unknown;
              colorPages?: unknown;
              sidesMode?: unknown;
              doubleSidedPages?: unknown;
            }) => ({
              fileId: typeof item?.fileId === 'string' ? item.fileId.trim() : '',
              printMode: item?.printMode === 'custom' ? 'custom' : 'all',
              pageRange: typeof item?.pageRange === 'string' ? item.pageRange.trim() : 'all',
              colorMode:
                item?.colorMode === 'bw' ||
                item?.colorMode === 'color' ||
                item?.colorMode === 'mixed'
                  ? item.colorMode
                  : color,
              colorPages: typeof item?.colorPages === 'string' ? item.colorPages.trim() : '',
              sidesMode:
                item?.sidesMode === 'single' ||
                item?.sidesMode === 'double' ||
                item?.sidesMode === 'mixed'
                  ? item.sidesMode
                  : sides,
              doubleSidedPages:
                typeof item?.doubleSidedPages === 'string' ? item.doubleSidedPages.trim() : '',
            })
          )
        : typeof body.fileId === 'string' && body.fileId.trim()
          ? [
              {
                fileId: body.fileId.trim(),
                printMode: 'all',
                pageRange: 'all',
                colorMode: color,
                colorPages: '',
                sidesMode: sides,
                doubleSidedPages: '',
              },
            ]
          : [];

      if (rawFilesList.length === 0) {
        res.status(400).json({
          error: 'Please upload at least one PDF or document before generating a token.',
        });
        return;
      }
      if (rawFilesList.length > MAX_FILES_PER_ORDER) {
        res.status(400).json({
          error: `You can upload a maximum of ${MAX_FILES_PER_ORDER} files per order.`,
        });
        return;
      }

      const resolvedFiles: Array<{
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
      }> = [];
      let totalSizeBytes = 0;
      let totalPages = 0;
      let totalBwPages = 0;
      let totalColorPages = 0;
      let totalBwSinglePages = 0;
      let totalBwDoublePages = 0;
      let totalColorSinglePages = 0;
      let totalColorDoublePages = 0;

      for (const entry of rawFilesList) {
        const meta = entry.fileId ? await filesDb.findMetaById(entry.fileId) : null;
        if (!meta) {
          res.status(400).json({
            error: 'One or more uploaded documents are missing. Please upload them again.',
          });
          return;
        }
        if (meta.shopId && meta.shopId !== shopState.id) {
          res.status(403).json({
            error: 'One or more uploaded documents belong to another shop.',
          });
          return;
        }

        const safePath = filesDb.resolveSafePath(meta);
        if (!safePath) {
          res.status(400).json({
            error: `Uploaded file "${meta.originalName}" is missing on disk. Please upload it again.`,
          });
          return;
        }
        let pdfTotalPages: number;
        try {
          const pdfBuffer = fs.readFileSync(safePath);
          pdfTotalPages = await countPdfPagesStrict(pdfBuffer);
        } catch (err) {
          res.status(400).json({
            error:
              err instanceof Error
                ? err.message
                : `Could not read PDF "${meta.originalName}".`,
          });
          return;
        }

        const breakdown = resolveFilePageBreakdown({
          totalPages: pdfTotalPages,
          printMode: entry.printMode,
          pageRange: entry.pageRange,
          colorMode: entry.colorMode,
          colorPagesSpec: entry.colorPages,
          sidesMode: entry.sidesMode,
          doubleSidedPagesSpec: entry.doubleSidedPages,
        });
        if (breakdown.error) {
          res.status(400).json({
            error: `${meta.originalName}: ${breakdown.error}`,
          });
          return;
        }

        const resolvedColorMode: FileColorMode =
          entry.colorMode === 'mixed' && breakdown.colorCount === 0
            ? 'bw'
            : entry.colorMode === 'mixed' && breakdown.bwCount === 0
              ? 'color'
              : entry.colorMode;

        const resolvedSidesMode: FileSidesMode =
          entry.sidesMode === 'mixed' && breakdown.doubleSidedCount === 0
            ? 'single'
            : entry.sidesMode === 'mixed' && breakdown.singleSidedCount === 0
              ? 'double'
              : entry.sidesMode;

        totalSizeBytes += meta.sizeBytes;
        totalPages += breakdown.selectedCount;
        totalBwPages += breakdown.bwCount;
        totalColorPages += breakdown.colorCount;
        totalBwSinglePages += breakdown.bwSingleCount;
        totalBwDoublePages += breakdown.bwDoubleCount;
        totalColorSinglePages += breakdown.colorSingleCount;
        totalColorDoublePages += breakdown.colorDoubleCount;
        resolvedFiles.push({
          fileId: meta.id,
          originalName: meta.originalName,
          mimeType: meta.mimeType,
          sizeBytes: meta.sizeBytes,
          pages: pdfTotalPages,
          printMode: entry.printMode,
          pageRange: breakdown.normalizedPageRange,
          colorMode: resolvedColorMode,
          colorPages: breakdown.normalizedColorPages,
          sidesMode: resolvedSidesMode,
          doubleSidedPages: breakdown.normalizedDoubleSidedPages,
          bwPageCount: breakdown.bwCount,
          colorPageCount: breakdown.colorCount,
          bwSingleCount: breakdown.bwSingleCount,
          bwDoubleCount: breakdown.bwDoubleCount,
          colorSingleCount: breakdown.colorSingleCount,
          colorDoubleCount: breakdown.colorDoubleCount,
        });
      }

      if (totalSizeBytes > MAX_UPLOAD_BYTES) {
        res.status(413).json({
          error: 'Total upload size exceeds the 50 MB limit across all files.',
        });
        return;
      }
      if (totalPages > 5000) {
        res.status(400).json({ error: 'Total page count across all files cannot exceed 5000.' });
        return;
      }

      const firstFile = resolvedFiles[0];
      const summaryName =
        resolvedFiles.length === 1
          ? firstFile.originalName
          : `${resolvedFiles.length} PDFs (${firstFile.originalName} +${resolvedFiles.length - 1})`;

      const derivedColor: PrintColor =
        totalColorPages > 0 && totalBwPages === 0 ? 'color' : color;
      const totalDoublePages = totalBwDoublePages + totalColorDoublePages;
      const totalSinglePages = totalBwSinglePages + totalColorSinglePages;
      const derivedSides: PrintSides =
        totalDoublePages > 0 && totalSinglePages === 0
          ? 'double'
          : totalSinglePages > 0 && totalDoublePages === 0
            ? 'single'
            : sides;

      const pricing = calculateAuthoritativeOrderCost(
        {
          pages: totalPages,
          bwPages: totalBwPages,
          colorPages: totalColorPages,
          bwSinglePages: totalBwSinglePages,
          bwDoublePages: totalBwDoublePages,
          colorSinglePages: totalColorSinglePages,
          colorDoublePages: totalColorDoublePages,
          color: derivedColor,
          sides: derivedSides,
          paperSize,
          binding,
          copies,
        },
        shopState.rateCard
      );

      const order = await ordersDb.createWithToken({
        id: `ord-${crypto.randomUUID()}`,
        shopId: shopState.id,
        customerName,
        customerPhone: formatIndianPhone(phoneDigits),
        fileId: firstFile.fileId,
        fileName: summaryName.slice(0, 120),
        fileSizeBytes: totalSizeBytes,
        fileSourceLabel:
          resolvedFiles.length === 1
            ? typeof body.fileSourceLabel === 'string'
              ? body.fileSourceLabel.slice(0, 80)
              : 'Uploaded document'
            : `${resolvedFiles.length} documents uploaded`,
        mimeType: firstFile.mimeType,
        files: resolvedFiles,
        pages: totalPages,
        color,
        sides,
        paperSize,
        binding,
        copies,
        instructions:
          typeof body.instructions === 'string' ? body.instructions.trim().slice(0, 500) : '',
        neededBy,
        printCost: pricing.printCost,
        bindingCost: pricing.bindingCost,
        totalCost: pricing.totalCost,
      });

      res.status(201).json({ order });
    })
  );

  app.patch(
    '/api/orders/:id/advance',
    requireOwner,
    wrapAsync(async (req, res) => {
      const auth = await getAuthenticatedOwnerWithShop(req);
      if (!auth) {
        res.status(401).json({ error: 'Owner sign-in required.' });
        return;
      }
      const id = String(req.params.id || '');
      const existing = await ordersDb.findByIdAndShop(id, auth.shop.id);
      if (!existing) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      const nextStatus = NEXT_STATUS_MAP[existing.status];
      if (!nextStatus) {
        res.json({ order: existing });
        return;
      }
      const updated = await ordersDb.advanceStatus(id, auth.shop.id, nextStatus);
      res.json({ order: updated });
    })
  );

  // -------------------------------------------------------------------------
  // Uploaded Files Routes (auto-convert to PDF, strictly scoped by shop_id)
  // -------------------------------------------------------------------------
  app.post(
    '/api/files',
    express.raw({ type: 'application/octet-stream', limit: MAX_UPLOAD_BYTES }),
    wrapAsync(async (req, res) => {
      const buffer = req.body;
      if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        res.status(400).json({ error: 'No file data received.' });
        return;
      }
      if (buffer.length > MAX_UPLOAD_BYTES) {
        res.status(413).json({ error: 'File exceeds the 50 MB upload limit.' });
        return;
      }

      const rawName = req.header('x-file-name');
      const rawMime = req.header('x-file-type') || 'application/octet-stream';
      const qrCode = req.header('x-shop-code')?.trim() || '';
      if (!rawName) {
        res.status(400).json({ error: 'Missing file name header.' });
        return;
      }

      let shopId: string | null = null;
      if (qrCode) {
        const shop = await shopDb.findByQrCode(qrCode);
        if (!shop) {
          res.status(400).json({ error: 'This QR code is no longer active.' });
          return;
        }
        shopId = shop.id;
      }

      let decodedName = rawName;
      try {
        decodedName = decodeURIComponent(rawName);
      } catch {
        decodedName = rawName;
      }

      try {
        const prepared = await convertUploadToPdf({
          originalName: decodedName,
          mimeType: rawMime.slice(0, 100),
          buffer,
        });
        if (prepared.buffer.length > MAX_UPLOAD_BYTES) {
          res.status(413).json({ error: 'Converted PDF exceeds the 50 MB upload limit.' });
          return;
        }
        const meta = await filesDb.saveFileBuffer({
          shopId,
          originalName: prepared.originalName,
          mimeType: prepared.mimeType,
          buffer: prepared.buffer,
        });
        res.status(201).json({
          file: {
            id: meta.id,
            originalName: meta.originalName,
            mimeType: meta.mimeType,
            sizeBytes: meta.sizeBytes,
            pages: prepared.pages,
            converted: prepared.converted,
          },
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unsupported file type.',
        });
      }
    })
  );

  app.get(
    '/api/files/:id/check',
    wrapAsync(async (req, res) => {
      const id = String(req.params.id || '');
      if (!id.startsWith('file-')) {
        res.json({ exists: false });
        return;
      }
      const meta = await filesDb.findMetaById(id);
      if (!meta) {
        res.json({ exists: false });
        return;
      }
      const safePath = filesDb.resolveSafePath(meta);
      res.json({ exists: Boolean(safePath) });
    })
  );

  // Only the owning shop's authenticated owner can preview/download their customer PDFs
  app.get(
    '/api/files/:id',
    requireOwner,
    wrapAsync(async (req, res) => {
      const auth = await getAuthenticatedOwnerWithShop(req);
      if (!auth) {
        res.status(401).json({ error: 'Owner sign-in required.' });
        return;
      }
      const id = String(req.params.id || '');
      const meta = await filesDb.findMetaById(id);
      if (!meta || meta.shopId !== auth.shop.id) {
        res.status(404).json({ error: 'File not found.' });
        return;
      }
      const safePath = filesDb.resolveSafePath(meta);
      if (!safePath) {
        res.status(404).json({ error: 'File content not available.' });
        return;
      }

      const forceDownload = req.query.download === '1';
      const safeMime = INLINE_SAFE_MIME_TYPES.has(meta.mimeType)
        ? meta.mimeType
        : 'application/octet-stream';
      const disposition =
        forceDownload || !INLINE_SAFE_MIME_TYPES.has(meta.mimeType) ? 'attachment' : 'inline';
      const fileLabel = await filesDb.findOrderFileLabel(meta.id);
      const cleanLabel = fileLabel ? fileLabel.replace(/[^A-Za-z0-9_-]/g, '') : '';
      const downloadName = cleanLabel ? `${cleanLabel}_${meta.originalName}` : meta.originalName;
      const encodedName = encodeURIComponent(downloadName);

      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', safeMime);
      res.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${encodedName}`);
      fs.createReadStream(safePath).pipe(res);
    })
  );

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    console.error('Server error:', err);
    if (req.path.startsWith('/api/')) {
      res.status(500).json({ error: 'Internal server error.' });
      return;
    }
    res.status(500).send('Internal server error.');
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`QuickCopy Express listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
