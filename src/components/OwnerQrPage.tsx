import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import type { OwnerAccount, ShopSettings } from '../types';

interface OwnerQrPageProps {
  owner: OwnerAccount;
  shop: ShopSettings;
  onRegenerateQr: () => void;
  onOpenCustomerLink: (code: string) => void;
}

export function OwnerQrPage({
  owner,
  shop,
  onRegenerateQr,
  onOpenCustomerLink,
}: OwnerQrPageProps) {
  const [qrSvg, setQrSvg] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [regeneratedNotice, setRegeneratedNotice] = useState(false);

  const shareUrl = `${window.location.origin}/?shop=${encodeURIComponent(shop.qrCode)}`;
  const displayUrl = `${window.location.host}/?shop=${shop.qrCode}`;

  useEffect(() => {
    let active = true;
    QRCode.toString(shareUrl, {
      type: 'svg',
      margin: 2,
      color: {
        dark: '#1F1A17',
        light: '#FFFFFF',
      },
      errorCorrectionLevel: 'M',
    })
      .then((svg) => {
        if (active) setQrSvg(svg);
      })
      .catch(() => {
        if (active) setQrSvg('');
      });
    return () => {
      active = false;
    };
  }, [shareUrl]);

  const handleCopyLink = () => {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(shareUrl).catch(() => {});
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadQr = async () => {
    try {
      const dataUrl = await QRCode.toDataURL(shareUrl, {
        width: 960,
        margin: 2,
        color: {
          dark: '#1F1A17',
          light: '#FFFFFF',
        },
      });
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `QuickCopy-QR-${shop.qrCode}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch {
      // Ignore download failure
    }
  };

  const handleRegenerate = () => {
    onRegenerateQr();
    setRegeneratedNotice(true);
    window.setTimeout(() => setRegeneratedNotice(false), 4500);
  };

  return (
    <section
      aria-labelledby="qr-page-heading"
      className="max-w-2xl w-full mx-auto flex flex-col items-center gap-gutter-lg py-gutter-md"
    >
      <div className="w-full bg-light-surface-container-lowest border-2 border-light-outline-variant rounded-lg p-gutter-lg sm:p-10 flex flex-col items-center text-center gap-gutter-md print:border-0">
        <span className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full bg-success-container text-on-success-container font-body text-label-sm">
          <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
            qr_code_scanner
          </span>
          <span>SCAN TO ORDER</span>
        </span>

        <div className="flex flex-col gap-1">
          <h2 id="qr-page-heading" className="font-display text-headline-lg text-light-on-surface">
            {shop.shopName}
          </h2>
          <p className="font-body text-body-md text-light-on-surface-variant">
            {owner.name}
            {owner.phone ? ` · +91 ${owner.phone}` : ''}
          </p>
          {shop.shopAddress && (
            <p className="font-body text-label-sm text-light-on-surface-variant">
              {shop.shopAddress}
            </p>
          )}
        </div>

        {/* Large Scannable QR Code */}
        <button
          type="button"
          onClick={() => onOpenCustomerLink(shop.qrCode)}
          title="Click to test opening the customer order page"
          className="w-64 h-64 sm:w-72 sm:h-72 p-4 bg-white border-2 border-light-outline rounded-lg flex items-center justify-center overflow-hidden hover:border-light-primary transition-colors duration-100"
        >
          {qrSvg ? (
            <div
              className="w-full h-full [&>svg]:w-full [&>svg]:h-full"
              aria-label={`Permanent Shop QR Code for ${shop.shopName}`}
              dangerouslySetInnerHTML={{ __html: qrSvg }}
            />
          ) : (
            <span className="material-symbols-outlined text-display-lg text-light-on-surface-variant" aria-hidden="true">
              qr_code_2
            </span>
          )}
        </button>

        <div className="flex flex-col gap-1 max-w-full">
          <span className="font-body text-label-sm text-light-on-surface-variant">
            Permanent Customer QR Link
          </span>
          <p className="font-mono text-mono-sm text-light-on-surface break-all">
            {displayUrl}
          </p>
          <p className="font-body text-label-sm text-light-on-surface-variant">
            Customers can open the order page only by scanning this QR code.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-gutter-sm pt-gutter-xs print:hidden">
          <button
            type="button"
            onClick={handleCopyLink}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm min-h-[42px] rounded-sm bg-light-surface-container border border-light-outline-variant font-body text-label-lg text-light-on-surface hover:bg-light-surface-container-high transition-colors duration-100 whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              {copied ? 'check' : 'content_copy'}
            </span>
            <span>{copied ? 'Link Copied!' : 'Copy Link'}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadQr}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm min-h-[42px] rounded-sm bg-light-primary text-light-on-primary border border-light-primary font-body text-label-lg hover:bg-light-primary-container transition-colors duration-100 whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              download
            </span>
            <span>Download PNG</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm min-h-[42px] rounded-sm bg-light-surface-container-lowest border border-light-outline font-body text-label-lg text-light-on-surface hover:bg-light-surface-container-low transition-colors duration-100 whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              print
            </span>
            <span>Print Poster</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenCustomerLink(shop.qrCode)}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm min-h-[42px] rounded-sm bg-light-surface-container border border-light-outline-variant font-body text-label-lg text-light-on-surface hover:bg-light-surface-container-high transition-colors duration-100 whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              open_in_new
            </span>
            <span>Open Order Form</span>
          </button>

          <button
            type="button"
            onClick={handleRegenerate}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm min-h-[42px] rounded-sm bg-light-surface-container-lowest border border-light-outline font-body text-label-lg text-light-primary hover:bg-light-surface-container-low transition-colors duration-100 whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              refresh
            </span>
            <span>Regenerate QR</span>
          </button>
        </div>

        {regeneratedNotice && (
          <p role="status" className="font-body text-label-sm text-light-primary">
            New QR code generated ({shop.qrCode}). Previous printed QR posters are now inactive.
          </p>
        )}
      </div>
    </section>
  );
}
