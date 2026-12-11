import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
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

  if (introActive && !modalOpen) return null;

  return (
    <>
      {bannerVisible && !modalOpen && !isBypassRoute && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Cookie and Privacy Consent"
          className="fixed inset-0 z-[70] bg-slate-950/70 backdrop-blur-md flex items-center justify-center p-4"
        >
          <div
            className={`w-full max-w-lg rounded-2xl border p-6 shadow-2xl transition-colors ${
              isLight
                ? 'bg-white border-slate-200 text-slate-800 shadow-slate-900/20'
                : 'bg-slate-900 border-slate-700 text-slate-100 shadow-black/60'
            }`}
          >
            <div className="flex items-start justify-between gap-3 mb-2">
              <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                Cookies &amp; DPDP Privacy Notice
              </div>
            </div>

            <h2 className={`text-base sm:text-lg font-extrabold mb-2 ${isLight ? 'text-slate-900' : 'text-white'}`}>
              Manage Your Cookie Preferences
            </h2>

            <p className={`text-xs sm:text-sm leading-relaxed mb-4 ${isLight ? 'text-slate-600' : 'text-slate-300'}`}>
              We use essential cookies for security and login, and optional analytics cookies to improve our GST
              services. Please choose your cookie preference to continue to GSTBro under our{' '}
              <Link to="/privacy" className="font-semibold text-blue-600 dark:text-blue-400 underline">
                Privacy Notice
              </Link>{' '}
              and{' '}
              <Link to="/terms" className="font-semibold text-blue-600 dark:text-blue-400 underline">
                Terms
              </Link>
              .
            </p>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleAcceptAll}
                className="px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 transition-colors cursor-pointer"
              >
                Accept All
              </button>
              <button
                type="button"
                onClick={handleRejectNonEssential}
                className={`px-4 py-2.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                  isLight
                    ? 'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-300'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                }`}
              >
                Reject Non-Essential
              </button>
              <button
                type="button"
                onClick={() => setModalOpen(true)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold underline transition-colors cursor-pointer ${
                  isLight ? 'text-slate-600 hover:text-slate-900' : 'text-slate-300 hover:text-white'
                }`}
              >
                Customize
              </button>
            </div>
          </div>
        </div>
      )}

      {modalOpen && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cookie-preferences-title"
        >
          <div
            className={`w-full max-w-lg rounded-2xl border p-6 shadow-2xl space-y-5 ${
              isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-slate-900 border-slate-800 text-white'
            }`}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="cookie-preferences-title" className="text-lg font-bold">
                  Cookie &amp; Privacy Preferences
                </h2>
                <p className={`text-xs mt-1 ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                  Manage your consent preferences in accordance with the DPDP Act, 2023. Read our{' '}
                  <Link
                    to="/privacy"
                    onClick={() => setModalOpen(false)}
                    className="text-blue-600 dark:text-blue-400 underline font-semibold"
                  >
                    Privacy Notice
                  </Link>
                  .
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close cookie preferences"
                className={`p-1.5 rounded-lg text-sm font-bold cursor-pointer ${
                  isLight ? 'text-slate-500 hover:bg-slate-100' : 'text-slate-400 hover:bg-slate-800'
                }`}
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              {/* Strictly Necessary */}
              <div
                className={`p-4 rounded-xl border flex items-start justify-between gap-4 ${
                  isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-950/60 border-slate-800'
                }`}
              >
                <div>
                  <div className="text-sm font-bold">Strictly Necessary Cookies</div>
                  <p className={`text-xs mt-1 ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                    Required for authentication, Cloudflare Turnstile security, theme preference, and portal sessions.
                  </p>
                </div>
                <span className="shrink-0 text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                  Always On
                </span>
              </div>

              {/* Analytics */}
              <label
                className={`p-4 rounded-xl border flex items-start justify-between gap-4 cursor-pointer ${
                  isLight ? 'bg-white border-slate-200' : 'bg-slate-950/40 border-slate-800'
                }`}
              >
                <div>
                  <div className="text-sm font-bold">Analytics &amp; Performance</div>
                  <p className={`text-xs mt-1 ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                    Helps us understand page visits and improve GST tools without collecting sensitive PII or GSTINs.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={analyticsEnabled}
                  onChange={(e) => setAnalyticsEnabled(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-blue-600 cursor-pointer shrink-0"
                />
              </label>

              {/* Marketing */}
              <label
                className={`p-4 rounded-xl border flex items-start justify-between gap-4 cursor-pointer ${
                  isLight ? 'bg-white border-slate-200' : 'bg-slate-950/40 border-slate-800'
                }`}
              >
                <div>
                  <div className="text-sm font-bold">Marketing &amp; Attribution</div>
                  <p className={`text-xs mt-1 ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                    Measures campaign effectiveness and referral attribution when you request a CA consultation.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={marketingEnabled}
                  onChange={(e) => setMarketingEnabled(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-blue-600 cursor-pointer shrink-0"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={handleRejectNonEssential}
                className={`px-4 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                  isLight
                    ? 'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-300'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                }`}
              >
                Reject Non-Essential
              </button>
              <button
                type="button"
                onClick={handleSaveCustom}
                className={`px-4 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                  isLight
                    ? 'bg-white hover:bg-slate-50 text-slate-900 border-slate-300'
                    : 'bg-slate-900 hover:bg-slate-800 text-white border-slate-700'
                }`}
              >
                Save Preferences
              </button>
              <button
                type="button"
                onClick={handleAcceptAll}
                className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 transition-colors cursor-pointer"
              >
                Accept All
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
