import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

interface QuickJumpItem {
  label: string;
  path: string;
  category: 'Service' | 'Tool' | 'Portal' | 'Info';
  keywords: string;
}

const QUICK_JUMP_ITEMS: QuickJumpItem[] = [
  { label: 'Home', path: '/', category: 'Info', keywords: 'home gstbro main' },
  { label: 'GST Registration', path: '/services/gst-registration', category: 'Service', keywords: 'reg-01 new gstin' },
  { label: 'GST Return Filing (GSTR-1 / 3B)', path: '/services/gst-returns', category: 'Service', keywords: 'gstr1 gstr3b monthly quarterly' },
  { label: 'GST Compliance & Notices', path: '/services/gst-compliance', category: 'Service', keywords: 'asmt-10 drc-01 notice defense' },
  { label: 'GST Refund Claims', path: '/services/gst-refund', category: 'Service', keywords: 'rfd-01 export lut refund' },
  { label: 'GST Annual Return & Audit (GSTR-9/9C)', path: '/services/gst-audit', category: 'Service', keywords: 'gstr9 gstr9c annual audit' },
  { label: 'GST Advisory', path: '/services/gst-advisory', category: 'Service', keywords: 'consultation opinion' },
  { label: 'GST TDS & TCS (GSTR-7/8)', path: '/services/gst-tds-tcs', category: 'Service', keywords: 'ecommerce tcs tds' },
  { label: 'GST Cancellation & Revocation', path: '/services/gst-cancellation', category: 'Service', keywords: 'reg-16 close surrender' },
  { label: 'Business Licenses Hub', path: '/services/business-licenses', category: 'Service', keywords: 'fssai udyam iec shop trade dsc startup' },
  { label: 'HSN / SAC Code Search', path: '/hsn-sac-search', category: 'Tool', keywords: 'hsn sac rate tax finder' },
  { label: 'GST Invoice Generator & Templates', path: '/invoices', category: 'Tool', keywords: 'billing invoice pdf template' },
  { label: 'Pricing & Plans', path: '/pricing', category: 'Info', keywords: 'fees cost plans' },
  { label: 'Resources & Guides', path: '/resources', category: 'Info', keywords: 'blog articles faq guides' },
  { label: 'How It Works', path: '/how-it-works', category: 'Info', keywords: 'process steps' },
  { label: 'Contact & Office Map', path: '/contact', category: 'Info', keywords: 'phone email address support' },
  { label: 'Client Portal', path: '/client', category: 'Portal', keywords: 'client dashboard login' },
  { label: 'CA Firm Practice Suite', path: '/firm', category: 'Portal', keywords: 'ca firm owner partner' },
  { label: 'Team / Article Workbench', path: '/team', category: 'Portal', keywords: 'staff article team' },
];

/**
 * Global Ctrl+K / Cmd+K quick navigation modal for desktop and mobile.
 */
export function QuickJumpModal() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    const onOpenEvent = () => setOpen(true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('gstbro:open-quick-jump', onOpenEvent);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('gstbro:open-quick-jump', onOpenEvent);
    };
  }, []);

  useEffect(() => {
    if (open) {
      setQuery('');
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return QUICK_JUMP_ITEMS;
    return QUICK_JUMP_ITEMS.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q) ||
        item.path.toLowerCase().includes(q)
    );
  }, [query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] bg-slate-950/60 backdrop-blur-sm flex items-start justify-center p-4 pt-16 sm:pt-24 overscroll-contain"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <span className="text-slate-400 text-sm">🔍</span>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to service, HSN search, invoice, or portal..."
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-white outline-none placeholder:text-slate-400"
          />
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="text-xs font-semibold px-2 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 cursor-pointer"
          >
            ESC
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80 overscroll-contain">
          {filtered.map((item) => (
            <button
              key={item.path}
              type="button"
              onClick={() => {
                setOpen(false);
                navigate(item.path);
              }}
              className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-blue-50/70 dark:hover:bg-slate-800/70 transition cursor-pointer"
            >
              <span className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">
                {item.label}
              </span>
              <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                {item.category}
              </span>
            </button>
          ))}
          {!filtered.length && (
            <div className="p-6 text-center text-xs text-slate-500">
              No matching pages found for &ldquo;{query}&rdquo;.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
