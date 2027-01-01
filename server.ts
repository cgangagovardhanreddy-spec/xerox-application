import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { PDFDocument } from 'pdf-lib';
import { createServer as createViteServer } from 'vite';
import {
  calculateAuthoritativeOrderCost,
  checkAndRunWeeklyReset,
  filesDb,
  getEarningsSummary,
  getHostOverview,
  hostDb,
  hostSessionsDb,
  initDatabase,
  ordersDb,
  ownersDb,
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
} from './server/databases';

const PORT = Number(process.env.PORT) || 3000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days (stays signed in until logout or host revoke)
const MAX_AUTH_ATTEMPTS_PER_WINDOW = 20;
const RATE_WINDOW_MS = 60 * 1000;
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB (single or combined multi-PDF orders)
const MAX_FILES_PER_ORDER = 9;

function getAllowedOwnerEmail(): string {
  return normalizeEmail(process.env.OWNER_EMAIL);
}

function isPdfFile(fileName: string, mimeType: string): boolean {
  return (
    mimeType.toLowerCase() === 'application/pdf' ||
    fileName.toLowerCase().endsWith('.pdf')
  );
}

async function countPdfPagesAuthoritative(buffer: Buffer): Promise<number> {
  if (buffer.length < 5 || buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new Error('Unreadable or invalid PDF file. Please upload a valid PDF.');
  }
  try {
    const doc = await PDFDocument.load(buffer, { ignoreEncryption: false });
    const count = doc.getPageCount();
    if (!Number.isFinite(count) || count < 1 || count > 2000) {
      throw new Error('PDF page count must be between 1 and 2000 pages.');
    }
    return count;
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (message.includes('between 1 and 2000')) {
      throw err;
    }
    throw new Error('Unreadable, corrupted, or password-protected PDF file. Please upload a valid, unlocked PDF.');
  }
}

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

async function getAuthenticatedOwner(
  req: Request
): Promise<{ token: string; owner: StoredOwner } | null> {
  const token = getBearerToken(req);
  if (!token) return null;
  const owner = await sessionsDb.findOwnerByToken(token);
  if (!owner) return null;
  return { token, owner };
}

function requireOwner(req: Request, res: Response, next: NextFunction): void {
  void getAuthenticatedOwner(req)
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
  // Seed initial host account once (only if quickcopy.host_account is empty).
  // After first creation or password change, the database row is the sole source of truth.
  const initialHostUser = (process.env.HOST_INITIAL_USERNAME || 'Cole').trim();
  const initialHostPass = process.env.HOST_INITIAL_PASSWORD || 'Cole@123';
  await hostDb.ensureInitial(initialHostUser, hashPassword(initialHostPass));
  await runMaintenanceJobs();

  // Check every 30s for paid orders past 5-minute file retention and weekly rollovers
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
      await shopDb.get();
      res.json({ ok: true, database: 'postgresql' });
    })
  );

  // -------------------------------------------------------------------------
  // Owner Authentication Routes (PostgreSQL-backed)
  // -------------------------------------------------------------------------
  app.get(
    '/api/owner/status',
    wrapAsync(async (_req, res) => {
      res.json({ hasOwner: await ownersDb.hasAny() });
    })
  );

  // One-time first-run owner claim — locks automatically once an owner exists
  app.post(
    '/api/owner/setup',
    rateLimitAuth,
    wrapAsync(async (req, res) => {
      if (await ownersDb.hasAny()) {
        res.status(409).json({
          error: 'An owner account is already configured. Please sign in with your owner credentials.',
        });
        return;
      }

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
      const allowedOwnerEmail = getAllowedOwnerEmail();
      if (!allowedOwnerEmail) {
        res.status(403).json({
          error: 'Owner setup is disabled. Set OWNER_EMAIL in the server environment first.',
        });
        return;
      }
      if (!isValidEmail(email)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }
      if (email !== allowedOwnerEmail) {
        res.status(403).json({
          error: 'This email address is not authorized for first-time owner setup.',
        });
        return;
      }
      if (password.length < 6 || password.length > 128) {
        res.status(400).json({ error: 'Password must be at least 6 characters.' });
        return;
      }

      const owner: StoredOwner = await ownersDb.insert({
        id: `own-${crypto.randomUUID()}`,
        name: rawName,
        email,
        phone: formatIndianPhone(phoneDigits),
        passwordHash: hashPassword(password),
        createdAt: new Date().toISOString(),
      });

      await shopDb.setShopDetails({
        shopName: rawShopName,
        shopAddress: rawShopAddress,
      });

      const token = await sessionsDb.create(owner.id, SESSION_TTL_MS);
      res.status(201).json({ token, owner: toPublicOwner(owner) });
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
      if (!matched || !verifyPassword(password, matched.passwordHash)) {
        res.status(401).json({ error: 'Invalid owner email or password.' });
        return;
      }
      if (matched.isPaused) {
        res.status(403).json({
          error: 'Your owner account has been paused by the host. Please contact support.',
        });
        return;
      }

      const token = await sessionsDb.create(matched.id, SESSION_TTL_MS);
      res.json({ token, owner: toPublicOwner(matched) });
    })
  );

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
      if (!owner) {
        if (!(await ownersDb.hasAny())) {
          const allowedOwnerEmail = getAllowedOwnerEmail();
          if (!allowedOwnerEmail) {
            res.status(403).json({
              error: 'Owner setup is disabled. Set OWNER_EMAIL in the server environment first.',
            });
            return;
          }
          if (googleProfile.email !== allowedOwnerEmail) {
            res.status(403).json({
              error: 'This Google account is not authorized for first-time owner setup.',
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
                'To create your owner account with Google, please enter your Shop Name, Owner Name, Phone Number, and Shop Address.',
              googleProfile: {
                name: rawOwnerName.slice(0, 80),
                email: googleProfile.email,
              },
            });
            return;
          }

          owner = await ownersDb.insert({
            id: `own-${crypto.randomUUID()}`,
            name: rawOwnerName.slice(0, 80),
            email: googleProfile.email,
            phone: formatIndianPhone(phoneDigits),
            passwordHash: '',
            createdAt: new Date().toISOString(),
          });
          await shopDb.setShopDetails({
            shopName: rawShopName,
            shopAddress: rawShopAddress,
          });
        } else {
          res.status(403).json({
            error: `Google account ${googleProfile.email} is not authorized as the shop owner account.`,
          });
          return;
        }
      } else if (owner.isPaused) {
        res.status(403).json({
          error: 'Your owner account has been paused by the host. Please contact support.',
        });
        return;
      }

      const token = await sessionsDb.create(owner.id, SESSION_TTL_MS);
      res.json({ token, owner: toPublicOwner(owner) });
    })
  );

  app.get(
    '/api/owner/me',
    wrapAsync(async (req, res) => {
      const auth = await getAuthenticatedOwner(req);
      if (!auth) {
        res.status(401).json({ error: 'Not signed in as owner.' });
        return;
      }
      res.json({ owner: toPublicOwner(auth.owner) });
    })
  );

  app.put(
    '/api/owner/profile',
    requireOwner,
    wrapAsync(async (req, res) => {
      const auth = await getAuthenticatedOwner(req);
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
        shopDb.setShopDetails({ shopName, shopAddress }),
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
      // Revoke all old host sessions and issue a fresh token
      await hostSessionsDb.deleteAll();
      const token = await hostSessionsDb.create(SESSION_TTL_MS);

      res.json({
        token,
        host: { username: updated.username, updatedAt: updated.updatedAt },
      });
    })
  );

  // -------------------------------------------------------------------------
  // Shop & Rate Card Database Routes (PostgreSQL-backed)
  // -------------------------------------------------------------------------
  app.get(
    '/api/shop',
    wrapAsync(async (_req, res) => {
      res.json(await shopDb.get());
    })
  );

  app.put(
    '/api/shop/rate-card',
    requireOwner,
    wrapAsync(async (req, res) => {
      const current = await shopDb.get();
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
      const updated = await shopDb.saveRateCard(nextRateCard);
      res.json(updated);
    })
  );

  app.patch(
    '/api/shop/counter',
    requireOwner,
    wrapAsync(async (req, res) => {
      const current = await shopDb.get();
      const counterOpen =
        typeof req.body?.counterOpen === 'boolean'
          ? req.body.counterOpen
          : !current.shop.counterOpen;
      const updated = await shopDb.setCounterOpen(counterOpen);
      res.json(updated);
    })
  );

  app.post(
    '/api/shop/qr/regenerate',
    requireOwner,
    wrapAsync(async (_req, res) => {
      const updated = await shopDb.regenerateQr();
      res.json(updated);
    })
  );

  // -------------------------------------------------------------------------
  // Orders Database Routes (PostgreSQL-backed)
  // -------------------------------------------------------------------------
  app.get(
    '/api/orders/summary',
    wrapAsync(async (_req, res) => {
      const activeCount = await ordersDb.countActive();
      res.json({ activeCount });
    })
  );

  app.get(
    '/api/orders/status/:token',
    wrapAsync(async (req, res) => {
      const tokenParam = decodeURIComponent(String(req.params.token || '')).toUpperCase();
      const match = await ordersDb.findByToken(tokenParam);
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
    wrapAsync(async (_req, res) => {
      await purgeExpiredPaidFiles();
      const orders = await ordersDb.getAll();
      res.json({ orders });
    })
  );

  app.get(
    '/api/owner/earnings',
    requireOwner,
    wrapAsync(async (_req, res) => {
      const earnings = await getEarningsSummary();
      res.json({ earnings });
    })
  );

  app.post(
    '/api/owner/reset-week',
    requireOwner,
    wrapAsync(async (_req, res) => {
      const result = await resetCompletedOrdersData();
      const earnings = await getEarningsSummary();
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
      const shopState = await shopDb.get();
      if (!shopState.shop.counterOpen) {
        res.status(409).json({ error: 'The shop counter is temporarily paused.' });
        return;
      }

      const body = req.body ?? {};
      const scannedCode = typeof body.qrCode === 'string' ? body.qrCode.trim() : '';
      if (scannedCode && scannedCode !== shopState.shop.qrCode) {
        res.status(400).json({ error: 'This QR code is no longer active.' });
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

      // Accept either multi-file array `body.files` (max 9, total <= 50 MB) or legacy single `body.fileId`
      const rawFilesList: Array<{ fileId: string; pages: number }> = Array.isArray(body.files)
        ? body.files.map((item: { fileId?: unknown; pages?: unknown }) => ({
            fileId: typeof item?.fileId === 'string' ? item.fileId.trim() : '',
            pages: Math.floor(Number(item?.pages)),
          }))
        : typeof body.fileId === 'string' && body.fileId.trim()
          ? [{ fileId: body.fileId.trim(), pages: Math.floor(Number(body.pages)) }]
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
      }> = [];
      let totalSizeBytes = 0;
      let totalPages = 0;

      for (const entry of rawFilesList) {
        const meta = entry.fileId ? await filesDb.findMetaById(entry.fileId) : null;
        if (!meta) {
          res.status(400).json({
            error: 'One or more uploaded documents are missing. Please upload them again.',
          });
          return;
        }

        let authoritativePages: number;
        if (isPdfFile(meta.originalName, meta.mimeType)) {
          // Never trust browser-supplied page counts for PDFs: always re-read and count on the server.
          const safePath = filesDb.resolveSafePath(meta);
          if (!safePath) {
            res.status(400).json({
              error: `Uploaded PDF "${meta.originalName}" is missing on disk. Please upload it again.`,
            });
            return;
          }
          try {
            const pdfBuffer = fs.readFileSync(safePath);
            authoritativePages = await countPdfPagesAuthoritative(pdfBuffer);
          } catch (err) {
            res.status(400).json({
              error:
                err instanceof Error
                  ? err.message
                  : `Could not read PDF "${meta.originalName}".`,
            });
            return;
          }
        } else {
          if (!Number.isFinite(entry.pages) || entry.pages < 1 || entry.pages > 2000) {
            res.status(400).json({ error: 'Each file page count must be between 1 and 2000.' });
            return;
          }
          authoritativePages = entry.pages;
        }

        totalSizeBytes += meta.sizeBytes;
        totalPages += authoritativePages;
        resolvedFiles.push({
          fileId: meta.id,
          originalName: meta.originalName,
          mimeType: meta.mimeType,
          sizeBytes: meta.sizeBytes,
          pages: authoritativePages,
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

      const pricing = calculateAuthoritativeOrderCost(
        { pages: totalPages, color, sides, paperSize, binding, copies },
        shopState.rateCard
      );

      const order = await ordersDb.createWithToken({
        id: `ord-${crypto.randomUUID()}`,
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
      const id = String(req.params.id || '');
      const existing = await ordersDb.findById(id);
      if (!existing) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      const nextStatus = NEXT_STATUS_MAP[existing.status];
      if (!nextStatus) {
        res.json({ order: existing });
        return;
      }
      const updated = await ordersDb.advanceStatus(id, nextStatus);
      res.json({ order: updated });
    })
  );

  // -------------------------------------------------------------------------
  // Uploaded Files Database Routes (metadata in PostgreSQL, bytes on disk)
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
      if (!rawName) {
        res.status(400).json({ error: 'Missing file name header.' });
        return;
      }

      let decodedName = rawName;
      try {
        decodedName = decodeURIComponent(rawName);
      } catch {
        decodedName = rawName;
      }

      let serverPdfPages: number | undefined;
      if (isPdfFile(decodedName, rawMime)) {
        try {
          serverPdfPages = await countPdfPagesAuthoritative(buffer);
        } catch (err) {
          res.status(400).json({
            error:
              err instanceof Error
                ? err.message
                : 'Unreadable or invalid PDF file. Please upload a valid PDF.',
          });
          return;
        }
      }

      try {
        const meta = await filesDb.saveFileBuffer({
          originalName: decodedName,
          mimeType: rawMime.slice(0, 100),
          buffer,
        });
        res.status(201).json({
          file: {
            id: meta.id,
            originalName: meta.originalName,
            mimeType: meta.mimeType,
            sizeBytes: meta.sizeBytes,
            ...(serverPdfPages !== undefined ? { pages: serverPdfPages } : {}),
          },
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unsupported file type.',
        });
      }
    })
  );

  // Lightweight public check so a customer page refresh knows if its uploaded file still exists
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

  // Only authenticated shop owner can preview/download customer documents
  app.get(
    '/api/files/:id',
    requireOwner,
    wrapAsync(async (req, res) => {
      const id = String(req.params.id || '');
      const meta = await filesDb.findMetaById(id);
      if (!meta) {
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

  // Error handler for API errors (never leaks stack traces to clients)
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
