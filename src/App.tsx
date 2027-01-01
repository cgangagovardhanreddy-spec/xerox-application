/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CustomerOrderView } from './components/CustomerOrderView';
import { HostPortalView } from './components/HostPortalView';
import { LandingPageView } from './components/LandingPageView';
import { OwnerAuthGate } from './components/OwnerAuthGate';
import { OwnerDashboardView, type OwnerTab } from './components/OwnerDashboardView';
import {
  advanceOrderApi,
  createOrderApi,
  fetchActiveQueueCount,
  fetchOrderStatusByToken,
  fetchOwnerEarnings,
  fetchOwnerMe,
  fetchOwnerOrders,
  fetchShopState,
  logoutOwnerAccount,
  regenerateQrApi,
  resetWeeklyDataApi,
  saveRateCardApi,
  toggleCounterApi,
  updateOwnerProfileApi,
} from './lib/api';
import { signOutGoogle } from './lib/googleAuth';
import { createInitialState } from './lib/store';
import type {
  EarningsSummary,
  OwnerAccount,
  PrintOrder,
  RateCard,
  ShopSettings,
} from './types';

type ActiveView = 'landing' | 'customer' | 'owner' | 'host';
type AuthMode = 'login' | 'setup' | undefined;

function readOwnerTabFromPath(pathname: string): OwnerTab {
  if (pathname === '/owner/qr') return 'qr';
  if (pathname === '/owner/earnings') return 'earnings';
  if (pathname === '/owner/profile') return 'profile';
  return 'queue';
}

function ownerTabToPath(tab: OwnerTab): string {
  if (tab === 'qr') return '/owner/qr';
  if (tab === 'earnings') return '/owner/earnings';
  if (tab === 'profile') return '/owner/profile';
  return '/owner';
}

function readInitialRoute(): {
  view: ActiveView;
  ownerTab: OwnerTab;
  shopCode: string | null;
  authMode: AuthMode;
} {
  const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(window.location.search);
  const rawShopCode = params.get('shop');
  const shopCode = rawShopCode ? rawShopCode.trim() : null;
  const modeParam = params.get('mode');
  const authMode: AuthMode =
    modeParam === 'login' || modeParam === 'setup' ? modeParam : undefined;

  // Customer order page ONLY opens via the shop QR link (/?shop=<code>).
  if (shopCode) {
    return { view: 'customer', ownerTab: 'queue', shopCode, authMode: undefined };
  }
  if (pathname === '/host') {
    return { view: 'host', ownerTab: 'queue', shopCode: null, authMode: undefined };
  }
  if (pathname === '/owner' || pathname.startsWith('/owner/') || params.get('view') === 'owner') {
    return {
      view: 'owner',
      ownerTab: readOwnerTabFromPath(pathname),
      shopCode: null,
      authMode,
    };
  }
  // Default landing/hero page when opening the website link directly.
  return { view: 'landing', ownerTab: 'queue', shopCode: null, authMode: undefined };
}

const OWNER_SESSION_STORAGE_KEY = 'quickcopy_owner_session_v1';

function loadSavedOwnerSession(): { token: string; owner: OwnerAccount } | null {
  try {
    const raw = localStorage.getItem(OWNER_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: unknown; owner?: unknown };
    if (typeof parsed.token === 'string' && parsed.token.length >= 32 && parsed.owner) {
      return { token: parsed.token, owner: parsed.owner as OwnerAccount };
    }
    return null;
  } catch {
    return null;
  }
}

function saveOwnerSession(token: string, owner: OwnerAccount): void {
  try {
    localStorage.setItem(OWNER_SESSION_STORAGE_KEY, JSON.stringify({ token, owner }));
  } catch {
    // Ignore storage errors
  }
}

function clearOwnerSession(): void {
  try {
    localStorage.removeItem(OWNER_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function getCustomerOrdersStorageKey(shopCode: string | null): string {
  return `quickcopy_customer_orders_${shopCode || 'default'}`;
}

function loadSavedCustomerOrders(shopCode: string | null): PrintOrder[] {
  try {
    const raw = localStorage.getItem(getCustomerOrdersStorageKey(shopCode));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PrintOrder[]) : [];
  } catch {
    return [];
  }
}

function saveCustomerOrders(shopCode: string | null, orders: PrintOrder[]): void {
  try {
    const key = getCustomerOrdersStorageKey(shopCode);
    if (orders.length === 0) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(orders.slice(0, 5)));
    }
  } catch {
    // Ignore storage errors
  }
}

export default function App() {
  const initialRoute = readInitialRoute();
  const initial = createInitialState();

  const [shop, setShop] = useState<ShopSettings>(initial.shop);
  const [rateCard, setRateCard] = useState<RateCard>(initial.rateCard);
  const [activeQueueCount, setActiveQueueCount] = useState<number>(0);

  // Separate data slices: owner sees all orders; customers persist their own active order across refresh
  const [ownerOrders, setOwnerOrders] = useState<PrintOrder[]>([]);
  const [earnings, setEarnings] = useState<EarningsSummary | null>(null);
  const [placedOrders, setPlacedOrders] = useState<PrintOrder[]>(() =>
    initialRoute.view === 'customer' ? loadSavedCustomerOrders(initialRoute.shopCode) : []
  );

  const [activeView, setActiveView] = useState<ActiveView>(initialRoute.view);
  const [ownerTab, setOwnerTab] = useState<OwnerTab>(initialRoute.ownerTab);
  const [authMode, setAuthMode] = useState<AuthMode>(initialRoute.authMode);
  const [scannedShopCode, setScannedShopCode] = useState<string | null>(
    initialRoute.shopCode
  );

  // Persist owner session in localStorage so refreshing never logs the owner out
  // (session is only cleared when clicking Log Out, expiring, or being paused/deleted by host)
  const initialOwnerSession = useMemo(() => loadSavedOwnerSession(), []);
  const [ownerToken, setOwnerToken] = useState<string | null>(
    initialOwnerSession?.token ?? null
  );
  const [currentOwner, setCurrentOwner] = useState<OwnerAccount | null>(
    initialOwnerSession?.owner ?? null
  );

  // Verify saved owner session against the server on boot
  useEffect(() => {
    if (!ownerToken) return;
    let active = true;
    void fetchOwnerMe(ownerToken).then((verified) => {
      if (!active) return;
      if (!verified) {
        clearOwnerSession();
        setOwnerToken(null);
        setCurrentOwner(null);
        setOwnerOrders([]);
        setEarnings(null);
        return;
      }
      setCurrentOwner(verified.owner);
      if (verified.shop) setShop(verified.shop);
      if (verified.rateCard) setRateCard(verified.rateCard);
      saveOwnerSession(ownerToken, verified.owner);
    });
    return () => {
      active = false;
    };
  }, [ownerToken]);

  const syncPublicData = useCallback(async () => {
    const shopParam = activeView === 'customer' ? scannedShopCode : null;
    if (!shopParam && !ownerToken) return;
    try {
      const [shopPayload, count] = await Promise.all([
        fetchShopState(ownerToken, shopParam),
        fetchActiveQueueCount(shopParam, ownerToken),
      ]);
      setShop(shopPayload.shop);
      setRateCard(shopPayload.rateCard);
      setActiveQueueCount(count);
    } catch {
      // Keep current rendered state on transient failure
    }
  }, [activeView, ownerToken, scannedShopCode]);

  const syncOwnerOrders = useCallback(async () => {
    if (!ownerToken) return;
    try {
      const [list, earningsData] = await Promise.all([
        fetchOwnerOrders(ownerToken),
        fetchOwnerEarnings(ownerToken),
      ]);
      setOwnerOrders(list);
      setEarnings(earningsData);
      setActiveQueueCount(list.filter((o) => o.status !== 'completed').length);
    } catch {
      // Session expired, paused, or revoked -> clear saved session and show login
      clearOwnerSession();
      setOwnerToken(null);
      setCurrentOwner(null);
      setOwnerOrders([]);
      setEarnings(null);
    }
  }, [ownerToken]);

  // Keep customer's saved orders in sync with localStorage so refreshes preserve the active token screen
  useEffect(() => {
    if (activeView === 'customer') {
      saveCustomerOrders(scannedShopCode, placedOrders);
    }
  }, [activeView, scannedShopCode, placedOrders]);

  const syncPlacedOrderStatus = useCallback(async () => {
    if (placedOrders.length === 0 || !scannedShopCode) return;
    const latest = placedOrders[0];
    const result = await fetchOrderStatusByToken(latest.token, scannedShopCode);
    if (!result.found) {
      // Order was purged/reset on the server -> unfreeze so customer can start fresh
      setPlacedOrders((prev) => prev.filter((o) => o.token !== latest.token));
      return;
    }
    const statusUpdate = result.order;
    if (statusUpdate && statusUpdate.status && statusUpdate.status !== latest.status) {
      setPlacedOrders((prev) =>
        prev.map((o) =>
          o.token === latest.token
            ? { ...o, status: statusUpdate.status! }
            : o
        )
      );
    }
  }, [placedOrders]);

  const handleClearCompletedOrder = useCallback(() => {
    setPlacedOrders([]);
    saveCustomerOrders(scannedShopCode, []);
  }, [scannedShopCode]);

  useEffect(() => {
    void syncPublicData();
    if (activeView === 'owner' && ownerToken) {
      void syncOwnerOrders();
    } else if (activeView === 'customer') {
      void syncPlacedOrderStatus();
    }

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncPublicData();
        if (activeView === 'owner' && ownerToken) {
          void syncOwnerOrders();
        } else if (activeView === 'customer') {
          void syncPlacedOrderStatus();
        }
      }
    }, 5000);
    return () => window.clearInterval(intervalId);
  }, [activeView, ownerToken, syncPublicData, syncOwnerOrders, syncPlacedOrderStatus]);

  useEffect(() => {
    const handlePopState = () => {
      const route = readInitialRoute();
      setActiveView(route.view);
      setOwnerTab(route.ownerTab);
      setAuthMode(route.authMode);
      setScannedShopCode(route.shopCode);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigateTo = useCallback(
    (view: ActiveView, shopCode?: string | null, mode?: AuthMode, tab?: OwnerTab) => {
      const url = new URL(window.location.origin);
      let nextView: ActiveView = view;
      const nextTab: OwnerTab = tab ?? 'queue';
      if (view === 'customer' && shopCode) {
        url.pathname = '/';
        url.searchParams.set('shop', shopCode);
      } else if (view === 'host') {
        url.pathname = '/host';
      } else if (view === 'owner') {
        url.pathname = ownerTabToPath(nextTab);
        if (mode) {
          url.searchParams.set('mode', mode);
        }
      } else {
        url.pathname = '/';
        nextView = 'landing';
      }
      window.history.pushState({}, '', url.toString());
      setActiveView(nextView);
      if (nextView === 'owner') {
        setOwnerTab(nextTab);
      }
      setAuthMode(nextView === 'owner' ? mode : undefined);
      setScannedShopCode(nextView === 'customer' ? (shopCode ?? null) : null);
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    []
  );

  const handleOwnerAuthenticated = useCallback(
    (token: string, owner: OwnerAccount, shopData?: ShopSettings, rateData?: RateCard) => {
      saveOwnerSession(token, owner);
      setOwnerToken(token);
      setCurrentOwner(owner);
      if (shopData) setShop(shopData);
      if (rateData) setRateCard(rateData);
    },
    []
  );

  const handleOwnerLogout = useCallback(() => {
    if (ownerToken) {
      void logoutOwnerAccount(ownerToken);
    }
    void signOutGoogle();
    clearOwnerSession();
    setOwnerToken(null);
    setCurrentOwner(null);
    setOwnerOrders([]);
    setEarnings(null);
  }, [ownerToken]);

  const handlePlaceOrder = useCallback(
    async (
      orderData: Omit<PrintOrder, 'id' | 'token' | 'createdAt' | 'status' | 'printCost' | 'bindingCost' | 'totalCost'>
    ): Promise<PrintOrder> => {
      const created = await createOrderApi({
        customerName: orderData.customerName,
        customerPhone: orderData.customerPhone,
        fileName: orderData.fileName,
        fileSizeBytes: orderData.fileSizeBytes,
        fileSourceLabel: orderData.fileSourceLabel,
        fileId: orderData.fileId,
        mimeType: orderData.mimeType,
        files: orderData.files
          ?.filter((f) => Boolean(f.fileId))
          .map((f) => ({
            fileId: f.fileId!,
            pages: f.pages,
            printMode: f.printMode ?? 'all',
            pageRange: f.pageRange ?? 'all',
            colorMode: f.colorMode ?? orderData.color,
            colorPages: f.colorPages ?? '',
            sidesMode: f.sidesMode ?? orderData.sides,
            doubleSidedPages: f.doubleSidedPages ?? '',
          })),
        pages: orderData.pages,
        color: orderData.color,
        sides: orderData.sides,
        paperSize: orderData.paperSize,
        binding: orderData.binding,
        copies: orderData.copies,
        instructions: orderData.instructions,
        neededBy: orderData.neededBy,
        qrCode: scannedShopCode,
      });

      setPlacedOrders((prev) => [created, ...prev]);
      setActiveQueueCount((c) => c + 1);
      return created;
    },
    [scannedShopCode]
  );

  const handleAdvanceOrder = useCallback(
    async (orderId: string) => {
      if (!ownerToken) return;
      try {
        await advanceOrderApi(ownerToken, orderId);
        await syncOwnerOrders();
      } catch {
        void syncOwnerOrders();
      }
    },
    [ownerToken, syncOwnerOrders]
  );

  const handleSaveRateCard = useCallback(
    async (nextRateCard: RateCard) => {
      if (!ownerToken) return;
      const payload = await saveRateCardApi(ownerToken, nextRateCard);
      setShop(payload.shop);
      setRateCard(payload.rateCard);
    },
    [ownerToken]
  );

  const handleToggleCounterOpen = useCallback(async () => {
    if (!ownerToken) return;
    const payload = await toggleCounterApi(ownerToken, !shop.counterOpen);
    setShop(payload.shop);
    setRateCard(payload.rateCard);
  }, [ownerToken, shop.counterOpen]);

  const handleRegenerateQr = useCallback(async () => {
    if (!ownerToken) return;
    const payload = await regenerateQrApi(ownerToken);
    setShop(payload.shop);
    setRateCard(payload.rateCard);
  }, [ownerToken]);

  const handleSaveProfile = useCallback(
    async (profile: {
      shopName: string;
      shopAddress: string;
      ownerName: string;
      ownerPhone: string;
    }) => {
      if (!ownerToken) return;
      const payload = await updateOwnerProfileApi(ownerToken, profile);
      saveOwnerSession(ownerToken, payload.owner);
      setCurrentOwner(payload.owner);
      setShop(payload.shop);
      setRateCard(payload.rateCard);
    },
    [ownerToken]
  );

  const handleResetWeek = useCallback(async (): Promise<{
    deletedOrders: number;
    deletedFiles: number;
  }> => {
    if (!ownerToken) {
      throw new Error('Owner sign-in required.');
    }
    const res = await resetWeeklyDataApi(ownerToken);
    setEarnings(res.earnings);
    await syncOwnerOrders();
    return { deletedOrders: res.deletedOrders, deletedFiles: res.deletedFiles };
  }, [ownerToken, syncOwnerOrders]);

  if (activeView === 'host') {
    return <HostPortalView onBackHome={() => navigateTo('landing')} />;
  }

  if (activeView === 'landing') {
    return (
      <LandingPageView
        onLogin={() => navigateTo('owner', null, 'login')}
        onCreateAccount={() => navigateTo('owner', null, 'setup')}
        onOpenHost={() => navigateTo('host')}
      />
    );
  }

  if (activeView === 'owner') {
    return ownerToken && currentOwner ? (
      <OwnerDashboardView
        activeTab={ownerTab}
        owner={currentOwner}
        ownerToken={ownerToken}
        orders={ownerOrders}
        earnings={earnings}
        rateCard={rateCard}
        shop={shop}
        onChangeTab={(tab) => navigateTo('owner', null, undefined, tab)}
        onAdvanceOrder={(id) => void handleAdvanceOrder(id)}
        onSaveRateCard={handleSaveRateCard}
        onSaveProfile={handleSaveProfile}
        onResetWeek={handleResetWeek}
        onToggleCounterOpen={() => void handleToggleCounterOpen()}
        onRegenerateQr={() => void handleRegenerateQr()}
        onOpenCustomerOrder={(code) => navigateTo('customer', code ?? shop.qrCode)}
        onOwnerLogout={handleOwnerLogout}
      />
    ) : (
      <OwnerAuthGate
        initialMode={authMode}
        onAuthenticated={handleOwnerAuthenticated}
        onBackHome={() => navigateTo('landing')}
      />
    );
  }

  return (
    <CustomerOrderView
      activeQueueCount={activeQueueCount}
      placedOrders={placedOrders}
      rateCard={rateCard}
      shop={shop}
      scannedShopCode={scannedShopCode}
      onPlaceOrder={handlePlaceOrder}
      onStartNewOrder={handleClearCompletedOrder}
    />
  );
}
