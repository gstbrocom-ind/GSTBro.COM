import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import { useTheme } from '../context/ThemeContext';
import {
  getStoredConsent,
  isSearchCrawler,
  OPEN_COOKIE_SETTINGS_EVENT,
  saveCookieConsent,
} from '../lib/consent';

interface CookieConsentBannerProps {
  introActive?: boolean;
  onBlockingChange?: (blocking: boolean) => void;
  onConsentResolved?: () => void;
}

export function CookieConsentBanner({
  introActive = false,
  onBlockingChange,
  onConsentResolved,
}: CookieConsentBannerProps) {
  const { isLight } = useTheme();
  const location = useLocation();
  const [bannerVisible, setBannerVisible] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [analyticsEnabled, setAnalyticsEnabled] = useState(true);
  const [marketingEnabled, setMarketingEnabled] = useState(true);

  const isBypassRoute =
    location.pathname.startsWith('/privacy') ||
    location.pathname.startsWith('/terms') ||
    location.pathname.startsWith('/refund-policy') ||
    location.pathname.startsWith('/admin') ||
    location.pathname.startsWith('/firm') ||
    location.pathname.startsWith('/login') ||
    location.pathname.startsWith('/signup') ||
    location.pathname.startsWith('/forgot-password');

  // Notify parent when mandatory cookie gate is active
  useEffect(() => {
    const blocking = (bannerVisible || modalOpen) && !isBypassRoute;
    onBlockingChange?.(blocking);
  }, [bannerVisible, modalOpen, isBypassRoute, onBlockingChange]);

  // Lock body scroll while mandatory cookie modal is open
  useEffect(() => {
    const blocking = (bannerVisible || modalOpen) && !isBypassRoute;
    if (blocking) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prev;
      };
    }
  }, [bannerVisible, modalOpen, isBypassRoute]);

  useEffect(() => {
    if (typeof window === 'undefined' || isSearchCrawler()) {
      onConsentResolved?.();
      return;
    }

    const existing = getStoredConsent();
    if (existing) {
      setAnalyticsEnabled(existing.analytics);
      setMarketingEnabled(existing.marketing);
      setBannerVisible(false);
      onConsentResolved?.();
    } else if (!introActive && !isBypassRoute) {
      // Wait 3 seconds after entry theme finishes before showing mandatory cookie modal
      const timer = setTimeout(() => {
        setBannerVisible(true);
      }, 3000);
      return () => clearTimeout(timer);
    }
  }, [introActive, isBypassRoute, onConsentResolved]);

  useEffect(() => {
    const handleOpenSettings = () => {
      const current = getStoredConsent();
      if (current) {
        setAnalyticsEnabled(current.analytics);
        setMarketingEnabled(current.marketing);
      } else {
        setAnalyticsEnabled(true);
        setMarketingEnabled(true);
      }
      setModalOpen(true);
    };

    window.addEventListener(OPEN_COOKIE_SETTINGS_EVENT, handleOpenSettings);
    return () => window.removeEventListener(OPEN_COOKIE_SETTINGS_EVENT, handleOpenSettings);
  }, []);

  const handleAcceptAll = () => {
    saveCookieConsent({ analytics: true, marketing: true });
    setAnalyticsEnabled(true);
    setMarketingEnabled(true);
    setBannerVisible(false);
    setModalOpen(false);
    onConsentResolved?.();
  };

  const handleRejectNonEssential = () => {
    saveCookieConsent({ analytics: false, marketing: false });
    setAnalyticsEnabled(false);
    setMarketingEnabled(false);
    setBannerVisible(false);
    setModalOpen(false);
    onConsentResolved?.();
  };

  const handleSaveCustom = () => {
    saveCookieConsent({ analytics: analyticsEnabled, marketing: marketingEnabled });
    setBannerVisible(false);
    setModalOpen(false);
    onConsentResolved?.();
  };

  const showGate = (bannerVisible || modalOpen) && !isBypassRoute;
  if (introActive && !modalOpen) return null;

  return (
    <AnimatePresence>
      {(showGate || modalOpen) && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Cookie and Privacy Consent"
          className="fixed inset-0 z-[99998] flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
        >
          {/* Frosted Full-Screen Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            aria-hidden="true"
            className="fixed inset-0 bg-slate-950/80 backdrop-blur-xl"
          />

          {/* Professional Elevated Consent Card */}
          <motion.aside
            initial={{ opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 16, transition: { duration: 0.18 } }}
            transition={{ type: 'spring', damping: 28, stiffness: 340 }}
            className={`relative z-10 w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-3xl p-6 sm:p-8 border-2 transition-colors ${
              isLight
                ? 'bg-white border-slate-200 text-slate-900 shadow-[0_25px_70px_rgba(15,23,42,0.3)]'
                : 'bg-[#0f172a] border-slate-700/80 text-white shadow-[0_25px_70px_rgba(0,0,0,0.85)]'
            }`}
          >
            {/* Top Brand Accent Hairline Strip */}
            <div className="absolute top-0 left-0 right-0 h-1.5 rounded-t-3xl bg-gradient-to-r from-blue-600 via-indigo-600 to-sky-400" />

            {/* Header: Compliance Badge + Close (only when opened via footer settings) */}
            <div className="flex items-center justify-between gap-3 mb-4 pt-1">
              <div
                className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-black tracking-tight ${
                  isLight
                    ? 'bg-blue-50 text-blue-900 border border-blue-200'
                    : 'bg-blue-950/90 text-blue-300 border border-blue-700/70'
                }`}
              >
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                </span>
                <span>DPDP Act 2023 • Cookie &amp; Privacy Notice</span>
              </div>

              {modalOpen && !bannerVisible && (
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  aria-label="Close cookie preferences"
                  className={`w-9 h-9 rounded-xl flex items-center justify-center transition active:scale-90 cursor-pointer ${
                    isLight
                      ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
                  }`}
                >
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              )}
            </div>

            {/* Title & Shield Icon */}
            <div className="flex items-start gap-3.5 mb-3">
              <div
                className={`w-11 h-11 rounded-2xl shrink-0 flex items-center justify-center border ${
                  isLight
                    ? 'bg-blue-50 border-blue-200 text-blue-600'
                    : 'bg-blue-950/60 border-blue-800/70 text-blue-400'
                }`}
              >
                <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"
                  />
                </svg>
              </div>
              <div>
                <h2 className={`text-lg sm:text-xl font-black tracking-tight ${isLight ? 'text-slate-950' : 'text-white'}`}>
                  Your Privacy &amp; Cookie Choices
                </h2>
                <p className={`text-xs sm:text-sm leading-relaxed mt-1 ${isLight ? 'text-slate-600' : 'text-slate-300'}`}>
                  We use essential cookies for portal security and optional cookies to improve GST services. Read our{' '}
                  <Link
                    to="/privacy"
                    onClick={() => setModalOpen(false)}
                    className="font-semibold text-blue-600 dark:text-blue-400 underline hover:opacity-80"
                  >
                    Privacy Notice
                  </Link>{' '}
                  and{' '}
                  <Link
                    to="/terms"
                    onClick={() => setModalOpen(false)}
                    className="font-semibold text-blue-600 dark:text-blue-400 underline hover:opacity-80"
                  >
                    Terms
                  </Link>
                  .
                </p>
              </div>
            </div>

            {/* Interactive Cookie Categories */}
            <div className="space-y-2.5 my-4">
              {/* Strictly Necessary */}
              <div
                className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                  isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-900/80 border-slate-800'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-bold">Strictly Necessary Cookies</div>
                  <p className={`text-[11px] sm:text-xs mt-0.5 ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                    Authentication, Cloudflare Turnstile protection, and session security.
                  </p>
                </div>
                <span className="shrink-0 text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25">
                  Always On
                </span>
              </div>

              {/* Expandable / Interactive Preferences */}
              <AnimatePresence initial={false}>
                {modalOpen && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.2 }}
                    className="space-y-2.5 overflow-hidden"
                  >
                    {/* Analytics Toggle */}
                    <button
                      type="button"
                      onClick={() => setAnalyticsEnabled((v) => !v)}
                      className={`w-full text-left p-3.5 rounded-2xl border flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                        isLight
                          ? 'bg-white hover:bg-slate-50 border-slate-200'
                          : 'bg-slate-900/50 hover:bg-slate-900 border-slate-800'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-bold flex items-center gap-2">
                          <span>Analytics &amp; Performance</span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                              analyticsEnabled
                                ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                                : isLight
                                ? 'bg-slate-200 text-slate-600'
                                : 'bg-slate-800 text-slate-400'
                            }`}
                          >
                            {analyticsEnabled ? 'Enabled' : 'Off'}
                          </span>
                        </div>
                        <p className={`text-[11px] sm:text-xs mt-0.5 ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                          Improves GST tools and page speed without collecting GSTINs or PII.
                        </p>
                      </div>
                      <span
                        aria-hidden="true"
                        className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors duration-200 ${
                          analyticsEnabled ? 'bg-blue-600' : isLight ? 'bg-slate-300' : 'bg-slate-700'
                        }`}
                      >
                        <span
                          className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform duration-200 mt-0.5 ${
                            analyticsEnabled ? 'translate-x-5' : 'translate-x-0.5'
                          }`}
                        />
                      </span>
                    </button>

                    {/* Marketing Toggle */}
                    <button
                      type="button"
                      onClick={() => setMarketingEnabled((v) => !v)}
                      className={`w-full text-left p-3.5 rounded-2xl border flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                        isLight
                          ? 'bg-white hover:bg-slate-50 border-slate-200'
                          : 'bg-slate-900/50 hover:bg-slate-900 border-slate-800'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-bold flex items-center gap-2">
                          <span>Marketing &amp; Attribution</span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                              marketingEnabled
                                ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                                : isLight
                                ? 'bg-slate-200 text-slate-600'
                                : 'bg-slate-800 text-slate-400'
                            }`}
                          >
                            {marketingEnabled ? 'Enabled' : 'Off'}
                          </span>
                        </div>
                        <p className={`text-[11px] sm:text-xs mt-0.5 ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                          Measures referral attribution when you book a CA consultation.
                        </p>
                      </div>
                      <span
                        aria-hidden="true"
                        className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors duration-200 ${
                          marketingEnabled ? 'bg-blue-600' : isLight ? 'bg-slate-300' : 'bg-slate-700'
                        }`}
                      >
                        <span
                          className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform duration-200 mt-0.5 ${
                            marketingEnabled ? 'translate-x-5' : 'translate-x-0.5'
                          }`}
                        />
                      </span>
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={handleAcceptAll}
                className="flex-1 py-3 px-4 rounded-2xl text-xs sm:text-sm font-black text-white bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 hover:from-blue-700 hover:to-indigo-700 active:scale-[0.98] transition-all shadow-lg shadow-blue-600/25 cursor-pointer"
              >
                Accept All &amp; Continue
              </button>

              {modalOpen ? (
                <button
                  type="button"
                  onClick={handleSaveCustom}
                  className={`py-3 px-4 rounded-2xl text-xs sm:text-sm font-bold border transition-colors cursor-pointer ${
                    isLight
                      ? 'bg-slate-100 hover:bg-slate-200 text-slate-900 border-slate-300'
                      : 'bg-slate-800 hover:bg-slate-700 text-white border-slate-700'
                  }`}
                >
                  Save Choices
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleRejectNonEssential}
                  className={`py-3 px-4 rounded-2xl text-xs sm:text-sm font-bold border transition-colors cursor-pointer ${
                    isLight
                      ? 'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-300'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                  }`}
                >
                  Essential Only
                </button>
              )}

              <button
                type="button"
                onClick={() => setModalOpen((v) => !v)}
                className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                  isLight ? 'text-slate-600 hover:text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                {modalOpen ? 'Hide Options' : 'Customize'}
              </button>
            </div>

            {/* Trust Footer */}
            <p className={`text-[11px] text-center font-semibold mt-4 ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
              🔒 Encrypted &amp; DPDP Compliant • Zero Third-Party Data Sale
            </p>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
