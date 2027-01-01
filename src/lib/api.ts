import type {
  BindingType,
  EarningsSummary,
  HostAccount,
  HostOverviewPayload,
  OwnerAccount,
  PaperSize,
  PrintColor,
  PrintOrder,
  PrintSides,
  RateCard,
  ShopSettings,
} from '../types';

export interface ShopPayload {
  shop: ShopSettings;
  rateCard: RateCard;
}

export interface UploadedFileResponse {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  pages?: number;
  converted?: boolean;
}

export interface OwnerAuthResponse {
  token: string;
  owner: OwnerAccount;
  shop?: ShopSettings;
  rateCard?: RateCard;
}

async function readError(response: Response, fallback: string): Promise<string> {
  try {
    const data = (await response.json()) as { error?: unknown };
    if (typeof data?.error === 'string' && data.error.trim()) {
      return data.error;
    }
  } catch {
    // Ignore JSON parse failure
  }
  return fallback;
}

function ownerHeaders(ownerToken: string, extra?: Record<string, string>): Record<string, string> {
  return {
    Authorization: `Bearer ${ownerToken}`,
    ...(extra ?? {}),
  };
}

// ---------------------------------------------------------------------------
// Public & Customer Endpoints
// ---------------------------------------------------------------------------
export async function fetchShopState(
  ownerToken?: string | null,
  shopCode?: string | null
): Promise<ShopPayload> {
  const query = shopCode ? `?shop=${encodeURIComponent(shopCode)}` : '';
  const response = await fetch(`/api/shop${query}`, {
    cache: 'no-store',
    headers: ownerToken ? { Authorization: `Bearer ${ownerToken}` } : undefined,
  });
  if (!response.ok) {
    throw new Error(await readError(response, 'Could not load shop settings.'));
  }
  return (await response.json()) as ShopPayload;
}

export async function fetchActiveQueueCount(
  shopCode?: string | null,
  ownerToken?: string | null
): Promise<number> {
  const query = shopCode ? `?shop=${encodeURIComponent(shopCode)}` : '';
  const response = await fetch(`/api/orders/summary${query}`, {
    cache: 'no-store',
    headers: ownerToken ? { Authorization: `Bearer ${ownerToken}` } : undefined,
  });
  if (!response.ok) return 0;
  const data = (await response.json()) as { activeCount: number };
  return data.activeCount;
}

export async function checkUploadedFileExists(fileId: string): Promise<boolean> {
  try {
    const response = await fetch(`/api/files/${encodeURIComponent(fileId)}/check`);
    if (!response.ok) return false;
    const data = (await response.json()) as { exists?: boolean };
    return Boolean(data.exists);
  } catch {
    return false;
  }
}

export async function fetchOrderStatusByToken(
  token: string,
  shopCode?: string | null
): Promise<{ found: boolean; order: Partial<PrintOrder> | null }> {
  try {
    const query = shopCode ? `?shop=${encodeURIComponent(shopCode)}` : '';
    const response = await fetch(
      `/api/orders/status/${encodeURIComponent(token)}${query}`
    );
    if (response.status === 404) return { found: false, order: null };
    if (!response.ok) return { found: true, order: null };
    const data = (await response.json()) as { order: Partial<PrintOrder> };
    return { found: true, order: data.order };
  } catch {
    return { found: true, order: null };
  }
}

export async function createOrderApi(
  payload: {
    customerName: string;
    customerPhone: string;
    fileName: string;
    fileSizeBytes: number;
    fileSourceLabel: string;
    fileId?: string;
    mimeType?: string;
    files?: Array<{
      fileId: string;
      pages: number;
      printMode?: 'all' | 'custom';
      pageRange?: string;
      colorMode?: 'bw' | 'color' | 'mixed';
      colorPages?: string;
      sidesMode?: 'single' | 'double' | 'mixed';
      doubleSidedPages?: string;
    }>;
    pages: number;
    color: PrintColor;
    sides: PrintSides;
    paperSize: PaperSize;
    binding: BindingType;
    copies: number;
    instructions: string;
    neededBy?: string;
    qrCode?: string | null;
  }
): Promise<PrintOrder> {
  const response = await fetch('/api/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(await readError(response, 'Could not place order.'));
  }
  const data = (await response.json()) as { order: PrintOrder };
  return data.order;
}

export function uploadDocumentFile(
  file: File,
  onProgress?: (percent: number) => void,
  shopCode?: string | null
): Promise<UploadedFileResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/files', true);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    xhr.setRequestHeader('X-File-Type', file.type || 'application/octet-stream');
    if (shopCode) {
      xhr.setRequestHeader('X-Shop-Code', shopCode);
    }
    xhr.timeout = 120_000;

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        const percent = Math.min(100, Math.round((event.loaded / event.total) * 100));
        onProgress?.(percent);
      }
    };

    xhr.onload = () => {
      let data: { file?: UploadedFileResponse; error?: unknown } | null = null;
      try {
        data = JSON.parse(xhr.responseText) as {
          file?: UploadedFileResponse;
          error?: unknown;
        };
      } catch {
        data = null;
      }

      if (xhr.status >= 200 && xhr.status < 300 && data?.file) {
        onProgress?.(100);
        resolve(data.file);
        return;
      }

      const errorMessage =
        typeof data?.error === 'string' && data.error.trim()
          ? data.error
          : 'Could not upload file. Please try again.';
      reject(new Error(errorMessage));
    };

    xhr.onerror = () => {
      reject(new Error('Network error while uploading file. Please check your connection and try again.'));
    };

    xhr.ontimeout = () => {
      reject(new Error('Upload timed out. Please check your connection and try again.'));
    };

    xhr.send(file);
  });
}

// ---------------------------------------------------------------------------
// Owner Authentication & Protected Dashboard Endpoints
// ---------------------------------------------------------------------------
export async function fetchOwnerStatus(): Promise<boolean> {
  const response = await fetch('/api/owner/status');
  if (!response.ok) return true;
  const data = (await response.json()) as { hasOwner: boolean };
  return Boolean(data.hasOwner);
}

export async function setupOwnerAccount(payload: {
  name: string;
  shopName?: string;
  shopAddress?: string;
  phone?: string;
  email: string;
  password: string;
}): Promise<OwnerAuthResponse> {
  const response = await fetch('/api/owner/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(await readError(response, 'Could not create owner account.'));
  }
  return (await response.json()) as OwnerAuthResponse;
}

export async function loginOwnerAccount(payload: {
  email: string;
  password: string;
}): Promise<OwnerAuthResponse> {
  const response = await fetch('/api/owner/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(await readError(response, 'Invalid owner email or password.'));
  }
  return (await response.json()) as OwnerAuthResponse;
}

export async function fetchOwnerMe(
  ownerToken: string
): Promise<{ owner: OwnerAccount; shop?: ShopSettings; rateCard?: RateCard } | null> {
  try {
    const response = await fetch('/api/owner/me', {
      headers: ownerHeaders(ownerToken),
    });
    if (!response.ok) return null;
    return (await response.json()) as {
      owner: OwnerAccount;
      shop?: ShopSettings;
      rateCard?: RateCard;
    };
  } catch {
    return null;
  }
}

export async function loginOwnerWithGoogle(
  accessToken: string,
  profile?: { name?: string; shopName?: string; phone?: string; shopAddress?: string }
): Promise<OwnerAuthResponse> {
  const response = await fetch('/api/owner/google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accessToken, ...(profile ?? {}) }),
  });
  if (!response.ok) {
    let data: { error?: unknown; needsProfile?: boolean; googleProfile?: { name: string; email: string } } = {};
    try {
      data = (await response.json()) as typeof data;
    } catch {
      // ignore
    }
    const err = new Error(
      typeof data.error === 'string' && data.error.trim()
        ? data.error
        : 'Could not sign in with Google.'
    ) as Error & { needsProfile?: boolean; googleProfile?: { name: string; email: string } };
    if (data.needsProfile) {
      err.needsProfile = true;
      err.googleProfile = data.googleProfile;
    }
    throw err;
  }
  return (await response.json()) as OwnerAuthResponse;
}

export async function updateOwnerProfileApi(
  ownerToken: string,
  payload: {
    shopName: string;
    shopAddress: string;
    ownerName: string;
    ownerPhone: string;
  }
): Promise<{ owner: OwnerAccount; shop: ShopSettings; rateCard: RateCard }> {
  const response = await fetch('/api/owner/profile', {
    method: 'PUT',
    headers: ownerHeaders(ownerToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(await readError(response, 'Could not update shop & owner details.'));
  }
  return (await response.json()) as {
    owner: OwnerAccount;
    shop: ShopSettings;
    rateCard: RateCard;
  };
}

export async function logoutOwnerAccount(ownerToken: string): Promise<void> {
  await fetch('/api/owner/logout', {
    method: 'POST',
    headers: ownerHeaders(ownerToken),
  }).catch(() => {});
}

// ---------------------------------------------------------------------------
// Host Admin Portal Endpoints
// ---------------------------------------------------------------------------
export async function loginHostAccount(payload: {
  username: string;
  password: string;
}): Promise<{ token: string; host: HostAccount }> {
  const response = await fetch('/api/host/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(await readError(response, 'Invalid host username or password.'));
  }
  return (await response.json()) as { token: string; host: HostAccount };
}

export async function logoutHostAccount(hostToken: string): Promise<void> {
  await fetch('/api/host/logout', {
    method: 'POST',
    headers: ownerHeaders(hostToken),
  }).catch(() => {});
}

export async function fetchHostOverview(hostToken: string): Promise<HostOverviewPayload> {
  const response = await fetch('/api/host/overview', {
    headers: ownerHeaders(hostToken),
  });
  if (!response.ok) {
    throw new Error(await readError(response, 'Could not load host dashboard.'));
  }
  return (await response.json()) as HostOverviewPayload;
}

export async function purgeAllHostOrders(
  hostToken: string
): Promise<{
  deletedOrders: number;
  deletedFiles: number;
  overview: HostOverviewPayload;
}> {
  const response = await fetch('/api/host/purge-orders', {
    method: 'POST',
    headers: ownerHeaders(hostToken),
  });
  if (!response.ok) {
    throw new Error(await readError(response, 'Could not delete previous data.'));
  }
  return (await response.json()) as {
    deletedOrders: number;
    deletedFiles: number;
    overview: HostOverviewPayload;
  };
}

export async function setHostOwnerPaused(
  hostToken: string,
  ownerId: string,
  paused: boolean
): Promise<{ paused: boolean; overview: HostOverviewPayload }> {
  const response = await fetch(`/api/host/owners/${encodeURIComponent(ownerId)}/pause`, {
    method: 'PATCH',
    headers: ownerHeaders(hostToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ paused }),
  });
  if (!response.ok) {
    throw new Error(await readError(response, 'Could not update owner account status.'));
  }
  return (await response.json()) as { paused: boolean; overview: HostOverviewPayload };
}

export async function deleteHostOwner(
  hostToken: string,
  ownerId: string
): Promise<{ deletedOwnerId: string; overview: HostOverviewPayload }> {
  const response = await fetch(`/api/host/owners/${encodeURIComponent(ownerId)}`, {
    method: 'DELETE',
    headers: ownerHeaders(hostToken),
  });
  if (!response.ok) {
    throw new Error(await readError(response, 'Could not delete owner account.'));
  }
  return (await response.json()) as {
    deletedOwnerId: string;
    overview: HostOverviewPayload;
  };
}

export async function updateHostCredentials(
  hostToken: string,
  payload: {
    currentPassword: string;
    newUsername: string;
    newPassword: string;
  }
): Promise<{ token: string; host: HostAccount }> {
  const response = await fetch('/api/host/credentials', {
    method: 'PUT',
    headers: ownerHeaders(hostToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(await readError(response, 'Could not update host credentials.'));
  }
  return (await response.json()) as { token: string; host: HostAccount };
}

export async function fetchOwnerOrders(ownerToken: string): Promise<PrintOrder[]> {
  const response = await fetch('/api/owner/orders', {
    headers: ownerHeaders(ownerToken),
  });
  if (!response.ok) {
    throw new Error(await readError(response, 'Could not load orders.'));
  }
  const data = (await response.json()) as { orders: PrintOrder[] };
  return data.orders;
}

export async function fetchOwnerEarnings(ownerToken: string): Promise<EarningsSummary> {
  const response = await fetch('/api/owner/earnings', {
    headers: ownerHeaders(ownerToken),
  });
  if (!response.ok) {
    throw new Error(await readError(response, 'Could not load earnings summary.'));
  }
  const data = (await response.json()) as { earnings: EarningsSummary };
  return data.earnings;
}

export async function resetWeeklyDataApi(
  ownerToken: string
): Promise<{ deletedOrders: number; deletedFiles: number; earnings: EarningsSummary }> {
  const response = await fetch('/api/owner/reset-week', {
    method: 'POST',
    headers: ownerHeaders(ownerToken),
  });
  if (!response.ok) {
    throw new Error(await readError(response, 'Could not reset weekly data.'));
  }
  return (await response.json()) as {
    deletedOrders: number;
    deletedFiles: number;
    earnings: EarningsSummary;
  };
}

export async function advanceOrderApi(
  ownerToken: string,
  orderId: string
): Promise<PrintOrder> {
  const response = await fetch(`/api/orders/${encodeURIComponent(orderId)}/advance`, {
    method: 'PATCH',
    headers: ownerHeaders(ownerToken),
  });
  if (!response.ok) {
    throw new Error(await readError(response, 'Could not update order status.'));
  }
  const data = (await response.json()) as { order: PrintOrder };
  return data.order;
}

export async function saveRateCardApi(
  ownerToken: string,
  rateCard: RateCard
): Promise<ShopPayload> {
  const response = await fetch('/api/shop/rate-card', {
    method: 'PUT',
    headers: ownerHeaders(ownerToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(rateCard),
  });
  if (!response.ok) {
    throw new Error(await readError(response, 'Could not save rate card.'));
  }
  return (await response.json()) as ShopPayload;
}

export async function toggleCounterApi(
  ownerToken: string,
  counterOpen: boolean
): Promise<ShopPayload> {
  const response = await fetch('/api/shop/counter', {
    method: 'PATCH',
    headers: ownerHeaders(ownerToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ counterOpen }),
  });
  if (!response.ok) {
    throw new Error(await readError(response, 'Could not update counter status.'));
  }
  return (await response.json()) as ShopPayload;
}

export async function regenerateQrApi(ownerToken: string): Promise<ShopPayload> {
  const response = await fetch('/api/shop/qr/regenerate', {
    method: 'POST',
    headers: ownerHeaders(ownerToken),
  });
  if (!response.ok) {
    throw new Error(await readError(response, 'Could not regenerate QR link.'));
  }
  return (await response.json()) as ShopPayload;
}

export async function fetchProtectedFileBlob(
  ownerToken: string,
  fileId: string,
  forceDownload = false
): Promise<Blob> {
  const query = forceDownload ? '?download=1' : '';
  const response = await fetch(`/api/files/${encodeURIComponent(fileId)}${query}`, {
    headers: ownerHeaders(ownerToken),
  });
  if (!response.ok) {
    throw new Error(await readError(response, 'Could not load document file.'));
  }
  return response.blob();
}

export async function downloadProtectedFile(
  ownerToken: string,
  fileId: string,
  fileName: string
): Promise<void> {
  const blob = await fetchProtectedFileBlob(ownerToken, fileId, true);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}
