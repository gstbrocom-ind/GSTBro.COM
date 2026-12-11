import { useEffect, useState, useMemo } from 'react';
import { api } from '../lib/api';

export interface WelcomeCode {
  id: string;
  code: string;
  note: string | null;
  created_by?: string | null;
  used: boolean;
  used_by_user_id?: string | null;
  used_by_email?: string | null;
  used_by_name?: string | null;
  used_at?: string | null;
  expires_at?: string | null;
  created_at: string;
  updated_at: string;
}

interface WelcomeCodesSummary {
  total: number;
  available: number;
  used: number;
  expired: number;
  redemptionRate: number;
  codes: WelcomeCode[];
  supportPhone?: string;
}

export function WelcomeCodesPage() {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<WelcomeCodesSummary>({
    total: 0,
    available: 0,
    used: 0,
    expired: 0,
    redemptionRate: 0,
    codes: [],
  });

  const [hotlinePhone, setHotlinePhone] = useState('+91 98765 43210');
  const [updatingHotline, setUpdatingHotline] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'AVAILABLE' | 'USED' | 'EXPIRED'>('ALL');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [showGenerateModal, setShowGenerateModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // OTP-protected deletion modal state
  const [deleteTarget, setDeleteTarget] = useState<WelcomeCode | null>(null);
  const [deleteOtp, setDeleteOtp] = useState('');
  const [deleteOtpSentTo, setDeleteOtpSentTo] = useState<string | null>(null);
  const [sendingDeleteOtp, setSendingDeleteOtp] = useState(false);
  const [deletingCode, setDeletingCode] = useState(false);
  const [deleteModalError, setDeleteModalError] = useState<string | null>(null);
  const [deleteCooldown, setDeleteCooldown] = useState(0);

  // Generator form state (Super Admin generates CA Firm invite codes only)
  const [genTargetRole] = useState<'CA_FIRM'>('CA_FIRM');
  const [genFirmName, setGenFirmName] = useState('');
  const [genCount, setGenCount] = useState(1);
  const [genLength, setGenLength] = useState(6);
  const [genCharset, setGenCharset] = useState<'UPPERCASE_ONLY' | 'ALPHANUMERIC' | 'NUMBERS_ONLY' | 'SPECIAL_CHARS' | 'CUSTOM'>('UPPERCASE_ONLY');
  const [customCodeInput, setCustomCodeInput] = useState('');
  const [genNote, setGenNote] = useState('');
  const [genExpiryDays, setGenExpiryDays] = useState<number | null>(null);

  useEffect(() => {
    loadCodes();
  }, []);

  async function loadCodes() {
    setLoading(true);
    try {
      const res = await api<WelcomeCodesSummary>('/api/admin/welcome-codes');
      setData(res);
      if (res.supportPhone) {
        setHotlinePhone(res.supportPhone);
      }
    } catch (err: any) {
      setToastMessage({ type: 'error', text: err.message || 'Failed to fetch welcome codes' });
    } finally {
      setLoading(false);
    }
  }

  async function handleUpdateHotline(e: React.FormEvent) {
    e.preventDefault();
    if (!hotlinePhone.trim()) return;
    setUpdatingHotline(true);
    try {
      const res = await api<{ success: boolean; supportPhone: string }>('/api/admin/welcome-codes/support-phone', {
        method: 'PATCH',
        body: JSON.stringify({ supportPhone: hotlinePhone.trim() }),
      });
      setHotlinePhone(res.supportPhone);
      setToastMessage({ type: 'success', text: `Registration "GET" call hotline updated to ${res.supportPhone}` });
    } catch (err: any) {
      setToastMessage({ type: 'error', text: err.message || 'Failed to update hotline' });
    } finally {
      setUpdatingHotline(false);
    }
  }

  function handleCopy(text: string, codeId: string) {
    navigator.clipboard.writeText(text);
    setCopiedCode(codeId);
    setTimeout(() => {
      setCopiedCode(null);
    }, 2000);
  }

  function handleShareInvite(code: string, note?: string | null) {
    const isCa = code.startsWith('CA-') || (note && note.includes('[CA_FIRM]'));
    const inviteText = isCa
      ? `Welcome to GST Bro!\n\nYou have been invited as a Chartered Accountant / Tax Consultant to launch your practice workspace on GST Bro.\n\nYour exclusive CA Firm Registration Code is:\n\n👉  ${code}\n\nPlease visit the portal to complete your practice registration:\n${window.location.origin}/login\n${note ? `\n(Reference: ${note})` : ''}`
      : `Welcome to GST Bro!\n\nYou have been invited to register your account. Your unique registration Welcome Code is:\n\n👉  ${code}\n\nPlease visit the portal to complete your registration:\n${window.location.origin}/login\n${note ? `\n(Reference: ${note})` : ''}`;
    handleCopy(inviteText, `share-${code}`);
    setToastMessage({ type: 'success', text: `Invite message for code "${code}" copied to clipboard!` });
  }

  function handleCopyAllUnused() {
    const unused = data.codes.filter((c) => !c.used && (!c.expires_at || new Date(c.expires_at).getTime() > Date.now()));
    if (!unused.length) {
      setToastMessage({ type: 'error', text: 'No unused welcome codes available to copy' });
      return;
    }
    const text = unused.map((c) => `${c.code}${c.note ? ` (${c.note})` : ''}`).join('\n');
    navigator.clipboard.writeText(text);
    setToastMessage({ type: 'success', text: `Copied ${unused.length} available welcome code(s) to clipboard!` });
  }

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await api('/api/admin/welcome-codes/generate', {
        method: 'POST',
        body: JSON.stringify({
          count: genCharset === 'CUSTOM' ? 1 : genCount,
          length: genLength,
          charset: genCharset,
          customCode: genCharset === 'CUSTOM' ? customCodeInput : undefined,
          targetRole: genTargetRole,
          firmName: genTargetRole === 'CA_FIRM' ? genFirmName : undefined,
          note: genNote,
          expiresInDays: genExpiryDays,
        }),
      });

      setToastMessage({ type: 'success', text: 'Welcome code(s) generated successfully!' });
      setShowGenerateModal(false);
      setCustomCodeInput('');
      setGenNote('');
      setGenFirmName('');
      await loadCodes();
    } catch (err: any) {
      setToastMessage({ type: 'error', text: err.message || 'Failed to generate codes' });
    } finally {
      setSubmitting(false);
    }
  }

  useEffect(() => {
    if (deleteCooldown <= 0) return;
    const t = setTimeout(() => setDeleteCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [deleteCooldown]);

  async function requestDeleteOtp(codeId: string) {
    setSendingDeleteOtp(true);
    setDeleteModalError(null);
    try {
      const res = await api<{ success: boolean; email: string; cooldownSeconds?: number }>(
        `/api/admin/welcome-codes/${codeId}/request-delete-otp`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      setDeleteOtpSentTo(res.email);
      setDeleteCooldown(res.cooldownSeconds ?? 60);
    } catch (err: any) {
      setDeleteModalError(err.message || 'Failed to send deletion OTP');
    } finally {
      setSendingDeleteOtp(false);
    }
  }

  function openDeleteModal(item: WelcomeCode) {
    setDeleteTarget(item);
    setDeleteOtp('');
    setDeleteOtpSentTo(null);
    setDeleteModalError(null);
    void requestDeleteOtp(item.id);
  }

  async function handleConfirmDeleteWithOtp(e: React.FormEvent) {
    e.preventDefault();
    if (!deleteTarget) return;
    setDeletingCode(true);
    setDeleteModalError(null);
    try {
      const res = await api<{ success: boolean; message: string }>(
        `/api/admin/welcome-codes/${deleteTarget.id}`,
        {
          method: 'DELETE',
          body: JSON.stringify({ otp: deleteOtp.trim() }),
        }
      );
      setToastMessage({
        type: 'success',
        text: res.message || `Code "${deleteTarget.code}" deleted successfully`,
      });
      setDeleteTarget(null);
      setDeleteOtp('');
      await loadCodes();
    } catch (err: any) {
      setDeleteModalError(err.message || 'Invalid OTP or failed to delete code');
    } finally {
      setDeletingCode(false);
    }
  }

  // Filter & Search
  const filteredCodes = useMemo(() => {
    const now = Date.now();
    return data.codes.filter((c) => {
      const isExpired = c.expires_at && new Date(c.expires_at).getTime() < now && !c.used;

      if (statusFilter === 'AVAILABLE' && (c.used || isExpired)) return false;
      if (statusFilter === 'USED' && !c.used) return false;
      if (statusFilter === 'EXPIRED' && !isExpired) return false;

      if (search.trim()) {
        const q = search.toLowerCase().trim();
        const matchesCode = c.code.toLowerCase().includes(q);
        const matchesNote = (c.note || '').toLowerCase().includes(q);
        const matchesEmail = (c.used_by_email || '').toLowerCase().includes(q);
        const matchesName = (c.used_by_name || '').toLowerCase().includes(q);
        return matchesCode || matchesNote || matchesEmail || matchesName;
      }

      return true;
    });
  }, [data.codes, statusFilter, search]);

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Toast Notification */}
      {toastMessage && (
        <div
          className={`p-4 rounded-xl text-xs font-semibold flex items-center justify-between shadow-md transition ${
            toastMessage.type === 'success'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              : 'bg-red-50 border border-red-200 text-red-800'
          }`}
        >
          <span>{toastMessage.text}</span>
          <button
            onClick={() => setToastMessage(null)}
            className="text-sm font-bold opacity-60 hover:opacity-100 ml-4"
          >
            ×
          </button>
        </div>
      )}

      {/* Page Header */}
      <div className="bg-gradient-to-r from-slate-900 via-blue-950 to-slate-900 text-white p-4 sm:p-6 rounded-2xl shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-400/30">
              🏛️ CA Firm & Practice Onboarding
            </span>
            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
              CA- Prefixed Unique Codes
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight mt-2 flex items-center gap-2">
            <span>🎟️</span> CA Firm Registration Welcome Codes
          </h1>
          <p className="text-xs sm:text-sm text-slate-300 mt-1 max-w-2xl leading-relaxed">
            Super Admin issues exclusive invitation codes to onboard Chartered Accountants and Tax Consultants. Individual CA firms generate client welcome codes directly inside their own practice portal.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full md:w-auto">
          <button
            type="button"
            onClick={handleCopyAllUnused}
            className="w-full sm:w-auto px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-xl border border-slate-700 transition flex items-center justify-center gap-1.5 shadow-sm"
            title="Copy all unused welcome codes to clipboard"
          >
            <span>📋</span> Copy Available ({data.available})
          </button>

          <button
            type="button"
            onClick={() => setShowGenerateModal(true)}
            className="w-full sm:w-auto px-4 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-xl shadow-lg shadow-blue-500/20 transition flex items-center justify-center gap-1.5"
          >
            <span>⚡</span> Generate Welcome Codes
          </button>
        </div>
      </div>

      {/* Summary Stat Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs space-y-1">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-[11px] font-bold uppercase tracking-wider">Total Generated</span>
            <span className="text-lg">🎟️</span>
          </div>
          <p className="text-2xl font-black text-slate-900">{data.total}</p>
          <span className="text-[10px] text-slate-400">All codes issued</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs space-y-1 border-l-4 border-l-emerald-500">
          <div className="flex items-center justify-between text-emerald-600">
            <span className="text-[11px] font-bold uppercase tracking-wider">Remaining Unused</span>
            <span className="text-lg">🟢</span>
          </div>
          <p className="text-2xl font-black text-emerald-600">{data.available}</p>
          <span className="text-[10px] text-emerald-700/80 font-medium">Ready to share with clients</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs space-y-1 border-l-4 border-l-purple-500">
          <div className="flex items-center justify-between text-purple-600">
            <span className="text-[11px] font-bold uppercase tracking-wider">Registered / Used</span>
            <span className="text-lg">🟣</span>
          </div>
          <p className="text-2xl font-black text-purple-600">{data.used}</p>
          <span className="text-[10px] text-purple-700/80 font-medium">Clients onboarded</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs space-y-1">
          <div className="flex items-center justify-between text-rose-500">
            <span className="text-[11px] font-bold uppercase tracking-wider">Expired / Inactive</span>
            <span className="text-lg">🔴</span>
          </div>
          <p className="text-2xl font-black text-rose-600">{data.expired}</p>
          <span className="text-[10px] text-slate-400">Passed validity date</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs space-y-1 col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between text-blue-600">
            <span className="text-[11px] font-bold uppercase tracking-wider">Redemption Rate</span>
            <span className="text-lg">📈</span>
          </div>
          <p className="text-2xl font-black text-blue-600">{data.redemptionRate}%</p>
          <span className="text-[10px] text-slate-400">{data.used} of {data.total} codes redeemed</span>
        </div>
      </div>

      {/* Registration 'GET' Call Hotline Card */}
      <div className="bg-gradient-to-r from-emerald-50 via-teal-50/50 to-slate-50 border border-emerald-200/80 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-lg">📞</span>
            <h3 className="text-sm font-bold text-slate-900 tracking-tight">Registration "GET" Call Hotline</h3>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 uppercase tracking-wider">
              Live Dial Redirect
            </span>
          </div>
          <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
            When prospective clients or CA firms click <strong className="text-emerald-700 font-bold">GET</strong> on the Admin Welcome Code input during signup, their device immediately connects to this number.
          </p>
        </div>

        <form onSubmit={handleUpdateHotline} className="flex items-center gap-2 flex-wrap">
          <input
            type="text"
            required
            value={hotlinePhone}
            onChange={(e) => setHotlinePhone(e.target.value)}
            placeholder="+91 98765 43210"
            className="px-3 py-2 rounded-xl text-xs font-mono font-bold text-slate-900 border border-emerald-300 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500 w-44 shadow-2xs"
          />
          <button
            type="submit"
            disabled={updatingHotline || !hotlinePhone.trim()}
            className="px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-700 hover:bg-emerald-800 text-white disabled:opacity-50 transition cursor-pointer shadow-xs whitespace-nowrap"
          >
            {updatingHotline ? 'Saving...' : 'Update Number'}
          </button>
          <a
            href={`tel:${hotlinePhone.replace(/\s+/g, '')}`}
            className="px-3 py-2 rounded-xl text-xs font-semibold bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 transition flex items-center gap-1 whitespace-nowrap cursor-pointer shadow-2xs"
            title="Test Call"
          >
            <span>Dial</span>
          </a>
        </form>
      </div>

      {/* Controls & Search Bar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
        {/* Status Filter Chips */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { key: 'ALL', label: `All Codes (${data.total})` },
              { key: 'AVAILABLE', label: `Available (${data.available})` },
              { key: 'USED', label: `Used / Registered (${data.used})` },
              { key: 'EXPIRED', label: `Expired (${data.expired})` },
            ] as const
          ).map(({ key, label }) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`px-3 py-1.5 rounded-xl font-bold transition ${
                statusFilter === key
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Search Input */}
        <div className="w-full md:w-72">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by code, note, client, email..."
            className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs bg-slate-50 focus:bg-white focus:outline-blue-500 transition"
          />
        </div>
      </div>

      {/* Main Codes Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-slate-500 text-xs">
            <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
            Loading welcome codes database...
          </div>
        ) : filteredCodes.length === 0 ? (
          <div className="p-12 text-center text-slate-500 text-xs space-y-3">
            <div className="w-12 h-12 bg-slate-100 text-slate-400 rounded-full flex items-center justify-center mx-auto text-2xl">
              🎟️
            </div>
            <p className="font-semibold text-slate-700">No welcome codes found</p>
            <p className="text-slate-400 max-w-sm mx-auto">
              {search
                ? 'Try broadening your search query or reset the filter'
                : 'Click "Generate Welcome Codes" above to create unique client invitation codes.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500 uppercase font-bold text-[10px] tracking-wider">
                  <th className="py-3 px-4">Welcome Code</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Client Note / Reference</th>
                  <th className="py-3 px-4">Registered User</th>
                  <th className="py-3 px-4">Redeemed At</th>
                  <th className="py-3 px-4">Validity</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCodes.map((item) => {
                  const now = Date.now();
                  const isExpired = item.expires_at && new Date(item.expires_at).getTime() < now && !item.used;
                  const isCopied = copiedCode === item.id;

                  return (
                    <tr key={item.id} className="hover:bg-slate-50/70 transition">
                      {/* Code Cell */}
                      <td className="py-3 px-4 font-mono font-bold">
                        <div className="flex items-center gap-2">
                          <span className={`px-2.5 py-1 rounded-lg border tracking-wider text-xs ${
                            item.code.startsWith('CA-') || (item.note && item.note.includes('[CA_FIRM]'))
                              ? 'bg-indigo-50 border-indigo-200 text-indigo-900 font-extrabold'
                              : 'bg-slate-100 border-slate-200 text-slate-900'
                          }`}>
                            {item.code}
                          </span>
                          {(item.code.startsWith('CA-') || (item.note && item.note.includes('[CA_FIRM]'))) && (
                            <span className="text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200/80 px-1.5 py-0.5 rounded">
                              CA Firm
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => handleCopy(item.code, item.id)}
                            className="p-1 text-slate-400 hover:text-blue-600 transition"
                            title="Copy Code"
                          >
                            {isCopied ? '✓' : '📋'}
                          </button>
                        </div>
                      </td>

                      {/* Status Cell */}
                      <td className="py-3 px-4">
                        {item.used ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200 font-bold text-[10px]">
                            <span className="w-1.5 h-1.5 rounded-full bg-purple-600" />
                            Registered
                          </span>
                        ) : isExpired ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-bold text-[10px]">
                            <span className="w-1.5 h-1.5 rounded-full bg-rose-600" />
                            Expired
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[10px]">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                            Available
                          </span>
                        )}
                      </td>

                      {/* Note / Client */}
                      <td className="py-3 px-4 max-w-xs truncate text-slate-700 font-medium">
                        {item.note || <span className="text-slate-300 italic">— No note —</span>}
                      </td>

                      {/* Registered User */}
                      <td className="py-3 px-4">
                        {item.used ? (
                          <div>
                            <span className="font-bold text-slate-900 block truncate max-w-[180px]">
                              {item.used_by_name || 'Client Account'}
                            </span>
                            <span className="text-[10px] text-slate-400 font-mono block truncate max-w-[180px]">
                              {item.used_by_email}
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-400 text-[11px]">— Awaiting Signup —</span>
                        )}
                      </td>

                      {/* Redeemed At */}
                      <td className="py-3 px-4 text-slate-500 font-mono text-[11px]">
                        {item.used_at ? (
                          new Date(item.used_at).toLocaleString('en-IN', {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>

                      {/* Validity */}
                      <td className="py-3 px-4 text-[11px]">
                        {item.expires_at ? (
                          <div>
                            <span className={isExpired ? 'text-rose-600 font-semibold' : 'text-slate-600 font-medium'}>
                              {new Date(item.expires_at).toLocaleDateString('en-IN')}
                            </span>
                            <span className="block text-[10px] text-slate-400">
                              {isExpired ? 'Expired' : 'Expires on'}
                            </span>
                          </div>
                        ) : (
                          <span className="text-emerald-700 font-medium">No Expiry</span>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleShareInvite(item.code, item.note)}
                            className="px-2 py-1 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-lg text-[11px] font-semibold transition"
                            title="Copy full invite text"
                          >
                            ✉️ Share
                          </button>

                          <button
                            type="button"
                            onClick={() => openDeleteModal(item)}
                            className="px-2.5 py-1 bg-rose-50 text-rose-600 hover:bg-rose-100 rounded-lg text-[11px] font-semibold transition cursor-pointer"
                            title={item.used ? 'Delete Code & Associated Accounts (OTP Required)' : 'Delete Code (OTP Required)'}
                          >
                            🗑️ Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Generate Codes Modal */}
      {showGenerateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-lg w-full p-4 sm:p-6 max-h-[90vh] overflow-y-auto shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <span>⚡</span> Generate Client Welcome Codes
              </h2>
              <button
                type="button"
                onClick={() => setShowGenerateModal(false)}
                className="text-slate-400 hover:text-slate-700 text-lg font-bold"
              >
                ×
              </button>
            </div>

            <form onSubmit={handleGenerate} className="mt-4 space-y-4 text-xs">
              {/* Account Type Notice */}
              <div className="p-3.5 bg-indigo-50 border border-indigo-200 rounded-2xl text-indigo-950 flex items-start gap-3 shadow-2xs">
                <span className="text-2xl">🏛️</span>
                <div>
                  <div className="font-bold text-xs text-indigo-950">CA Firm / Practice Onboarding Code</div>
                  <div className="text-[11px] text-indigo-800/90 mt-0.5 leading-relaxed">
                    Super Admin generates invite codes exclusively for Chartered Accountants and Tax Consultants (automatically prefixed with <code className="bg-indigo-100/90 text-indigo-900 px-1 py-0.5 rounded font-mono font-bold">CA-</code>). Individual CA firms issue client welcome codes from their own portal.
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Target CA Firm / Practice Name (Optional)</label>
                  <input
                    type="text"
                    value={genFirmName}
                    onChange={(e) => setGenFirmName(e.target.value)}
                    placeholder="e.g. Sharma & Associates, Apex Tax Consultancy"
                    className="w-full border rounded-xl p-2.5 text-xs bg-slate-50 focus:bg-white border-slate-300"
                  />
                  <span className="text-[10px] text-slate-400 mt-1 block">
                    Pre-configures their practice workspace name upon registration.
                  </span>
                </div>

              {/* Format / Type */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Code Format Type</label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: 'UPPERCASE_ONLY', label: 'Clean Uppercase (e.g. 7X9K4B)' },
                    { id: 'NUMBERS_ONLY', label: 'Numbers Only (e.g. 849201)' },
                    { id: 'ALPHANUMERIC', label: 'Mixed Case (e.g. k7W9m2)' },
                    { id: 'CUSTOM', label: 'Custom Specific Word / Code' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setGenCharset(opt.id as any)}
                      className={`p-2 rounded-xl border text-left font-semibold transition ${
                        genCharset === opt.id
                          ? 'border-blue-600 bg-blue-50 text-blue-700 shadow-xs ring-1 ring-blue-500'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {genCharset === 'CUSTOM' ? (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Enter Custom Welcome Code (5 to 8 characters) *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={5}
                    maxLength={8}
                    value={customCodeInput}
                    onChange={(e) => setCustomCodeInput(e.target.value.toUpperCase().trim())}
                    placeholder="e.g. VIP2026, APEX01"
                    className="w-full border rounded-xl p-2.5 font-mono font-bold text-sm tracking-widest uppercase bg-slate-50 focus:bg-white"
                  />
                  <span className="text-[10px] text-slate-400 mt-1 block">
                    Must be 5 to 8 unique characters without spaces.
                  </span>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  {/* Quantity */}
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Quantity of Codes</label>
                    <select
                      value={genCount}
                      onChange={(e) => setGenCount(Number(e.target.value))}
                      className="w-full border rounded-xl p-2.5 font-semibold bg-white"
                    >
                      <option value={1}>1 Code</option>
                      <option value={3}>3 Codes</option>
                      <option value={5}>5 Codes</option>
                      <option value={10}>10 Codes (Batch)</option>
                      <option value={25}>25 Codes (Batch)</option>
                    </select>
                  </div>

                  {/* Length */}
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Code Length ({genLength} Digits)
                    </label>
                    <select
                      value={genLength}
                      onChange={(e) => setGenLength(Number(e.target.value))}
                      className="w-full border rounded-xl p-2.5 font-semibold bg-white"
                    >
                      <option value={5}>5 Characters</option>
                      <option value={6}>6 Characters (Recommended)</option>
                      <option value={7}>7 Characters</option>
                      <option value={8}>8 Characters</option>
                    </select>
                  </div>
                </div>
              )}

              {/* Note / Client */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Client Name / Reference Note (Optional)
                </label>
                <input
                  type="text"
                  value={genNote}
                  onChange={(e) => setGenNote(e.target.value)}
                  placeholder="e.g. For Apex Global Solutions / March Onboarding"
                  className="w-full border rounded-xl p-2.5 text-xs bg-slate-50 focus:bg-white"
                />
              </div>

              {/* Expiry */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Validity & Expiry</label>
                <select
                  value={genExpiryDays === null ? 'never' : String(genExpiryDays)}
                  onChange={(e) =>
                    setGenExpiryDays(e.target.value === 'never' ? null : Number(e.target.value))
                  }
                  className="w-full border rounded-xl p-2.5 font-semibold bg-white"
                >
                  <option value="never">No Expiry (Never Expires)</option>
                  <option value="7">Valid for 7 Days</option>
                  <option value="14">Valid for 14 Days</option>
                  <option value="30">Valid for 30 Days</option>
                  <option value="90">Valid for 90 Days</option>
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowGenerateModal(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-700 font-semibold rounded-xl hover:bg-slate-50 transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || (genCharset === 'CUSTOM' && customCodeInput.length < 5)}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-xl shadow-md transition disabled:opacity-50"
                >
                  {submitting ? 'Generating...' : '⚡ Generate Codes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Email OTP Verification Modal for Code Deletion */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-xs">
          <form
            onSubmit={handleConfirmDeleteWithOtp}
            className="w-full max-w-md bg-white rounded-2xl border border-rose-200 shadow-2xl p-6 space-y-4"
          >
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-rose-600">
                  Security Verification Required
                </span>
                <h3 className="text-base font-bold text-slate-900 mt-0.5">
                  Delete Welcome Code <code className="font-mono text-rose-700">{deleteTarget.code}</code>
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            {deleteTarget.used ? (
              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs space-y-1">
                <p className="font-bold">⚠️ This code has been redeemed!</p>
                <p>
                  Deleting this code will <strong>permanently delete the CA Firm and all user/client accounts</strong> created with it
                  {deleteTarget.used_by_email ? ` (${deleteTarget.used_by_email})` : ''}.
                </p>
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs">
                This unused welcome code will be permanently deleted and can no longer be redeemed.
              </div>
            )}

            {deleteModalError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                {deleteModalError}
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700">
                  {deleteOtpSentTo ? `OTP sent to ${deleteOtpSentTo}` : 'Sending OTP to your Super Admin email...'}
                </span>
                <button
                  type="button"
                  disabled={sendingDeleteOtp || deleteCooldown > 0}
                  onClick={() => requestDeleteOtp(deleteTarget.id)}
                  className="text-blue-600 hover:text-blue-800 disabled:text-slate-400 font-semibold cursor-pointer"
                >
                  {sendingDeleteOtp
                    ? 'Sending...'
                    : deleteCooldown > 0
                    ? `Resend (${deleteCooldown}s)`
                    : 'Resend OTP'}
                </button>
              </div>
              <input
                type="text"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                required
                placeholder="Enter 6-digit email OTP"
                value={deleteOtp}
                onChange={(e) => setDeleteOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className="w-full px-3.5 py-2.5 text-sm font-mono tracking-widest text-center rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-rose-500/20"
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 border border-slate-200 text-slate-700 font-semibold rounded-xl text-xs hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={deletingCode || deleteOtp.length !== 6}
                className="px-5 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-bold rounded-xl text-xs shadow cursor-pointer"
              >
                {deletingCode ? 'Deleting...' : 'Verify OTP & Permanently Delete'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
