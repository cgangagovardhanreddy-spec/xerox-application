interface LandingPageViewProps {
  onLogin: () => void;
  onCreateAccount: () => void;
  onOpenHost: () => void;
}

const FEATURES = [
  {
    icon: 'qr_code_2',
    title: 'QR-Only Counter Ordering',
    description:
      'Display your permanent shop QR at the counter. Customers scan to open your order form — no app download or customer login needed.',
  },
  {
    icon: 'cloud_upload',
    title: 'Fast Uploads with Live Progress',
    description:
      'Customers upload PDFs, Word docs, or images with a real-time percentage bar, instant confirmation, and automatic page-count detection.',
  },
  {
    icon: 'calculate',
    title: 'Instant Transparent Pricing',
    description:
      'Your custom B&W, color, single/double-sided, and optional binding rates calculate totals automatically before customers reach the desk.',
  },
  {
    icon: 'priority_high',
    title: 'Priority Print-Before Queue',
    description:
      'Urgent orders with a target deadline float to the top of your live owner dashboard so you never miss a morning submission.',
  },
  {
    icon: 'menu_book',
    title: 'Optional Binding & Finishing',
    description:
      'Loose sheets cost nothing extra. Customers can easily opt into Tape Binding or Spiral Binding only when their print needs it.',
  },
  {
    icon: 'shield',
    title: 'Owner-Only Document Access',
    description:
      'Customer files are stored privately and accessible only after owner sign-in, with built-in preview and one-click download.',
  },
] as const;

const STEPS = [
  {
    number: '01',
    icon: 'storefront',
    title: 'Set up your shop & QR code',
    description:
      'Create your owner account, add your shop name, phone number, and print rate card, then print your permanent shop QR poster.',
  },
  {
    number: '02',
    icon: 'smartphone',
    title: 'Customers scan & upload',
    description:
      'Walk-in or overnight customers scan the QR, upload their document, pick print options and optional binding, and receive a token.',
  },
  {
    number: '03',
    icon: 'print_connect',
    title: 'Print, track & collect at counter',
    description:
      'Preview and download documents directly from your live queue, move jobs from Pending to Ready, and collect Cash or UPI at pickup.',
  },
] as const;

export function LandingPageView({
  onLogin,
  onCreateAccount,
  onOpenHost,
}: LandingPageViewProps) {
  return (
    <div className="min-h-screen flex flex-col bg-light-surface text-light-on-surface">
      {/* Sticky Top Navbar with Login & Create Account */}
      <header className="sticky top-0 z-30 bg-light-surface-container-lowest/95 backdrop-blur border-b border-light-outline-variant">
        <div className="max-w-6xl mx-auto px-gutter-md sm:px-gutter-lg py-gutter-sm sm:py-gutter-md flex items-center justify-between gap-gutter-sm">
          <div className="flex items-center gap-gutter-sm min-w-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-sm bg-light-primary text-light-on-primary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-title-lg sm:text-headline-md" aria-hidden="true">
                print_connect
              </span>
            </div>
            <div className="min-w-0">
              <span className="block font-headline text-title-lg sm:text-headline-md text-light-on-surface leading-tight truncate">
                QuickCopy Express
              </span>
              <span className="hidden sm:block font-body text-label-sm text-light-on-surface-variant truncate">
                Smart Print &amp; Binding Queue
              </span>
            </div>
          </div>

          <nav aria-label="Account actions" className="flex items-center gap-gutter-xs sm:gap-gutter-sm shrink-0">
            <button
              type="button"
              onClick={onLogin}
              className="px-gutter-sm sm:px-gutter-md py-gutter-xs sm:py-gutter-sm min-h-[38px] sm:min-h-[42px] rounded-sm bg-light-surface-container-lowest text-light-on-surface border border-light-outline font-body text-label-sm sm:text-label-lg hover:bg-light-surface-container-low transition-colors duration-100 whitespace-nowrap"
            >
              Login
            </button>
            <button
              type="button"
              onClick={onCreateAccount}
              className="px-gutter-sm sm:px-gutter-md py-gutter-xs sm:py-gutter-sm min-h-[38px] sm:min-h-[42px] rounded-sm bg-light-primary text-light-on-primary border border-light-primary font-body text-label-sm sm:text-label-lg hover:bg-light-primary-container transition-colors duration-100 whitespace-nowrap"
            >
              Create Account
            </button>
          </nav>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero Section */}
        <section className="max-w-6xl mx-auto px-gutter-md sm:px-gutter-lg pt-10 pb-12 sm:pt-16 sm:pb-16 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          <div className="lg:col-span-7 flex flex-col gap-gutter-md">
            <div className="inline-flex items-center gap-gutter-xs self-start px-gutter-sm py-1 rounded-full bg-light-surface-container border border-light-outline-variant">
              <span className="material-symbols-outlined text-title-md text-light-primary" aria-hidden="true">
                bolt
              </span>
              <span className="font-body text-label-sm text-light-on-surface">
                Built for Xerox, Print &amp; Binding Counters
              </span>
            </div>

            <h1 className="font-display text-display-lg-mobile sm:text-display-lg text-light-on-surface tracking-tight leading-tight">
              Turn every walk-in print queue into a smooth QR workflow.
            </h1>

            <p className="font-body text-body-lg text-light-on-surface-variant max-w-xl">
              QuickCopy Express replaces chaotic WhatsApp and email print requests with a clean
              QR-based ordering system. Customers upload documents, pick optional binding, see
              exact pricing, and get a counter token — while you manage everything from one
              secure Owner Dashboard.
            </p>

            <div className="flex flex-wrap items-center gap-gutter-sm pt-gutter-xs">
              <button
                type="button"
                onClick={onCreateAccount}
                className="inline-flex items-center justify-center gap-gutter-xs px-gutter-lg py-gutter-sm min-h-[48px] rounded-sm bg-light-primary text-light-on-primary border border-light-primary font-body text-label-lg hover:bg-light-primary-container transition-colors duration-100 whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                  admin_panel_settings
                </span>
                <span>Create Account</span>
              </button>

              <button
                type="button"
                onClick={onLogin}
                className="inline-flex items-center justify-center gap-gutter-xs px-gutter-lg py-gutter-sm min-h-[48px] rounded-sm bg-light-surface-container-lowest text-light-on-surface border border-light-outline font-body text-label-lg hover:bg-light-surface-container-low transition-colors duration-100 whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                  lock_open
                </span>
                <span>Owner Login</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-gutter-xs font-body text-label-sm text-light-on-surface-variant">
              <span className="inline-flex items-center gap-1.5">
                <span className="material-symbols-outlined text-title-md text-success" aria-hidden="true">
                  check_circle
                </span>
                Pay at counter (Cash / UPI)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="material-symbols-outlined text-title-md text-success" aria-hidden="true">
                  check_circle
                </span>
                No customer login required
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="material-symbols-outlined text-title-md text-success" aria-hidden="true">
                  check_circle
                </span>
                PostgreSQL-backed queue
              </span>
            </div>
          </div>

          {/* Visual Workflow Card */}
          <div className="lg:col-span-5">
            <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-gutter-lg flex flex-col gap-gutter-md">
              <div className="flex items-center justify-between gap-gutter-sm border-b border-light-outline-variant pb-gutter-sm">
                <div className="flex items-center gap-gutter-xs">
                  <span className="w-2.5 h-2.5 rounded-full bg-light-primary" aria-hidden="true" />
                  <span className="font-headline text-title-lg text-light-on-surface">
                    Owner Control Center
                  </span>
                </div>
                <span className="px-gutter-sm py-0.5 rounded-full bg-success-container text-on-success-container font-body text-label-sm">
                  QR Gated
                </span>
              </div>

              <div className="flex flex-col gap-gutter-sm">
                <div className="rounded bg-light-surface-container-low border border-light-outline-variant p-gutter-md flex items-center gap-gutter-md">
                  <div className="w-12 h-12 rounded-sm bg-light-surface-container-lowest border border-light-outline flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-headline-md text-light-on-surface" aria-hidden="true">
                      qr_code_2
                    </span>
                  </div>
                  <div className="min-w-0">
                    <p className="font-body text-title-md text-light-on-surface">
                      Private Shop QR Poster
                    </p>
                    <p className="font-body text-body-md text-light-on-surface-variant">
                      Customer page opens only by scanning your QR code.
                    </p>
                  </div>
                </div>

                <div className="rounded bg-light-surface-container-low border border-light-outline-variant p-gutter-md flex items-center gap-gutter-md">
                  <div className="w-12 h-12 rounded-sm bg-info-container text-on-info-container flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                      upload_file
                    </span>
                  </div>
                  <div className="min-w-0">
                    <p className="font-body text-title-md text-light-on-surface">
                      Live Upload &amp; Auto Page Count
                    </p>
                    <p className="font-body text-body-md text-light-on-surface-variant">
                      Shows real 0–100% upload progress on mobile data.
                    </p>
                  </div>
                </div>

                <div className="rounded bg-light-surface-container-low border border-light-outline-variant p-gutter-md flex items-center gap-gutter-md">
                  <div className="w-12 h-12 rounded-sm bg-warning-container text-on-warning-container flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                      queue
                    </span>
                  </div>
                  <div className="min-w-0">
                    <p className="font-body text-title-md text-light-on-surface">
                      Token Queue &amp; Billing
                    </p>
                    <p className="font-body text-body-md text-light-on-surface-variant">
                      Pending → Printing → Ready → Paid at counter.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section className="bg-light-surface-container-low border-y border-light-outline-variant py-12 sm:py-16">
          <div className="max-w-6xl mx-auto px-gutter-md sm:px-gutter-lg flex flex-col gap-gutter-lg">
            <div className="max-w-2xl">
              <h2 className="font-headline text-headline-lg text-light-on-surface">
                How QuickCopy Express works
              </h2>
              <p className="font-body text-body-lg text-light-on-surface-variant mt-gutter-xs">
                Get your print counter running in three straightforward steps.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md">
              {STEPS.map((step) => (
                <article
                  key={step.number}
                  className="bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-lg flex flex-col gap-gutter-sm"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-mono-lg text-light-primary tabular-nums">
                      {step.number}
                    </span>
                    <span className="material-symbols-outlined text-headline-md text-light-on-surface-variant" aria-hidden="true">
                      {step.icon}
                    </span>
                  </div>
                  <h3 className="font-headline text-title-lg text-light-on-surface">
                    {step.title}
                  </h3>
                  <p className="font-body text-body-md text-light-on-surface-variant">
                    {step.description}
                  </p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Features Grid */}
        <section className="max-w-6xl mx-auto px-gutter-md sm:px-gutter-lg py-12 sm:py-16 flex flex-col gap-gutter-lg">
          <div className="max-w-2xl">
            <h2 className="font-headline text-headline-lg text-light-on-surface">
              Everything your shop counter needs
            </h2>
            <p className="font-body text-body-lg text-light-on-surface-variant mt-gutter-xs">
              Simple for customers on mobile, fast and organized for shop owners at the desk.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-gutter-md">
            {FEATURES.map((feature) => (
              <article
                key={feature.title}
                className="bg-light-surface-container-lowest border border-light-outline-variant rounded p-gutter-md flex flex-col gap-gutter-sm"
              >
                <div className="w-10 h-10 rounded-sm bg-light-surface-container text-light-primary flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                    {feature.icon}
                  </span>
                </div>
                <h3 className="font-headline text-title-lg text-light-on-surface">
                  {feature.title}
                </h3>
                <p className="font-body text-body-md text-light-on-surface-variant">
                  {feature.description}
                </p>
              </article>
            ))}
          </div>
        </section>

        {/* Bottom CTA */}
        <section className="max-w-6xl mx-auto px-gutter-md sm:px-gutter-lg pb-14">
          <div className="bg-light-primary text-light-on-primary rounded-lg p-gutter-lg sm:p-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-gutter-md">
            <div className="max-w-xl">
              <h2 className="font-headline text-headline-lg">
                Ready to simplify your print queue?
              </h2>
              <p className="font-body text-body-lg text-light-on-primary-container mt-gutter-xs">
                Sign in to manage your live orders, edit your rate card, and share your shop QR code.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-gutter-sm shrink-0">
              <button
                type="button"
                onClick={onCreateAccount}
                className="px-gutter-lg py-gutter-sm min-h-[46px] rounded-sm bg-white text-light-primary font-body text-label-lg hover:bg-light-surface-container-low transition-colors duration-100 whitespace-nowrap"
              >
                Create Account
              </button>
              <button
                type="button"
                onClick={onLogin}
                className="px-gutter-lg py-gutter-sm min-h-[46px] rounded-sm bg-transparent text-light-on-primary border border-light-on-primary/70 font-body text-label-lg hover:bg-white/10 transition-colors duration-100 whitespace-nowrap"
              >
                Login
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="bg-light-surface-container-lowest border-t border-light-outline-variant py-gutter-md">
        <div className="max-w-6xl mx-auto px-gutter-md sm:px-gutter-lg flex flex-wrap items-center justify-between gap-gutter-sm">
          <span className="font-body text-body-md text-light-on-surface-variant">
            QuickCopy Express · Print &amp; Binding Queue System · Created by{' '}
            <button
              type="button"
              onClick={onOpenHost}
              className="cursor-default hover:cursor-pointer font-body text-body-md text-light-on-surface-variant hover:text-light-primary hover:underline transition-colors duration-100"
            >
              Cole
            </button>
          </span>
          <div className="flex items-center gap-gutter-md font-body text-label-sm">
            <button
              type="button"
              onClick={onLogin}
              className="text-light-on-surface-variant hover:text-light-primary transition-colors duration-100"
            >
              Login
            </button>
            <button
              type="button"
              onClick={onCreateAccount}
              className="text-light-on-surface-variant hover:text-light-primary transition-colors duration-100"
            >
              Create Account
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
