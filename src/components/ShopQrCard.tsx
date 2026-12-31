import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import type { ShopSettings } from '../types';

interface ShopQrCardProps {
  shop: ShopSettings;
  onRegenerateQr: () => void;
  onOpenCustomerLink: (code: string) => void;
}

export function ShopQrCard({
  shop,
  onRegenerateQr,
  onOpenCustomerLink,
}: ShopQrCardProps) {
  const [qrSvg, setQrSvg] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [regeneratedNotice, setRegeneratedNotice] = useState(false);

  const shareUrl = `${window.location.origin}/?shop=${encodeURIComponent(shop.qrCode)}`;
  const displayUrl = `${window.location.host}/?shop=${shop.qrCode}`;

  useEffect(() => {
    let active = true;
    QRCode.toString(shareUrl, {
      type: 'svg',
      margin: 1,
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

  const handleRegenerate = () => {
    onRegenerateQr();
    setRegeneratedNotice(true);
  };

  const handleDownloadQr = async () => {
    try {
      const dataUrl = await QRCode.toDataURL(shareUrl, {
        width: 720,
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

  return (
    <section
      aria-labelledby="shop-qr-heading"
      className="bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-md flex flex-col gap-gutter-md"
    >
      <header className="flex items-start justify-between gap-gutter-sm border-b border-light-outline-variant pb-gutter-sm">
        <div>
          <h2 id="shop-qr-heading" className="font-headline text-headline-md text-light-on-surface">
            Customer Shop QR
          </h2>
          <p className="font-body text-body-md text-light-on-surface-variant">
            Scan to open the order site. Valid lifelong until regenerated.
          </p>
        </div>
        <span className="shrink-0 inline-flex items-center px-gutter-sm py-gutter-xs rounded-full bg-success-container text-on-success-container font-body text-label-sm whitespace-nowrap">
          PERMANENT
        </span>
      </header>

      <div className="flex items-center gap-gutter-md">
        {/* Crisp Scannable QR Code */}
        <button
          type="button"
          onClick={() => onOpenCustomerLink(shop.qrCode)}
          title="Open customer order page from this QR link"
          className="w-24 h-24 shrink-0 p-1.5 bg-light-surface-container-lowest border border-light-outline rounded flex items-center justify-center overflow-hidden hover:border-light-primary transition-colors duration-100"
        >
          {qrSvg ? (
            <div
              className="w-full h-full [&>svg]:w-full [&>svg]:h-full"
              aria-label={`Permanent Shop QR Code for ${shop.qrCode}`}
              dangerouslySetInnerHTML={{ __html: qrSvg }}
            />
          ) : (
            <span className="material-symbols-outlined text-headline-lg text-light-on-surface-variant" aria-hidden="true">
              qr_code_2
            </span>
          )}
        </button>

        <div className="flex flex-col gap-gutter-xs min-w-0 flex-1">
          <span className="font-body text-label-sm text-light-on-surface-variant">
            Lifelong Customer Link
          </span>
          <p className="font-mono text-mono-sm text-light-on-surface break-all">
            {displayUrl}
          </p>
          <div className="flex flex-wrap items-center gap-gutter-xs pt-gutter-xs">
            <button
              type="button"
              onClick={handleCopyLink}
              className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container border border-light-outline-variant font-body text-label-sm text-light-on-surface hover:bg-light-surface-container-high transition-colors duration-100 whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
                {copied ? 'check' : 'content_copy'}
              </span>
              <span>{copied ? 'Copied!' : 'Copy Link'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadQr}
              className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container border border-light-outline-variant font-body text-label-sm text-light-on-surface hover:bg-light-surface-container-high transition-colors duration-100 whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
                download
              </span>
              <span>PNG</span>
            </button>
            <button
              type="button"
              onClick={handleRegenerate}
              className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-lowest border border-light-outline font-body text-label-sm text-light-primary hover:bg-light-surface-container-low transition-colors duration-100 whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-label-lg" aria-hidden="true">
                refresh
              </span>
              <span>Regenerate</span>
            </button>
          </div>
        </div>
      </div>

      {regeneratedNotice && (
        <p className="font-body text-label-sm text-light-primary">
          New QR generated ({shop.qrCode}). Previous printed QR codes are now inactive.
        </p>
      )}
    </section>
  );
}
