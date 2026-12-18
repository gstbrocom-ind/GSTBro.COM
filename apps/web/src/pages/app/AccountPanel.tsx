import { useEffect, useState } from 'react';
import { apiFetch } from '../../lib/api';

type AccountDetails = {
  name?: string | null;
  business_name?: string | null;
  email?: string | null;
  phone?: string | null;
  gstin?: string | null;
  state?: string | null;
  address?: string | null;
};

type FirmDetails = {
  id: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  logo_url?: string | null;
  frn_number?: string | null;
} | null;

type AssignedStaffDetails = {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
} | null;

export function AccountPanel({
  client,
  firm,
  assignedTeam,
  onProfileUpdated,
}: {
  client?: AccountDetails;
  firm?: FirmDetails;
  assignedTeam?: AssignedStaffDetails;
  onProfileUpdated?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: client?.name || '',
    business_name: client?.business_name || '',
    phone: client?.phone || '',
    gstin: client?.gstin || '',
    state: client?.state || '',
    address: client?.address || '',
  });

  useEffect(() => {
    setForm({
      name: client?.name || '',
      business_name: client?.business_name || '',
      phone: client?.phone || '',
      gstin: client?.gstin || '',
      state: client?.state || '',
      address: client?.address || '',
    });
  }, [client]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await apiFetch<{ success: boolean }>('/api/client/profile', {
        method: 'PATCH',
        body: JSON.stringify(form),
      });
      if (res.success) {
        setSuccessMsg('Your business and contact details have been updated.');
        setEditing(false);
        onProfileUpdated?.();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to update details');
    } finally {
      setSaving(false);
    }
  };

  const details: [string, string][] = [
    ['Name', client?.name ?? '—'],
    ['Business name', client?.business_name ?? '—'],
    ['Email', client?.email ?? '—'],
    ['Phone', client?.phone ?? '—'],
    ['GSTIN', client?.gstin ?? '—'],
    ['State', client?.state ?? '—'],
    ['Address', client?.address ?? '—'],
  ];

  return (
    <section className="panel inner-page account-panel space-y-5">
      <div className="panel-heading flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="eyebrow">ACCOUNT</p>
          <h2>Client account</h2>
          <p>Your registered details, CA practice, and assigned compliance specialist.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditing((v) => !v);
            setErrorMsg(null);
            setSuccessMsg(null);
          }}
          className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow cursor-pointer transition"
        >
          {editing ? 'Cancel Edit' : '✏️ Edit Details'}
        </button>
      </div>

      {/* CA Firm & Assigned Staff Card */}
      {(firm || assignedTeam) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="p-4 rounded-xl border border-blue-200 bg-blue-50/60">
            <div className="text-[11px] font-bold uppercase tracking-wider text-blue-700">Managing CA Firm</div>
            <div className="text-sm font-extrabold text-slate-900 mt-1">{firm?.name || 'GSTBro Practice'}</div>
            {firm?.frn_number && <div className="text-xs text-slate-600 mt-0.5">ICAI FRN: {firm.frn_number}</div>}
            {(firm?.email || firm?.phone) && (
              <div className="text-xs text-slate-500 mt-0.5">
                {[firm.email, firm.phone].filter(Boolean).join(' · ')}
              </div>
            )}
          </div>
          <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/60">
            <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">Assigned Staff / Expert</div>
            <div className="text-sm font-extrabold text-slate-900 mt-1">
              {assignedTeam?.name || 'Pending Firm Allotment'}
            </div>
            {(assignedTeam?.email || assignedTeam?.phone) && (
              <div className="text-xs text-slate-600 mt-0.5">
                {[assignedTeam.email, assignedTeam.phone].filter(Boolean).join(' · ')}
              </div>
            )}
          </div>
        </div>
      )}

      {successMsg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
          ✓ {successMsg}
        </div>
      )}
      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
          ⚠️ {errorMsg}
        </div>
      )}

      {editing ? (
        <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Contact Name *</label>
            <input
              type="text"
              required
              minLength={2}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Business / Trade Name</label>
            <input
              type="text"
              value={form.business_name}
              onChange={(e) => setForm({ ...form, business_name: e.target.value })}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Mobile / Phone</label>
            <input
              type="tel"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">GSTIN (15 Characters)</label>
            <input
              type="text"
              maxLength={15}
              placeholder="29ABCDE1234F1Z5"
              value={form.gstin}
              onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">State</label>
            <input
              type="text"
              value={form.state}
              onChange={(e) => setForm({ ...form, state: e.target.value })}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Registered Address</label>
            <input
              type="text"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            />
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-bold shadow cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      ) : (
        <div className="account-details">
          {details.map(([label, value]) => (
            <div key={label}>
              <span>{label}</span>
              <strong>{value}</strong>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
