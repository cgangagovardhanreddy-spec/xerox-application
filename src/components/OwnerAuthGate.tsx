import React, { useEffect, useState } from 'react';
import {
  fetchOwnerStatus,
  loginOwnerAccount,
  loginOwnerWithGoogle,
  setupOwnerAccount,
} from '../lib/api';
import { getCachedGoogleAccessToken, signInWithGooglePopup } from '../lib/googleAuth';
import type { OwnerAccount } from '../types';
import { GoogleSignInButton } from './GoogleSignInButton';

interface OwnerAuthGateProps {
  initialMode?: 'login' | 'setup';
  onAuthenticated: (token: string, owner: OwnerAccount) => void;
  onBackHome: () => void;
}

export function OwnerAuthGate({
  initialMode,
  onAuthenticated,
  onBackHome,
}: OwnerAuthGateProps) {
  const [checking, setChecking] = useState(true);
  const [hasOwner, setHasOwner] = useState<boolean>(true);

  const [shopName, setShopName] = useState('');
  const [shopAddress, setShopAddress] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [pendingGoogleToken, setPendingGoogleToken] = useState<string | null>(null);
  const [pendingGoogleEmail, setPendingGoogleEmail] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchOwnerStatus()
      .then((exists) => {
        if (active) setHasOwner(exists);
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const validateSetupDetails = (): string | null => {
    if (shopName.trim().length < 2) {
      return 'Please enter your shop name.';
    }
    if (name.trim().length < 2) {
      return 'Please enter the owner name.';
    }
    if (phone.replace(/\D/g, '').length < 7) {
      return 'Please enter a valid owner phone number.';
    }
    if (shopAddress.trim().length < 5) {
      return 'Please enter your shop address.';
    }
    return null;
  };

  const completeGoogleAuth = async (accessToken: string) => {
    const res = await loginOwnerWithGoogle(accessToken, {
      name: name.trim() || undefined,
      shopName: shopName.trim() || undefined,
      phone: phone.trim() || undefined,
      shopAddress: shopAddress.trim() || undefined,
    });
    setPendingGoogleToken(null);
    setPendingGoogleEmail(null);
    setPassword('');
    setConfirmPassword('');
    onAuthenticated(res.token, res.owner);
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setGoogleLoading(true);
    try {
      const { accessToken } = await signInWithGooglePopup();
      await completeGoogleAuth(accessToken);
    } catch (err) {
      const typed = err as Error & {
        needsProfile?: boolean;
        googleProfile?: { name: string; email: string };
      };
      if (typed.needsProfile) {
        const cached = getCachedGoogleAccessToken();
        if (cached) {
          setPendingGoogleToken(cached);
          setPendingGoogleEmail(typed.googleProfile?.email ?? null);
          if (!name.trim() && typed.googleProfile?.name) {
            setName(typed.googleProfile.name);
          }
        }
      }
      setError(
        err instanceof Error
          ? err.message
          : 'Could not sign in with Google. Please try again.'
      );
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!hasOwner) {
      const profileError = validateSetupDetails();
      if (profileError) {
        setError(profileError);
        return;
      }

      if (pendingGoogleToken) {
        setSubmitting(true);
        try {
          await completeGoogleAuth(pendingGoogleToken);
        } catch (err) {
          setError(
            err instanceof Error
              ? err.message
              : 'Could not finish creating account with Google.'
          );
        } finally {
          setSubmitting(false);
        }
        return;
      }

      if (!email.trim() || !email.includes('@')) {
        setError('Please enter a valid owner email address.');
        return;
      }
      if (password.length < 6) {
        setError('Password must be at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }

      setSubmitting(true);
      try {
        const res = await setupOwnerAccount({
          name: name.trim(),
          shopName: shopName.trim(),
          shopAddress: shopAddress.trim(),
          phone: phone.trim(),
          email: email.trim(),
          password,
        });
        setPassword('');
        setConfirmPassword('');
        onAuthenticated(res.token, res.owner);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not create owner account.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!email.trim() || !password) {
      setError('Please enter your owner email and password.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await loginOwnerAccount({
        email: email.trim(),
        password,
      });
      setPassword('');
      onAuthenticated(res.token, res.owner);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid owner email or password.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-light-surface flex flex-col">
      <header className="bg-light-surface-container-lowest border-b border-light-outline-variant px-gutter-lg py-gutter-md flex items-center justify-between gap-gutter-md">
        <div className="flex items-center gap-gutter-sm">
          <div className="w-10 h-10 rounded-sm bg-light-primary text-light-on-primary flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
              print_connect
            </span>
          </div>
          <div>
            <h1 className="font-headline text-headline-md text-light-on-surface">
              QuickCopy Express — Owner Portal
            </h1>
            <p className="font-body text-body-md text-light-on-surface-variant">
              Owner Sign-In Required · Customers order via Shop QR only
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
              {checking
                ? 'Loading...'
                : hasOwner
                  ? 'Owner Dashboard Login'
                  : 'Create Owner Account'}
            </h2>
            <p className="font-body text-body-md text-light-on-surface-variant mt-gutter-xs">
              {checking
                ? 'Checking shop owner setup status.'
                : hasOwner
                  ? 'Sign in to access the live print queue, customer PDFs, and rate card settings.'
                  : 'First-time setup: create the owner account that protects your Owner Dashboard.'}
            </p>
          </div>

          {!checking && (
            <form onSubmit={handleSubmit} noValidate className="p-gutter-lg flex flex-col gap-gutter-md">
              {initialMode === 'setup' && hasOwner && (
                <p
                  role="status"
                  className="bg-info-container border border-info/30 rounded-sm px-gutter-md py-gutter-sm font-body text-body-md text-on-info-container"
                >
                  An owner account is already configured for this shop. Please log in below.
                </p>
              )}

              <div className="flex flex-col gap-gutter-sm">
                <GoogleSignInButton
                  label="Continue with Google"
                  loading={googleLoading}
                  disabled={submitting}
                  onClick={() => void handleGoogleSignIn()}
                />
                {error && (
                  <p
                    role="alert"
                    className="bg-light-error-container border border-light-error rounded-sm px-gutter-md py-gutter-sm font-body text-body-md text-light-on-error-container"
                  >
                    {error}
                  </p>
                )}
                <div className="flex items-center gap-gutter-sm" aria-hidden="true">
                  <div className="flex-1 h-px bg-light-outline-variant" />
                  <span className="font-body text-label-sm text-light-on-surface-variant">or</span>
                  <div className="flex-1 h-px bg-light-outline-variant" />
                </div>
              </div>

              {!hasOwner && (
                <>
                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-body text-label-lg text-light-on-surface">
                      Shop Name <span className="text-light-primary">*</span>
                    </span>
                    <input
                      type="text"
                      required
                      value={shopName}
                      onChange={(e) => setShopName(e.target.value)}
                      placeholder="e.g., Sri Lakshmi Xerox & Binding"
                      className="w-full px-gutter-md py-gutter-sm min-h-[44px] rounded-sm bg-light-surface-container-lowest text-light-on-surface border border-light-outline font-body text-body-lg focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                    />
                  </label>

                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-body text-label-lg text-light-on-surface">
                      Owner Name <span className="text-light-primary">*</span>
                    </span>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g., Ramesh Kumar"
                      className="w-full px-gutter-md py-gutter-sm min-h-[44px] rounded-sm bg-light-surface-container-lowest text-light-on-surface border border-light-outline font-body text-body-lg focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                    />
                  </label>

                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-body text-label-lg text-light-on-surface">
                      Owner Phone Number <span className="text-light-primary">*</span>
                    </span>
                    <div className="relative flex items-center">
                      <span
                        className="absolute left-gutter-md font-mono text-mono-md text-light-on-surface-variant pointer-events-none"
                        aria-hidden="true"
                      >
                        +91
                      </span>
                      <input
                        type="tel"
                        inputMode="numeric"
                        required
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="Enter 10-digit mobile number"
                        className="w-full pl-11 pr-gutter-md py-gutter-sm min-h-[44px] rounded-sm bg-light-surface-container-lowest text-light-on-surface border border-light-outline font-body text-body-lg focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                      />
                    </div>
                  </label>

                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-body text-label-lg text-light-on-surface">
                      Shop Address <span className="text-light-primary">*</span>
                    </span>
                    <input
                      type="text"
                      required
                      value={shopAddress}
                      onChange={(e) => setShopAddress(e.target.value)}
                      placeholder="e.g., Shop No. 4, Near Main College Gate"
                      className="w-full px-gutter-md py-gutter-sm min-h-[44px] rounded-sm bg-light-surface-container-lowest text-light-on-surface border border-light-outline font-body text-body-lg focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                    />
                  </label>

                  {pendingGoogleEmail && (
                    <div
                      role="status"
                      className="bg-success-container border border-success/30 rounded-sm px-gutter-md py-gutter-sm font-body text-label-sm text-on-success-container"
                    >
                      Google verified (<strong>{pendingGoogleEmail}</strong>). Fill all 4 required fields above and click below to finish creating your account.
                    </div>
                  )}
                </>
              )}

              {!pendingGoogleToken && (
                <>
                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-body text-label-lg text-light-on-surface">
                      Owner Email <span className="text-light-primary">*</span>
                    </span>
                    <div className="relative flex items-center">
                      <span
                        className="material-symbols-outlined absolute left-gutter-md text-light-on-surface-variant text-title-lg pointer-events-none"
                        aria-hidden="true"
                      >
                        mail
                      </span>
                      <input
                        type="email"
                        autoComplete="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="owner@gmail.com"
                        className="w-full pl-11 pr-gutter-md py-gutter-sm min-h-[44px] rounded-sm bg-light-surface-container-lowest text-light-on-surface border border-light-outline font-body text-body-lg focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                      />
                    </div>
                  </label>

                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-body text-label-lg text-light-on-surface">
                      Password <span className="text-light-primary">*</span>
                    </span>
                    <div className="relative flex items-center">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        autoComplete={hasOwner ? 'current-password' : 'new-password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={hasOwner ? 'Enter owner password' : 'At least 6 characters'}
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

                  {!hasOwner && (
                    <label className="flex flex-col gap-gutter-xs">
                      <span className="font-body text-label-lg text-light-on-surface">
                        Confirm Password <span className="text-light-primary">*</span>
                      </span>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        required
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Re-enter password"
                        className="w-full px-gutter-md py-gutter-sm min-h-[44px] rounded-sm bg-light-surface-container-lowest text-light-on-surface border border-light-outline font-body text-body-lg focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                      />
                    </label>
                  )}
                </>
              )}

              <button
                type="submit"
                disabled={submitting || googleLoading}
                className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm min-h-[48px] rounded-sm bg-light-primary text-light-on-primary border border-light-primary font-body text-label-lg hover:bg-light-primary-container disabled:opacity-50 transition-colors duration-100"
              >
                <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                  {hasOwner ? 'lock_open' : 'admin_panel_settings'}
                </span>
                <span>
                  {submitting
                    ? hasOwner
                      ? 'Signing In...'
                      : 'Setting Up Owner Account...'
                    : pendingGoogleToken
                      ? 'Finish Creating Account with Google'
                      : hasOwner
                        ? 'Log In to Dashboard'
                        : 'Create Owner Account & Open Dashboard'}
                </span>
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
