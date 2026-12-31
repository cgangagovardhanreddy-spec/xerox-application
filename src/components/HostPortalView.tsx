import React, { useCallback, useEffect, useState } from 'react';
import {
  deleteHostOwner,
  fetchHostOverview,
  loginHostAccount,
  logoutHostAccount,
  purgeAllHostOrders,
  setHostOwnerPaused,
  updateHostCredentials,
} from '../lib/api';
import type { HostOverviewPayload } from '../types';

interface HostPortalViewProps {
  onBackHome: () => void;
}

function formatMb(mb: number): string {
  if (!Number.isFinite(mb) || mb <= 0) return '0.000 MB';
  if (mb < 0.01) return `${mb.toFixed(4)} MB`;
  return `${mb.toFixed(2)} MB`;
}

function formatJoinedDate(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

export function HostPortalView({ onBackHome }: HostPortalViewProps) {
  // Keep host bearer token strictly in React memory (never localStorage)
  const [hostToken, setHostToken] = useState<string | null>(null);
  const [overview, setOverview] = useState<HostOverviewPayload | null>(null);

  // Login form state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  // Credentials update state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [credError, setCredError] = useState<string | null>(null);
  const [credSuccess, setCredSuccess] = useState<string | null>(null);
  const [savingCreds, setSavingCreds] = useState(false);

  // Purge all previous orders & files state
  const [confirmingPurge, setConfirmingPurge] = useState(false);
  const [purging, setPurging] = useState(false);
  const [purgeMsg, setPurgeMsg] = useState<string | null>(null);
  const [purgeErr, setPurgeErr] = useState<string | null>(null);

  // Per-owner Pause / Resume / Delete state
  const [busyOwnerId, setBusyOwnerId] = useState<string | null>(null);
  const [confirmDeleteOwnerId, setConfirmDeleteOwnerId] = useState<string | null>(null);

  const loadOverview = useCallback(async (token: string) => {
    try {
      const data = await fetchHostOverview(token);
      setOverview(data);
      setNewUsername(data.host.username);
    } catch {
      setHostToken(null);
      setOverview(null);
    }
  }, []);

  useEffect(() => {
    if (!hostToken) return;
    void loadOverview(hostToken);
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadOverview(hostToken);
      }
    }, 10000);
    return () => window.clearInterval(id);
  }, [hostToken, loadOverview]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    if (!username.trim() || !password) {
      setLoginError('Please enter your host username and password.');
      return;
    }

    setLoggingIn(true);
    try {
      const res = await loginHostAccount({
        username: username.trim(),
        password,
      });
      setPassword('');
      setHostToken(res.token);
      setNewUsername(res.host.username);
    } catch (err) {
      setLoginError(
        err instanceof Error ? err.message : 'Invalid host username or password.'
      );
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = () => {
    if (hostToken) {
      void logoutHostAccount(hostToken);
    }
    setHostToken(null);
    setOverview(null);
    setUsername('');
    setPassword('');
  };

  const handleChangeCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hostToken) return;
    setCredError(null);
    setCredSuccess(null);

    if (newUsername.trim().length < 2) {
      setCredError('New username must be at least 2 characters.');
      return;
    }
    if (newPassword.length < 6) {
      setCredError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setCredError('New passwords do not match.');
      return;
    }

    setSavingCreds(true);
    try {
      const res = await updateHostCredentials(hostToken, {
        currentPassword,
        newUsername: newUsername.trim(),
        newPassword,
      });
      setHostToken(res.token);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setCredSuccess(
        `Host credentials updated. Next login requires username "${res.host.username}" and your new password.`
      );
      await loadOverview(res.token);
    } catch (err) {
      setCredError(
        err instanceof Error ? err.message : 'Could not update host credentials.'
      );
    } finally {
      setSavingCreds(false);
    }
  };

  const handleConfirmPurgeAll = async () => {
    if (!hostToken) return;
    setPurgeErr(null);
    setPurgeMsg(null);
    setPurging(true);
    try {
      const res = await purgeAllHostOrders(hostToken);
      setOverview(res.overview);
      setConfirmingPurge(false);
      setPurgeMsg(
        `Deleted ${res.deletedOrders} order(s) and ${res.deletedFiles} uploaded file(s) permanently. Token counter reset to #XRX-001.`
      );
    } catch (err) {
      setPurgeErr(
        err instanceof Error ? err.message : 'Could not delete previous data.'
      );
    } finally {
      setPurging(false);
    }
  };

  const handleToggleOwnerPause = async (ownerId: string, nextPaused: boolean) => {
    if (!hostToken) return;
    setPurgeErr(null);
    setPurgeMsg(null);
    setBusyOwnerId(ownerId);
    try {
      const res = await setHostOwnerPaused(hostToken, ownerId, nextPaused);
      setOverview(res.overview);
      setPurgeMsg(
        nextPaused
          ? 'Owner account paused. Their active sessions were signed out and login is blocked until resumed.'
          : 'Owner account resumed. They can sign in again.'
      );
    } catch (err) {
      setPurgeErr(
        err instanceof Error ? err.message : 'Could not update owner account status.'
      );
    } finally {
      setBusyOwnerId(null);
    }
  };

  const handleConfirmDeleteOwner = async (ownerId: string, ownerName: string) => {
    if (!hostToken) return;
    setPurgeErr(null);
    setPurgeMsg(null);
    setBusyOwnerId(ownerId);
    try {
      const res = await deleteHostOwner(hostToken, ownerId);
      setOverview(res.overview);
      setConfirmDeleteOwnerId(null);
      setPurgeMsg(
        `Owner account "${ownerName}" was permanently deleted and removed from access.`
      );
    } catch (err) {
      setPurgeErr(
        err instanceof Error ? err.message : 'Could not delete owner account.'
      );
    } finally {
      setBusyOwnerId(null);
    }
  };

  // Unauthenticated Host Login Gate
  if (!hostToken) {
    return (
      <div className="min-h-screen bg-light-surface flex flex-col">
        <header className="bg-light-surface-container-lowest border-b border-light-outline-variant px-gutter-lg py-gutter-md flex items-center justify-between gap-gutter-md">
          <div className="flex items-center gap-gutter-sm">
            <div className="w-10 h-10 rounded-sm bg-light-inverse-surface text-light-inverse-on-surface flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                admin_panel_settings
              </span>
            </div>
            <div>
              <h1 className="font-headline text-headline-md text-light-on-surface">
                Host Admin Portal
              </h1>
              <p className="font-body text-body-md text-light-on-surface-variant">
                Creator-only platform monitoring
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container border border-light-outline-variant font-body text-label-sm text-light-on-surface hover:bg-light-surface-container-high transition-colors duration-100 whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
              arrow_back
            </span>
            <span>Home</span>
          </button>
        </header>

        <main className="flex-1 flex items-center justify-center px-gutter-md py-gutter-xl">
          <div className="w-full max-w-md bg-light-surface-container-lowest border border-light-outline-variant rounded overflow-hidden">
            <div className="px-gutter-lg py-gutter-md border-b border-light-outline-variant">
              <h2 className="font-headline text-headline-md text-light-on-surface">
                Host Login
              </h2>
              <p className="font-body text-body-md text-light-on-surface-variant mt-1">
                Sign in with your host username and password to view registered shop owners and database usage.
              </p>
            </div>

            <form onSubmit={(e) => void handleLogin(e)} className="p-gutter-lg flex flex-col gap-gutter-md">
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-body text-label-lg text-light-on-surface">Username</span>
                <input
                  type="text"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Enter host username"
                  className="w-full px-gutter-md py-gutter-sm min-h-[44px] rounded-sm bg-light-surface-container-lowest text-light-on-surface border border-light-outline font-body text-body-lg focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                />
              </label>

              <label className="flex flex-col gap-gutter-xs">
                <span className="font-body text-label-lg text-light-on-surface">Password</span>
                <div className="relative flex items-center">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter host password"
                    className="w-full pl-gutter-md pr-11 py-gutter-sm min-h-[44px] rounded-sm bg-light-surface-container-lowest text-light-on-surface border border-light-outline font-body text-body-lg focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 w-8 h-8 rounded-sm inline-flex items-center justify-center text-light-on-surface-variant hover:text-light-on-surface"
                  >
                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                      {showPassword ? 'visibility_off' : 'visibility'}
                    </span>
                  </button>
                </div>
              </label>

              {loginError && (
                <p
                  role="alert"
                  className="bg-light-error-container border border-light-error rounded-sm px-gutter-md py-gutter-sm font-body text-body-md text-light-on-error-container"
                >
                  {loginError}
                </p>
              )}

              <button
                type="submit"
                disabled={loggingIn}
                className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm min-h-[48px] rounded-sm bg-light-inverse-surface text-light-inverse-on-surface font-body text-label-lg hover:opacity-90 disabled:opacity-50 transition-opacity duration-100"
              >
                <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                  lock_open
                </span>
                <span>{loggingIn ? 'Signing In...' : 'Sign In as Host'}</span>
              </button>
            </form>
          </div>
        </main>
      </div>
    );
  }

  // Authenticated Host Dashboard
  return (
    <div className="min-h-screen bg-light-surface flex flex-col">
      <header className="sticky top-0 z-20 bg-light-surface-container-lowest border-b border-light-outline-variant">
        <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg py-gutter-md flex flex-wrap items-center justify-between gap-gutter-sm">
          <div className="flex items-center gap-gutter-sm">
            <div className="w-10 h-10 rounded-sm bg-light-inverse-surface text-light-inverse-on-surface flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                admin_panel_settings
              </span>
            </div>
            <div>
              <h1 className="font-headline text-title-lg sm:text-headline-md text-light-on-surface">
                Host Admin Console
              </h1>
              <p className="font-body text-label-sm text-light-on-surface-variant">
                Signed in as <span className="font-mono font-semibold text-light-on-surface">{overview?.host.username ?? 'Host'}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-gutter-sm">
            <button
              type="button"
              onClick={onBackHome}
              className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container border border-light-outline-variant font-body text-label-sm text-light-on-surface hover:bg-light-surface-container-high transition-colors duration-100 whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
                home
              </span>
              <span>Home</span>
            </button>
            <button
              type="button"
              onClick={() => void loadOverview(hostToken)}
              className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container border border-light-outline-variant font-body text-label-sm text-light-on-surface hover:bg-light-surface-container-high transition-colors duration-100 whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
                refresh
              </span>
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-lowest border border-light-outline font-body text-label-sm text-light-primary hover:bg-light-surface-container-low transition-colors duration-100 whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
                logout
              </span>
              <span>Log Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-md sm:px-gutter-lg py-gutter-lg flex flex-col gap-gutter-lg">
        {/* Platform Storage & Owners Summary */}
        <section aria-label="Platform Overview" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md">
          <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-md flex flex-col justify-between gap-gutter-sm">
            <h2 className="font-headline text-title-lg text-light-on-surface">Total Owners</h2>
            <div>
              <p className="font-mono text-display-lg text-light-on-surface tabular-nums">
                {overview ? overview.totalOwners : '—'}
              </p>
              <p className="font-body text-body-md text-light-on-surface-variant">
                Registered shop owners
              </p>
            </div>
          </article>

          <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-md flex flex-col justify-between gap-gutter-sm">
            <h2 className="font-headline text-title-lg text-light-on-surface">Total Orders</h2>
            <div>
              <p className="font-mono text-display-lg text-light-primary tabular-nums">
                {overview ? overview.totalOrders : '—'}
              </p>
              <p className="font-body text-body-md text-light-on-surface-variant">
                Currently stored orders
              </p>
            </div>
          </article>

          <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-md flex flex-col justify-between gap-gutter-sm">
            <h2 className="font-headline text-title-lg text-light-on-surface">PostgreSQL Size</h2>
            <div>
              <p className="font-mono text-headline-lg text-info tabular-nums">
                {overview ? formatMb(overview.databaseTotalMb) : '—'}
              </p>
              <p className="font-body text-body-md text-light-on-surface-variant">
                Total live database space
              </p>
            </div>
          </article>

          <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-md flex flex-col justify-between gap-gutter-sm">
            <h2 className="font-headline text-title-lg text-light-on-surface">Active File Storage</h2>
            <div>
              <p className="font-mono text-headline-lg text-warning tabular-nums">
                {overview ? formatMb(overview.filesTotalMb) : '—'}
              </p>
              <p className="font-body text-body-md text-light-on-surface-variant">
                Uploaded PDFs/docs on disk
              </p>
            </div>
          </article>
        </section>

        {/* Registered Shop Owners & Database Space Usage */}
        <section
          aria-labelledby="owners-directory-heading"
          className="bg-light-surface-container-lowest border border-light-outline-variant rounded overflow-hidden"
        >
          <header className="px-gutter-md py-gutter-md border-b border-light-outline-variant flex flex-wrap items-center justify-between gap-gutter-sm">
            <div>
              <h2 id="owners-directory-heading" className="font-headline text-headline-md text-light-on-surface">
                Shop Owners &amp; Storage Usage
              </h2>
              <p className="font-body text-body-md text-light-on-surface-variant">
                Database space used (in MB) shown right beside each shop name.
              </p>
            </div>
            {!confirmingPurge ? (
              <button
                type="button"
                onClick={() => {
                  setConfirmingPurge(true);
                  setPurgeErr(null);
                  setPurgeMsg(null);
                }}
                className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-lowest border border-light-error text-light-error font-body text-label-sm hover:bg-light-error-container/40 transition-colors duration-100 whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
                  delete_forever
                </span>
                <span>Delete All Orders &amp; Files</span>
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-gutter-xs">
                <span className="font-body text-label-sm text-light-error">
                  Permanently wipe ALL orders, files &amp; reset tokens?
                </span>
                <button
                  type="button"
                  disabled={purging}
                  onClick={() => void handleConfirmPurgeAll()}
                  className="px-gutter-sm py-gutter-xs rounded-sm bg-light-error text-white font-body text-label-sm hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
                >
                  {purging ? 'Deleting...' : 'Confirm Delete All'}
                </button>
                <button
                  type="button"
                  disabled={purging}
                  onClick={() => setConfirmingPurge(false)}
                  className="px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container border border-light-outline-variant text-light-on-surface font-body text-label-sm whitespace-nowrap"
                >
                  Cancel
                </button>
              </div>
            )}
          </header>
          {purgeMsg && (
            <p role="status" className="mx-gutter-md mt-gutter-sm bg-success-container border border-success/30 rounded-sm px-gutter-sm py-gutter-xs font-body text-label-sm text-on-success-container">
              {purgeMsg}
            </p>
          )}
          {purgeErr && (
            <p role="alert" className="mx-gutter-md mt-gutter-sm bg-light-error-container border border-light-error rounded-sm px-gutter-sm py-gutter-xs font-body text-label-sm text-light-on-error-container">
              {purgeErr}
            </p>
          )}

          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
                <tr>
                  <th className="px-gutter-md py-gutter-sm font-body text-label-sm text-light-on-surface-variant whitespace-nowrap">
                    Shop Name &amp; DB Used
                  </th>
                  <th className="px-gutter-md py-gutter-sm font-body text-label-sm text-light-on-surface-variant whitespace-nowrap">
                    Owner Name
                  </th>
                  <th className="px-gutter-md py-gutter-sm font-body text-label-sm text-light-on-surface-variant whitespace-nowrap">
                    Phone &amp; Email
                  </th>
                  <th className="px-gutter-md py-gutter-sm font-body text-label-sm text-light-on-surface-variant whitespace-nowrap">
                    Shop Address
                  </th>
                  <th className="px-gutter-md py-gutter-sm font-body text-label-sm text-light-on-surface-variant whitespace-nowrap">
                    Joined Date
                  </th>
                  <th className="px-gutter-md py-gutter-sm font-body text-label-sm text-light-on-surface-variant text-right whitespace-nowrap">
                    Orders
                  </th>
                  <th className="px-gutter-md py-gutter-sm font-body text-label-sm text-light-on-surface-variant text-right whitespace-nowrap">
                    Account Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {!overview || overview.owners.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-gutter-md py-gutter-xl text-center font-body text-body-md text-light-on-surface-variant"
                    >
                      {overview
                        ? 'No shop owners have created an account yet.'
                        : 'Loading owner directory...'}
                    </td>
                  </tr>
                ) : (
                  overview.owners.map((row) => (
                    <tr key={row.ownerId} className="hover:bg-light-surface-container-low/60">
                      <td className="px-gutter-md py-gutter-md align-top">
                        <div className="flex flex-wrap items-center gap-gutter-xs">
                          <span className="font-headline text-title-md text-light-on-surface">
                            {row.shopName}
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-info-container text-on-info-container font-mono text-[11px] font-semibold tabular-nums whitespace-nowrap">
                            <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
                              database
                            </span>
                            {formatMb(row.totalUsageMb)}
                          </span>
                        </div>
                        <span className="block font-mono text-[11px] text-light-on-surface-variant mt-0.5">
                          Rows: {formatMb(row.dbUsageBytes / (1024 * 1024))} · Files: {formatMb(row.fileUsageBytes / (1024 * 1024))}
                        </span>
                      </td>
                      <td className="px-gutter-md py-gutter-md align-top whitespace-nowrap">
                        <div className="flex items-center gap-gutter-xs">
                          <span className="font-body text-body-md text-light-on-surface">
                            {row.ownerName}
                          </span>
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full font-body text-[11px] font-semibold whitespace-nowrap ${
                              row.isPaused
                                ? 'bg-warning-container text-on-warning-container'
                                : 'bg-success-container text-on-success-container'
                            }`}
                          >
                            {row.isPaused ? 'Paused' : 'Active'}
                          </span>
                        </div>
                      </td>
                      <td className="px-gutter-md py-gutter-md align-top">
                        <span className="block font-mono text-mono-sm text-light-on-surface tabular-nums whitespace-nowrap">
                          {row.ownerPhone ? `+91 ${row.ownerPhone}` : '—'}
                        </span>
                        <span className="block font-body text-label-sm text-light-on-surface-variant break-all">
                          {row.ownerEmail}
                        </span>
                      </td>
                      <td className="px-gutter-md py-gutter-md align-top font-body text-body-md text-light-on-surface-variant max-w-xs">
                        {row.shopAddress || 'Not set'}
                      </td>
                      <td className="px-gutter-md py-gutter-md align-top font-mono text-mono-sm text-light-on-surface-variant tabular-nums whitespace-nowrap">
                        {formatJoinedDate(row.joinedAt)}
                      </td>
                      <td className="px-gutter-md py-gutter-md align-top text-right font-mono text-mono-sm text-light-on-surface tabular-nums whitespace-nowrap">
                        <span className="block font-semibold">{row.totalOrders} total</span>
                        <span className="block text-[11px] text-light-on-surface-variant">
                          {row.activeOrders} active · {row.completedOrders} paid
                        </span>
                      </td>
                      <td className="px-gutter-md py-gutter-md align-top text-right whitespace-nowrap">
                        {confirmDeleteOwnerId === row.ownerId ? (
                          <div className="inline-flex items-center gap-gutter-xs">
                            <button
                              type="button"
                              disabled={busyOwnerId === row.ownerId}
                              onClick={() => void handleConfirmDeleteOwner(row.ownerId, row.ownerName)}
                              className="px-gutter-sm py-1 rounded-sm bg-light-error text-white font-body text-label-sm hover:opacity-90 disabled:opacity-50"
                            >
                              {busyOwnerId === row.ownerId ? 'Deleting...' : 'Confirm Delete'}
                            </button>
                            <button
                              type="button"
                              disabled={busyOwnerId === row.ownerId}
                              onClick={() => setConfirmDeleteOwnerId(null)}
                              className="px-gutter-sm py-1 rounded-sm bg-light-surface-container border border-light-outline-variant text-light-on-surface font-body text-label-sm"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-gutter-xs">
                            <button
                              type="button"
                              disabled={busyOwnerId === row.ownerId}
                              onClick={() => void handleToggleOwnerPause(row.ownerId, !row.isPaused)}
                              className={`inline-flex items-center gap-1 px-gutter-sm py-1 rounded-sm font-body text-label-sm border transition-colors duration-100 disabled:opacity-50 ${
                                row.isPaused
                                  ? 'bg-success-container border-success/40 text-on-success-container hover:opacity-90'
                                  : 'bg-warning-container border-warning/40 text-on-warning-container hover:opacity-90'
                              }`}
                            >
                              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                                {row.isPaused ? 'play_arrow' : 'pause'}
                              </span>
                              <span>{row.isPaused ? 'Resume' : 'Pause'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={busyOwnerId === row.ownerId}
                              onClick={() => setConfirmDeleteOwnerId(row.ownerId)}
                              className="inline-flex items-center gap-1 px-gutter-sm py-1 rounded-sm bg-light-surface-container-lowest border border-light-error text-light-error font-body text-label-sm hover:bg-light-error-container/40 transition-colors duration-100 disabled:opacity-50"
                            >
                              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                                person_remove
                              </span>
                              <span>Delete</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Change Host Username & Password */}
        <section
          aria-labelledby="host-credentials-heading"
          className="max-w-xl bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-lg flex flex-col gap-gutter-md"
        >
          <header className="border-b border-light-outline-variant pb-gutter-sm">
            <h2 id="host-credentials-heading" className="font-headline text-headline-md text-light-on-surface">
              Change Host Username &amp; Password
            </h2>
            <p className="font-body text-body-md text-light-on-surface-variant">
              Once saved, this host page will only accept your new username and password.
            </p>
          </header>

          <form onSubmit={(e) => void handleChangeCredentials(e)} className="flex flex-col gap-gutter-sm">
            <label className="flex flex-col gap-gutter-xs">
              <span className="font-body text-label-sm text-light-on-surface-variant">
                Current Password
              </span>
              <input
                type="password"
                autoComplete="current-password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Enter current host password"
                className="w-full px-gutter-md py-gutter-sm min-h-[42px] rounded-sm bg-light-surface-container-low border border-light-outline font-body text-body-md text-light-on-surface focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-body text-label-sm text-light-on-surface-variant">
                New Username
              </span>
              <input
                type="text"
                autoComplete="username"
                required
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder="Enter new host username"
                className="w-full px-gutter-md py-gutter-sm min-h-[42px] rounded-sm bg-light-surface-container-low border border-light-outline font-body text-body-md text-light-on-surface focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-body text-label-sm text-light-on-surface-variant">
                  New Password
                </span>
                <input
                  type="password"
                  autoComplete="new-password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="w-full px-gutter-md py-gutter-sm min-h-[42px] rounded-sm bg-light-surface-container-low border border-light-outline font-body text-body-md text-light-on-surface focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                />
              </label>

              <label className="flex flex-col gap-gutter-xs">
                <span className="font-body text-label-sm text-light-on-surface-variant">
                  Confirm New Password
                </span>
                <input
                  type="password"
                  autoComplete="new-password"
                  required
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  className="w-full px-gutter-md py-gutter-sm min-h-[42px] rounded-sm bg-light-surface-container-low border border-light-outline font-body text-body-md text-light-on-surface focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                />
              </label>
            </div>

            {credError && (
              <p role="alert" className="bg-light-error-container border border-light-error rounded-sm px-gutter-sm py-gutter-xs font-body text-label-sm text-light-on-error-container">
                {credError}
              </p>
            )}
            {credSuccess && (
              <p role="status" className="bg-success-container border border-success/30 rounded-sm px-gutter-sm py-gutter-xs font-body text-label-sm text-on-success-container">
                {credSuccess}
              </p>
            )}

            <button
              type="submit"
              disabled={savingCreds}
              className="mt-gutter-xs self-start inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm min-h-[44px] rounded-sm bg-light-inverse-surface text-light-inverse-on-surface font-body text-label-lg hover:opacity-90 disabled:opacity-50 transition-opacity duration-100"
            >
              <span>{savingCreds ? 'Updating...' : 'Update Host Username & Password'}</span>
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}
