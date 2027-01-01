import React, { useEffect, useState } from 'react';
import type { OwnerAccount, RateCard, ShopSettings } from '../types';

interface OwnerProfileHeroPageProps {
  owner: OwnerAccount;
  shop: ShopSettings;
  rateCard: RateCard;
  onSaveProfile: (profile: {
    shopName: string;
    shopAddress: string;
    ownerName: string;
    ownerPhone: string;
  }) => Promise<void>;
  onSaveRateCard: (nextRateCard: RateCard) => Promise<void>;
  onNavigateTab: (tab: 'queue' | 'qr' | 'earnings') => void;
}

export function OwnerProfileHeroPage({
  owner,
  shop,
  rateCard,
  onSaveProfile,
  onSaveRateCard,
  onNavigateTab,
}: OwnerProfileHeroPageProps) {
  const [shopName, setShopName] = useState(shop.shopName);
  const [shopAddress, setShopAddress] = useState(shop.shopAddress);
  const [ownerName, setOwnerName] = useState(owner.name);
  const [ownerPhone, setOwnerPhone] = useState(owner.phone);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileSavedMsg, setProfileSavedMsg] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileDirty, setProfileDirty] = useState(false);

  const [ratesSaving, setRatesSaving] = useState(false);
  const [ratesSavedMsg, setRatesSavedMsg] = useState(false);
  const [ratesError, setRatesError] = useState<string | null>(null);
  const [ratesDirty, setRatesDirty] = useState(false);
  const [formRates, setFormRates] = useState({
    bwSingle: String(rateCard.bwSingle),
    bwDouble: String(rateCard.bwDouble),
    colorSingle: String(rateCard.colorSingle),
    colorDouble: String(rateCard.colorDouble),
    tape: String(rateCard.binding.tape),
    spiral: String(rateCard.binding.spiral),
    staple: String(rateCard.binding.staple),
  });

  // Only sync incoming server values when the owner is NOT actively editing the form
  // (prevents 5-second background polling from resetting typed inputs back to old/default values)
  useEffect(() => {
    if (profileDirty) return;
    setShopName(shop.shopName);
    setShopAddress(shop.shopAddress);
  }, [shop.shopName, shop.shopAddress, profileDirty]);

  useEffect(() => {
    if (profileDirty) return;
    setOwnerName(owner.name);
    setOwnerPhone(owner.phone);
  }, [owner.name, owner.phone, profileDirty]);

  useEffect(() => {
    if (ratesDirty) return;
    setFormRates({
      bwSingle: String(rateCard.bwSingle),
      bwDouble: String(rateCard.bwDouble),
      colorSingle: String(rateCard.colorSingle),
      colorDouble: String(rateCard.colorDouble),
      tape: String(rateCard.binding.tape),
      spiral: String(rateCard.binding.spiral),
      staple: String(rateCard.binding.staple),
    });
  }, [
    rateCard.bwSingle,
    rateCard.bwDouble,
    rateCard.colorSingle,
    rateCard.colorDouble,
    rateCard.binding.tape,
    rateCard.binding.spiral,
    rateCard.binding.staple,
    ratesDirty,
  ]);

  const handleProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    setProfileSavedMsg(false);
    setProfileSaving(true);
    try {
      await onSaveProfile({
        shopName: shopName.trim(),
        shopAddress: shopAddress.trim(),
        ownerName: ownerName.trim(),
        ownerPhone: ownerPhone.trim(),
      });
      setProfileDirty(false);
      setProfileSavedMsg(true);
      window.setTimeout(() => setProfileSavedMsg(false), 3000);
    } catch (err) {
      setProfileError(
        err instanceof Error ? err.message : 'Could not save shop & owner details.'
      );
    } finally {
      setProfileSaving(false);
    }
  };

  const handleRatesSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRatesError(null);
    setRatesSavedMsg(false);
    const parseNonNeg = (val: string, fallback: number) => {
      const n = parseFloat(val);
      return Number.isNaN(n) || n < 0 ? fallback : n;
    };
    const nextRateCard: RateCard = {
      bwSingle: parseNonNeg(formRates.bwSingle, rateCard.bwSingle),
      bwDouble: parseNonNeg(formRates.bwDouble, rateCard.bwDouble),
      colorSingle: parseNonNeg(formRates.colorSingle, rateCard.colorSingle),
      colorDouble: parseNonNeg(formRates.colorDouble, rateCard.colorDouble),
      paperMultipliers: rateCard.paperMultipliers,
      binding: {
        none: 0,
        staple: parseNonNeg(formRates.staple, rateCard.binding.staple),
        tape: parseNonNeg(formRates.tape, rateCard.binding.tape),
        spiral: parseNonNeg(formRates.spiral, rateCard.binding.spiral),
      },
    };
    setRatesSaving(true);
    try {
      await onSaveRateCard(nextRateCard);
      setRatesDirty(false);
      setFormRates({
        bwSingle: String(nextRateCard.bwSingle),
        bwDouble: String(nextRateCard.bwDouble),
        colorSingle: String(nextRateCard.colorSingle),
        colorDouble: String(nextRateCard.colorDouble),
        tape: String(nextRateCard.binding.tape),
        spiral: String(nextRateCard.binding.spiral),
        staple: String(nextRateCard.binding.staple),
      });
      setRatesSavedMsg(true);
      window.setTimeout(() => setRatesSavedMsg(false), 3000);
    } catch (err) {
      setRatesError(
        err instanceof Error ? err.message : 'Could not save rate card. Please try again.'
      );
    } finally {
      setRatesSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-gutter-lg">
      {/* Shop & Owner Hero Banner Head */}
      <section className="bg-light-primary text-light-on-primary rounded-lg p-gutter-lg sm:p-10 flex flex-col gap-gutter-md">
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <span className="inline-flex items-center gap-1.5 px-gutter-sm py-1 rounded-full bg-white/15 font-body text-label-sm">
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              storefront
            </span>
            <span>{shop.counterOpen ? 'Counter Open' : 'Counter Paused'}</span>
          </span>
          <span className="font-mono text-mono-sm text-light-on-primary-container">
            {owner.email}
          </span>
        </div>

        <div className="flex flex-col gap-gutter-xs">
          <h2 className="font-display text-display-lg-mobile sm:text-display-lg tracking-tight">
            {shop.shopName}
          </h2>
          <p className="font-headline text-title-lg text-light-on-primary-container">
            Proprietor: {owner.name}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-body-lg text-light-on-primary-container">
          <span className="inline-flex items-center gap-1.5">
            <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
              call
            </span>
            <span className="font-mono text-mono-md tabular-nums">
              {owner.phone ? `+91 ${owner.phone}` : 'Add owner phone number below'}
            </span>
          </span>

          <span className="inline-flex items-center gap-1.5">
            <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
              location_on
            </span>
            <span className="font-body text-body-md">
              {shop.shopAddress || 'Add shop address below'}
            </span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm pt-gutter-xs">
          <button
            type="button"
            onClick={() => onNavigateTab('queue')}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm min-h-[42px] rounded-sm bg-white text-light-primary font-body text-label-lg hover:bg-light-surface-container-low transition-colors duration-100 whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              queue
            </span>
            <span>Open Print Queue</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('qr')}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm min-h-[42px] rounded-sm bg-transparent text-white border border-white/70 font-body text-label-lg hover:bg-white/10 transition-colors duration-100 whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              qr_code_2
            </span>
            <span>Show Shop QR</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('earnings')}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm min-h-[42px] rounded-sm bg-transparent text-white border border-white/70 font-body text-label-lg hover:bg-white/10 transition-colors duration-100 whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              payments
            </span>
            <span>View Earnings</span>
          </button>
        </div>
      </section>

      {/* Edit Details + Rate Card Side by Side */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
        <section
          aria-labelledby="edit-profile-heading"
          className="lg:col-span-7 bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-lg flex flex-col gap-gutter-md"
        >
          <header className="border-b border-light-outline-variant pb-gutter-sm">
            <h3 id="edit-profile-heading" className="font-headline text-headline-md text-light-on-surface">
              Edit Shop &amp; Owner Details
            </h3>
            <p className="font-body text-body-md text-light-on-surface-variant">
              Updates the hero banner above, the QR poster, and the dashboard header.
            </p>
          </header>

          <form onSubmit={(e) => void handleProfileSubmit(e)} className="flex flex-col gap-gutter-md">
            <label className="flex flex-col gap-gutter-xs">
              <span className="font-body text-label-lg text-light-on-surface">Shop Name</span>
              <input
                type="text"
                required
                value={shopName}
                onChange={(e) => {
                  setProfileDirty(true);
                  setShopName(e.target.value);
                }}
                placeholder="e.g., Sri Lakshmi Xerox & Binding"
                className="w-full px-gutter-md py-gutter-sm min-h-[44px] rounded-sm bg-light-surface-container-low border border-light-outline font-body text-body-lg text-light-on-surface focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-body text-label-lg text-light-on-surface">Owner Name</span>
                <input
                  type="text"
                  required
                  value={ownerName}
                  onChange={(e) => {
                    setProfileDirty(true);
                    setOwnerName(e.target.value);
                  }}
                  placeholder="Enter owner name"
                  className="w-full px-gutter-md py-gutter-sm min-h-[44px] rounded-sm bg-light-surface-container-low border border-light-outline font-body text-body-lg text-light-on-surface focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                />
              </label>

              <label className="flex flex-col gap-gutter-xs">
                <span className="font-body text-label-lg text-light-on-surface">
                  Owner Phone Number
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
                    value={ownerPhone}
                    onChange={(e) => {
                      setProfileDirty(true);
                      setOwnerPhone(e.target.value);
                    }}
                    placeholder="Enter 10-digit mobile number"
                    className="w-full pl-11 pr-gutter-md py-gutter-sm min-h-[44px] rounded-sm bg-light-surface-container-low border border-light-outline font-mono text-mono-md text-light-on-surface focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                  />
                </div>
              </label>
            </div>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-body text-label-lg text-light-on-surface">Shop Address</span>
              <textarea
                rows={3}
                value={shopAddress}
                onChange={(e) => {
                  setProfileDirty(true);
                  setShopAddress(e.target.value);
                }}
                placeholder="e.g., Shop No. 4, Near Main College Gate, Hyderabad - 500001"
                className="w-full px-gutter-md py-gutter-sm rounded-sm bg-light-surface-container-low border border-light-outline font-body text-body-md text-light-on-surface focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
              />
            </label>

            {profileError && (
              <p role="alert" className="font-body text-label-sm text-light-error">
                {profileError}
              </p>
            )}

            <button
              type="submit"
              disabled={profileSaving}
              className="self-start inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm min-h-[44px] rounded-sm bg-light-primary text-light-on-primary border border-light-primary font-body text-label-lg hover:bg-light-primary-container disabled:opacity-50 transition-colors duration-100"
            >
              <span>{profileSaving ? 'Saving...' : 'Save Shop & Owner Details'}</span>
            </button>

            {profileSavedMsg && (
              <p role="status" className="font-body text-label-sm text-success">
                Shop &amp; owner details updated.
              </p>
            )}
          </form>
        </section>

        {/* Rate Card Settings */}
        <section
          aria-labelledby="rate-card-heading"
          className="lg:col-span-5 bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-lg flex flex-col gap-gutter-md"
        >
          <header className="border-b border-light-outline-variant pb-gutter-sm">
            <h3 id="rate-card-heading" className="font-headline text-headline-md text-light-on-surface">
              Rate Card Settings
            </h3>
            <p className="font-body text-body-md text-light-on-surface-variant">
              Changes apply immediately to new customer orders.
            </p>
          </header>

          <form onSubmit={(e) => void handleRatesSubmit(e)} className="flex flex-col gap-gutter-sm">
            {(
              [
                { key: 'bwSingle', label: 'B&W Single-Sided (₹/pg)', step: '0.5' },
                { key: 'bwDouble', label: 'B&W Double-Sided (₹/pg)', step: '0.5' },
                { key: 'colorSingle', label: 'Color Single-Sided (₹/pg)', step: '0.5' },
                { key: 'colorDouble', label: 'Color Double-Sided (₹/pg)', step: '0.5' },
              ] as const
            ).map((field) => (
              <div key={field.key} className="flex items-center justify-between gap-gutter-sm">
                <label htmlFor={`rate-${field.key}`} className="font-body text-body-md text-light-on-surface">
                  {field.label}
                </label>
                <input
                  id={`rate-${field.key}`}
                  type="number"
                  min="0"
                  step={field.step}
                  value={formRates[field.key]}
                  onChange={(e) => {
                    setRatesDirty(true);
                    setFormRates((prev) => ({ ...prev, [field.key]: e.target.value }));
                  }}
                  className="w-24 px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-low border border-light-outline font-mono text-mono-md text-right tabular-nums focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                />
              </div>
            ))}

            <hr className="border-light-outline-variant my-gutter-xs" />

            {(
              [
                { key: 'tape', label: 'Tape Binding (₹/copy)', step: '1' },
                { key: 'spiral', label: 'Spiral Binding (₹/copy)', step: '1' },
              ] as const
            ).map((field) => (
              <div key={field.key} className="flex items-center justify-between gap-gutter-sm">
                <label htmlFor={`rate-${field.key}`} className="font-body text-body-md text-light-on-surface">
                  {field.label}
                </label>
                <input
                  id={`rate-${field.key}`}
                  type="number"
                  min="0"
                  step={field.step}
                  value={formRates[field.key]}
                  onChange={(e) => {
                    setRatesDirty(true);
                    setFormRates((prev) => ({ ...prev, [field.key]: e.target.value }));
                  }}
                  className="w-24 px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-low border border-light-outline font-mono text-mono-md text-right tabular-nums focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
                />
              </div>
            ))}

            {ratesError && (
              <p role="alert" className="font-body text-label-sm text-light-error text-center">
                {ratesError}
              </p>
            )}

            <button
              type="submit"
              disabled={ratesSaving}
              className="mt-gutter-sm w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-md py-gutter-sm min-h-[44px] rounded-sm bg-light-surface-container-lowest text-light-on-surface border border-light-outline font-body text-label-lg hover:bg-light-surface-container-low disabled:opacity-50 transition-colors duration-100"
            >
              <span>{ratesSaving ? 'Saving Rate Card...' : 'Save Rate Card'}</span>
            </button>

            {ratesSavedMsg && (
              <p role="status" className="font-body text-label-sm text-success text-center">
                Rates saved! Customers scanning your QR will immediately see these updated prices.
              </p>
            )}
          </form>
        </section>
      </div>
    </div>
  );
}
