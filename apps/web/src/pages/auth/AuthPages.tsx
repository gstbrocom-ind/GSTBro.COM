import { useState, useEffect } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import { PublicLayout } from '../../components/PublicLayout';
import { loginMeta, signupMeta, forgotPasswordMeta } from '../../seo/pages/services.meta';
import { apiFetch, setToken } from '../../lib/api';
import { INDIAN_STATES } from '../../constants/indianStates';
import { useAuth } from '../../context/AuthContext';
import { TurnstileWidget } from '../../components/TurnstileWidget';
import { trackLoginSuccess, trackSignUp } from '../../lib/analytics';
import { ArrowRight, Check, X, Smartphone, Mail, Info, ArrowLeft } from '../../components/common/AuthIcons';

const inputClass =
  'w-full border border-gray-300 rounded-lg px-4 py-3 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 transition placeholder-gray-400';

// -------------------------------------------------------------
// 1. NORMAL LOGIN FORM (Zero OTP — Email OR Mobile + Password)
// -------------------------------------------------------------
function LoginForm() {
  const navigate = useNavigate();
  const { login } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [logoutNotice] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    try {
      const reason = sessionStorage.getItem('gstbro_logout_reason');
      if (reason) {
        sessionStorage.removeItem('gstbro_logout_reason');
        return reason;
      }
    } catch {}
    return '';
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!turnstileToken) {
      setError('Please complete the security verification challenge before signing in.');
      return;
    }

    setLoading(true);

    try {
      const result = await apiFetch<{
        token: string;
        user: any;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: identifier.trim(), password, turnstileToken }),
      });

      login(result.token, result.user);
      trackLoginSuccess(result.user?.role || 'CLIENT');

      const isFirmManager = result.user.firm_role === 'FIRM_MANAGER';
      if (result.user.role === 'FIRM_OWNER' || result.user.role === 'FIRM_PARTNER' || (result.user.role === 'FIRM_STAFF' && isFirmManager)) {
        navigate(result.user.mustResetPassword ? '/admin/force-reset' : '/firm');
      } else if (result.user.role === 'FIRM_STAFF' || result.user.role === 'TEAM') {
        navigate(result.user.mustResetPassword ? '/admin/force-reset' : '/team');
      } else if (result.user.role === 'ADMIN' || result.user.role === 'SUPER_ADMIN') {
        navigate(result.user.mustResetPassword ? '/admin/force-reset' : '/admin');
      } else {
        navigate('/client');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid login credentials. Please try again.');
      setTurnstileToken('');
      setTurnstileResetKey((k) => k + 1);
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="max-w-md mx-auto space-y-4">
      {logoutNotice && (
        <div className="p-3.5 bg-amber-50 border border-amber-200/90 rounded-2xl text-amber-900 text-xs flex items-start gap-2.5 shadow-sm">
          <span className="text-base leading-none">⚠️</span>
          <div>
            <p className="font-bold">Security Notice</p>
            <p className="mt-0.5 text-amber-800 leading-relaxed">{logoutNotice}</p>
          </div>
        </div>
      )}
      <div>
        <label className="block text-xs font-semibold text-gray-700 mb-1.5">
          Email Address or 10-Digit Mobile Number
        </label>
        <input
          type="text"
          placeholder="e.g. rahul@business.com or 9876543210"
          required
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
          className={inputClass}
        />
      </div>

      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label className="block text-xs font-semibold text-gray-700">Password</label>
          <Link to="/forgot-password" className="text-xs text-blue-600 hover:underline font-medium">
            Forgot password?
          </Link>
        </div>
        <input
          type="password"
          placeholder="Enter your password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={inputClass}
        />
      </div>

      {/* Cloudflare Turnstile CAPTCHA Verification */}
      <div className="py-1">
        <TurnstileWidget
          resetKey={turnstileResetKey}
          onVerify={(token) => {
            setTurnstileToken(token);
            setError('');
          }}
          onExpire={() => setTurnstileToken('')}
          onError={() => {
            setTurnstileToken('');
          }}
        />
      </div>

      <AnimatePresence>
        {error && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium"
          >
            {error}
          </motion.div>
        )}
      </AnimatePresence>

      <button
        type="submit"
        disabled={loading || !turnstileToken}
        className="w-full bg-blue-600 text-white py-3 rounded-xl font-bold text-sm hover:bg-blue-700 disabled:opacity-50 transition shadow-md shadow-blue-500/10 cursor-pointer min-h-[44px] flex items-center justify-center"
      >
        {loading ? (
          <span className="flex items-center gap-2">
            <svg className="w-4 h-4 animate-spin text-white" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
            </svg>
            <span>Signing in...</span>
          </span>
        ) : (
          <span className="flex items-center justify-center gap-2">
            <span>Sign In</span>
            <ArrowRight className="w-4 h-4" />
          </span>
        )}
      </button>
    </form>
  );
}

// -------------------------------------------------------------
// 2. PROGRESSIVE MULTI-SLIDE SIGNUP FORM
// (Role Switcher: Business Client vs CA Firm / Practice,
//  Entity Constitution Selection, Adaptive Email/SMS OTP Verification)
// -------------------------------------------------------------

export const CONSTITUTION_OPTIONS = [
  { value: 'PROPRIETORSHIP', label: 'Sole Proprietorship', desc: 'Single-owner individual enterprise' },
  { value: 'PARTNERSHIP', label: 'Partnership Firm', desc: 'Registered / unregistered partnership firm' },
  { value: 'LLP', label: 'Limited Liability Partnership (LLP)', desc: 'MCA registered LLP' },
  { value: 'PVT_LTD', label: 'Private Limited Company (Pvt Ltd)', desc: 'MCA incorporated private company' },
  { value: 'OPC', label: 'One Person Company (OPC)', desc: 'Single-member corporate company' },
  { value: 'PUBLIC_LTD', label: 'Public Limited Company (Ltd)', desc: 'Public listed or unlisted company' },
  { value: 'TRUST_SOCIETY', label: 'Trust / Society / Section 8 NGO', desc: 'Non-profit or religious/charitable trust' },
  { value: 'HUF', label: 'Hindu Undivided Family (HUF)', desc: 'Family joint venture taxpayer' },
  { value: 'OTHER', label: 'Other Legal Entity', desc: 'Statutory corporation / foreign company' },
];

export const PRACTICE_TYPE_OPTIONS = [
  { value: 'CA_FIRM', label: 'Chartered Accountants (CA Firm)', desc: 'ICAI registered audit & compliance practice' },
  { value: 'TAX_CONSULTANT', label: 'Tax Consultant / GST Practitioner', desc: 'Tax advisory, return filing & bookkeeping' },
  { value: 'CMA_FIRM', label: 'Cost & Management Accountants (CMA)', desc: 'ICMAI cost audit & financial management' },
  { value: 'CS_FIRM', label: 'Company Secretary (CS Practice)', desc: 'ICSI corporate secretarial & legal filings' },
  { value: 'ACCOUNTING_AGENCY', label: 'Corporate Accounting & Bookkeeping Agency', desc: 'Full-suite corporate accounting consultancy' },
];

function SignupForm() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialCode = (searchParams.get('code') || searchParams.get('welcomeCode') || '').toUpperCase().trim();

  const { login } = useAuth();
  const [slide, setSlide] = useState<1 | 2 | 3 | 4>(1);
  const [accountType, setAccountType] = useState<'CLIENT' | 'CA_FIRM'>('CLIENT');
  const [constitutionType, setConstitutionType] = useState('PROPRIETORSHIP');
  const [practiceType, setPracticeType] = useState('CA_FIRM');
  const [membershipNumber, setMembershipNumber] = useState('');
  const [phoneOtpEnabled, setPhoneOtpEnabled] = useState(false);
  const [otpChannel, setOtpChannel] = useState<'mobile' | 'email'>('email');

  const [form, setForm] = useState({
    name: '',
    businessName: '',
    phone: '',
    email: '',
    gstin: '',
    state: '',
    address: '',
    password: '',
    confirmPassword: '',
    welcomeCode: initialCode,
  });

  const [codeValidating, setCodeValidating] = useState(false);
  const [codeValidationState, setCodeValidationState] = useState<'idle' | 'valid' | 'invalid'>('idle');
  const [codeValidationMsg, setCodeValidationMsg] = useState('');

  const [sessionId, setSessionId] = useState('');
  const [otp, setOtp] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [updatesConsent, setUpdatesConsent] = useState(false);
  const [supportPhone, setSupportPhone] = useState('+91 98765 43210');

  // Check whether Phone SMS OTP is enabled and fetch Welcome Code Support Hotline
  useEffect(() => {
    apiFetch<{ phoneOtpEnabled: boolean; supportPhone?: string }>('/api/auth/registration-config')
      .then((res) => {
        setPhoneOtpEnabled(res.phoneOtpEnabled);
        if (res.supportPhone) {
          setSupportPhone(res.supportPhone);
        }
        if (res.phoneOtpEnabled) {
          setOtpChannel('mobile');
        } else {
          setOtpChannel('email');
        }
      })
      .catch(() => {
        setPhoneOtpEnabled(false);
        setOtpChannel('email');
      });
  }, []);

  // 60-second cooldown timer
  useEffect(() => {
    if (cooldown <= 0) return;
    const interval = setInterval(() => {
      setCooldown((c) => (c > 0 ? c - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [cooldown]);

  const update = (field: keyof typeof form, value: string) => {
    setForm((f) => ({ ...f, [field]: value }));
    setError('');
  };

  const checkWelcomeCode = async (customCode?: string) => {
    const raw = (customCode !== undefined ? customCode : form.welcomeCode).trim();
    if (!raw) {
      setCodeValidationState('idle');
      setCodeValidationMsg('');
      return false;
    }
    if (raw.length < 5) {
      setCodeValidationState('invalid');
      setCodeValidationMsg('Welcome Code must be between 5 and 16 characters.');
      return false;
    }

    setCodeValidating(true);
    try {
      const res = await apiFetch<{ valid: boolean; isCaFirm?: boolean; firmName?: string; message?: string }>('/api/auth/welcome-codes/verify', {
        method: 'POST',
        body: JSON.stringify({ code: raw.toUpperCase() }),
      });
      if (res.valid) {
        setCodeValidationState('valid');
        if (res.isCaFirm) {
          setCodeValidationMsg('✓ CA Firm Registration Code confirmed! You are authorized to register your practice.');
          setAccountType('CA_FIRM');
        } else if (res.firmName) {
          setCodeValidationMsg(`✓ Welcome Code confirmed! You are registering under ${res.firmName}.`);
        } else {
          setCodeValidationMsg('✓ Welcome Code confirmed! You are authorized to register.');
        }
        return true;
      } else {
        setCodeValidationState('invalid');
        setCodeValidationMsg('Invalid, expired, or already used Welcome Code.');
        return false;
      }
    } catch (err: any) {
      setCodeValidationState('invalid');
      setCodeValidationMsg(err.message || 'Invalid, expired, or already used Welcome Code.');
      return false;
    } finally {
      setCodeValidating(false);
    }
  };

  // Auto-validate if invite code in query parameter
  useEffect(() => {
    if (initialCode && initialCode.length >= 5) {
      checkWelcomeCode(initialCode);
    }
  }, [initialCode]);

  const handleNextSlide1 = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!form.name.trim()) {
      setError(accountType === 'CA_FIRM' ? 'Please enter the Principal Practitioner Name' : 'Please enter Authorized Signatory Name');
      return;
    }
    if (!form.businessName.trim()) {
      setError(accountType === 'CA_FIRM' ? 'Please enter your CA Firm or Practice Name' : 'Please enter your Business or Trade Name');
      return;
    }
    setSlide(2);
  };

  const handleNextSlide2 = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!form.state) {
      setError('Please select your registered State');
      return;
    }
    if (!form.address.trim()) {
      setError('Please enter your principal business or office address');
      return;
    }
    setSlide(3);
  };

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');

    if (!form.phone.replace(/\D/g, '').length || form.phone.replace(/\D/g, '').length !== 10) {
      setError('Please enter a valid 10-digit Indian mobile number');
      return;
    }

    if (!form.email.trim() || !form.email.includes('@')) {
      setError('Please enter a valid official email address');
      return;
    }

    if (form.password.length < 8) {
      setError('Password must be at least 8 characters long');
      return;
    }

    if (form.password !== form.confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    if (!form.welcomeCode.trim()) {
      setError('Registration is by invite only. Please enter your Admin Welcome Code.');
      return;
    }

    setLoading(true);
    try {
      if (otpChannel === 'mobile' && phoneOtpEnabled) {
        const res = await apiFetch<{
          success: boolean;
          sessionId: string;
          message: string;
          cooldownSeconds: number;
        }>('/api/auth/signup/request-mobile-otp', {
          method: 'POST',
          body: JSON.stringify({
            name: form.name.trim(),
            businessName: form.businessName.trim(),
            phone: form.phone,
            email: form.email.trim().toLowerCase(),
            gstin: form.gstin.trim() || undefined,
            state: form.state,
            address: form.address.trim(),
            password: form.password,
            welcomeCode: form.welcomeCode.trim().toUpperCase(),
            accountType,
            constitutionType: accountType === 'CLIENT' ? constitutionType : undefined,
            practiceType: accountType === 'CA_FIRM' ? practiceType : undefined,
            membershipNumber: accountType === 'CA_FIRM' ? membershipNumber.trim() : undefined,
            marketingConsent: updatesConsent,
          }),
        });

        setSessionId(res.sessionId);
        setCooldown(res.cooldownSeconds || 60);
        setMessage(res.message);
      } else {
        const res = await apiFetch<{
          success?: boolean;
          message: string;
          cooldownSeconds?: number;
        }>('/api/auth/signup', {
          method: 'POST',
          body: JSON.stringify({
            name: form.name.trim(),
            businessName: form.businessName.trim(),
            phone: form.phone,
            email: form.email.trim().toLowerCase(),
            gstin: form.gstin.trim() || undefined,
            state: form.state,
            address: form.address.trim(),
            password: form.password,
            welcomeCode: form.welcomeCode.trim().toUpperCase(),
            accountType,
            constitutionType: accountType === 'CLIENT' ? constitutionType : undefined,
            practiceType: accountType === 'CA_FIRM' ? practiceType : undefined,
            membershipNumber: accountType === 'CA_FIRM' ? membershipNumber.trim() : undefined,
            marketingConsent: updatesConsent,
          }),
        });

        setCooldown(res.cooldownSeconds || 60);
        setMessage(res.message);
      }
      setSlide(4);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : otpChannel === 'mobile'
          ? 'Failed to send mobile verification code'
          : 'Failed to send email verification code'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      let authenticatedUser: any = null;
      if (otpChannel === 'mobile' && phoneOtpEnabled) {
        const result = await apiFetch<{ token: string; user?: any; message: string }>('/api/auth/signup/verify-mobile-otp', {
          method: 'POST',
          body: JSON.stringify({
            sessionId,
            otp: otp.trim(),
            signupData: {
              name: form.name.trim(),
              businessName: form.businessName.trim(),
              phone: form.phone,
              email: form.email.trim().toLowerCase(),
              gstin: form.gstin.trim() || undefined,
              state: form.state,
              address: form.address.trim(),
              password: form.password,
              welcomeCode: form.welcomeCode.trim().toUpperCase(),
              accountType,
              constitutionType: accountType === 'CLIENT' ? constitutionType : undefined,
              practiceType: accountType === 'CA_FIRM' ? practiceType : undefined,
              membershipNumber: accountType === 'CA_FIRM' ? membershipNumber.trim() : undefined,
              marketingConsent: updatesConsent,
            },
          }),
        });
        if (result.user) {
          authenticatedUser = result.user;
          login(result.token, result.user);
          trackLoginSuccess(result.user?.role || (accountType === 'CA_FIRM' ? 'FIRM_OWNER' : 'CLIENT'));
        } else {
          setToken(result.token);
        }
      } else {
        const result = await apiFetch<{ token: string; user: any }>('/api/auth/signup/verify', {
          method: 'POST',
          body: JSON.stringify({
            email: form.email.trim().toLowerCase(),
            code: otp.trim(),
            welcomeCode: form.welcomeCode.trim().toUpperCase(),
          }),
        });
        authenticatedUser = result.user;
        login(result.token, result.user);
        trackLoginSuccess(result.user?.role || (accountType === 'CA_FIRM' ? 'FIRM_OWNER' : 'CLIENT'));
      }

      trackSignUp(form.state);
      const userRole = authenticatedUser?.role;
      const isFirmManager = authenticatedUser?.firm_role === 'FIRM_MANAGER';
      if (userRole === 'FIRM_OWNER' || userRole === 'FIRM_PARTNER' || (userRole === 'FIRM_STAFF' && isFirmManager) || accountType === 'CA_FIRM') {
        navigate('/firm');
      } else if (userRole === 'ADMIN' || userRole === 'SUPER_ADMIN') {
        navigate('/admin');
      } else if (userRole === 'FIRM_STAFF' || userRole === 'TEAM') {
        navigate('/team');
      } else {
        navigate('/dashboard');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid or expired verification code');
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (cooldown > 0) return;
    setLoading(true);
    setError('');
    setMessage('');

    try {
      if (otpChannel === 'mobile' && phoneOtpEnabled) {
        const res = await apiFetch<{ success: boolean; sessionId: string; cooldownSeconds: number }>(
          '/api/auth/resend-mobile-otp',
          {
            method: 'POST',
            body: JSON.stringify({
              mobile: form.phone,
              purpose: 'SIGNUP_MOBILE_VERIFICATION',
            }),
          }
        );
        setSessionId(res.sessionId);
        setCooldown(res.cooldownSeconds || 60);
        setMessage('New mobile OTP dispatched via SMS.');
      } else {
        const res = await apiFetch<{ message: string; cooldownSeconds?: number }>(
          '/api/auth/resend-signup-otp',
          {
            method: 'POST',
            body: JSON.stringify({
              email: form.email.trim().toLowerCase(),
            }),
          }
        );
        setCooldown(res.cooldownSeconds || 60);
        setMessage('New verification code sent to your email.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resend verification code');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-xl mx-auto space-y-5">
      {/* STEP PROGRESS INDICATOR */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs font-bold text-slate-600">
          <span className="flex items-center gap-1.5">
            <span className="flex h-5 w-5 rounded-full bg-blue-600 text-white text-[11px] items-center justify-center font-bold">
              {slide}
            </span>
            <span>
              {slide === 1 && 'Step 1: Account Role & Identity'}
              {slide === 2 && (accountType === 'CA_FIRM' ? 'Step 2: Practice Specialization & Location' : 'Step 2: Business Constitution & Location')}
              {slide === 3 && 'Step 3: Security & Invite Access'}
              {slide === 4 && 'Step 4: Final Verification'}
            </span>
          </span>
          <span className="text-[11px] text-slate-400 font-medium">
            {slide === 1 && '33% Completed'}
            {slide === 2 && '66% Completed'}
            {slide === 3 && '90% Completed'}
            {slide === 4 && '100% Ready'}
          </span>
        </div>

        <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
          <div
            className="h-full bg-blue-600 transition-all duration-300 rounded-full"
            style={{ width: `${slide === 1 ? 25 : slide === 2 ? 55 : slide === 3 ? 85 : 100}%` }}
          />
        </div>
      </div>

      {/* ERROR NOTICE BANNER */}
      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2 shadow-xs">
          <span>✕</span>
          <span>{error}</span>
        </div>
      )}

      {/* PROGRESSIVE ANIMATED SLIDES */}
      <AnimatePresence mode="wait">
        {/* ======================================================== */}
        {/* SLIDE 1: ACCOUNT TYPE & IDENTITY */}
        {/* ======================================================== */}
        {slide === 1 && (
          <motion.form
            key="slide-1"
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -20 }}
            transition={{ duration: 0.2 }}
            onSubmit={handleNextSlide1}
            className="space-y-5"
          >
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                Select Your Account Type *
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setAccountType('CLIENT');
                    setError('');
                  }}
                  className={`p-4 rounded-2xl border text-left transition cursor-pointer flex flex-col justify-between ${
                    accountType === 'CLIENT'
                      ? 'bg-blue-50/90 border-blue-500 ring-2 ring-blue-500/20 shadow-xs'
                      : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between w-full mb-2">
                    <span className="text-2xl">🏢</span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      accountType === 'CLIENT' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'
                    }`}>
                      Taxpayer
                    </span>
                  </div>
                  <div>
                    <h3 className="font-bold text-sm text-slate-900 leading-snug">Business Enterprise / Client</h3>
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                      Company, proprietorship, trader or LLP managing compliance, invoices, returns & MIS.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setAccountType('CA_FIRM');
                    setError('');
                  }}
                  className={`p-4 rounded-2xl border text-left transition cursor-pointer flex flex-col justify-between ${
                    accountType === 'CA_FIRM'
                      ? 'bg-purple-50/90 border-purple-500 ring-2 ring-purple-500/20 shadow-xs'
                      : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between w-full mb-2">
                    <span className="text-2xl">⚖️</span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      accountType === 'CA_FIRM' ? 'bg-purple-600 text-white' : 'bg-slate-100 text-slate-600'
                    }`}>
                      Practitioner
                    </span>
                  </div>
                  <div>
                    <h3 className="font-bold text-sm text-slate-900 leading-snug">CA Firm / Tax Consultant</h3>
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                      Chartered Accountants & consultants managing team allocations, client rosters & filings.
                    </p>
                  </div>
                </button>
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-white border border-slate-200/90 shadow-xs space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {accountType === 'CA_FIRM' ? 'Principal CA / Managing Partner Full Name *' : 'Authorized Signatory Full Name *'}
                </label>
                <input
                  type="text"
                  placeholder={accountType === 'CA_FIRM' ? 'e.g. CA Ramesh Sharma' : 'e.g. Rahul Varma'}
                  required
                  value={form.name}
                  onChange={(e) => update('name', e.target.value)}
                  className={inputClass}
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {accountType === 'CA_FIRM' ? 'CA Firm / Consultancy Trade Name *' : 'Legal Business Entity / Enterprise Name *'}
                </label>
                <input
                  type="text"
                  placeholder={accountType === 'CA_FIRM' ? 'e.g. Sharma & Associates Chartered Accountants' : 'e.g. Nexa Logistics Private Limited'}
                  required
                  value={form.businessName}
                  onChange={(e) => update('businessName', e.target.value)}
                  className={inputClass}
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full bg-blue-600 text-white py-3.5 rounded-xl font-bold text-sm hover:bg-blue-700 transition shadow-sm cursor-pointer flex items-center justify-center gap-2"
            >
              <span>Continue to Entity & Practice Details</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </motion.form>
        )}

        {/* ======================================================== */}
        {/* SLIDE 2: CONSTITUTION & LOCATION */}
        {/* ======================================================== */}
        {slide === 2 && (
          <motion.form
            key="slide-2"
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -20 }}
            transition={{ duration: 0.2 }}
            onSubmit={handleNextSlide2}
            className="space-y-5"
          >
            <div className="p-5 rounded-2xl bg-white border border-slate-200/90 shadow-xs space-y-4">
              {accountType === 'CLIENT' ? (
                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1.5">
                    Constitution of Business / Legal Structure *
                  </label>
                  <select
                    value={constitutionType}
                    onChange={(e) => setConstitutionType(e.target.value)}
                    className={`${inputClass} font-semibold`}
                  >
                    {CONSTITUTION_OPTIONS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label} ({c.desc})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-800 mb-1.5">
                      Practice Classification *
                    </label>
                    <select
                      value={practiceType}
                      onChange={(e) => setPracticeType(e.target.value)}
                      className={`${inputClass} font-semibold`}
                    >
                      {PRACTICE_TYPE_OPTIONS.map((p) => (
                        <option key={p.value} value={p.value}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-800 mb-1.5">
                      ICAI FRN / Membership No. (Optional)
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. FRN 012345N or M.No 504938"
                      value={membershipNumber}
                      onChange={(e) => setMembershipNumber(e.target.value)}
                      className={inputClass}
                    />
                  </div>
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">State / Jurisdiction *</label>
                  <select
                    required
                    value={form.state}
                    onChange={(e) => update('state', e.target.value)}
                    className={inputClass}
                  >
                    <option value="">Select State</option>
                    {INDIAN_STATES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">GSTIN (Optional)</label>
                  <input
                    placeholder="e.g. 29ABCDE1234F1Z5"
                    maxLength={15}
                    value={form.gstin}
                    onChange={(e) => update('gstin', e.target.value.toUpperCase())}
                    className={inputClass}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {accountType === 'CA_FIRM' ? 'Practice Office Address *' : 'Principal Place of Business Address *'}
                </label>
                <textarea
                  placeholder="Premises address, street, city and pin code..."
                  required
                  rows={2}
                  value={form.address}
                  onChange={(e) => update('address', e.target.value)}
                  className={inputClass}
                />
              </div>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setSlide(1);
                }}
                className="w-1/3 py-3 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50 font-semibold text-sm transition cursor-pointer"
              >
                ← Back
              </button>
              <button
                type="submit"
                className="w-2/3 bg-blue-600 text-white py-3 rounded-xl font-bold text-sm hover:bg-blue-700 transition shadow-sm cursor-pointer flex items-center justify-center gap-2"
              >
                <span>Continue to Security & Invite</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </motion.form>
        )}

        {/* ======================================================== */}
        {/* SLIDE 3: SECURITY & INVITE GATE */}
        {/* ======================================================== */}
        {slide === 3 && (
          <motion.form
            key="slide-3"
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -20 }}
            transition={{ duration: 0.2 }}
            onSubmit={handleRequestOtp}
            className="space-y-5"
          >
            {/* Verification Channel Switcher (Only shown if Super Admin has enabled SMS OTP) */}
            {phoneOtpEnabled ? (
              <div className="space-y-1.5 pb-1">
                <label className="block text-xs font-bold text-slate-700">Choose Verification Channel *</label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setOtpChannel('mobile')}
                    className={`p-3 rounded-xl border text-left flex items-start gap-2.5 transition cursor-pointer ${
                      otpChannel === 'mobile'
                        ? 'bg-blue-50/90 border-blue-500 ring-2 ring-blue-500/20'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 font-bold text-sm ${
                      otpChannel === 'mobile' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'
                    }`}>
                      <Smartphone className="w-4 h-4" />
                    </div>
                    <div>
                      <span className="block text-xs font-bold text-slate-800">OTP to Mobile</span>
                      <span className="block text-[10px] text-slate-500">Fast SMS code</span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setOtpChannel('email')}
                    className={`p-3 rounded-xl border text-left flex items-start gap-2.5 transition cursor-pointer ${
                      otpChannel === 'email'
                        ? 'bg-blue-50/90 border-blue-500 ring-2 ring-blue-500/20'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 font-bold text-sm ${
                      otpChannel === 'email' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'
                    }`}>
                      <Mail className="w-4 h-4" />
                    </div>
                    <div>
                      <span className="block text-xs font-bold text-slate-800">Send OTP to Mail</span>
                      <span className="block text-[10px] text-slate-500">Code to official email</span>
                    </div>
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200 text-blue-900 text-xs flex items-center gap-2.5 shadow-xs">
                <span className="text-lg">✉️</span>
                <div>
                  <p className="font-bold">Instant Email Verification</p>
                  <p className="text-[11px] text-blue-700">A 6-digit confirmation code will be dispatched to your registered email address.</p>
                </div>
              </div>
            )}

            {/* Admin Welcome Code Gate */}
            <div className="p-4 rounded-xl border border-indigo-200 bg-gradient-to-br from-indigo-50/80 via-blue-50/40 to-slate-50 space-y-2.5 shadow-xs">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-800 flex items-center gap-2">
                  <span className="flex h-2 w-2 relative">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-indigo-600"></span>
                  </span>
                  Admin Welcome Code *
                </label>
                <span className="text-[10px] font-semibold text-indigo-700 bg-indigo-100/90 px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                  Invite-Only Registration
                </span>
              </div>

              <div className="relative">
                <input
                  type="text"
                  placeholder="e.g. GST-8849"
                  required
                  maxLength={16}
                  value={form.welcomeCode}
                  onChange={(e) => {
                    const val = e.target.value.toUpperCase().replace(/\s+/g, '');
                    update('welcomeCode', val);
                    if (codeValidationState !== 'idle') {
                      setCodeValidationState('idle');
                      setCodeValidationMsg('');
                    }
                  }}
                  onBlur={() => {
                    if (form.welcomeCode.trim().length >= 5) {
                      checkWelcomeCode();
                    }
                  }}
                  className={`${inputClass} font-mono uppercase font-bold tracking-widest text-slate-900 border-indigo-200 bg-white pr-40`}
                />
                <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                  <a
                    href={supportPhone ? `tel:${supportPhone.replace(/\s+/g, '')}` : undefined}
                    onClick={(e) => {
                      if (!supportPhone) {
                        e.preventDefault();
                        setError('Support hotline is currently being configured.');
                        return;
                      }
                      setMessage(`Connecting call to onboarding desk at ${supportPhone}...`);
                    }}
                    title={`Call ${supportPhone} to get an Admin Welcome Code`}
                    className="px-2.5 py-1.5 rounded-md text-xs font-bold bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white transition flex items-center gap-1 shadow-xs cursor-pointer no-underline"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="w-3.5 h-3.5"
                    >
                      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                    </svg>
                    <span>GET</span>
                  </a>
                  <button
                    type="button"
                    disabled={codeValidating || form.welcomeCode.trim().length < 5}
                    onClick={() => checkWelcomeCode()}
                    className="px-3 py-1.5 rounded-md text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-40 transition cursor-pointer"
                  >
                    {codeValidating ? 'Checking...' : 'Verify'}
                  </button>
                </div>
              </div>

              {/* Call Redirect Micro-Help */}
              <div className="flex items-center justify-between text-[11px] text-slate-600 px-1 pt-0.5">
                <span>
                  Don't have an invite code? Click <strong className="text-emerald-700 font-bold">GET</strong> to call our onboarding desk directly.
                </span>
                {supportPhone && (
                  <a
                    href={`tel:${supportPhone.replace(/\s+/g, '')}`}
                    className="font-mono font-semibold text-emerald-700 hover:text-emerald-800 hover:underline flex items-center gap-1"
                  >
                    <span>📞</span>
                    <span>{supportPhone}</span>
                  </a>
                )}
              </div>

              {codeValidationState === 'valid' && (
                <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-lg">
                  <span>✓</span> {codeValidationMsg}
                </div>
              )}

              {codeValidationState === 'invalid' && (
                <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-3 py-1.5 rounded-lg">
                  <span>✕</span> {codeValidationMsg}
                </div>
              )}
            </div>

            <div className="p-5 rounded-2xl bg-white border border-slate-200/90 shadow-xs space-y-4">
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Mobile Number (+91) *</label>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-gray-400">
                      +91
                    </span>
                    <input
                      type="tel"
                      placeholder="9876543210"
                      required
                      maxLength={10}
                      value={form.phone}
                      onChange={(e) => update('phone', e.target.value.replace(/\D/g, ''))}
                      className={`${inputClass} pl-12 font-medium`}
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Official Email Address *</label>
                  <input
                    type="email"
                    placeholder="official@entity.com"
                    required
                    value={form.email}
                    onChange={(e) => update('email', e.target.value)}
                    className={inputClass}
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Create Password *</label>
                  <input
                    type="password"
                    placeholder="Min 8 characters"
                    required
                    minLength={8}
                    value={form.password}
                    onChange={(e) => update('password', e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Confirm Password *</label>
                  <input
                    type="password"
                    placeholder="Re-enter password"
                    required
                    value={form.confirmPassword}
                    onChange={(e) => update('confirmPassword', e.target.value)}
                    className={inputClass}
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setSlide(2);
                }}
                className="w-1/3 py-3.5 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50 font-semibold text-sm transition cursor-pointer"
              >
                ← Back
              </button>
              <button
                type="submit"
                disabled={loading}
                className="w-2/3 bg-blue-600 text-white py-3.5 rounded-xl font-bold text-sm hover:bg-blue-700 disabled:opacity-50 transition shadow-sm cursor-pointer flex items-center justify-center gap-2"
              >
                {loading ? (
                  <span>Sending Verification Code...</span>
                ) : (
                  <>
                    <span>{otpChannel === 'mobile' && phoneOtpEnabled ? 'Send Mobile SMS Code' : 'Send Email Verification Code'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          </motion.form>
        )}

        {/* ======================================================== */}
        {/* SLIDE 4: 6-DIGIT OTP VERIFICATION */}
        {/* ======================================================== */}
        {slide === 4 && (
          <motion.form
            key="slide-4"
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.2 }}
            onSubmit={handleVerifyOtp}
            className="p-6 bg-white border border-slate-200 rounded-2xl shadow-xs space-y-5 text-center"
          >
            <div className="w-12 h-12 rounded-full bg-blue-100 text-blue-600 mx-auto flex items-center justify-center text-xl font-bold">
              🔐
            </div>

            <div>
              <h2 className="text-lg font-bold text-slate-900">Enter 6-Digit Verification Code</h2>
              <p className="text-xs text-slate-500 mt-1">
                {otpChannel === 'mobile' && phoneOtpEnabled ? (
                  <>
                    We sent an SMS verification code to <strong>+91 {form.phone}</strong>.
                  </>
                ) : (
                  <>
                    We sent a verification code to <strong>{form.email}</strong>.
                  </>
                )}
              </p>
            </div>

            {message && (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
                {message}
              </div>
            )}

            <input
              type="text"
              placeholder="000000"
              required
              maxLength={6}
              autoFocus
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
              className={`${inputClass} text-center text-2xl tracking-[0.5em] font-mono`}
            />

            <button
              type="submit"
              disabled={loading || otp.length < 6}
              className="w-full bg-blue-600 text-white py-3.5 rounded-xl font-bold text-sm hover:bg-blue-700 disabled:opacity-50 transition shadow-sm cursor-pointer"
            >
              {loading
                ? 'Activating Account...'
                : accountType === 'CA_FIRM'
                ? 'Verify & Launch CA Firm Dashboard ➔'
                : 'Verify & Launch Taxpayer Portal ➔'}
            </button>

            <div className="flex items-center justify-between text-xs pt-2">
              <button
                type="button"
                onClick={handleResendOtp}
                disabled={loading || cooldown > 0}
                className="text-blue-600 hover:underline font-semibold disabled:text-gray-400 disabled:no-underline cursor-pointer"
              >
                {cooldown > 0
                  ? `Resend in ${cooldown}s`
                  : `Resend Verification Code`}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSlide(3);
                  setError('');
                  setMessage('');
                  setOtp('');
                }}
                className="text-gray-500 hover:text-gray-800 cursor-pointer font-medium"
              >
                ← Change Details / Code
              </button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>
    </div>
  );
}

// -------------------------------------------------------------
// 3. FORGOT PASSWORD PAGE (Mobile OTP & Email Options)
// -------------------------------------------------------------
export function ForgotPasswordPage() {
  const navigate = useNavigate();
  const [method, setMethod] = useState<'mobile' | 'email'>('mobile');

  // Mobile flow state
  const [mobile, setMobile] = useState('');
  const [mobileSessionId, setMobileSessionId] = useState('');
  const [mobileOtp, setMobileOtp] = useState('');
  const [mobileStep, setMobileStep] = useState<'phone' | 'otp' | 'newPassword'>('phone');
  const [resetToken, setResetToken] = useState('');

  // Email flow state
  const [email, setEmail] = useState('');
  const [emailCode, setEmailCode] = useState('');
  const [emailStep, setEmailStep] = useState<'email' | 'reset'>('email');

  // Shared state
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [cooldown, setCooldown] = useState(0);

  // Cooldown countdown
  useEffect(() => {
    if (cooldown <= 0) return;
    const interval = setInterval(() => {
      setCooldown((c) => (c > 0 ? c - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [cooldown]);

  // Mobile: Step 1 — Request OTP
  const handleSendMobileOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setMessage('');

    try {
      const res = await apiFetch<{
        success: boolean;
        sessionId: string;
        message: string;
        cooldownSeconds: number;
      }>('/api/auth/forgot-password/mobile-otp', {
        method: 'POST',
        body: JSON.stringify({ mobile }),
      });

      setMobileSessionId(res.sessionId || '');
      setCooldown(res.cooldownSeconds || 60);
      setMessage(res.message);
      setMobileStep('otp');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send mobile recovery OTP');
    } finally {
      setLoading(false);
    }
  };

  // Mobile: Step 2 — Verify OTP and get single-use Reset Token
  const handleVerifyMobileOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      const res = await apiFetch<{
        valid: boolean;
        resetToken: string;
        message: string;
      }>('/api/auth/forgot-password/verify-mobile-otp', {
        method: 'POST',
        body: JSON.stringify({
          mobile,
          sessionId: mobileSessionId,
          otp: mobileOtp,
        }),
      });

      setResetToken(res.resetToken);
      setMessage(res.message);
      setMobileStep('newPassword');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid or expired OTP');
    } finally {
      setLoading(false);
    }
  };

  // Mobile: Step 3 — Set New Password with Reset Token
  const handleResetWithToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmNewPassword) {
      setError('Passwords do not match');
      return;
    }
    setLoading(true);
    setError('');

    try {
      await apiFetch('/api/auth/forgot-password/reset-with-token', {
        method: 'POST',
        body: JSON.stringify({
          resetToken,
          password: newPassword,
        }),
      });

      navigate('/login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset password');
    } finally {
      setLoading(false);
    }
  };

  // Email: Step 1 — Request Email Code
  const handleSendEmailCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setMessage('');

    try {
      const res = await apiFetch<{ message: string; cooldownSeconds?: number }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setMessage(res.message);
      setCooldown(res.cooldownSeconds || 60);
      setEmailStep('reset');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send recovery email');
    } finally {
      setLoading(false);
    }
  };

  // Email: Step 2 — Reset Password with Email Code
  const handleResetWithEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmNewPassword) {
      setError('Passwords do not match');
      return;
    }
    setLoading(true);
    setError('');

    try {
      await apiFetch('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({
          email,
          code: emailCode,
          password: newPassword,
        }),
      });

      navigate('/login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset password');
    } finally {
      setLoading(false);
    }
  };

  return (
    <PublicLayout meta={forgotPasswordMeta}>
      <div className="relative py-12 sm:py-20 overflow-hidden bg-slate-50/60">
        <div className="absolute inset-0 bg-financial-grid-light pointer-events-none opacity-60" />
        <div className="relative max-w-md mx-auto px-4 sm:px-6">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            className="bg-white border border-slate-200/90 rounded-3xl p-6 sm:p-8 shadow-xl shadow-slate-200/50"
          >
            <div className="text-center mb-6">
              <span className="text-[10px] font-bold uppercase tracking-widest text-blue-600 bg-blue-50 border border-blue-200 px-3 py-1 rounded-full inline-block mb-3">
                Account Recovery
              </span>
              <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">Forgot Password</h1>
              <p className="text-slate-600 mt-2 text-xs sm:text-sm">
                Choose your recovery method to securely reset your credentials.
              </p>
            </div>

            {/* Method Switcher Tabs */}
            <div className="flex rounded-xl bg-gray-100 p-1 mb-6 border border-gray-200">
          <button
            type="button"
            onClick={() => {
              setMethod('mobile');
              setError('');
              setMessage('');
            }}
            className={`flex-1 py-2 text-xs font-bold rounded-lg transition ${
              method === 'mobile' ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            Reset using Mobile OTP
          </button>
          <button
            type="button"
            onClick={() => {
              setMethod('email');
              setError('');
              setMessage('');
            }}
            className={`flex-1 py-2 text-xs font-bold rounded-lg transition ${
              method === 'email' ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            Reset using Email
          </button>
        </div>

        {message && (
          <div className="p-3 mb-4 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium">
            {message}
          </div>
        )}

        {error && (
          <div className="p-3 mb-4 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
            {error}
          </div>
        )}

        {/* ----------------- MOBILE RECOVERY FLOW ----------------- */}
        {method === 'mobile' && (
          <>
            {mobileStep === 'phone' && (
              <form onSubmit={handleSendMobileOtp} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Registered Mobile Number (10 digits)
                  </label>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-gray-400">
                      +91
                    </span>
                    <input
                      type="tel"
                      placeholder="9876543210"
                      required
                      maxLength={10}
                      value={mobile}
                      onChange={(e) => setMobile(e.target.value.replace(/\D/g, ''))}
                      className={`${inputClass} pl-12`}
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={loading || mobile.length !== 10}
                  className="w-full bg-blue-600 text-white py-3 rounded-lg font-semibold hover:bg-blue-700 disabled:opacity-50 transition shadow-sm"
                >
                  {loading ? 'Sending OTP...' : 'Send Mobile Recovery OTP'}
                </button>
              </form>
            )}

            {mobileStep === 'otp' && (
              <form onSubmit={handleVerifyMobileOtp} className="space-y-4">
                <p className="text-gray-600 text-xs text-center">
                  Enter the 6-digit OTP sent to <strong>+91 {mobile}</strong>
                </p>
                <input
                  type="text"
                  placeholder="000000"
                  required
                  maxLength={6}
                  value={mobileOtp}
                  onChange={(e) => setMobileOtp(e.target.value.replace(/\D/g, ''))}
                  className={`${inputClass} text-center text-xl tracking-widest font-mono`}
                />
                <button
                  type="submit"
                  disabled={loading || mobileOtp.length < 4}
                  className="w-full bg-blue-600 text-white py-3 rounded-lg font-semibold hover:bg-blue-700 disabled:opacity-50 transition shadow-sm"
                >
                  {loading ? 'Verifying OTP...' : 'Verify OTP & Proceed'}
                </button>
                <div className="flex items-center justify-between text-xs pt-1">
                  <button
                    type="button"
                    onClick={handleSendMobileOtp}
                    disabled={loading || cooldown > 0}
                    className="text-blue-600 hover:underline font-semibold disabled:text-gray-400 disabled:no-underline"
                  >
                    {cooldown > 0 ? `Resend OTP in ${cooldown}s` : 'Resend SMS OTP'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileStep('phone');
                      setError('');
                    }}
                    className="text-gray-500 hover:text-gray-800"
                  >
                    Change Number
                  </button>
                </div>
              </form>
            )}

            {mobileStep === 'newPassword' && (
              <form onSubmit={handleResetWithToken} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">New Password *</label>
                  <input
                    type="password"
                    placeholder="Minimum 8 characters"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">Confirm New Password *</label>
                  <input
                    type="password"
                    placeholder="Re-enter new password"
                    required
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full bg-blue-600 text-white py-3 rounded-lg font-semibold hover:bg-blue-700 disabled:opacity-50 transition shadow-sm"
                >
                  {loading ? 'Updating Password...' : 'Save New Password & Sign In'}
                </button>
              </form>
            )}
          </>
        )}

        {/* ----------------- EMAIL RECOVERY FLOW ----------------- */}
        {method === 'email' && (
          <>
            {emailStep === 'email' ? (
              <form onSubmit={handleSendEmailCode} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Registered Email Address
                  </label>
                  <input
                    type="email"
                    placeholder="name@business.com"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full bg-blue-600 text-white py-3 rounded-lg font-semibold hover:bg-blue-700 disabled:opacity-50 transition shadow-sm"
                >
                  {loading ? 'Sending Code...' : 'Send Recovery Email'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleResetWithEmail} className="space-y-4">
                <p className="text-gray-600 text-xs text-center">
                  Enter the 6-digit code sent to <strong>{email}</strong>
                </p>
                <input
                  type="text"
                  placeholder="000000"
                  required
                  maxLength={6}
                  value={emailCode}
                  onChange={(e) => setEmailCode(e.target.value.replace(/\D/g, ''))}
                  className={`${inputClass} text-center text-xl tracking-widest font-mono`}
                />
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">New Password *</label>
                  <input
                    type="password"
                    placeholder="Minimum 8 characters"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">Confirm New Password *</label>
                  <input
                    type="password"
                    placeholder="Re-enter new password"
                    required
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full bg-blue-600 text-white py-3 rounded-lg font-semibold hover:bg-blue-700 disabled:opacity-50 transition shadow-sm"
                >
                  {loading ? 'Updating Password...' : 'Save New Password'}
                </button>
                <div className="flex items-center justify-between text-xs pt-1">
                  <button
                    type="button"
                    onClick={handleSendEmailCode}
                    disabled={loading || cooldown > 0}
                    className="text-blue-600 hover:underline font-semibold disabled:text-gray-400 disabled:no-underline"
                  >
                    {cooldown > 0 ? `Resend Code in ${cooldown}s` : 'Resend Email Code'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEmailStep('email');
                      setError('');
                    }}
                    className="text-gray-500 hover:text-gray-800"
                  >
                    Change Email
                  </button>
                </div>
              </form>
            )}
          </>
        )}

        <p className="text-center text-xs mt-6 pt-4 border-t border-slate-100 text-slate-500">
          Remember your password?{' '}
          <Link to="/login" className="text-blue-600 hover:text-blue-700 font-bold underline">
            Back to login
          </Link>
        </p>
          </motion.div>
        </div>
      </div>
    </PublicLayout>
  );
}

// -------------------------------------------------------------
// 4. MAIN PAGE EXPORTS
// -------------------------------------------------------------
export function LoginPage() {
  return (
    <PublicLayout meta={loginMeta}>
      <div className="relative py-12 sm:py-20 overflow-hidden bg-slate-50/60">
        <div className="absolute inset-0 bg-financial-grid-light pointer-events-none opacity-60" />
        <div className="relative max-w-lg mx-auto px-4 sm:px-6">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            className="bg-white border border-slate-200/90 rounded-3xl p-6 sm:p-8 shadow-xl shadow-slate-200/50"
          >
            <div className="text-center mb-6">
              <span className="text-[10px] font-bold uppercase tracking-widest text-blue-600 bg-blue-50 border border-blue-200 px-3 py-1 rounded-full inline-block mb-3">
                Secure Client &amp; Team Gateway
              </span>
              <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">Sign In to GSTBro</h1>
              <p className="text-slate-600 mt-2 text-xs sm:text-sm">
                Unified access for Taxpayers, Practice Specialists, and Administrators.
              </p>
            </div>
            <LoginForm />
            <div className="mt-6 pt-5 border-t border-slate-100 text-center text-xs text-slate-500">
              New client?{' '}
              <Link to="/signup" className="text-blue-600 hover:text-blue-700 font-bold underline">
                Create an account
              </Link>
            </div>
          </motion.div>
        </div>
      </div>
    </PublicLayout>
  );
}

export function SignupPage() {
  return (
    <PublicLayout meta={signupMeta}>
      <div className="relative py-12 sm:py-20 overflow-hidden bg-slate-50/60">
        <div className="absolute inset-0 bg-financial-grid-light pointer-events-none opacity-60" />
        <div className="relative max-w-2xl mx-auto px-4 sm:px-6">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            className="bg-white border border-slate-200/90 rounded-3xl p-6 sm:p-8 shadow-xl shadow-slate-200/50"
          >
            <div className="text-center mb-6">
              <span className="text-[10px] font-bold uppercase tracking-widest text-blue-600 bg-blue-50 border border-blue-200 px-3 py-1 rounded-full inline-block mb-3">
                Client Registration
              </span>
              <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">Create Your Account</h1>
              <p className="text-slate-600 mt-2 text-xs sm:text-sm">
                Register with your business details and verify mobile via SMS.
              </p>
            </div>
            <SignupForm />
            <div className="mt-6 pt-5 border-t border-slate-100 text-center text-xs text-slate-500">
              Already have an account?{' '}
              <Link to="/login" className="text-blue-600 hover:text-blue-700 font-bold underline">
                Sign In
              </Link>
            </div>
          </motion.div>
        </div>
      </div>
    </PublicLayout>
  );
}
