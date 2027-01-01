import React, { useEffect, useState } from 'react';
import {
  loginOwnerAccount,
  loginOwnerWithGoogle,
  setupOwnerAccount,
} from '../lib/api';
import { getCachedGoogleAccessToken, signInWithGooglePopup } from '../lib/googleAuth';
import type { OwnerAccount, RateCard, ShopSettings } from '../types';
import { GoogleSignInButton } from './GoogleSignInButton';

interface OwnerAuthGateProps {
  initialMode?: 'login' | 'setup';
  onAuthenticated: (
    token: string,
    owner: OwnerAccount,
    shop?: ShopSettings,
    rateCard?: RateCard
  ) => void;
  onBackHome: () => void;
}

export function OwnerAuthGate({
  initialMode,
  onAuthenticated,
  onBackHome,
}: OwnerAuthGateProps) {
  const [mode, setMode] = useState<'login' | 'setup'>(
    initialMode === 'setup' ? 'setup' : 'login'
  );

  useEffect(() => {
    if (initialMode === 'login' || initialMode === 'setup') {
      setMode(initialMode);
    }
  }, [initialMode]);

  const isSignup = mode === 'setup';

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
    onAuthenticated(res.token, res.owner, res.shop, res.rateCard);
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
          setMode('setup');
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

    if (isSignup) {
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
        onAuthenticated(res.token, res.owner, res.shop, res.rateCard);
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
      onAuthenticated(res.token, res.owner, res.shop, res.rateCard);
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
          <div className="px-gutter-lg py-gutter-md border-b border-light-outline-variant flex items-start justify-between gap-gutter-sm">
            <div>
              <h2 className="font-headline text-headline-md text-light-on-surface">
                {isSignup ? 'Create Shop Account' : 'Owner Dashboard Login'}
              </h2>
              <p className="font-body text-body-md text-light-on-surface-variant mt-gutter-xs">
                {isSignup
                  ? 'Set up your own shop with a unique QR code, queue, rate card, and earnings.'
                  : 'Sign in to access your shop queue, customer PDFs, QR poster, and earnings.'}
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} noValidate className="p-gutter-lg flex flex-col gap-gutter-md">
            {/* Mode Switch */}
            <div className="grid grid-cols-2 gap-1 p-1 bg-light-surface-container rounded-sm border border-light-outline-variant">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setPendingGoogleToken(null);
                  setPendingGoogleEmail(null);
                }}
                className={`py-1.5 rounded-sm font-body text-label-sm transition-colors duration-100 ${
                  !isSignup
                    ? 'bg-light-surface-container-lowest text-light-on-surface border border-light-outline-variant'
                    : 'text-light-on-surface-variant hover:text-light-on-surface border border-transparent'
                }`}
              >
                Log In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('setup');
                  setError(null);
                }}
                className={`py-1.5 rounded-sm font-body text-label-sm transition-colors duration-100 ${
                  isSignup
                    ? 'bg-light-surface-container-lowest text-light-on-surface border border-light-outline-variant'
                    : 'text-light-on-surface-variant hover:text-light-on-surface border border-transparent'
                }`}
              >
                Create Account
              </button>
            </div>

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

            {isSignup && (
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
                    Google verified (<strong>{pendingGoogleEmail}</strong>). Fill all 4 required fields above and click below to create your shop account.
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
                      autoComplete={isSignup ? 'new-password' : 'current-password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={isSignup ? 'At least 6 characters' : 'Enter owner password'}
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

                {isSignup && (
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
                {isSignup ? 'admin_panel_settings' : 'lock_open'}
              </span>
              <span>
                {submitting
                  ? isSignup
                    ? 'Creating Shop Account...'
                    : 'Signing In...'
                  : pendingGoogleToken
                    ? 'Finish Creating Account with Google'
                    : isSignup
                      ? 'Create Shop Account & Open Dashboard'
                      : 'Log In to Dashboard'}
              </span>
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
