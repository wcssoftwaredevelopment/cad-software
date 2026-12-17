import React, { useState, useEffect, useMemo, useRef } from 'react';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import { generateInvoicePdf, generateReceiptPdf } from './lib/billingDocuments';
import { getSubscriptionCalendarView } from './lib/subscriptionCalendar';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import documentPdfFontUrl from './assets/fonts/NotoSans.ttf?url';
import * as XLSX from 'xlsx';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  AreaChart,
  Area,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend
} from 'recharts';
import {
  Scissors,
  Layers,
  Maximize2,
  Eye,
  EyeOff,
  Mail,
  Lock,
  User,
  Phone,
  Building2,
  Globe,
  MapPin,
  Briefcase,
  Award,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  Loader2,
  LogOut,
  FileCode2,
  Grid,
  Ruler,
  Check,
  Terminal,
  Database,
  Server,
  KeyRound,
  X,
  UserPlus,
  PenTool,
  LogIn,
  LayoutDashboard,
  Users,
  Activity,
  BarChart3,
  CreditCard,
  DollarSign,
  FileText,
  Bell,
  Settings,
  ShieldAlert,
  Search,
  Filter,
  Download,
  Plus,
  Trash2,
  Edit3,
  ExternalLink,
  ChevronRight,
  CheckSquare,
  LockKeyhole
} from 'lucide-react';

function getSupabaseAuthErrorMessage(error, fallback) {
  const message = error?.message || '';
  if (
    /column profiles\.approval_status does not exist/i.test(message)
    || /could not find the ['"]approval_status['"] column of ['"]profiles['"] in the schema cache/i.test(message)
  ) {
    return 'Account approval is not configured in this Supabase project yet. Run supabase/account_approval_workflow.sql in its SQL Editor, then reload. Sign-in remains blocked until the backend approval checks are installed.';
  }
  if (error?.code === 'email_not_confirmed' || /email not confirmed/i.test(message)) {
    return 'Please confirm your email address before accessing GarmentCAD Pro.';
  }
  if (
    error?.code === 'over_email_send_rate_limit'
    || /email rate limit exceeded/i.test(message)
  ) {
    return 'Supabase is temporarily limiting confirmation emails. Check Authentication > Users to see whether the account was created, then wait before retrying or configure custom SMTP in Supabase Auth settings.';
  }
  return message || fallback;
}

const inrAmountFormatter = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const formatInrNumber = (amount) => {
  if (amount === null || amount === undefined || amount === '') return '—';
  const value = Number(amount);
  return Number.isFinite(value) ? inrAmountFormatter.format(value) : '—';
};

const formatInr = (amount) => {
  const formattedAmount = formatInrNumber(amount);
  return formattedAmount === '—' ? formattedAmount : `₹${formattedAmount}`;
};

const joinAddress = (parts) => parts.filter(Boolean).join(', ');

const getAdminPaymentMetrics = (payments = [], subscriptions = []) => {
  const subscriptionsById = new Map(
    subscriptions.map((subscription) => [subscription.id, subscription])
  );

  return payments.map((payment) => {
    const subscription = subscriptionsById.get(payment.subscription_id);
    const manuallyConfirmed = subscription?.user_id === payment.user_id
      && Boolean(subscription.manual_payment_confirmed);
    const status = String(payment.payment_status || 'pending').toLowerCase();
    const effectiveStatus = status === 'refunded'
      ? 'refunded'
      : manuallyConfirmed || ['succeeded', 'paid'].includes(status)
        ? 'succeeded'
        : status;

    return {
      ...payment,
      manualPaymentConfirmed: manuallyConfirmed,
      manualPaymentStatus: manuallyConfirmed ? 'paid' : 'pending',
      manualPaymentConfirmationDate: manuallyConfirmed
        ? subscription.manual_payment_confirmed_at || null
        : null,
      effectiveStatus,
      countsAsRevenue: effectiveStatus === 'succeeded',
      revenueDate: manuallyConfirmed
        ? subscription.manual_payment_confirmed_at || payment.payment_date || payment.created_at
        : payment.payment_date || payment.created_at
    };
  });
};

let documentPdfFontPromise;
const loadDocumentPdfFont = async () => {
  if (!documentPdfFontPromise) {
    documentPdfFontPromise = fetch(documentPdfFontUrl)
      .then((response) => {
        if (!response.ok) throw new Error('Could not load the document PDF font.');
        return response.arrayBuffer();
      })
      .then((buffer) => {
        const bytes = new Uint8Array(buffer);
        let binary = '';
        const chunkSize = 0x8000;
        for (let offset = 0; offset < bytes.length; offset += chunkSize) {
          binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
        }
        return btoa(binary);
      })
      .catch((error) => {
        documentPdfFontPromise = null;
        throw error;
      });
  }
  return documentPdfFontPromise;
};

const parseInrToPaise = (amount) => {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(String(amount ?? '').trim());
  if (!match) throw new Error('The selected plan has an invalid price.');

  const wholeRupees = Number(match[1]);
  if (!Number.isSafeInteger(wholeRupees)) throw new Error('The selected plan price is too large.');
  const fraction = (match[2] || '').padEnd(3, '0');
  const paise = wholeRupees * 100 + Number(fraction.slice(0, 2)) + (Number(fraction[2]) >= 5 ? 1 : 0);
  if (!Number.isSafeInteger(paise)) throw new Error('The selected plan price is too large.');
  return paise;
};

const calculateTaxInvoiceAmounts = (price) => {
  const planPricePaise = parseInrToPaise(price);
  const igstPaise = Math.floor((planPricePaise * 18 + 50) / 100);
  return {
    planPricePaise,
    igstPaise,
    grandTotalPaise: planPricePaise + igstPaise
  };
};

const numberToIndianWords = (value) => {
  const number = Math.floor(value);
  const smallNumbers = [
    'ZERO', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE',
    'TEN', 'ELEVEN', 'TWELVE', 'THIRTEEN', 'FOURTEEN', 'FIFTEEN', 'SIXTEEN',
    'SEVENTEEN', 'EIGHTEEN', 'NINETEEN'
  ];
  const tens = ['', '', 'TWENTY', 'THIRTY', 'FORTY', 'FIFTY', 'SIXTY', 'SEVENTY', 'EIGHTY', 'NINETY'];

  if (number < 20) return smallNumbers[number];
  if (number < 100) {
    return `${tens[Math.floor(number / 10)]}${number % 10 ? ` ${smallNumbers[number % 10]}` : ''}`;
  }
  if (number < 1000) {
    return `${smallNumbers[Math.floor(number / 100)]} HUNDRED${number % 100 ? ` AND ${numberToIndianWords(number % 100)}` : ''}`;
  }

  for (const [unit, label] of [[10000000, 'CRORE'], [100000, 'LAKH'], [1000, 'THOUSAND']]) {
    if (number >= unit) {
      const quotient = Math.floor(number / unit);
      const remainder = number % unit;
      return `${numberToIndianWords(quotient)} ${label}${remainder ? ` ${numberToIndianWords(remainder)}` : ''}`;
    }
  }
  return '';
};

const amountInIndianWords = (amountInPaise) => {
  const rupees = Math.floor(amountInPaise / 100);
  const paise = amountInPaise % 100;
  const amount = `${numberToIndianWords(rupees)} RUPEES`;
  return `${amount}${paise ? ` AND ${numberToIndianWords(paise)} PAISE` : ''} ONLY.`;
};

const isIndiaCountry = (country) => ['india', 'in'].includes(String(country || '').trim().toLowerCase());

const isValidPostalCode = (postalCode, country) => {
  const code = String(postalCode || '').trim();
  const normalizedCountry = String(country || '').trim().toLowerCase();
  const patterns = {
    india: /^[1-9]\d{5}$/,
    in: /^[1-9]\d{5}$/,
    'united states': /^\d{5}(?:-\d{4})?$/,
    'united states of america': /^\d{5}(?:-\d{4})?$/,
    usa: /^\d{5}(?:-\d{4})?$/,
    us: /^\d{5}(?:-\d{4})?$/,
    canada: /^[A-Z]\d[A-Z][ -]?\d[A-Z]\d$/i,
    ca: /^[A-Z]\d[A-Z][ -]?\d[A-Z]\d$/i,
    australia: /^\d{4}$/,
    au: /^\d{4}$/,
    germany: /^\d{5}$/,
    deutschland: /^\d{5}$/,
    france: /^\d{5}$/,
    italy: /^\d{5}$/,
    italia: /^\d{5}$/,
    'united kingdom': /^[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}$/i,
    'great britain': /^[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}$/i,
    uk: /^[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}$/i,
    gb: /^[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}$/i
  };
  return (patterns[normalizedCountry] || /^[A-Za-z0-9][A-Za-z0-9 -]{0,19}$/).test(code);
};

const isValidIndianGstNumber = (gstNumber) =>
  /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(String(gstNumber || '').trim().toUpperCase());

/**
 * ============================================================================
 * GARMENTCAD PRO - UNIFIED SaaS PLATFORM WITH ROLE-BASED ACCESS CONTROL (RBAC)
 * ============================================================================
 */

// --- Custom Brand Logo ---
const GarmentCADProLogo = () => (
  <div className="flex items-center gap-3.5 select-none">
    <svg
      width="44"
      height="36"
      viewBox="0 0 48 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0"
    >
      <path
        d="M21 9.5C21 7.29086 22.7909 5.5 25 5.5C27.2091 5.5 29 7.29086 29 9.5C29 11.35 27.7 12.6 26 13.4L25 14"
        stroke="#2B7FFF"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d="M25 14L7.5 24.5C5.6 25.6 6.4 28.5 8.6 28.5H39.4C41.6 28.5 42.4 25.6 40.5 24.5L25 14Z"
        stroke="#2B7FFF"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <path
        d="M11 33C16 29.5 22 35.5 28 32C32.5 29.4 36 31.5 39 33.5"
        stroke="#38BDF8"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
    <div>
      <div className="text-[22px] font-bold tracking-tight leading-none text-white">
        GarmentCAD <span className="text-[#2B7FFF]">Pro</span>
      </div>
      <div className="text-[11px] font-medium tracking-[0.14em] text-slate-300/90 mt-1.5">
        Design &nbsp;•&nbsp; Develop &nbsp;•&nbsp; Produce
      </div>
    </div>
  </div>
);

// --- Studio Atelier CAD Composition for Auth Screen ---
const AtelierStudioScene = () => (
  <div className="relative w-full h-full flex items-end justify-end pointer-events-none select-none overflow-hidden">
    <svg
      viewBox="0 0 680 620"
      className="w-full h-full max-w-[660px] object-contain object-bottom"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id="drapeBlue" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#1D4ED8" />
          <stop offset="50%" stopColor="#1E3A8A" />
          <stop offset="100%" stopColor="#0F2354" />
        </linearGradient>
        <linearGradient id="deskSurface" x1="0" y1="0" x2="1" y2="0.4">
          <stop offset="0%" stopColor="#334155" />
          <stop offset="60%" stopColor="#64748B" />
          <stop offset="100%" stopColor="#CBD5E1" />
        </linearGradient>
        <linearGradient id="screenGlow" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0B192E" />
          <stop offset="100%" stopColor="#061020" />
        </linearGradient>
      </defs>

      <g stroke="#93C5FD" strokeOpacity="0.14" strokeWidth="1.2">
        <path d="M250 30 L320 20 L355 58 C342 95 352 130 385 142 L374 235 L250 235 Z" />
        <line x1="285" y1="45" x2="285" y2="215" strokeDasharray="4 4" />
        <path d="M405 15 L465 8 L495 45 C484 82 492 115 520 125 L510 210 L405 210 Z" />
        <circle cx="315" cy="115" r="22" strokeDasharray="3 3" />
      </g>

      <g transform="translate(335, 95)">
        <rect x="64" y="0" width="22" height="10" rx="3" fill="#0F172A" />
        <rect x="69" y="10" width="12" height="14" fill="#CBD5E1" />
        <path
          d="M42 36 C56 26 94 26 108 36 L124 68 C114 98 112 128 122 162 L28 162 C38 128 36 98 26 68 Z"
          fill="#E2E8F0"
        />
        <path
          d="M106 34 C94 56 64 84 32 106 L28 162 L122 162 C114 130 116 95 124 66 Z"
          fill="url(#drapeBlue)"
        />
        <path
          d="M118 52 C142 95 152 190 148 295 L108 295 C106 220 110 165 114 135 Z"
          fill="#173885"
        />
        <path
          d="M98 44 C82 72 58 98 34 118"
          stroke="#60A5FA"
          strokeOpacity="0.45"
          strokeWidth="2"
        />
        <path
          d="M66 22 C60 65 62 115 65 162"
          stroke="#F8FAFC"
          strokeWidth="4.5"
          strokeLinecap="round"
        />
      </g>

      <polygon points="0,485 680,535 680,620 0,620" fill="url(#deskSurface)" />

      <g transform="translate(225, 295)">
        <polygon points="122,175 148,175 156,212 114,212" fill="#94A3B8" />
        <ellipse cx="135" cy="213" rx="44" ry="6" fill="#CBD5E1" />
        <rect x="0" y="0" width="270" height="176" rx="8" fill="#0F172A" stroke="#334155" strokeWidth="2" />
        <rect x="7" y="7" width="256" height="156" rx="4" fill="url(#screenGlow)" />
        <g stroke="#38BDF8" strokeWidth="1.5" fill="#0EA5E9" fillOpacity="0.1">
          <path d="M52 44 L88 36 L108 58 C100 82 106 105 122 114 L114 146 L52 146 Z" />
          <path d="M144 44 L180 36 L200 58 C192 82 198 105 214 114 L206 146 L144 146 Z" />
        </g>
      </g>

      <path d="M0 530 C85 520 155 555 245 585 L360 620 L0 620 Z" fill="#0D47A1" />
      <path d="M0 562 C110 555 220 585 390 620 L0 620 Z" fill="#061736" />
    </svg>
  </div>
);

// --- Backend Architecture Inspector Modal ---
const BackendArchitectureModal = ({ isOpen, onClose }) => {
  const [activeTab, setActiveTab] = useState('rbac');

  if (!isOpen) return null;

  const snippets = {
    rbac: `// Sign in with Supabase Auth
const { data, error } = await supabase.auth.signInWithPassword({
  email,
  password
});
if (error) throw error;

// Read the role from the protected profile row for dashboard routing.
const { data: profile, error: profileError } = await supabase
  .from('profiles')
  .select('role')
  .eq('id', data.user.id)
  .single();
if (profileError) throw profileError;

// UI routing is not the security boundary. PostgreSQL RLS policies enforce
// which rows this authenticated user can read or change.`,
    schema: `-- Role defaults to user and is constrained by PostgreSQL.
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL DEFAULT '',
  email text NOT NULL,
  role text NOT NULL DEFAULT 'user'
    CHECK (role IN ('admin', 'user')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- A trusted administrator assigns admin access in the SQL Editor.
UPDATE public.profiles
SET role = 'admin'
WHERE lower(email) = lower('admin@example.com');

-- Never grant this role-update operation to the browser client.`
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-4">
      <div className="bg-white border border-slate-200 rounded-2xl max-w-3xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="px-6 py-4 bg-[#081A38] text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Server className="w-5 h-5 text-sky-400" />
            <div>
              <h3 className="text-sm font-semibold tracking-wide">Supabase Authentication & RBAC</h3>
              <p className="text-xs text-slate-400">Supabase Auth, PostgreSQL profiles, and RLS</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex border-b border-slate-200 bg-slate-50 px-6 pt-2 gap-4">
          <button
            onClick={() => setActiveTab('rbac')}
            className={`pb-2.5 text-xs font-semibold border-b-2 transition-colors flex items-center gap-1.5 ${
              activeTab === 'rbac'
                ? 'border-[#0B4DA2] text-[#0B4DA2]'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Supabase Auth
          </button>
          <button
            onClick={() => setActiveTab('schema')}
            className={`pb-2.5 text-xs font-semibold border-b-2 transition-colors flex items-center gap-1.5 ${
              activeTab === 'schema'
                ? 'border-[#0B4DA2] text-[#0B4DA2]'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            Profile Roles
          </button>
        </div>

        <div className="p-6 overflow-y-auto bg-[#0B1120] text-slate-200 font-mono text-xs leading-relaxed">
          <pre className="whitespace-pre-wrap">{snippets[activeTab]}</pre>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// ADMIN DASHBOARD & SUB-VIEWS (/admin/dashboard)
// ============================================================================
const AdminManagementView = ({ title, usersList, adminData, adminLoading, usersLoadError, onRefreshAdminData }) => {
  const [search, setSearch] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('all');
  const [paymentDate, setPaymentDate] = useState('');
  const [planModal, setPlanModal] = useState(null);
  const [planForm, setPlanForm] = useState({ name: '', durationValue: '', durationUnit: 'Days', amount: '' });
  const [documentPreview, setDocumentPreview] = useState(null);
  const [documentLoading, setDocumentLoading] = useState(false);
  const [documentError, setDocumentError] = useState('');
  const [documentDownloadError, setDocumentDownloadError] = useState('');
  const [documentDownloading, setDocumentDownloading] = useState(false);
  const documentRequestId = useRef(0);
  const [reportCategory, setReportCategory] = useState('users');
  const [dateFilter, setDateFilter] = useState('this_month');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [registrationGroup, setRegistrationGroup] = useState('monthly');
  const [billingSettings, setBillingSettings] = useState(null);
  const [companyDetailsForm, setCompanyDetailsForm] = useState({
    companyName: '',
    companyEmail: '',
    companyPhone: '',
    addressLine1: '',
    addressLine2: '',
    city: '',
    country: '',
    pinCode: '',
    gstNumber: ''
  });
  const [invoicePrefix, setInvoicePrefix] = useState('');
  const [receiptPrefix, setReceiptPrefix] = useState('');
  const [billingSettingsLoading, setBillingSettingsLoading] = useState(false);
  const [billingSettingsSaving, setBillingSettingsSaving] = useState(false);
  const [documentNumberAction, setDocumentNumberAction] = useState('');
  const [billingSettingsNotice, setBillingSettingsNotice] = useState(null);
  const [manualPaymentOverrides, setManualPaymentOverrides] = useState({});
  const [manualPaymentBusyId, setManualPaymentBusyId] = useState('');
  const [manualPaymentNotice, setManualPaymentNotice] = useState(null);
  const manualPaymentRequestInFlight = useRef(false);
  const manualPaymentRefreshBaseline = useRef(null);
  const adminPaymentMetrics = getAdminPaymentMetrics(
    adminData.payments || [],
    adminData.subscriptions || []
  );

  useEffect(() => {
    if (manualPaymentRefreshBaseline.current
      && manualPaymentRefreshBaseline.current !== adminData.subscriptions) {
      manualPaymentRefreshBaseline.current = null;
      setManualPaymentOverrides({});
    }
  }, [adminData.subscriptions, manualPaymentOverrides]);

  const getUser = (userId) => usersList.find((profile) => profile.id === userId);
  const getUserName = (userId) => getUser(userId)?.fullName || 'Unknown user';

  const saveManualPaymentConfirmation = async (subscription, confirmed) => {
    if (!subscription || manualPaymentRequestInFlight.current) return;
    manualPaymentRequestInFlight.current = true;
    setManualPaymentNotice(null);
    setManualPaymentBusyId(subscription.id);
    try {
      const { error } = await supabase.rpc('admin_set_manual_payment_confirmation', {
        p_subscription_id: subscription.id,
        p_confirmed: confirmed
      });
      if (error) throw error;
      manualPaymentRefreshBaseline.current = adminData.subscriptions;
      setManualPaymentOverrides((previous) => ({
        ...previous,
        [subscription.id]: confirmed
      }));
      setManualPaymentNotice({
        type: 'success',
        message: `Payment confirmation ${confirmed ? 'saved' : 'removed'} for ${subscription.plan_name}.`
      });
      onRefreshAdminData();
    } catch (error) {
      setManualPaymentNotice({
        type: 'error',
        message: error.message || 'Could not update payment confirmation.'
      });
    } finally {
      manualPaymentRequestInFlight.current = false;
      setManualPaymentBusyId('');
    }
  };

  const fetchBillingSettings = async () => {
    const { data, error } = await supabase.rpc('admin_get_company_billing_settings');
    if (error) throw error;
    return data || {};
  };

  const loadBillingSettings = async () => {
    setBillingSettingsLoading(true);
    try {
      const settings = await fetchBillingSettings();
      setBillingSettings(settings);
      setCompanyDetailsForm({
        companyName: settings.company_name || '',
        companyEmail: settings.company_email || '',
        companyPhone: settings.company_phone || '',
        addressLine1: settings.company_address_line_1 || '',
        addressLine2: settings.company_address_line_2 || '',
        city: settings.company_city || '',
        country: settings.company_country || '',
        pinCode: settings.company_pin_code || '',
        gstNumber: settings.company_gst_number || ''
      });
      setInvoicePrefix(settings.invoice_prefix || '');
      setReceiptPrefix(settings.receipt_prefix || '');
    } catch (error) {
      setBillingSettingsNotice({ type: 'error', message: error.message || 'Could not load billing settings.' });
    } finally {
      setBillingSettingsLoading(false);
    }
  };

  useEffect(() => {
    if (title === 'Settings') loadBillingSettings();
  }, [title]);

  const saveCompanyDetails = async (event) => {
    event.preventDefault();
    setBillingSettingsNotice(null);
    const form = companyDetailsForm;
    if (!form.companyName.trim() || !form.companyEmail.trim() || !form.companyPhone.trim()) {
      setBillingSettingsNotice({ type: 'error', message: 'Company name, email and phone are required.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.companyEmail.trim())) {
      setBillingSettingsNotice({ type: 'error', message: 'Enter a valid company email address.' });
      return;
    }

    setBillingSettingsSaving(true);
    try {
      const { error } = await supabase.rpc('admin_save_company_details', {
        p_company_name: form.companyName.trim(),
        p_company_email: form.companyEmail.trim(),
        p_company_phone: form.companyPhone.trim(),
        p_address_line_1: form.addressLine1.trim() || null,
        p_address_line_2: form.addressLine2.trim() || null,
        p_city: form.city.trim() || null,
        p_country: form.country.trim() || null,
        p_pin_code: form.pinCode.trim() || null,
        p_gst_number: form.gstNumber.trim().toUpperCase() || null
      });
      if (error) throw error;
      setBillingSettingsNotice({ type: 'success', message: 'Company details saved.' });
      await loadBillingSettings();
    } catch (error) {
      setBillingSettingsNotice({ type: 'error', message: error.message || 'Could not save company details.' });
    } finally {
      setBillingSettingsSaving(false);
    }
  };

  const saveDocumentPrefix = async (documentType) => {
    setBillingSettingsNotice(null);
    const prefix = documentType === 'invoice' ? invoicePrefix : receiptPrefix;
    if (!/^[a-z0-9]{1,10}$/i.test(prefix.trim())) {
      setBillingSettingsNotice({ type: 'error', message: 'Prefix must contain 1 to 10 letters or digits.' });
      return;
    }

    setDocumentNumberAction(`save-${documentType}`);
    try {
      const { error } = await supabase.rpc('admin_save_document_prefix', {
        p_document_type: documentType,
        p_prefix: prefix.trim()
      });
      if (error) throw error;
      setBillingSettingsNotice({
        type: 'success',
        message: `${documentType === 'invoice' ? 'Invoice' : 'Receipt'} prefix saved.`
      });
      await loadBillingSettings();
    } catch (error) {
      setBillingSettingsNotice({ type: 'error', message: error.message || 'Could not save the document prefix.' });
    } finally {
      setDocumentNumberAction('');
    }
  };

  const generateDocumentNumber = async (documentType) => {
    setBillingSettingsNotice(null);
    setDocumentNumberAction(`generate-${documentType}`);
    try {
      const { data, error } = await supabase.rpc('admin_generate_document_number', {
        p_document_type: documentType
      });
      if (error) throw error;
      setBillingSettingsNotice({ type: 'success', message: `Generated ${data}.` });
      await loadBillingSettings();
    } catch (error) {
      setBillingSettingsNotice({ type: 'error', message: error.message || 'Could not generate a document number.' });
    } finally {
      setDocumentNumberAction('');
    }
  };

  const exportCsv = (rows, filename) => {
    if (!rows.length) return;
    const csv = XLSX.utils.sheet_to_csv(XLSX.utils.json_to_sheet(rows));
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const exportExcel = (rows, filename) => {
    if (!rows.length) return;
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), 'Report');
    XLSX.writeFile(workbook, filename);
  };
  const exportPdf = (rows, filename, heading) => {
    if (!rows.length) return;
    const doc = new jsPDF();
    doc.setFontSize(16);
    doc.text(heading, 14, 18);
    const columns = Object.keys(rows[0]).map((key) => ({ header: key, dataKey: key }));
    autoTable(doc, { startY: 24, columns, body: rows, styles: { fontSize: 8 }, headStyles: { fillColor: [11, 77, 162] } });
    doc.save(filename);
  };

  const openPlanModal = (plan = null) => {
    setPlanModal(plan ? plan : { __isNewPlan: true });
    setPlanForm(plan ? {
      name: plan.name,
      durationValue: String(plan.duration_value ?? plan.duration_days ?? ''),
      durationUnit: plan.duration_unit || 'Days',
      amount: String(plan.amount ?? plan.price ?? '')
    } : { name: '', durationValue: '', durationUnit: 'Days', amount: '' });
  };

  const savePlan = async (event) => {
    event.preventDefault();
    const durationValue = Number(planForm.durationValue);
    const amount = Number(planForm.amount);
    if (!planForm.name.trim() || !Number.isInteger(durationValue) || durationValue <= 0 || !Number.isFinite(amount) || amount < 0) {
      window.alert('Enter a valid plan name, positive duration and valid amount.');
      return;
    }
    const { error } = await supabase.rpc('admin_upsert_subscription_plan', {
      p_plan_id: planModal?.__isNewPlan ? null : (planModal?.id || null),
      p_name: planForm.name.trim(),
      p_duration_value: durationValue,
      p_duration_unit: planForm.durationUnit,
      p_amount: amount
    });
    if (error) return window.alert(error.message);
    setPlanModal(null);
    onRefreshAdminData();
  };

  const closeDocumentPreview = () => {
    documentRequestId.current += 1;
    setDocumentPreview(null);
    setDocumentLoading(false);
    setDocumentError('');
    setDocumentDownloadError('');
  };

  const openInvoice = async (user, selectedSubscription) => {
    const requestId = ++documentRequestId.current;
    setDocumentPreview({ type: 'invoice', user, data: null });
    setDocumentLoading(true);
    setDocumentError('');
    setDocumentDownloadError('');

    try {
      const { data: invoiceId, error: invoiceRpcError } = await supabase.rpc(
        'admin_get_or_create_subscription_invoice',
        { p_subscription_id: selectedSubscription.id }
      );
      if (invoiceRpcError) throw invoiceRpcError;

      const [profileResult, subscriptionResult, invoiceResult, companySettingsResult] = await Promise.all([
        supabase.from('profiles')
          .select('id, full_name, email, phone_number, company_name, country, city, address_line_1, address_line_2, pin_code, gst_number')
          .eq('id', user.id)
          .single(),
        supabase.from('subscriptions')
          .select('id, user_id, plan_id, plan_name, duration_days, subscription_status, start_date, end_date')
          .eq('id', selectedSubscription.id)
          .eq('user_id', user.id)
          .single(),
        supabase.from('invoices')
          .select('id, user_id, payment_id, invoice_number, purchased_product, purchase_date, billing_amount, tax_amount, total_amount, plan_id, duration_value, duration_unit')
          .eq('id', invoiceId)
          .eq('user_id', user.id)
          .single(),
        fetchBillingSettings()
      ]);
      if (profileResult.error) throw profileResult.error;
      if (subscriptionResult.error) throw subscriptionResult.error;
      if (invoiceResult.error) throw invoiceResult.error;

      const profile = profileResult.data;
      const actualSubscription = subscriptionResult.data;
      const invoice = invoiceResult.data;
      const invoiceNumber = String(invoice.invoice_number || '').trim();
      if (!invoiceNumber) {
        throw new Error('This subscription does not have an assigned invoice number.');
      }
      if (!invoice.plan_id && !actualSubscription.plan_id) {
        throw new Error('The selected subscription does not have a saved plan.');
      }

      const planResult = await supabase.from('subscription_plans')
        .select('id, name, duration_days, duration_value, duration_unit, price, amount')
        .eq('id', invoice.plan_id || actualSubscription.plan_id)
        .single();
      if (planResult.error) throw planResult.error;
      const plan = {
        ...planResult.data,
        name: invoice.purchased_product || planResult.data.name,
        amount: invoice.billing_amount,
        price: invoice.billing_amount,
        duration_value: invoice.duration_value ?? planResult.data.duration_value,
        duration_unit: invoice.duration_unit ?? planResult.data.duration_unit
      };
      const amounts = calculateTaxInvoiceAmounts(invoice.billing_amount);
      const companyAddress = joinAddress([
        companySettingsResult.company_address_line_1,
        companySettingsResult.company_address_line_2,
        companySettingsResult.company_city,
        companySettingsResult.company_country,
        companySettingsResult.company_pin_code
      ]);
      const customerAddress = joinAddress([
        profile.address_line_1,
        profile.address_line_2,
        profile.city,
        profile.country,
        profile.pin_code
      ]);
      if (requestId !== documentRequestId.current) return;

      setDocumentPreview({
        type: 'invoice',
        user,
        data: {
          invoice,
          invoiceNumber,
          invoiceDate: invoice.purchase_date,
          amounts,
          companyAddress,
          customerAddress,
          profile,
          subscription: actualSubscription,
          plan,
          companySettings: companySettingsResult
        }
      });
    } catch (error) {
      if (requestId === documentRequestId.current) {
        setDocumentError(error.message || 'Could not load the invoice details.');
      }
    } finally {
      if (requestId === documentRequestId.current) setDocumentLoading(false);
    }
  };

  const openReceipt = async (user, selectedSubscription) => {
    const requestId = ++documentRequestId.current;
    setDocumentPreview({ type: 'receipt', user, subscriptionId: selectedSubscription?.id, data: null });
    setDocumentLoading(true);
    setDocumentError('');
    setDocumentDownloadError('');

    try {
      if (!selectedSubscription?.manual_payment_confirmed) {
        throw new Error('Confirm this subscription payment in the Payment column before opening its receipt.');
      }

      const [profileResult, subscriptionResult, companySettingsResult] = await Promise.all([
        supabase.from('profiles')
          .select('id, full_name, email, phone_number, company_name, country, city, address_line_1, address_line_2, pin_code, gst_number')
          .eq('id', user.id)
          .single(),
        supabase.from('subscriptions')
          .select('id, user_id, plan_id, plan_name, duration_days, subscription_status, start_date, end_date, manual_payment_confirmed, manual_payment_confirmed_at, manual_payment_confirmed_by')
          .eq('id', selectedSubscription.id)
          .eq('user_id', user.id)
          .single(),
        fetchBillingSettings()
      ]);
      if (profileResult.error) throw profileResult.error;
      if (subscriptionResult.error) throw subscriptionResult.error;

      const actualSubscription = subscriptionResult.data;
      if (!actualSubscription.manual_payment_confirmed) {
        throw new Error('Payment confirmation was removed. The receipt is no longer available.');
      }
      if (!actualSubscription.manual_payment_confirmed_at) {
        throw new Error('The payment confirmation date is unavailable. Reconfirm payment before issuing a receipt.');
      }
      const { data: invoiceId, error: invoiceRpcError } = await supabase.rpc(
        'admin_get_or_create_subscription_invoice',
        { p_subscription_id: actualSubscription.id }
      );
      if (invoiceRpcError) throw invoiceRpcError;
      const { data: receiptInvoice, error: invoiceError } = await supabase
        .from('invoices')
        .select('id, user_id, payment_id, purchased_product, plan_id, billing_amount, duration_value, duration_unit')
        .eq('id', invoiceId)
        .eq('user_id', user.id)
        .single();
      if (invoiceError) throw invoiceError;

      const paymentResult = await supabase.from('payments')
        .select('id, user_id, subscription_id, amount, currency, payment_status, payment_method, transaction_id, transaction_reference, payment_date, created_at, receipt_number')
        .eq('id', receiptInvoice.payment_id)
        .eq('user_id', user.id)
        .eq('subscription_id', actualSubscription.id)
        .single();
      if (paymentResult.error) throw paymentResult.error;
      const receiptPlan = {
        id: receiptInvoice.plan_id,
        name: receiptInvoice.purchased_product || actualSubscription.plan_name,
        amount: receiptInvoice.billing_amount,
        price: receiptInvoice.billing_amount,
        duration_value: receiptInvoice.duration_value,
        duration_unit: receiptInvoice.duration_unit,
        duration_days: actualSubscription.duration_days
      };
      const amounts = calculateTaxInvoiceAmounts(paymentResult.data.amount ?? receiptInvoice.billing_amount);
      const { data: receiptNumber, error: receiptNumberError } = await supabase.rpc(
        'admin_get_or_create_payment_receipt_number',
        { p_payment_id: paymentResult.data.id }
      );
      if (receiptNumberError) throw receiptNumberError;
      const { data: issuedReceipt, error: issuedReceiptError } = await supabase
        .from('payments')
        .select('receipt_number, receipt_number_assigned_at, payment_status')
        .eq('id', paymentResult.data.id)
        .eq('user_id', user.id)
        .single();
      if (issuedReceiptError) throw issuedReceiptError;
      if (requestId !== documentRequestId.current) return;

      setDocumentPreview({
        type: 'receipt',
        user,
        data: {
          profile: profileResult.data,
          subscription: actualSubscription,
          plan: receiptPlan,
          amounts,
          payment: {
            ...paymentResult.data,
            ...issuedReceipt,
            receipt_number: receiptNumber,
            manual_payment_confirmed: true
          },
          companySettings: companySettingsResult,
          generatedAt: actualSubscription.manual_payment_confirmed_at
        }
      });
    } catch (error) {
      if (requestId === documentRequestId.current) {
        setDocumentError(error.message || 'Could not load the payment receipt details.');
      }
    } finally {
      if (requestId === documentRequestId.current) setDocumentLoading(false);
    }
  };

  const formatInvoiceDate = (value) => {
    if (!value) return 'Unavailable';
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? 'Unavailable'
      : date.toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric' });
  };

  const downloadInvoicePdf = async () => {
    setDocumentDownloading(true);
    setDocumentDownloadError('');
    try {
      const invoiceNumber = documentPreview?.data?.invoiceNumber;
      if (!invoiceNumber) throw new Error('Invoice details are unavailable.');
      const fontBase64 = await loadDocumentPdfFont();
      const doc = generateInvoicePdf(documentPreview.data, fontBase64);
      const safeInvoiceNumber = invoiceNumber.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');
      doc.save(`GarmentCAD_Invoice_${safeInvoiceNumber}.pdf`);
    } catch (error) {
      setDocumentDownloadError(error.message || 'Could not generate or download the invoice PDF.');
    } finally {
      setDocumentDownloading(false);
    }
  };

  const downloadReceiptPdf = async () => {
    setDocumentDownloading(true);
    setDocumentDownloadError('');
    try {
      const payment = documentPreview?.data?.payment;
      if (!payment || !payment.manual_payment_confirmed) {
        throw new Error('A receipt requires manual Admin payment confirmation.');
      }
      const receiptNumber = payment.receipt_number;
      if (!receiptNumber) throw new Error('The payment receipt number is unavailable.');
      const { data: currentReceiptNumber, error: validationError } = await supabase.rpc(
        'admin_get_or_create_payment_receipt_number',
        { p_payment_id: payment.id }
      );
      if (validationError) throw validationError;
      if (currentReceiptNumber !== receiptNumber) {
        throw new Error('The receipt number changed. Close and reopen the receipt before downloading.');
      }
      const fontBase64 = await loadDocumentPdfFont();
      const doc = generateReceiptPdf(documentPreview.data, fontBase64);
      const safeReceiptNumber = receiptNumber.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');
      doc.save(`GarmentCAD_Receipt_${safeReceiptNumber}.pdf`);
    } catch (error) {
      setDocumentDownloadError(error.message || 'Could not generate or download the receipt PDF.');
    } finally {
      setDocumentDownloading(false);
    }
  };

  const renderDocumentContents = () => {
    const data = documentPreview?.data;
    if (!data) return null;

    const {
      invoice, invoiceNumber, invoiceDate, amounts, customerAddress,
      profile, subscription, plan, payment, companySettings
    } = data;
    const planName = plan?.name || subscription.plan_name || invoice?.purchased_product || 'Unavailable';
    const duration = plan?.duration_value && plan?.duration_unit
      ? `${plan.duration_value} ${plan.duration_unit}`
      : `${plan?.duration_days || subscription.duration_days || invoice?.duration_value || '—'} days`;
    const receiptCompanyAddress = joinAddress([
      companySettings.company_address_line_1,
      companySettings.company_address_line_2,
      companySettings.company_city,
      companySettings.company_country,
      companySettings.company_pin_code
    ]);
    const receiptCustomerAddress = joinAddress([
      profile.address_line_1,
      profile.address_line_2,
      profile.city,
      profile.country,
      profile.pin_code
    ]);

    if (documentPreview.type === 'invoice') {
      return (
        <div className="overflow-hidden border border-slate-400 bg-white text-slate-900">
          <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-400 border-b border-slate-400">
            <section>
              <h3 className="border-b border-slate-400 bg-slate-100 px-3 py-2 text-xs font-bold uppercase tracking-wide">Customer Detail</h3>
              <div className="space-y-1 px-3 py-3 text-xs leading-5">
                <div className="font-bold">{profile.company_name || profile.full_name || 'Registered User'}</div>
                {profile.company_name && profile.full_name && <div>{profile.full_name}</div>}
                <div><span className="font-semibold">Address:</span> {customerAddress || 'Not provided'}</div>
                <div><span className="font-semibold">Phone:</span> {profile.phone_number || 'Not provided'}</div>
                {profile.email && <div><span className="font-semibold">Email:</span> {profile.email}</div>}
                {profile.gst_number && <div><span className="font-semibold">GSTIN:</span> {profile.gst_number}</div>}
              </div>
            </section>
            <section>
              <h3 className="border-b border-slate-400 bg-slate-100 px-3 py-2 text-xs font-bold uppercase tracking-wide">Invoice Detail</h3>
              <table className="w-full text-xs">
                <tbody>
                  <tr className="border-b border-slate-200">
                    <th className="w-2/5 px-3 py-2 text-left font-semibold">Invoice No.</th>
                    <td className="px-3 py-2 break-all">{invoiceNumber}</td>
                  </tr>
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold">Invoice Date</th>
                    <td className="px-3 py-2">{formatInvoiceDate(invoiceDate)}</td>
                  </tr>
                </tbody>
              </table>
            </section>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-xs">
              <thead className="bg-slate-100 text-slate-800">
                <tr>
                  <th className="border border-slate-400 px-2 py-2 text-center font-bold">Sr. No.</th>
                  <th className="border border-slate-400 px-2 py-2 text-left font-bold">Name of Product / Service</th>
                  <th className="border border-slate-400 px-2 py-2 text-right font-bold">Taxable Value</th>
                  <th className="border border-slate-400 px-2 py-2 text-right font-bold">IGST (18%)</th>
                  <th className="border border-slate-400 px-2 py-2 text-right font-bold">Total</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="border border-slate-400 px-2 py-3 text-center align-top">1</td>
                  <td className="border border-slate-400 px-2 py-3 align-top">
                    <div className="font-semibold">{planName}</div>
                    <div className="mt-1 text-slate-600">Subscription plan{duration ? ` · ${duration}` : ''}</div>
                  </td>
                  <td className="border border-slate-400 px-2 py-3 text-right align-top">{formatInr(amounts.planPricePaise / 100)}</td>
                  <td className="border border-slate-400 px-2 py-3 text-right align-top">{formatInr(amounts.igstPaise / 100)}</td>
                  <td className="border border-slate-400 px-2 py-3 text-right align-top">{formatInr(amounts.grandTotalPaise / 100)}</td>
                </tr>
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 font-bold">
                  <td colSpan="4" className="border border-slate-400 px-2 py-2 text-right">Grand Total</td>
                  <td className="border border-slate-400 px-2 py-2 text-right">{formatInr(amounts.grandTotalPaise / 100)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          <section className="border-b border-slate-400 px-3 py-3">
            <div className="text-[11px] font-bold uppercase tracking-wide">Total Amount in Words</div>
            <div className="mt-1 text-xs font-semibold uppercase leading-5">{amountInIndianWords(amounts.grandTotalPaise)}</div>
          </section>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] border-collapse text-xs">
              <thead className="bg-slate-100">
                <tr>
                  <th className="border border-slate-400 px-2 py-2 text-right font-bold">Taxable Value</th>
                  <th className="border border-slate-400 px-2 py-2 text-center font-bold">IGST Rate</th>
                  <th className="border border-slate-400 px-2 py-2 text-right font-bold">IGST Amount</th>
                  <th className="border border-slate-400 px-2 py-2 text-right font-bold">Total Tax</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="border border-slate-400 px-2 py-2 text-right">{formatInr(amounts.planPricePaise / 100)}</td>
                  <td className="border border-slate-400 px-2 py-2 text-center">18%</td>
                  <td className="border border-slate-400 px-2 py-2 text-right">{formatInr(amounts.igstPaise / 100)}</td>
                  <td className="border border-slate-400 px-2 py-2 text-right">{formatInr(amounts.igstPaise / 100)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="px-3 py-3 text-[11px] text-slate-500">
            Computer-generated invoice
          </div>
        </div>
      );
    }

    return (
      <div className="overflow-hidden border border-slate-300 bg-white text-slate-900">
        <header className="flex flex-col gap-3 bg-[#081A38] px-4 py-4 text-white sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <h3 className="text-lg font-extrabold tracking-wide">PAYMENT RECEIPT</h3>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs sm:min-w-64">
            <dt className="text-slate-300">Receipt Number</dt>
            <dd className="break-all font-semibold">{payment.receipt_number || 'Unavailable'}</dd>
            <dt className="text-slate-300">Receipt Date</dt>
            <dd className="font-semibold">{formatInvoiceDate(data.generatedAt)}</dd>
          </dl>
        </header>

        <div className="grid grid-cols-1 divide-y divide-slate-300 md:grid-cols-2 md:divide-x md:divide-y-0">
          <section className="p-4 sm:p-5">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#0B4DA2]">From</h4>
            <div className="mt-3 space-y-1 text-xs leading-5">
              <div className="font-bold">{companySettings.company_name || 'Company name not configured'}</div>
              <div>{receiptCompanyAddress || 'Address not configured'}</div>
              <div>Phone: {companySettings.company_phone || 'Not configured'}</div>
              <div>Email: {companySettings.company_email || 'Not configured'}</div>
              {companySettings.company_gst_number && <div>GSTIN: {companySettings.company_gst_number}</div>}
            </div>
          </section>
          <section className="p-4 sm:p-5">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#0B4DA2]">Bill To</h4>
            <div className="mt-3 space-y-1 text-xs leading-5">
              <div className="font-bold">{profile.full_name || 'Registered User'}</div>
              {profile.company_name && <div>{profile.company_name}</div>}
              <div>{receiptCustomerAddress || 'Address not provided'}</div>
              <div>Phone: {profile.phone_number || 'Not provided'}</div>
              <div>Email: {profile.email || 'Not provided'}</div>
              {profile.gst_number && <div>GST Number: {profile.gst_number}</div>}
            </div>
          </section>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-xs">
            <thead className="bg-slate-100 text-slate-800">
              <tr>
                <th className="border border-slate-300 px-2 py-2 text-center font-bold">No.</th>
                <th className="border border-slate-300 px-2 py-2 text-left font-bold">Subscription Plan</th>
                <th className="border border-slate-300 px-2 py-2 text-right font-bold">Plan Amount</th>
                <th className="border border-slate-300 px-2 py-2 text-center font-bold">Tax Rate</th>
                <th className="border border-slate-300 px-2 py-2 text-right font-bold">IGST (18%)</th>
                <th className="border border-slate-300 px-2 py-2 text-right font-bold">Total</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="border border-slate-300 px-2 py-3 text-center align-top">1</td>
                <td className="border border-slate-300 px-2 py-3 align-top">
                  <div className="font-semibold">{planName}</div>
                  <div className="mt-1 text-slate-600">Plan details: {duration}</div>
                </td>
                <td className="border border-slate-300 px-2 py-3 text-right align-top">{formatInr(amounts.planPricePaise / 100)}</td>
                <td className="border border-slate-300 px-2 py-3 text-center align-top">18%</td>
                <td className="border border-slate-300 px-2 py-3 text-right align-top">{formatInr(amounts.igstPaise / 100)}</td>
                <td className="border border-slate-300 px-2 py-3 text-right align-top">{formatInr(amounts.grandTotalPaise / 100)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="flex flex-col gap-4 border-t border-slate-300 bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Amount in Words</div>
            <div className="mt-1 text-xs font-semibold uppercase leading-5">{amountInIndianWords(amounts.grandTotalPaise)}</div>
          </div>
          <div className="shrink-0 rounded-lg bg-[#081A38] px-4 py-3 text-right text-white">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-300">Grand Total</div>
            <div className="mt-1 text-lg font-bold">{formatInr(amounts.grandTotalPaise / 100)}</div>
          </div>
        </div>

        <div className="border-t border-slate-300 p-4 sm:px-5">
          <div className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold tracking-wide text-emerald-800">
            PAYMENT STATUS: PAID
          </div>
        </div>
      </div>
    );
  };

  if (adminLoading) return <div className="bg-white rounded-2xl p-8 border border-slate-200 text-sm text-slate-500">Loading {title}…</div>;
  if (usersLoadError) return <div role="alert" className="bg-white rounded-2xl p-8 border border-rose-200 text-sm text-rose-700">{usersLoadError}</div>;

  if (title === 'Subscription Management') {
    const activePlans = (adminData.plans || []).filter((plan) => plan.status === 'ACTIVE' || plan.is_active);
    const matchingUsers = usersList.filter((user) =>
      !search || user.fullName.toLowerCase().includes(search.toLowerCase())
    );
    const previewSubscriptionId = documentPreview?.type === 'receipt'
      ? documentPreview.data?.subscription?.id || documentPreview.subscriptionId
      : null;
    const previewSubscription = previewSubscriptionId
      ? (adminData.subscriptions || []).find((item) => item.id === previewSubscriptionId)
      : null;
    const previewHasManualPaymentOverride = previewSubscription
      && Object.prototype.hasOwnProperty.call(manualPaymentOverrides, previewSubscription.id);
    const receiptAccessConfirmed = documentPreview?.type !== 'receipt' || Boolean(
      previewSubscription && (previewHasManualPaymentOverride
        ? manualPaymentOverrides[previewSubscription.id]
        : previewSubscription.manual_payment_confirmed)
    );
    return (
      <div className="bg-white rounded-2xl p-6 border border-slate-200/90 shadow-xs space-y-4">
        <h3 className="text-base font-semibold text-slate-900">Search Users</h3>
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search registered users by full name" className="w-full sm:max-w-md px-3 py-2 rounded-lg border border-slate-300 text-sm" />
        {matchingUsers.length === 0 && <p className="text-sm text-slate-500">No matching users found.</p>}
        {manualPaymentNotice && (
          <p
            role={manualPaymentNotice.type === 'error' ? 'alert' : 'status'}
            className={`text-sm ${manualPaymentNotice.type === 'error' ? 'text-rose-700' : 'text-emerald-700'}`}
          >
            {manualPaymentNotice.message}
          </p>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead><tr className="border-b border-slate-200 text-slate-400 uppercase"><th className="pb-3 pr-3">User Name</th><th className="pb-3 pr-3">Plan</th><th className="pb-3 pr-3">Status</th><th className="pb-3 pr-3">Validity Dates</th><th className="pb-3 pr-3">Duration</th><th className="pb-3 pr-3">Days Passed</th><th className="pb-3 pr-3">Days Remaining</th><th className="pb-3 pr-3">Invoice</th><th className="pb-3 pr-3">Payment</th><th className="pb-3">Receipt</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {matchingUsers.map((user) => {
                const subscription = (adminData.subscriptions || []).find((item) => item.user_id === user.id);
                const calendar = getSubscriptionCalendarView(subscription);
                const hasManualPaymentOverride = subscription
                  && Object.prototype.hasOwnProperty.call(manualPaymentOverrides, subscription.id);
                const manualPaymentConfirmed = subscription
                  ? (hasManualPaymentOverride
                    ? manualPaymentOverrides[subscription.id]
                    : Boolean(subscription.manual_payment_confirmed))
                  : false;
                const selectedSubscription = subscription
                  ? { ...subscription, manual_payment_confirmed: manualPaymentConfirmed }
                  : null;
                return (
                  <tr key={user.id}>
                    <td className="py-3 font-semibold">{user.fullName}</td>
                    <td className="py-3">
                      <select
                        value={subscription?.plan_id || ''}
                        onChange={async (event) => {
                          if (!event.target.value) return;
                          if (!window.confirm(`Assign the selected plan to ${user.fullName}?`)) return;
                          const { error } = await supabase.rpc('admin_assign_subscription', { p_user_id: user.id, p_plan_id: event.target.value });
                          if (error) return window.alert(error.message);
                          onRefreshAdminData();
                        }}
                        className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="">Select plan</option>
                        {activePlans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name} — {plan.duration_value || plan.duration_days} {plan.duration_unit || 'Days'} — {formatInr(plan.amount ?? plan.price)}</option>)}
                      </select>
                    </td>
                    <td className="py-3 pr-3">
                      <span className={calendar.isCurrent ? 'text-emerald-700' : 'text-slate-600'}>
                        {calendar.status}
                      </span>
                    </td>
                    <td className="py-3 pr-3 whitespace-nowrap">
                      {subscription?.start_date ? new Date(subscription.start_date).toLocaleDateString() : '—'}
                      {' → '}
                      {subscription?.end_date ? new Date(subscription.end_date).toLocaleDateString() : '—'}
                    </td>
                    <td className="py-3 pr-3 whitespace-nowrap">{calendar.totalDays ? `${calendar.totalDays} days` : '—'}</td>
                    <td className="py-3 pr-3 whitespace-nowrap">{subscription ? `${calendar.daysPassed} days` : '—'}</td>
                    <td className="py-3 pr-3 whitespace-nowrap">{subscription ? `${calendar.daysRemaining} days` : '—'}</td>
                    <td className="py-3"><button type="button" disabled={!subscription} onClick={() => openInvoice(user, subscription)} className="px-3 py-1.5 rounded-lg border border-slate-300 disabled:opacity-40">Invoice</button></td>
                    <td className="py-3">
                      <label className="inline-flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={manualPaymentConfirmed}
                          disabled={!subscription || Boolean(manualPaymentBusyId)}
                          onChange={(event) => saveManualPaymentConfirmation(subscription, event.target.checked)}
                          aria-label={`Confirm payment for ${user.fullName}`}
                          title={!subscription ? 'Assign a plan before confirming payment' : 'Set manual payment confirmation'}
                          className="h-4 w-4 rounded border-slate-300 text-[#0B4DA2] focus:ring-[#0B4DA2] disabled:opacity-50"
                        />
                        {manualPaymentBusyId === subscription?.id && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0B4DA2]" />}
                      </label>
                    </td>
                    <td className="py-3">
                      <button
                        type="button"
                        disabled={!subscription || !manualPaymentConfirmed}
                        onClick={() => openReceipt(user, selectedSubscription)}
                        title={!manualPaymentConfirmed ? 'Confirm payment to enable receipt access' : 'Open payment receipt'}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 disabled:opacity-40"
                      >
                        Receipt
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {documentPreview && (
          <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-3 sm:p-6" onClick={closeDocumentPreview}>
            <div
              className={`bg-white rounded-2xl ${documentPreview.type === 'invoice' ? 'max-w-5xl' : 'max-w-4xl'} w-full max-h-[92vh] overflow-y-auto shadow-2xl`}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="sticky top-0 z-10 flex items-center justify-between gap-3 bg-[#081A38] text-white px-5 py-4 rounded-t-2xl">
                <div>
                  <h2 className="text-base sm:text-lg font-bold">
                    {documentPreview.type === 'invoice' ? 'Invoice Preview' : 'Payment Receipt Preview'}
                  </h2>
                  <p className="text-xs text-slate-300 mt-0.5">GarmentCAD Pro • Subscription Management</p>
                </div>
                <button type="button" onClick={closeDocumentPreview} aria-label="Close document preview" className="p-2 rounded-lg hover:bg-white/10">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 sm:p-6 space-y-5">
                {documentLoading && (
                  <div className="py-12 text-center text-sm text-slate-500">
                    Loading customer, subscription and payment details…
                  </div>
                )}
                {!documentLoading && documentError && (
                  <div role="alert" className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-sm text-rose-800">
                    {documentError}
                  </div>
                )}
                {!documentLoading && !documentError && documentPreview.data && !receiptAccessConfirmed && (
                  <div role="alert" className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-sm text-rose-800">
                    Payment confirmation was removed. Receipt access is no longer available.
                  </div>
                )}
                {!documentLoading && !documentError && documentPreview.data && receiptAccessConfirmed && (
                  <>
                    <div className="rounded-xl border border-slate-200 p-5 sm:p-7 space-y-5">
                      {documentPreview.type === 'invoice' ? (
                        <div className="rounded-xl bg-[#081A38] p-4 sm:p-5 text-white flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                          <div className="min-w-0">
                            <div className="text-lg font-extrabold break-words">
                              {documentPreview.data.companySettings.company_name || 'Company Information'}
                            </div>
                            <div className="mt-1 text-xs leading-5 text-slate-300">
                              {documentPreview.data.companyAddress || 'Company address not configured'}
                            </div>
                            <div className="mt-1 text-xs text-slate-300">
                              Phone: {documentPreview.data.companySettings.company_phone || 'Not configured'}
                            </div>
                            {documentPreview.data.companySettings.company_gst_number && (
                              <div className="mt-1 text-xs text-slate-300">
                                GSTIN: {documentPreview.data.companySettings.company_gst_number}
                              </div>
                            )}
                          </div>
                          <div className="sm:text-right shrink-0">
                            <div className="text-xl font-bold">TAX INVOICE</div>
                          </div>
                        </div>
                      ) : null}
                      {renderDocumentContents()}
                    </div>
                    {documentDownloadError && (
                      <p role="alert" className="text-sm text-rose-700">{documentDownloadError}</p>
                    )}
                  </>
                )}
              </div>

              <div className="sticky bottom-0 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 bg-white border-t border-slate-200 px-4 sm:px-6 py-4">
                <button type="button" onClick={closeDocumentPreview} className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-semibold">
                  Close
                </button>
                {!documentLoading && !documentError && documentPreview.data && (
                  <button
                    type="button"
                    disabled={documentDownloading || !receiptAccessConfirmed || (documentPreview.type === 'receipt' && !documentPreview.data.payment.manual_payment_confirmed)}
                    onClick={documentPreview.type === 'invoice' ? downloadInvoicePdf : downloadReceiptPdf}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#0B4DA2] text-white text-sm font-semibold disabled:opacity-60"
                  >
                    {documentDownloading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                    {documentPreview.type === 'invoice' ? 'Download Invoice PDF' : 'Download Receipt PDF'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (title === 'Payments') {
    const matchingPayments = adminPaymentMetrics.filter((payment) => {
      const user = getUser(payment.user_id);
      const matchesUser = !search || user?.fullName?.toLowerCase().includes(search.toLowerCase()) || user?.email?.toLowerCase().includes(search.toLowerCase());
      const matchesStatus = paymentStatus === 'all' || payment.manualPaymentStatus === paymentStatus;
      const matchesDate = !paymentDate
        || payment.manualPaymentConfirmationDate?.slice(0, 10) === paymentDate;
      return matchesUser && matchesStatus && matchesDate;
    });
    return (
      <div className="bg-white rounded-2xl p-6 border border-slate-200/90 shadow-xs space-y-4">
        <h3 className="text-base font-semibold text-slate-900">Payment Management</h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search username or email" className="px-3 py-2 rounded-lg border border-slate-300 text-sm" />
          <select value={paymentStatus} onChange={(event) => setPaymentStatus(event.target.value)} className="px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white">
            <option value="all">All statuses</option>
            <option value="paid">Paid</option>
            <option value="pending">Pending</option>
          </select>
          <input type="date" value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} className="px-3 py-2 rounded-lg border border-slate-300 text-sm" />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead><tr className="border-b border-slate-200 text-slate-400 uppercase"><th className="pb-3">User</th><th className="pb-3">Email</th><th className="pb-3">Plan</th><th className="pb-3">Amount</th><th className="pb-3">Date</th><th className="pb-3">Status</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {matchingPayments.map((payment) => {
                const user = getUser(payment.user_id);
                const subscription = (adminData.subscriptions || []).find((item) => item.id === payment.subscription_id);
                return (
                  <tr key={payment.id}>
                    <td className="py-3 font-semibold">{user?.fullName || 'Unknown user'}</td>
                    <td className="py-3 font-mono">{user?.email || '—'}</td>
                    <td className="py-3">{subscription?.plan_name || '—'} <span className="text-slate-400">{subscription?.duration_days ? `(${subscription.duration_days} days)` : ''}</span></td>
                    <td className="py-3">{formatInr(payment.amount)}</td>
                    <td className="py-3">{payment.manualPaymentConfirmationDate ? new Date(payment.manualPaymentConfirmationDate).toLocaleString() : '—'}</td>
                    <td className="py-3">
                      <span className={`inline-flex rounded-full px-2 py-1 text-[10px] font-semibold uppercase ${payment.manualPaymentConfirmed ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
                        {payment.manualPaymentStatus}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!matchingPayments.length && <p className="py-4 text-sm text-slate-500">No matching payment records found.</p>}
        </div>
      </div>
    );
  }

  if (title === 'Revenue Analytics') {
    const payments = getAdminPaymentMetrics(
      adminData.payments || [],
      adminData.subscriptions || []
    );
    const successful = payments.filter((payment) => payment.countsAsRevenue);
    const now = new Date();
    const monthTotal = successful.filter((payment) => {
      if (!payment.revenueDate) return false;
      const date = new Date(payment.revenueDate);
      return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth();
    }).reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
    const yearTotal = successful.filter((payment) => payment.revenueDate && new Date(payment.revenueDate).getFullYear() === now.getFullYear()).reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
    const total = successful.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
    const refunds = payments.filter((payment) => payment.effectiveStatus === 'refunded').reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
    const monthlyMap = {};
    successful.forEach((payment) => {
      if (!payment.revenueDate) return;
      const date = new Date(payment.revenueDate);
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      monthlyMap[key] = (monthlyMap[key] || 0) + Number(payment.amount || 0);
    });
    const monthlyRevenue = Object.entries(monthlyMap).sort(([a], [b]) => a.localeCompare(b)).map(([month, revenue]) => ({ month, revenue }));
    const statusData = ['succeeded', 'pending', 'failed', 'refunded'].map((status) => ({
      name: status,
      value: payments.filter((payment) => payment.effectiveStatus === status).length
    })).filter((item) => item.value > 0);
    const planMap = {};
    successful.forEach((payment) => {
      const subscription = (adminData.subscriptions || []).find((item) => item.id === payment.subscription_id);
      const name = subscription?.plan_name || 'Unlinked';
      planMap[name] = (planMap[name] || 0) + Number(payment.amount || 0);
    });
    const planRevenue = Object.entries(planMap).map(([plan, revenue]) => ({ plan, revenue }));
    const pieColors = ['#10B981', '#F59E0B', '#EF4444', '#8B5CF6'];
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            ['Total Revenue', total],
            ['Monthly Revenue', monthTotal],
            ['Yearly Revenue', yearTotal],
            ['Refund Amount', refunds]
          ].map(([label, value]) => (
            <div key={label} className="bg-white p-5 rounded-xl border border-slate-200/90"><div className="text-xs text-slate-500">{label}</div><div className="text-xl font-bold mt-2">{formatInr(value)}</div></div>
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white p-5 rounded-xl border border-slate-200/90">
            <h3 className="text-sm font-semibold mb-4">Monthly Revenue</h3>
            {monthlyRevenue.length ? <div className="h-64"><ResponsiveContainer><BarChart data={monthlyRevenue}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="month" /><YAxis tickFormatter={formatInr} /><Tooltip formatter={(value) => formatInr(value)} /><Bar dataKey="revenue" fill="#0B4DA2" /></BarChart></ResponsiveContainer></div> : <p className="text-sm text-slate-500">No verified revenue data.</p>}
          </div>
          <div className="bg-white p-5 rounded-xl border border-slate-200/90">
            <h3 className="text-sm font-semibold mb-4">Payment Status Distribution</h3>
            {statusData.length ? <div className="h-64"><ResponsiveContainer><PieChart><Pie data={statusData} dataKey="value" nameKey="name" outerRadius={90} label>{statusData.map((_, index) => <Cell key={index} fill={pieColors[index % pieColors.length]} />)}</Pie><Tooltip /><Legend /></PieChart></ResponsiveContainer></div> : <p className="text-sm text-slate-500">No payment data.</p>}
          </div>
          <div className="bg-white p-5 rounded-xl border border-slate-200/90 lg:col-span-2">
            <h3 className="text-sm font-semibold mb-4">Revenue by Subscription Plan</h3>
            {planRevenue.length ? <div className="h-64"><ResponsiveContainer><BarChart data={planRevenue}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="plan" /><YAxis tickFormatter={formatInr} /><Tooltip formatter={(value) => formatInr(value)} /><Bar dataKey="revenue" fill="#38BDF8" /></BarChart></ResponsiveContainer></div> : <p className="text-sm text-slate-500">No verified plan revenue.</p>}
          </div>
        </div>
      </div>
    );
  }

  if (title === 'Settings') {
    const plans = adminData.plans || [];
    return (
      <div className="space-y-6">
        <section className="bg-white rounded-2xl p-6 border border-slate-200/90 shadow-xs space-y-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Company Information</h3>
            <p className="text-xs text-slate-500 mt-1">These saved details are used on generated invoices and receipts.</p>
          </div>
          {billingSettingsLoading && <p className="text-xs text-slate-500">Loading saved billing settings…</p>}
          {billingSettingsNotice && (
            <p
              role={billingSettingsNotice.type === 'error' ? 'alert' : 'status'}
              className={`text-sm ${billingSettingsNotice.type === 'error' ? 'text-rose-700' : 'text-emerald-700'}`}
            >
              {billingSettingsNotice.message}
            </p>
          )}
          <form onSubmit={saveCompanyDetails} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {[
                ['companyName', 'Company Name', 'Enter company name', true, 200],
                ['companyEmail', 'Company Email Address', 'Enter company email address', true, 320],
                ['companyPhone', 'Company Phone Number', 'Enter company phone number', true, 40],
                ['addressLine1', 'Address Line 1', 'Enter building number and street name', false, 250],
                ['addressLine2', 'Address Line 2', 'Enter area, locality or landmark', false, 250],
                ['city', 'City', 'Enter city', false, 100],
                ['country', 'Country', 'Enter country', false, 100],
                ['pinCode', 'PIN Code', 'Enter postal code', false, 20],
                ['gstNumber', 'GST Number', 'Enter GST number (Optional)', false, 30]
              ].map(([field, label, placeholder, required, maxLength]) => (
                <label key={field} className="text-xs font-semibold text-slate-600">
                  {label}{required ? ' *' : ''}
                  <input
                    type={field === 'companyEmail' ? 'email' : 'text'}
                    required={required}
                    maxLength={maxLength}
                    placeholder={placeholder}
                    value={companyDetailsForm[field]}
                    onChange={(event) => setCompanyDetailsForm((previous) => ({
                      ...previous,
                      [field]: event.target.value
                    }))}
                    className="mt-1 w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm"
                  />
                </label>
              ))}
            </div>
            <button type="submit" disabled={billingSettingsSaving || billingSettingsLoading} className="px-4 py-2 rounded-lg bg-[#0B4DA2] text-white text-xs font-semibold disabled:opacity-60">
              {billingSettingsSaving ? 'Saving…' : 'Save Company Details'}
            </button>
          </form>
        </section>

        <section className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {[
            {
              type: 'invoice',
              title: 'Invoice Number Settings',
              label: 'Invoice Prefix',
              placeholder: 'Enter invoice prefix (Example: INV)',
              value: invoicePrefix,
              setter: setInvoicePrefix,
              prefix: billingSettings?.invoice_prefix,
              latest: billingSettings?.latest_invoice_number,
              count: billingSettings?.invoice_numbers_generated
            },
            {
              type: 'receipt',
              title: 'Receipt Number Settings',
              label: 'Receipt Prefix',
              placeholder: 'Enter receipt prefix (Example: REC)',
              value: receiptPrefix,
              setter: setReceiptPrefix,
              prefix: billingSettings?.receipt_prefix,
              latest: billingSettings?.latest_receipt_number,
              count: billingSettings?.receipt_numbers_generated
            }
          ].map((settings) => (
            <section key={settings.type} className="bg-white rounded-2xl p-6 border border-slate-200/90 shadow-xs space-y-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">{settings.title}</h3>
                <p className="text-xs text-slate-500 mt-1">Numbers are securely allocated by Supabase and are never reused.</p>
              </div>
              <form onSubmit={(event) => {
                event.preventDefault();
                saveDocumentPrefix(settings.type);
              }} className="flex flex-col sm:flex-row sm:items-end gap-3">
                <label className="flex-1 text-xs font-semibold text-slate-600">
                  {settings.label}
                  <input
                    type="text"
                    maxLength={10}
                    pattern="[A-Za-z0-9]{1,10}"
                    placeholder={settings.placeholder}
                    value={settings.value}
                    onChange={(event) => settings.setter(event.target.value)}
                    className="mt-1 w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm"
                  />
                </label>
                <button
                  type="submit"
                  disabled={Boolean(documentNumberAction) || billingSettingsLoading}
                  className="px-4 py-2.5 rounded-lg bg-[#0B4DA2] text-white text-xs font-semibold disabled:opacity-60"
                >
                  Save {settings.type === 'invoice' ? 'Invoice' : 'Receipt'} Settings
                </button>
              </form>
              <button
                type="button"
                disabled={
                  !settings.prefix ||
                  settings.value.trim().toUpperCase() !== settings.prefix ||
                  Boolean(documentNumberAction) ||
                  billingSettingsLoading
                }
                onClick={() => generateDocumentNumber(settings.type)}
                className="px-4 py-2 rounded-lg border border-[#0B4DA2] text-[#0B4DA2] text-xs font-semibold disabled:opacity-50"
              >
                {documentNumberAction === `generate-${settings.type}` ? 'Generating…' : `Generate ${settings.type === 'invoice' ? 'Invoice' : 'Receipt'} Number`}
              </button>
              {settings.value.trim().toUpperCase() !== settings.prefix && (
                <p className="text-xs text-slate-500">Save the updated prefix before generating a number.</p>
              )}
              <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-slate-100 pt-4 text-xs">
                <div><dt className="text-slate-500">Current prefix</dt><dd className="mt-1 font-semibold text-slate-900">{settings.prefix || 'Not configured'}</dd></div>
                <div><dt className="text-slate-500">Latest generated number</dt><dd className="mt-1 font-semibold text-slate-900 break-all">{settings.latest || 'None yet'}</dd></div>
                <div><dt className="text-slate-500">Total numbers generated</dt><dd className="mt-1 font-semibold text-slate-900">{settings.count ?? 0}</dd></div>
              </dl>
            </section>
          ))}
        </section>

        <section className="bg-white rounded-2xl p-6 border border-slate-200/90 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Subscription Plan Management</h3>
            <p className="text-xs text-slate-500">Create and maintain plans used by Subscription Management.</p>
          </div>
          <button type="button" onClick={() => openPlanModal()} className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0B4DA2] text-white text-xs font-semibold"><Plus className="w-4 h-4" />Add Plan</button>
        </div>
        {plans.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-slate-400 uppercase"><th className="pb-3">Plan</th><th className="pb-3">Duration</th><th className="pb-3">Amount</th><th className="pb-3">Created</th><th className="pb-3">Status</th><th className="pb-3">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {plans.map((plan) => (
                  <tr key={plan.id}>
                    <td className="py-3 font-semibold">{plan.name}</td>
                    <td className="py-3">{plan.duration_value || plan.duration_days} {plan.duration_unit || 'Days'}</td>
                    <td className="py-3">{formatInr(plan.amount ?? plan.price)}</td>
                    <td className="py-3">{plan.created_at ? new Date(plan.created_at).toLocaleDateString() : '—'}</td>
                    <td className="py-3">{plan.status || (plan.is_active ? 'ACTIVE' : 'INACTIVE')}</td>
                    <td className="py-3 space-x-3">
                      <button type="button" onClick={() => openPlanModal(plan)} className="font-semibold text-[#0B4DA2]">Edit</button>
                      {(plan.status === 'ACTIVE' || plan.is_active) && (
                        <button
                          type="button"
                          onClick={async () => {
                            if (!window.confirm(`Deactivate ${plan.name}? Existing subscriptions and invoices will remain unchanged.`)) return;
                            const { error } = await supabase.rpc('admin_deactivate_subscription_plan', { p_plan_id: plan.id });
                            if (error) return window.alert(error.message);
                            onRefreshAdminData();
                          }}
                          className="font-semibold text-rose-700"
                        >
                          Deactivate
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-slate-500">No subscription plans have been created.</p>
        )}
        {planModal !== null && (
          <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4" onClick={() => setPlanModal(null)}>
            <form onSubmit={savePlan} className="bg-white rounded-2xl p-6 max-w-lg w-full space-y-4" onClick={(event) => event.stopPropagation()}>
              <h3 className="text-lg font-bold">{planModal?.__isNewPlan ? 'Add Subscription Plan' : 'Edit Subscription Plan'}</h3>
              <label className="block text-xs font-semibold text-slate-600">Plan Name
                <input value={planForm.name} onChange={(event) => setPlanForm({ ...planForm, name: event.target.value })} className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-300" />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-xs font-semibold text-slate-600">Duration
                  <input type="number" min="1" value={planForm.durationValue} onChange={(event) => setPlanForm({ ...planForm, durationValue: event.target.value })} className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-300" />
                </label>
                <label className="text-xs font-semibold text-slate-600">Unit
                  <select value={planForm.durationUnit} onChange={(event) => setPlanForm({ ...planForm, durationUnit: event.target.value })} className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-300">
                    <option>Days</option><option>Months</option><option>Years</option>
                  </select>
                </label>
              </div>
              <label className="block text-xs font-semibold text-slate-600">Amount (INR)
                <input type="number" min="0" step="0.01" value={planForm.amount} onChange={(event) => setPlanForm({ ...planForm, amount: event.target.value })} className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-300" />
              </label>
              <div className="flex gap-2">
                <button type="submit" className="px-4 py-2 rounded-lg bg-[#0B4DA2] text-white text-xs font-semibold">Save Plan</button>
                <button type="button" onClick={() => setPlanModal(null)} className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold">Cancel</button>
              </div>
            </form>
          </div>
        )}
        </section>
      </div>
    );
  }

  if (title === 'Reports') {
    const now = new Date();
    let rangeStart = null;
    let rangeEnd = new Date(now);

    if (dateFilter === 'today') {
      rangeStart = new Date(now);
      rangeStart.setHours(0, 0, 0, 0);
    } else if (dateFilter === 'last_7') {
      rangeStart = new Date(now);
      rangeStart.setDate(now.getDate() - 6);
      rangeStart.setHours(0, 0, 0, 0);
    } else if (dateFilter === 'last_30') {
      rangeStart = new Date(now);
      rangeStart.setDate(now.getDate() - 29);
      rangeStart.setHours(0, 0, 0, 0);
    } else if (dateFilter === 'this_month') {
      rangeStart = new Date(now.getFullYear(), now.getMonth(), 1);
    } else if (dateFilter === 'last_month') {
      rangeStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      rangeEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    } else if (dateFilter === 'this_year') {
      rangeStart = new Date(now.getFullYear(), 0, 1);
    } else if (dateFilter === 'custom' && customStart) {
      rangeStart = new Date(`${customStart}T00:00:00`);
      rangeEnd = customEnd
        ? new Date(`${customEnd}T23:59:59.999`)
        : new Date(`${customStart}T23:59:59.999`);
    }

    const isInRange = (value) => {
      if (!value || !rangeStart) return true;
      const date = new Date(value);
      return !Number.isNaN(date.getTime()) && date >= rangeStart && date <= rangeEnd;
    };

    const usersInRange = usersList.filter((user) => isInRange(user.createdAt));
    const paymentsInRange = adminPaymentMetrics.filter((payment) =>
      isInRange(payment.revenueDate)
    );
    const subscriptionsInRange = (adminData.subscriptions || []).filter((subscription) =>
      isInRange(subscription.created_at || subscription.start_date)
    );
    const usageLogsInRange = (adminData.usageLogs || []).filter((log) =>
      isInRange(log.session_start)
    );
    const projectsInRange = (adminData.projects || []).filter((project) =>
      isInRange(project.created_at)
    );
    const auditInRange = (adminData.accessAudit || []).filter((item) => isInRange(item.created_at));

    const successfulPayments = paymentsInRange.filter((payment) => payment.countsAsRevenue);
    const totalRevenue = successfulPayments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
    const activeSubscriptions = subscriptionsInRange.filter((subscription) =>
      getSubscriptionCalendarView(subscription, now).isCurrent
    ).length;

    const registrationBuckets = {};
    usersInRange.forEach((user) => {
      if (!user.createdAt) return;
      const date = new Date(user.createdAt);
      if (Number.isNaN(date.getTime())) return;
      let key;
      if (registrationGroup === 'daily') {
        key = date.toISOString().slice(0, 10);
      } else if (registrationGroup === 'weekly') {
        const weekStart = new Date(date);
        const day = weekStart.getDay();
        weekStart.setDate(weekStart.getDate() - day);
        key = weekStart.toISOString().slice(0, 10);
      } else if (registrationGroup === 'yearly') {
        key = String(date.getFullYear());
      } else {
        key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      }
      registrationBuckets[key] = (registrationBuckets[key] || 0) + 1;
    });
    const registrationData = Object.entries(registrationBuckets)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([period, users]) => ({ period, users }));

    const roleData = ['ADMIN', 'USER'].map((role) => ({
      name: role === 'ADMIN' ? 'Admin' : 'User',
      value: usersList.filter((user) => user.role === role).length
    })).filter((item) => item.value > 0);

    const activeAccountCount = usersList.filter((user) => user.softwareAccessStatus !== 'PAUSED').length;
    const pausedAccountCount = usersList.filter((user) => user.softwareAccessStatus === 'PAUSED').length;
    const accountAccessData = [
      { status: 'Active accounts', value: activeAccountCount },
      { status: 'Paused software access', value: pausedAccountCount }
    ];

    const countryMap = {};
    usersList.forEach((user) => {
      const country = (user.country || '').trim() || 'Not provided';
      countryMap[country] = (countryMap[country] || 0) + 1;
    });
    const countryData = Object.entries(countryMap)
      .map(([country, users]) => ({ country, users }))
      .sort((a, b) => b.users - a.users);

    const monthlyRevenueMap = {};
    successfulPayments.forEach((payment) => {
      const value = payment.revenueDate;
      if (!value) return;
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return;
      const month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      monthlyRevenueMap[month] = (monthlyRevenueMap[month] || 0) + Number(payment.amount || 0);
    });
    const monthlyRevenueData = Object.entries(monthlyRevenueMap)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, revenue]) => ({ month, revenue }));

    const planRevenueMap = {};
    successfulPayments.forEach((payment) => {
      const subscription = (adminData.subscriptions || []).find((item) => item.id === payment.subscription_id);
      const planName = subscription?.plan_name || 'Unlinked';
      if (!planRevenueMap[planName]) {
        planRevenueMap[planName] = { plan: planName, revenue: 0, purchases: 0 };
      }
      planRevenueMap[planName].revenue += Number(payment.amount || 0);
      planRevenueMap[planName].purchases += 1;
    });
    const planRevenueData = Object.values(planRevenueMap);

    const paymentStatusData = ['succeeded', 'pending', 'failed', 'refunded'].map((status) => ({
      name: status.charAt(0).toUpperCase() + status.slice(1),
      value: paymentsInRange.filter((payment) => payment.effectiveStatus === status).length
    })).filter((item) => item.value > 0);

    const latestSubscriptionByUser = {};
    subscriptionsInRange.forEach((subscription) => {
      const previous = latestSubscriptionByUser[subscription.user_id];
      const subscriptionDate = new Date(subscription.created_at || subscription.start_date || 0);
      if (!previous || subscriptionDate >= new Date(previous.created_at || previous.start_date || 0)) {
        latestSubscriptionByUser[subscription.user_id] = subscription;
      }
    });
    const planDistributionMap = {};
    Object.values(latestSubscriptionByUser).forEach((subscription) => {
      const planName = subscription.plan_name || 'Unspecified';
      planDistributionMap[planName] = (planDistributionMap[planName] || 0) + 1;
    });
    const subscriptionDistributionData = Object.entries(planDistributionMap).map(([plan, users]) => ({
      name: plan,
      value: users
    }));

    const effectiveSubscriptionStatuses = subscriptionsInRange.map((item) => ({
      item,
      status: getSubscriptionCalendarView(item, now).status
    }));
    const subscriptionStatusData = [
      'Active', 'Trialing', 'Scheduled', 'Expired', 'Pending',
      'Canceled', 'Suspended', 'Past Due'
    ].map((status) => ({
      status,
      value: effectiveSubscriptionStatuses.filter((item) =>
        item.status.toLowerCase() === status.toLowerCase()
      ).length
    })).filter((item) => item.value > 0);

    const usageByUser = {};
    usageLogsInRange.forEach((log) => {
      const userId = log.user_id;
      if (!usageByUser[userId]) {
        usageByUser[userId] = {
          user: getUserName(userId),
          sessions: 0,
          minutes: 0
        };
      }
      usageByUser[userId].sessions += 1;
      const duration = Number(log.duration_minutes || 0);
      if (Number.isFinite(duration) && duration > 0) {
        usageByUser[userId].minutes += duration;
      }
    });
    const usageAnalyticsData = Object.values(usageByUser)
      .sort((a, b) => b.minutes - a.minutes)
      .slice(0, 10);
    const totalUsageMinutes = usageLogsInRange.reduce((total, log) => {
      const duration = Number(log.duration_minutes || 0);
      return total + (Number.isFinite(duration) && duration > 0 ? duration : 0);
    }, 0);

    const query = search.trim().toLowerCase();
    let reportRows = [];
    if (reportCategory === 'users') {
      reportRows = usersInRange
        .filter((user) => !query || [
          user.fullName, user.email, user.companyName, user.addressLine1,
          user.addressLine2, user.pinCode, user.gstNumber, user.country, user.city
        ].some((value) => String(value || '').toLowerCase().includes(query)))
        .map((user) => ({
          'User Name': user.fullName,
          Email: user.email,
          Phone: user.phoneNumber || '—',
          Company: user.companyName || '—',
          'Address Line 1': user.addressLine1 || '—',
          'Address Line 2': user.addressLine2 || '—',
          'PIN Code': user.pinCode || '—',
          'GST Number': user.gstNumber || '—',
          Country: user.country || '—',
          City: user.city || '—',
          Role: user.role,
          'Account Status': 'Active',
          'Software Access': user.softwareAccessStatus || 'ACTIVE',
          'Registration Date': user.createdAt ? new Date(user.createdAt).toLocaleString() : '—'
        }));
    } else if (reportCategory === 'subscriptions') {
      reportRows = subscriptionsInRange
        .filter((item) => !query || getUserName(item.user_id).toLowerCase().includes(query) || String(item.plan_name || '').toLowerCase().includes(query))
        .map((item) => {
          const calendar = getSubscriptionCalendarView(item, now);
          return {
            User: getUserName(item.user_id),
            Plan: item.plan_name,
            Status: calendar.status,
            'Payment Status': item.manual_payment_confirmed ? 'paid' : 'pending',
            'Duration Days': calendar.totalDays || '—',
            'Start Date': item.start_date ? new Date(item.start_date).toLocaleString() : '—',
            'Expiry Date': item.end_date ? new Date(item.end_date).toLocaleString() : '—',
            'Days Passed': calendar.daysPassed,
            'Days Remaining': calendar.daysRemaining
          };
        });
    } else if (reportCategory === 'payments') {
      reportRows = paymentsInRange
        .filter((item) => !query || getUserName(item.user_id).toLowerCase().includes(query))
        .map((item) => ({
          User: getUserName(item.user_id),
          Amount: formatInr(item.amount),
          Currency: 'INR',
          Status: item.manualPaymentStatus,
          Date: item.manualPaymentConfirmationDate
            ? new Date(item.manualPaymentConfirmationDate).toLocaleString()
            : '—'
        }));
    } else if (reportCategory === 'usage') {
      reportRows = usageLogsInRange
        .filter((item) => !query
          || getUserName(item.user_id).toLowerCase().includes(query)
          || String(item.activity_description || '').toLowerCase().includes(query))
        .map((item) => ({
          User: getUserName(item.user_id),
          'Session Start': item.session_start ? new Date(item.session_start).toLocaleString() : '—',
          'Session End': item.session_end ? new Date(item.session_end).toLocaleString() : 'In progress',
          'Duration (minutes)': Number(item.duration_minutes || 0),
          Activity: item.activity_description || 'CAD session'
        }));
    } else if (reportCategory === 'projects') {
      reportRows = projectsInRange
        .filter((item) => !query || getUserName(item.user_id).toLowerCase().includes(query) || String(item.project_name || '').toLowerCase().includes(query))
        .map((item) => ({
          User: getUserName(item.user_id),
          Project: item.project_name,
          Type: item.project_type || '—',
          Status: item.project_status,
          'Created Date': item.created_at ? new Date(item.created_at).toLocaleString() : '—',
          'Updated Date': item.updated_at ? new Date(item.updated_at).toLocaleString() : '—'
        }));
    } else {
      reportRows = auditInRange
        .filter((item) => !query || getUserName(item.user_id).toLowerCase().includes(query) || String(item.action || '').toLowerCase().includes(query))
        .map((item) => ({
          User: getUserName(item.user_id),
          Admin: item.admin_id,
          Action: item.action,
          Reason: item.reason || '—',
          Date: item.created_at ? new Date(item.created_at).toLocaleString() : '—'
        }));
    }

    const pieColors = ['#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#38BDF8', '#64748B'];

    return (
      <div className="space-y-6">
        <div className="bg-white rounded-2xl p-5 border border-slate-200/90 shadow-xs">
          <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900">Reports & Analytics</h3>
              <p className="text-xs text-slate-500 mt-1">Live Supabase reporting data</p>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-xs font-semibold text-slate-600">
                Date Filter
                <select value={dateFilter} onChange={(event) => setDateFilter(event.target.value)} className="mt-1 block min-w-36 px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white">
                  <option value="today">Today</option>
                  <option value="last_7">Last 7 Days</option>
                  <option value="last_30">Last 30 Days</option>
                  <option value="this_month">This Month</option>
                  <option value="last_month">Last Month</option>
                  <option value="this_year">This Year</option>
                  <option value="custom">Custom Date Range</option>
                </select>
              </label>
              {dateFilter === 'custom' && (
                <>
                  <label className="text-xs font-semibold text-slate-600">Start
                    <input type="date" value={customStart} onChange={(event) => setCustomStart(event.target.value)} className="mt-1 block px-3 py-2 rounded-lg border border-slate-300 text-xs" />
                  </label>
                  <label className="text-xs font-semibold text-slate-600">End
                    <input type="date" value={customEnd} onChange={(event) => setCustomEnd(event.target.value)} className="mt-1 block px-3 py-2 rounded-lg border border-slate-300 text-xs" />
                  </label>
                </>
              )}
              <label className="text-xs font-semibold text-slate-600">
                Report Category
                <select value={reportCategory} onChange={(event) => setReportCategory(event.target.value)} className="mt-1 block min-w-40 px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white">
                  <option value="users">User Reports</option>
                  <option value="subscriptions">Subscription Reports</option>
                  <option value="payments">Payment Reports</option>
                  <option value="projects">CAD Project Reports</option>
                  <option value="activity">System Activity Reports</option>
                  <option value="usage">CAD Usage Reports</option>
                </select>
              </label>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[
            ['Total Registered Users', usersList.length, Users],
            ['New User Registrations', usersInRange.length, UserPlus],
            ['Total Revenue', formatInr(totalRevenue), DollarSign],
            ['Active Subscriptions', activeSubscriptions, CreditCard]
          ].map(([label, value, Icon]) => (
            <div key={label} className="bg-white p-5 rounded-xl border border-slate-200/90 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">{label}</span>
                <div className="w-8 h-8 rounded-lg bg-blue-50 text-[#0B4DA2] flex items-center justify-center"><Icon className="w-4 h-4" /></div>
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-3">{value}</div>
            </div>
          ))}
        </div>

        <section className="space-y-4">
          <h3 className="text-sm font-bold text-slate-900">User Analytics</h3>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <div className="bg-white p-5 rounded-xl border border-slate-200/90 shadow-xs">
              <div className="flex items-center justify-between mb-4">
                <h4 className="text-sm font-semibold">User Registration Growth</h4>
                <select value={registrationGroup} onChange={(event) => setRegistrationGroup(event.target.value)} className="px-2 py-1.5 rounded-lg border border-slate-300 text-xs bg-white">
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="yearly">Yearly</option>
                </select>
              </div>
              {registrationData.length ? (
                <div className="h-72"><ResponsiveContainer><AreaChart data={registrationData}><defs><linearGradient id="registrationFill" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#0B4DA2" stopOpacity={0.35}/><stop offset="95%" stopColor="#0B4DA2" stopOpacity={0}/></linearGradient></defs><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="period" /><YAxis allowDecimals={false} /><Tooltip /><Area type="monotone" dataKey="users" stroke="#0B4DA2" fill="url(#registrationFill)" /></AreaChart></ResponsiveContainer></div>
              ) : <p className="text-sm text-slate-500">No registrations in the selected period.</p>}
            </div>

            <div className="bg-white p-5 rounded-xl border border-slate-200/90 shadow-xs">
              <h4 className="text-sm font-semibold mb-4">Users by Role</h4>
              {roleData.length ? (
                <div className="h-72"><ResponsiveContainer><PieChart><Pie data={roleData} dataKey="value" nameKey="name" innerRadius={58} outerRadius={95} label>{roleData.map((_, index) => <Cell key={index} fill={pieColors[index % pieColors.length]} />)}</Pie><Tooltip /><Legend /></PieChart></ResponsiveContainer></div>
              ) : <p className="text-sm text-slate-500">No role data available.</p>}
            </div>

            <div className="bg-white p-5 rounded-xl border border-slate-200/90 shadow-xs">
              <h4 className="text-sm font-semibold mb-1">Account and Software Access Status</h4>
              <p className="text-xs text-slate-400 mb-4">Account status is distinct from manual software access. Pending/disabled account statuses are not stored by the current profile schema.</p>
              <div className="h-72"><ResponsiveContainer><BarChart data={accountAccessData}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="status" /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="value" fill="#0B4DA2" /></BarChart></ResponsiveContainer></div>
            </div>

            <div className="bg-white p-5 rounded-xl border border-slate-200/90 shadow-xs">
              <h4 className="text-sm font-semibold mb-4">Users by Country</h4>
              {countryData.length ? (
                <div className="h-72"><ResponsiveContainer><BarChart data={countryData} layout="vertical" margin={{ left: 20 }}><CartesianGrid strokeDasharray="3 3" /><XAxis type="number" allowDecimals={false} /><YAxis type="category" dataKey="country" width={90} /><Tooltip /><Bar dataKey="users" fill="#38BDF8" /></BarChart></ResponsiveContainer></div>
              ) : <p className="text-sm text-slate-500">No country data available.</p>}
            </div>
          </div>
        </section>

        <section className="space-y-4">
          <h3 className="text-sm font-bold text-slate-900">Revenue Analytics</h3>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <div className="bg-white p-5 rounded-xl border border-slate-200/90 shadow-xs">
              <h4 className="text-sm font-semibold mb-4">Monthly Revenue Growth</h4>
              {monthlyRevenueData.length ? (
                <div className="h-72"><ResponsiveContainer><LineChart data={monthlyRevenueData}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="month" /><YAxis tickFormatter={formatInr} /><Tooltip formatter={(value) => formatInr(value)} /><Legend /><Line type="monotone" dataKey="revenue" stroke="#10B981" strokeWidth={2} /></LineChart></ResponsiveContainer></div>
              ) : <p className="text-sm text-slate-500">No verified revenue in the selected period.</p>}
            </div>
            <div className="bg-white p-5 rounded-xl border border-slate-200/90 shadow-xs">
              <h4 className="text-sm font-semibold mb-4">Revenue by Subscription Plan</h4>
              {planRevenueData.length ? (
                <div className="h-72"><ResponsiveContainer><BarChart data={planRevenueData}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="plan" /><YAxis yAxisId="revenue" tickFormatter={formatInr} /><YAxis yAxisId="purchases" orientation="right" allowDecimals={false} /><Tooltip formatter={(value, name) => [name === 'Successful Purchases' ? value : formatInr(value), name]} /><Legend /><Bar yAxisId="revenue" dataKey="revenue" name="Revenue" fill="#0B4DA2" /><Bar yAxisId="purchases" dataKey="purchases" name="Successful Purchases" fill="#38BDF8" /></BarChart></ResponsiveContainer></div>
              ) : <p className="text-sm text-slate-500">No verified plan revenue in the selected period.</p>}
            </div>
            <div className="bg-white p-5 rounded-xl border border-slate-200/90 shadow-xs xl:col-span-2">
              <h4 className="text-sm font-semibold mb-4">Payment Status Distribution</h4>
              {paymentStatusData.length ? (
                <div className="h-72"><ResponsiveContainer><PieChart><Pie data={paymentStatusData} dataKey="value" nameKey="name" innerRadius={58} outerRadius={105} label>{paymentStatusData.map((_, index) => <Cell key={index} fill={pieColors[index % pieColors.length]} />)}</Pie><Tooltip /><Legend /></PieChart></ResponsiveContainer></div>
              ) : <p className="text-sm text-slate-500">No payment records in the selected period.</p>}
            </div>
          </div>
        </section>

        <section className="space-y-4">
          <h3 className="text-sm font-bold text-slate-900">Subscription Analytics</h3>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <div className="bg-white p-5 rounded-xl border border-slate-200/90 shadow-xs">
              <h4 className="text-sm font-semibold mb-4">Subscription Distribution</h4>
              {subscriptionDistributionData.length ? (
                <div className="h-72"><ResponsiveContainer><PieChart><Pie data={subscriptionDistributionData} dataKey="value" nameKey="name" innerRadius={58} outerRadius={105} label>{subscriptionDistributionData.map((_, index) => <Cell key={index} fill={pieColors[index % pieColors.length]} />)}</Pie><Tooltip /><Legend /></PieChart></ResponsiveContainer></div>
              ) : <p className="text-sm text-slate-500">No subscription data in the selected period.</p>}
            </div>
            <div className="bg-white p-5 rounded-xl border border-slate-200/90 shadow-xs">
              <h4 className="text-sm font-semibold mb-4">Subscription Status</h4>
              <div className="h-72"><ResponsiveContainer><BarChart data={subscriptionStatusData}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="status" /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="value" fill="#0B4DA2" /></BarChart></ResponsiveContainer></div>
            </div>
          </div>
        </section>

        <section className="space-y-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900">CAD Usage Analytics</h3>
            <p className="mt-1 text-xs text-slate-500">Showing the latest 1,000 session records. Recorded duration is for reporting only and does not limit subscription access.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-white p-5 rounded-xl border border-slate-200/90 shadow-xs">
              <span className="text-xs font-medium text-slate-500">CAD Sessions</span>
              <div className="text-2xl font-bold text-slate-900 mt-3">{usageLogsInRange.length}</div>
            </div>
            <div className="bg-white p-5 rounded-xl border border-slate-200/90 shadow-xs">
              <span className="text-xs font-medium text-slate-500">Recorded CAD Usage</span>
              <div className="text-2xl font-bold text-slate-900 mt-3">{totalUsageMinutes} minutes</div>
            </div>
          </div>
          <div className="bg-white p-5 rounded-xl border border-slate-200/90 shadow-xs">
            <h4 className="text-sm font-semibold mb-4">Top Users by Recorded CAD Minutes</h4>
            {usageAnalyticsData.length ? (
              <div className="h-72">
                <ResponsiveContainer>
                  <BarChart data={usageAnalyticsData}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="user" />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="minutes" name="CAD Minutes" fill="#0B4DA2" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : <p className="text-sm text-slate-500">No CAD sessions in the selected period.</p>}
          </div>
        </section>

        <div className="bg-white rounded-2xl p-5 border border-slate-200/90 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900">Detailed Report</h3>
              <p className="text-xs text-slate-500 mt-1">{reportRows.length} matching record(s)</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => exportCsv(reportRows, `garmentcad-${reportCategory}.csv`)} className="px-3 py-2 rounded-lg border border-slate-300 text-xs font-semibold">CSV</button>
              <button type="button" onClick={() => exportExcel(reportRows, `garmentcad-${reportCategory}.xlsx`)} className="px-3 py-2 rounded-lg border border-slate-300 text-xs font-semibold">Excel</button>
              <button type="button" onClick={() => exportPdf(reportRows, `garmentcad-${reportCategory}.pdf`, `GarmentCAD ${reportCategory} Report`)} className="px-3 py-2 rounded-lg bg-[#0B4DA2] text-white text-xs font-semibold">PDF</button>
            </div>
          </div>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search report records" className="w-full sm:max-w-md px-3 py-2 rounded-lg border border-slate-300 text-sm" />
          <div className="overflow-x-auto">
            {reportRows.length ? (
              <table className="w-full text-left text-xs">
                <thead><tr className="border-b border-slate-200 text-slate-400 uppercase">{Object.keys(reportRows[0]).map((key) => <th key={key} className="pb-3 pr-4 whitespace-nowrap">{key}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">{reportRows.map((row, index) => <tr key={index}>{Object.keys(row).map((key) => <td key={key} className="py-3 pr-4 whitespace-nowrap">{row[key] == null ? '—' : String(row[key])}</td>)}</tr>)}</tbody>
              </table>
            ) : <p className="text-sm text-slate-500">No matching report records.</p>}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-2xl p-12 text-center border border-slate-200/90 shadow-xs">
      <h3 className="text-lg font-bold text-slate-900">{title}</h3>
      <p className="text-sm text-slate-500 mt-2">This module is not configured.</p>
    </div>
  );
};

const AdminDashboard = ({ user, usersList, usersTotalCount, usersLoadError, usersLoading, adminData, adminLoading, onLogout, onOpenBackendModal, onRefreshAdminData }) => {
  const [activeTab, setActiveTab] = useState(() =>
    sessionStorage.getItem('garmentcad-admin-tab') || 'Overview'
  );
  const [emailVerifiedBanner, setEmailVerifiedBanner] = useState(true);
  const [adminUserSearch, setAdminUserSearch] = useState('');
  const [accessModal, setAccessModal] = useState(null);
  const [accessReason, setAccessReason] = useState('');
  const [accessSaving, setAccessSaving] = useState(false);
  const [accessError, setAccessError] = useState('');
  const [accountActionBusyId, setAccountActionBusyId] = useState('');
  const [accountActionNotice, setAccountActionNotice] = useState(null);

  const runAccountEmailAction = async (targetUser, action, eventType = null) => {
    setAccountActionBusyId(targetUser.id);
    setAccountActionNotice(null);
    try {
      if (action === 'approve_account' || action === 'reject_account') {
        const approvalStatus = action === 'approve_account' ? 'APPROVED' : 'REJECTED';
        const statusLabel = action === 'approve_account' ? 'approved' : 'rejected';
        const { error: approvalError } = await supabase.rpc('admin_set_account_approval', {
          p_user_id: targetUser.id,
          p_status: approvalStatus
        });
        if (approvalError) throw approvalError;

        onRefreshAdminData();
        let message = `Account ${statusLabel} for ${targetUser.email}. The email notification is pending.`;
        try {
          const { data, error } = await supabase.functions.invoke('account-notifications', {
            body: {
              action: 'retry_user_notification',
              userId: targetUser.id,
              eventType: statusLabel
            }
          });
          if (error) throw error;
          message = data?.delivered
            ? `Account ${statusLabel} for ${targetUser.email}. Status email sent.`
            : `Account ${statusLabel} for ${targetUser.email}. The email is pending; retry it from this user row.`;
        } catch {
          message = `Account ${statusLabel} for ${targetUser.email}. The status email could not be confirmed; retry it from this user row when notifications are available.`;
        }
        setAccountActionNotice({ type: 'success', message });
        return;
      }

      const { data, error } = await supabase.functions.invoke('account-notifications', {
        body: { action, userId: targetUser.id, eventType }
      });
      if (error) throw error;
      onRefreshAdminData();
      const message = action === 'retry_registration_notice'
        ? (data?.delivered
          ? `Registration notification email sent for ${targetUser.email}.`
          : `There is no pending registration notification to retry for ${targetUser.email}.`)
        : action === 'retry_user_notification'
          ? (data?.delivered
            ? `Account status email sent for ${targetUser.email}.`
            : `The account status email could not be sent: ${data?.error || 'No retryable notification was found.'}`)
          : `Account notification action completed for ${targetUser.email}.`;
      setAccountActionNotice({
        type: action === 'retry_user_notification' && !data?.delivered ? 'error' : 'success',
        message
      });
    } catch (error) {
      onRefreshAdminData();
      const message = error?.name === 'FunctionsFetchError'
        ? 'Could not reach the account notification Edge Function. Verify that it is deployed and that this app origin is allowed in its CORS settings.'
        : error.message || 'Could not update account approval or deliver its email.';
      setAccountActionNotice({
        type: 'error',
        message
      });
    } finally {
      setAccountActionBusyId('');
    }
  };

  useEffect(() => {
    sessionStorage.setItem('garmentcad-admin-tab', activeTab);
  }, [activeTab]);

  // Admin navigation items
  const navItems = [
    { name: 'Overview', icon: LayoutDashboard },
    { name: 'User Management', icon: Users },
    { name: 'Subscription Management', icon: CreditCard },
    { name: 'Payments', icon: DollarSign },
    { name: 'Revenue Analytics', icon: BarChart3 },
    { name: 'Reports', icon: FileText },
    { name: 'Settings', icon: Settings }
  ];
  const adminPaymentMetrics = getAdminPaymentMetrics(
    adminData.payments || [],
    adminData.subscriptions || []
  );

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col font-sans">
      {/* Top Header */}
      <header className="bg-[#081A38] text-white border-b border-slate-800 px-6 py-3.5 flex items-center justify-between sticky top-0 z-30 shadow-md">
        <div className="flex items-center gap-4">
          <GarmentCADProLogo />
          <span className="hidden sm:inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-500/20 text-rose-300 border border-rose-500/30">
            ADMINISTRATOR PORTAL (/admin/dashboard)
          </span>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={onOpenBackendModal}
            className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors"
          >
            <FileCode2 className="w-3.5 h-3.5 text-sky-400" />
            RBAC API Spec
          </button>

          <div className="text-right hidden sm:block">
            <div className="text-xs font-semibold text-white">{user.fullName}</div>
            <div className="text-[11px] text-slate-400">System Admin • Enterprise HQ</div>
          </div>

          <button
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-white/10 hover:bg-rose-600/90 text-white transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </header>

      <div className="flex flex-1 flex-col lg:flex-row">
        {/* Admin Sidebar Navigation */}
        <aside className="w-full lg:w-64 bg-[#0A162B] text-slate-300 border-r border-slate-800 p-4 space-y-1.5 shrink-0">
          <div className="px-3 py-2 text-[10px] font-mono uppercase tracking-widest text-slate-400 font-semibold">
            Admin Navigation
          </div>
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.name;
            return (
              <button
                key={item.name}
                onClick={() => setActiveTab(item.name)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-medium transition-colors text-left cursor-pointer ${
                  isActive
                    ? 'bg-[#0B4DA2] text-white shadow-xs font-semibold'
                    : 'hover:bg-slate-800/70 text-slate-300 hover:text-white'
                }`}
              >
                <Icon className={`w-4 h-4 ${isActive ? 'text-white' : 'text-slate-400'}`} />
                <span>{item.name}</span>
              </button>
            );
          })}
        </aside>

        {/* Admin Main Content Area */}
        <main className="flex-1 p-6 lg:p-8 space-y-6 overflow-y-auto">
          {/* Breadcrumb & Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-6 rounded-2xl border border-slate-200/90 shadow-xs">
            <div>
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-0.5 rounded-full mb-2">
                <ShieldAlert className="w-3.5 h-3.5" />
                Verified Admin Session
              </div>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
                Admin Control Center: {activeTab}
              </h1>
              <p className="text-sm text-slate-500 mt-0.5">
                Global governance, user management, and subscription telemetry across GarmentCAD Pro.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono bg-slate-100 border border-slate-200 px-3 py-2 rounded-xl text-slate-600">
                Profile Role: <strong className="text-slate-900">ADMIN</strong>
              </span>
            </div>
          </div>

          {/* Dynamic Admin View Rendering */}
          {activeTab === 'Overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  { label: 'Total Registered Users', value: usersLoading ? '…' : usersTotalCount, sub: 'Live profile records', icon: Users },
                  {
                    label: 'Monthly Recurring Revenue',
                    value: usersLoading
                      ? '…'
                      : formatInr(adminPaymentMetrics
                        .filter((payment) => payment.countsAsRevenue && payment.revenueDate)
                        .filter((payment) => {
                          const date = new Date(payment.revenueDate);
                          const now = new Date();
                          return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth();
                        })
                        .reduce((sum, payment) => sum + Number(payment.amount || 0), 0))
                    ,
                    sub: 'Verified payments this month',
                    icon: DollarSign
                  }
                ].map((stat, idx) => {
                  const Icon = stat.icon;
                  return (
                    <div key={idx} className="bg-white p-5 rounded-xl border border-slate-200/90 shadow-xs">
                      <div className="flex items-center justify-between mb-3">
                        <span className="text-xs font-medium text-slate-500">{stat.label}</span>
                        <div className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center text-[#0B4DA2]">
                          <Icon className="w-4 h-4" />
                        </div>
                      </div>
                      <div className="text-xl font-bold text-slate-900">                      {stat.value}</div>
                      <div className="text-xs text-slate-400 mt-1 font-mono">{stat.sub}</div>
                    </div>
                  );
                })}
              </div>

              <div className="bg-white rounded-2xl p-6 border border-slate-200/90 shadow-xs">
                <h3 className="text-base font-semibold text-slate-900 mb-4">Recent System Registrations & Roles</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-400 font-semibold uppercase">
                        <th className="pb-3">User Name</th>
                        <th className="pb-3">Email Address</th>
                        <th className="pb-3">Phone</th>
                        <th className="pb-3">Company</th>
                        <th className="pb-3">Country</th>
                        <th className="pb-3">City</th>
                        <th className="pb-3">Assigned Role</th>
                        <th className="pb-3">Created</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {usersList.map((u) => (
                        <tr key={u.id} className="hover:bg-slate-50">
                          <td className="py-3 font-semibold text-slate-900">{u.fullName}</td>
                          <td className="py-3 text-slate-600 font-mono">{u.email}</td>
                          <td className="py-3 text-slate-600">{u.phoneNumber || '—'}</td>
                          <td className="py-3 text-slate-600">{u.companyName || '—'}</td>
                          <td className="py-3 text-slate-600">{u.country || '—'}</td>
                          <td className="py-3 text-slate-600">{u.city || '—'}</td>
                          <td className="py-3">
                            <span
                              className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                                u.role === 'ADMIN'
                                  ? 'bg-rose-100 text-rose-800 border border-rose-200'
                                  : 'bg-blue-100 text-blue-800 border border-blue-200'
                              }`}
                            >
                              {u.role}
                            </span>
                          </td>
                          <td className="py-3 text-slate-600">
                            {u.createdAt ? new Date(u.createdAt).toLocaleDateString() : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {usersLoadError && (
                    <p role="alert" className="mt-3 text-xs text-rose-700">
                      Could not load the user directory: {usersLoadError}
                    </p>
                  )}
                  {!usersLoadError && usersLoading && (
                    <p className="py-4 text-xs text-slate-500">Loading user profiles…</p>
                  )}
                  {!usersLoadError && !usersLoading && usersList.length === 0 && (
                    <p className="py-4 text-xs text-slate-500">No profiles have been registered yet.</p>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'User Management' && (
            <div className="bg-white rounded-2xl p-6 border border-slate-200/90 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">User Directory & RBAC Permissions</h3>
                  <p className="text-xs text-slate-500">User profiles and database-enforced roles.</p>
                </div>
                <span className="text-xs font-semibold bg-slate-100 px-3 py-1.5 rounded-lg text-slate-700">
                  {usersLoading ? 'Loading…' : `${usersTotalCount} Registered Accounts`}
                </span>
              </div>
              {accountActionNotice && (
                <p role={accountActionNotice.type === 'error' ? 'alert' : 'status'}
                  className={`text-xs ${accountActionNotice.type === 'error' ? 'text-rose-700' : 'text-emerald-700'}`}>
                  {accountActionNotice.message}
                </p>
              )}
              <input
                type="search"
                placeholder="Search users by name or email"
                onChange={(event) => setAdminUserSearch(event.target.value)}
                className="w-full sm:max-w-md px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
              <div className="space-y-3">
                {usersList
                  .filter((u) => {
                    const query = adminUserSearch.trim().toLowerCase();
                    return !query ||
                      u.fullName.toLowerCase().includes(query) ||
                      u.email.toLowerCase().includes(query);
                  })
                  .map((u) => (
                  <div key={u.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-sm text-slate-900">{u.fullName}</div>
                      <div className="text-xs text-slate-500 font-mono">{u.email}</div>
                      <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs text-slate-600">
                        <span><strong>Phone:</strong> {u.phoneNumber || 'Not provided'}</span>
                        <span><strong>Company:</strong> {u.companyName || 'Not provided'}</span>
                        <span><strong>Address Line 1:</strong> {u.addressLine1 || 'Not provided'}</span>
                        <span><strong>Address Line 2:</strong> {u.addressLine2 || 'Not provided'}</span>
                        <span><strong>PIN Code:</strong> {u.pinCode || 'Not provided'}</span>
                        <span><strong>GST Number:</strong> {u.gstNumber || 'Not provided'}</span>
                        <span><strong>Invoice Number:</strong> {u.invoiceNumber || 'Not assigned'}</span>
                        <span><strong>Receipt Number:</strong> {u.receiptNumber || 'Not assigned'}</span>
                        <span><strong>Country:</strong> {u.country || 'Not provided'}</span>
                        <span><strong>City:</strong> {u.city || 'Not provided'}</span>
                        <span><strong>Email:</strong> {u.emailConfirmedAt ? 'Confirmed' : 'Not confirmed'}</span>
                        {u.approvedAt && <span><strong>Approved:</strong> {new Date(u.approvedAt).toLocaleString()}</span>}
                        {u.rejectedAt && <span><strong>Rejected:</strong> {new Date(u.rejectedAt).toLocaleString()}</span>}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${u.role === 'ADMIN' ? 'bg-rose-100 text-rose-800' : 'bg-sky-100 text-sky-800'}`}>
                        {u.role}
                      </span>
                      <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                        u.approvalStatus === 'APPROVED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : u.approvalStatus === 'REJECTED'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-amber-100 text-amber-800'
                      }`}>
                        {u.approvalStatus === 'APPROVED' ? 'Approved' : u.approvalStatus === 'REJECTED' ? 'Rejected' : 'Pending Approval'}
                      </span>
                      <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${u.softwareAccessStatus === 'PAUSED' ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'}`}>
                        {u.softwareAccessStatus || 'ACTIVE'}
                      </span>
                      {u.role !== 'ADMIN' && u.approvalStatus === 'PENDING' && (
                        <>
                          <button
                            type="button"
                            disabled={Boolean(accountActionBusyId)}
                            onClick={() => runAccountEmailAction(u, 'approve_account')}
                            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white disabled:opacity-50"
                          >
                            {accountActionBusyId === u.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Approve Account'}
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(accountActionBusyId)}
                            onClick={() => runAccountEmailAction(u, 'reject_account')}
                            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 text-white disabled:opacity-50"
                          >
                            Reject Account
                          </button>
                        </>
                      )}
                      {u.role !== 'ADMIN' && ['APPROVED', 'REJECTED'].includes(u.approvalStatus) && (
                        <button
                          type="button"
                          disabled={Boolean(accountActionBusyId)}
                          onClick={() => runAccountEmailAction(
                            u,
                            'retry_user_notification',
                            u.approvalStatus === 'APPROVED' ? 'approved' : 'rejected'
                          )}
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-amber-300 text-amber-800 disabled:opacity-50"
                        >
                          Retry Status Email
                        </button>
                      )}
                      {u.role !== 'ADMIN' && (
                        <button
                          type="button"
                          onClick={() => {
                            setAccessError('');
                            setAccessReason('');
                            setAccessModal({
                              user: u,
                              action: u.softwareAccessStatus === 'PAUSED' ? 'RESUME' : 'PAUSE'
                            });
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${u.softwareAccessStatus === 'PAUSED' ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'}`}
                        >
                          {u.softwareAccessStatus === 'PAUSED' ? 'Resume Access' : 'Pause Access'}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              {usersLoadError && (
                <p role="alert" className="text-xs text-rose-700">
                  Could not load the user directory: {usersLoadError}
                </p>
              )}
              {!usersLoadError && usersLoading && (
                <p className="text-xs text-slate-500">Loading user profiles…</p>
              )}
              {!usersLoadError && !usersLoading && usersList.length === 0 && (
                <p className="text-xs text-slate-500">No profiles have been registered yet.</p>
              )}
            </div>
          )}

          {activeTab !== 'Overview' && activeTab !== 'User Management' && (
            <AdminManagementView
              title={activeTab}
              usersList={usersList}
              adminData={adminData}
              adminLoading={adminLoading}
              usersLoadError={usersLoadError}
              onRefreshAdminData={onRefreshAdminData}
            />
          )}
        </main>
      </div>
      {accessModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" onClick={() => !accessSaving && setAccessModal(null)}>
          <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl p-6" onClick={(event) => event.stopPropagation()}>
            <h3 className="text-lg font-bold text-slate-900">
              {accessModal.action === 'PAUSE' ? 'Pause Software Access' : 'Resume Software Access'}
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              {accessModal.action === 'PAUSE'
                ? `Temporarily block ${accessModal.user.fullName} from protected CAD functionality?`
                : `Restore software access for ${accessModal.user.fullName}?`}
            </p>
            {accessModal.action === 'PAUSE' && (
              <label className="block mt-4 text-xs font-semibold text-slate-600">
                Reason (optional)
                <textarea
                  value={accessReason}
                  maxLength={1000}
                  onChange={(event) => setAccessReason(event.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  rows={3}
                  placeholder="Suspicious activity or administrator suspension"
                />
              </label>
            )}
            {accessError && <p role="alert" className="mt-3 text-xs text-rose-700">{accessError}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={accessSaving}
                onClick={() => setAccessModal(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={accessSaving}
                onClick={async () => {
                  setAccessSaving(true);
                  setAccessError('');
                  const { error } = await supabase.rpc('admin_set_software_access', {
                    p_user_id: accessModal.user.id,
                    p_action: accessModal.action,
                    p_reason: accessModal.action === 'PAUSE' ? accessReason.trim() || null : null
                  });
                  setAccessSaving(false);
                  if (error) {
                    setAccessError(error.message || 'Could not update software access.');
                    return;
                  }
                  setAccessModal(null);
                  onRefreshAdminData();
                }}
                className={`px-4 py-2 rounded-lg text-xs font-semibold text-white cursor-pointer disabled:opacity-50 ${accessModal.action === 'PAUSE' ? 'bg-rose-600' : 'bg-emerald-600'}`}
              >
                {accessSaving ? 'Saving…' : accessModal.action === 'PAUSE' ? 'Pause Access' : 'Resume Access'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// USER DASHBOARD & SUB-VIEWS (/user/dashboard)
// ============================================================================
const UserDashboard = ({ user, onLogout, onResendVerification, onOpenBackendModal }) => {
  const [activeTab, setActiveTab] = useState('My Profile');
  const emailVerified = user.isEmailVerified;
  const [verifying, setVerifying] = useState(false);
  const [verificationMessage, setVerificationMessage] = useState('');
  const [dashboardData, setDashboardData] = useState({
    subscription: null,
    subscriptions: [],
    usageLogs: [],
    payments: [],
    projects: [],
    sessions: [],
    invoices: []
  });
  const [dashboardLoading, setDashboardLoading] = useState(true);
  const [dashboardError, setDashboardError] = useState('');
  const [dashboardNotice, setDashboardNotice] = useState('');
  const [billingFallbackActive, setBillingFallbackActive] = useState(false);
  const [dashboardRefreshVersion, setDashboardRefreshVersion] = useState(0);
  const [billingDocument, setBillingDocument] = useState(null);
  const [billingDocumentDownloading, setBillingDocumentDownloading] = useState(false);
  const billingDocumentRef = useRef(null);
  const billingDocumentRequestId = useRef(0);
  const [projectForm, setProjectForm] = useState({
    projectName: '',
    description: '',
    projectStatus: 'draft',
    projectType: 'Garment Pattern'
  });
  const [editingProjectId, setEditingProjectId] = useState(null);
  const [isSavingProject, setIsSavingProject] = useState(false);
  const [projectError, setProjectError] = useState('');
  const [profileEditing, setProfileEditing] = useState(false);
  const [profileForm, setProfileForm] = useState({
    fullName: user.fullName || '',
    email: user.email || '',
    phoneNumber: user.mobileNumber || '',
    companyName: user.companyName || '',
    country: user.country || '',
    city: user.city || ''
  });
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMessage, setProfileMessage] = useState('');
  const [profileError, setProfileError] = useState('');

  useEffect(() => {
    billingDocumentRef.current = billingDocument;
  }, [billingDocument]);

  useEffect(() => {
    if (!billingDocument?.pdfUrl) return undefined;
    return () => URL.revokeObjectURL(billingDocument.pdfUrl);
  }, [billingDocument?.pdfUrl]);

  // Final user dashboard navigation
  const navItems = [
    { name: 'My Profile', icon: User },
    { name: 'Software Usage', icon: Activity },
    { name: 'Login Activity', icon: KeyRound },
    { name: 'Subscription Plans', icon: CreditCard },
    { name: 'Payment History', icon: DollarSign },
    { name: 'Invoices', icon: FileText }
  ];

  useEffect(() => {
    let cancelled = false;
    const loadDashboardData = async () => {
      setDashboardLoading(true);
      setDashboardError('');
      setDashboardNotice('');
      setBillingFallbackActive(false);
      const results = await Promise.all([
        supabase.rpc('user_get_subscription_billing_summary'),
        supabase
          .from('usage_logs')
          .select('id, session_start, session_end, duration_minutes, activity_description')
          .eq('user_id', user.id)
          .order('session_start', { ascending: false })
          .limit(20),
        supabase
          .from('projects')
          .select('id, project_name, description, project_status, project_type, preview_path, file_path, created_at, updated_at, last_saved_at')
          .eq('user_id', user.id)
          .order('updated_at', { ascending: false })
          .limit(50),
        supabase
          .from('user_login_sessions')
          .select('id, session_key, device_name, device_type, operating_system, browser, ip_address, login_at, last_active_at, logout_at, status')
          .eq('user_id', user.id)
          .order('login_at', { ascending: false })
          .limit(50),
        supabase
          .from('invoices')
          .select('id, payment_id, invoice_number, purchased_product, purchase_date, customer_name, customer_email, billing_amount, tax_amount, total_amount, payment_status, pdf_path, created_at')
          .eq('user_id', user.id)
          .order('purchase_date', { ascending: false })
      ]);

      if (cancelled) return;
      const failedResult = results.slice(1).find((result) => result.error);
      if (failedResult) {
        throw failedResult.error;
      }

      let billingRows = results[0].data || [];
      if (results[0].error) {
        const missingBillingRpc = results[0].error.code === 'PGRST202'
          || /schema cache|could not find the function/i.test(results[0].error.message || '');
        if (!missingBillingRpc) throw results[0].error;

        const [subscriptionResult, paymentResult] = await Promise.all([
          supabase.from('subscriptions')
            .select('id, user_id, plan_id, plan_name, duration_days, subscription_status, start_date, end_date, manual_payment_confirmed, manual_payment_confirmed_at, created_at')
            .eq('user_id', user.id)
            .order('created_at', { ascending: false }),
          supabase.from('payments')
            .select('id, user_id, subscription_id, amount, currency, payment_status, payment_date, created_at')
            .eq('user_id', user.id)
            .order('created_at', { ascending: false })
        ]);
        if (subscriptionResult.error) throw subscriptionResult.error;
        if (paymentResult.error) throw paymentResult.error;

        const planIds = [...new Set((subscriptionResult.data || [])
          .map((subscription) => subscription.plan_id)
          .filter(Boolean))];
        const planResult = planIds.length
          ? await supabase.from('subscription_plans')
            .select('id, name, duration_days, duration_value, duration_unit, price, amount, currency')
            .in('id', planIds)
          : { data: [], error: null };
        if (planResult.error) throw planResult.error;
        if (cancelled) return;

        billingRows = (subscriptionResult.data || []).map((subscription) => {
          const payment = (paymentResult.data || []).find(
            (item) => item.subscription_id === subscription.id
          );
          const plan = (planResult.data || []).find((item) => item.id === subscription.plan_id);
          const confirmed = Boolean(subscription.manual_payment_confirmed);
          return {
            ...subscription,
            subscription_id: subscription.id,
            plan_name: subscription.plan_name || plan?.name,
            duration_value: plan?.duration_value,
            duration_unit: plan?.duration_unit,
            amount: payment?.amount ?? plan?.amount ?? plan?.price ?? 0,
            currency: payment?.currency ?? plan?.currency ?? 'INR',
            payment_status: confirmed ? 'paid' : 'pending',
            manual_payment_confirmed: confirmed,
            manual_payment_confirmed_at: subscription.manual_payment_confirmed_at,
            payment_id: payment?.id || null
          };
        });
        setDashboardNotice(
          'Billing details are using your account-protected records. Apply supabase/user_billing_documents.sql to enable secure receipt and invoice previews.'
        );
        setBillingFallbackActive(true);
      }

      const subscriptions = billingRows.map((item) => ({
        ...item,
        id: item.subscription_id
      }));
      const invoices = (results[4].data || []).map((invoice) => ({
        ...invoice,
        subscription_id: subscriptions.find((item) => item.payment_id === invoice.payment_id)?.subscription_id
      }));
      if (cancelled) return;
      const openDocument = billingDocumentRef.current;
      if (
        openDocument?.type === 'receipt'
        && !subscriptions.some((item) =>
          item.subscription_id === openDocument.subscriptionId && item.manual_payment_confirmed
        )
      ) {
        billingDocumentRequestId.current += 1;
        setBillingDocument(null);
      }
      setDashboardData({
        subscription: subscriptions[0] || null,
        subscriptions,
        usageLogs: results[1].data,
        payments: subscriptions.map((item) => ({
          ...item,
          id: item.payment_id || item.subscription_id,
          amount: Number(item.amount || 0),
          payment_date: item.manual_payment_confirmed_at
        })),
        projects: results[2].data,
        sessions: results[3].data,
        invoices
      });
      setDashboardLoading(false);
    };

    void loadDashboardData().catch((error) => {
      if (cancelled) return;
      setDashboardError(error.message || 'Could not load dashboard data.');
      setDashboardLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [user.id, dashboardRefreshVersion]);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (active) setDashboardRefreshVersion((version) => version + 1);
    };
    const channel = supabase
      .channel(`garmentcad-user-billing-${user.id}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'subscriptions',
        filter: `user_id=eq.${user.id}`
      }, (payload) => {
        refresh();
        const openDocument = billingDocumentRef.current;
        if (
          payload.new?.manual_payment_confirmed === false
          && openDocument?.type === 'receipt'
          && openDocument.subscriptionId === payload.new.id
        ) {
          billingDocumentRequestId.current += 1;
          setBillingDocument(null);
        }
      })
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'payments',
        filter: `user_id=eq.${user.id}`
      }, refresh)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'invoices',
        filter: `user_id=eq.${user.id}`
      }, refresh)
      .subscribe();
    const refreshInterval = window.setInterval(refresh, 30000);

    return () => {
      active = false;
      window.clearInterval(refreshInterval);
      void supabase.removeChannel(channel);
    };
  }, [user.id]);

  const saveUserBillingPdf = (doc, type, number) => {
    const safeNumber = number.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');
    doc.save(`GarmentCAD_${type === 'invoice' ? 'Invoice' : 'Receipt'}_${safeNumber}.pdf`);
  };

  const openUserInvoice = async (invoiceRecord, downloadAfterOpen = false) => {
    const requestId = ++billingDocumentRequestId.current;
    setBillingDocument({
      type: 'invoice',
      invoiceId: invoiceRecord.id,
      loading: true,
      error: '',
      downloadError: ''
    });

    try {
      if (!invoiceRecord.subscription_id) {
        throw new Error('This invoice is not linked to a subscription record.');
      }
      const subscription = dashboardData.subscriptions.find(
        (item) => item.subscription_id === invoiceRecord.subscription_id
      );
      if (!subscription) throw new Error('The invoice subscription could not be verified for this account.');

      const [invoiceResult, profileResult, settingsResult] = await Promise.all([
        supabase.from('invoices')
          .select('id, subscription_id, invoice_number, purchased_product, purchase_date, billing_amount, tax_amount, total_amount, plan_id, duration_value, duration_unit')
          .eq('id', invoiceRecord.id)
          .eq('user_id', user.id)
          .single(),
        supabase.from('profiles')
          .select('id, full_name, email, phone_number, company_name, country, city, address_line_1, address_line_2, pin_code, gst_number')
          .eq('id', user.id)
          .single(),
        supabase.rpc('user_get_company_billing_settings')
      ]);
      if (invoiceResult.error) throw invoiceResult.error;
      if (profileResult.error) throw profileResult.error;
      if (settingsResult.error) throw settingsResult.error;

      const invoice = invoiceResult.data;
      if (!invoice.invoice_number) throw new Error('The assigned invoice number is unavailable.');
      const plan = {
        name: invoice.purchased_product || subscription.plan_name || 'Unavailable',
        amount: invoice.billing_amount,
        price: invoice.billing_amount,
        duration_value: invoice.duration_value,
        duration_unit: invoice.duration_unit,
        duration_days: subscription.duration_days
      };
      const companySettings = settingsResult.data || {};
      const companyAddress = joinAddress([
        companySettings.company_address_line_1,
        companySettings.company_address_line_2,
        companySettings.company_city,
        companySettings.company_country,
        companySettings.company_pin_code
      ]);
      const profile = profileResult.data;
      const customerAddress = joinAddress([
        profile.address_line_1,
        profile.address_line_2,
        profile.city,
        profile.country,
        profile.pin_code
      ]);
      const data = {
        invoice,
        invoiceNumber: invoice.invoice_number,
        invoiceDate: invoice.purchase_date,
        amounts: calculateTaxInvoiceAmounts(invoice.billing_amount),
        companyAddress,
        customerAddress,
        profile,
        subscription,
        plan,
        companySettings
      };
      const fontBase64 = await loadDocumentPdfFont();
      const doc = generateInvoicePdf(data, fontBase64);
      if (downloadAfterOpen) saveUserBillingPdf(doc, 'invoice', invoice.invoice_number);
      const pdfUrl = URL.createObjectURL(doc.output('blob'));
      if (requestId !== billingDocumentRequestId.current) {
        URL.revokeObjectURL(pdfUrl);
        return;
      }
      setBillingDocument({
        type: 'invoice',
        invoiceId: invoice.id,
        data,
        pdfUrl,
        loading: false,
        error: '',
        downloadError: ''
      });
    } catch (error) {
      if (requestId !== billingDocumentRequestId.current) return;
      setBillingDocument((previous) => ({
        ...previous,
        loading: false,
        error: error.message || 'Could not load the invoice.',
        downloadError: ''
      }));
    }
  };

  const openUserReceipt = async (subscription, downloadAfterOpen = false) => {
    const requestId = ++billingDocumentRequestId.current;
    setBillingDocument({
      type: 'receipt',
      subscriptionId: subscription.subscription_id,
      loading: true,
      error: '',
      downloadError: ''
    });

    try {
      const { data: receiptData, error } = await supabase.rpc('user_get_subscription_receipt', {
        p_subscription_id: subscription.subscription_id
      });
      if (error) throw error;
      if (!receiptData?.payment?.manual_payment_confirmed || !receiptData.payment.receipt_number) {
        throw new Error('The confirmed receipt details are unavailable.');
      }
      const data = {
        ...receiptData,
        amounts: calculateTaxInvoiceAmounts(receiptData.payment.amount ?? receiptData.plan.amount)
      };
      const fontBase64 = await loadDocumentPdfFont();
      const doc = generateReceiptPdf(data, fontBase64);
      if (downloadAfterOpen) {
        const { data: currentReceipt, error: validationError } = await supabase.rpc('user_get_subscription_receipt', {
          p_subscription_id: subscription.subscription_id
        });
        if (validationError) throw validationError;
        if (currentReceipt?.payment?.receipt_number !== data.payment.receipt_number) {
          throw new Error('The receipt changed. Close and reopen it before downloading.');
        }
        saveUserBillingPdf(doc, 'receipt', data.payment.receipt_number);
      }
      const pdfUrl = URL.createObjectURL(doc.output('blob'));
      if (requestId !== billingDocumentRequestId.current) {
        URL.revokeObjectURL(pdfUrl);
        return;
      }
      setBillingDocument({
        type: 'receipt',
        subscriptionId: subscription.subscription_id,
        data,
        pdfUrl,
        loading: false,
        error: '',
        downloadError: ''
      });
    } catch (error) {
      if (requestId !== billingDocumentRequestId.current) return;
      setBillingDocument((previous) => ({
        ...previous,
        loading: false,
        error: error.message || 'Could not load the payment receipt.',
        downloadError: ''
      }));
    }
  };

  const closeUserBillingDocument = () => {
    billingDocumentRequestId.current += 1;
    setBillingDocument(null);
  };

  const downloadUserBillingDocument = async () => {
    if (!billingDocument?.data) return;
    setBillingDocumentDownloading(true);
    setBillingDocument((previous) => ({ ...previous, downloadError: '' }));

    try {
      let documentData = billingDocument.data;
      if (billingDocument.type === 'receipt') {
        const { data: verifiedReceipt, error } = await supabase.rpc('user_get_subscription_receipt', {
          p_subscription_id: billingDocument.subscriptionId
        });
        if (error) throw error;
        if (verifiedReceipt?.payment?.receipt_number !== documentData.payment.receipt_number) {
          throw new Error('The receipt changed. Close and reopen it before downloading.');
        }
        documentData = {
          ...verifiedReceipt,
          amounts: calculateTaxInvoiceAmounts(verifiedReceipt.payment.amount ?? verifiedReceipt.plan.amount)
        };
      } else {
        const { data: verifiedInvoice, error } = await supabase.from('invoices')
          .select('invoice_number')
          .eq('id', billingDocument.invoiceId)
          .eq('user_id', user.id)
          .single();
        if (error) throw error;
        if (verifiedInvoice.invoice_number !== documentData.invoiceNumber) {
          throw new Error('The invoice changed. Close and reopen it before downloading.');
        }
      }

      const fontBase64 = await loadDocumentPdfFont();
      const doc = billingDocument.type === 'invoice'
        ? generateInvoicePdf(documentData, fontBase64)
        : generateReceiptPdf(documentData, fontBase64);
      const number = billingDocument.type === 'invoice'
        ? documentData.invoiceNumber
        : documentData.payment.receipt_number;
      saveUserBillingPdf(doc, billingDocument.type, number);
    } catch (error) {
      setBillingDocument((previous) => ({
        ...previous,
        downloadError: error.message || 'Could not download the document.'
      }));
    } finally {
      setBillingDocumentDownloading(false);
    }
  };

  const handleResendVerification = async () => {
    setVerifying(true);
    setVerificationMessage('');
    try {
      await onResendVerification();
      setVerificationMessage('A verification link has been sent to your email.');
    } catch (error) {
      setVerificationMessage(error.message || 'Could not send the verification email.');
    } finally {
      setVerifying(false);
    }
  };

  useEffect(() => {
    if (!supabase || !user.id) return undefined;

    const sessionKey = `${sessionStorage.getItem('garmentcad-session-key') || crypto.randomUUID()}`;
    sessionStorage.setItem('garmentcad-session-key', sessionKey);
    const browser = navigator.userAgent;
    const deviceType = /Mobi|Android|iPhone|iPad/i.test(browser)
      ? (/iPad/i.test(browser) ? 'Tablet' : 'Mobile')
      : 'Desktop';

    const recordSession = async () => {
      await supabase.rpc('record_login_session', {
        p_session_key: sessionKey,
        p_device_name: navigator.platform || 'Unknown device',
        p_device_type: deviceType,
        p_operating_system: navigator.platform || 'Unknown',
        p_browser: browser,
        p_ip_address: null
      });
    };
    void recordSession();

    const keepAlive = window.setInterval(() => {
      void supabase.rpc('touch_login_session', { p_session_key: sessionKey });
    }, 5 * 60 * 1000);

    const endSession = () => {
      void supabase.rpc('end_login_session', { p_session_key: sessionKey });
    };
    window.addEventListener('beforeunload', endSession);

    return () => {
      window.clearInterval(keepAlive);
      window.removeEventListener('beforeunload', endSession);
    };
  }, [user.id]);

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setProfileMessage('');
    setProfileError('');
    if (!profileForm.fullName.trim()) {
      setProfileError('Full name is required.');
      return;
    }
    if (!profileForm.companyName.trim()) {
      setProfileError('Company name is required.');
      return;
    }
    if (!profileForm.country.trim()) {
      setProfileError('Country is required.');
      return;
    }
    if (!profileForm.city.trim()) {
      setProfileError('City is required.');
      return;
    }

    setProfileSaving(true);
    try {
      const { error: profileUpdateError } = await supabase
        .from('profiles')
        .update({
          full_name: profileForm.fullName.trim(),
          phone_number: profileForm.phoneNumber.trim() || null,
          company_name: profileForm.companyName.trim(),
          country: profileForm.country.trim(),
          city: profileForm.city.trim()
        })
        .eq('id', user.id);
      if (profileUpdateError) throw profileUpdateError;

      const { error: metadataError } = await supabase.auth.updateUser({
        data: {
          mobile_number: profileForm.phoneNumber.trim(),
          company_name: profileForm.companyName.trim(),
          country: profileForm.country.trim(),
          city: profileForm.city.trim()
        }
      });
      if (metadataError) throw metadataError;

      if (profileForm.email.trim().toLowerCase() !== user.email.toLowerCase()) {
        const { error: emailError } = await supabase.auth.updateUser({
          email: profileForm.email.trim().toLowerCase()
        });
        if (emailError) throw emailError;
        setProfileMessage('Profile saved. Confirm the email change through the link sent by Supabase.');
      } else {
        setProfileMessage('Profile updated successfully.');
      }
      setProfileEditing(false);
    } catch (error) {
      setProfileError(error.message || 'Could not update your profile.');
    } finally {
      setProfileSaving(false);
    }
  };

  const handleSaveProject = async (e) => {
    e.preventDefault();
    setProjectError('');
    if (!projectForm.projectName.trim()) {
      setProjectError('Project name is required.');
      return;
    }

    setIsSavingProject(true);
    try {
      const projectValues = {
        project_name: projectForm.projectName.trim(),
        description: projectForm.description.trim() || null,
        project_status: projectForm.projectStatus,
        project_type: projectForm.projectType,
        last_saved_at: new Date().toISOString()
      };
      const query = editingProjectId
        ? supabase
          .from('projects')
          .update(projectValues)
          .eq('id', editingProjectId)
          .eq('user_id', user.id)
        : supabase
          .from('projects')
          .insert({ ...projectValues, user_id: user.id });
      const { data, error } = await query
        .select('id, project_name, description, project_status, project_type, preview_path, file_path, created_at, updated_at, last_saved_at')
        .single();

      if (error) throw error;
      setDashboardData((current) => ({
        ...current,
        projects: [
          data,
          ...current.projects.filter((project) => project.id !== data.id)
        ].sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))
      }));
      setProjectForm({ projectName: '', description: '', projectStatus: 'draft', projectType: 'Garment Pattern' });
      setEditingProjectId(null);
    } catch (error) {
      setProjectError(error.message || 'Could not save this project.');
    } finally {
      setIsSavingProject(false);
    }
  };

  const handleDeleteProject = async (projectId) => {
    if (!window.confirm('Delete this project? This cannot be undone.')) return;
    setProjectError('');
    try {
      const { error } = await supabase
        .from('projects')
        .delete()
        .eq('id', projectId)
        .eq('user_id', user.id);
      if (error) throw error;

      setDashboardData((current) => ({
        ...current,
        projects: current.projects.filter((project) => project.id !== projectId)
      }));
      if (editingProjectId === projectId) {
        setEditingProjectId(null);
        setProjectForm({ projectName: '', description: '', projectStatus: 'draft', projectType: 'Garment Pattern' });
      }
    } catch (error) {
      setProjectError(error.message || 'Could not delete this project.');
      return;
    }
  };

  return (
    <>
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col font-sans">
      {/* Top Header */}
      <header className="bg-[#081A38] text-white border-b border-slate-800 px-6 py-3.5 flex items-center justify-between sticky top-0 z-30 shadow-md">
        <div className="flex items-center gap-4">
          <GarmentCADProLogo />
          <span className="hidden sm:inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-sky-500/20 text-sky-300 border border-sky-500/30">
            USER DASHBOARD (/user/dashboard)
          </span>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={onOpenBackendModal}
            className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors"
          >
            <FileCode2 className="w-3.5 h-3.5 text-sky-400" />
            RBAC API Spec
          </button>

          <div className="text-right hidden sm:block">
            <div className="text-xs font-semibold text-white">{user.fullName}</div>
            <div className="text-[11px] text-slate-400">{user.jobRole || 'User'} • {user.companyName}</div>
          </div>

          <button
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-white/10 hover:bg-rose-600/90 text-white transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </header>

      <div className="flex flex-1 flex-col lg:flex-row">
        {/* Final user sidebar navigation */}
        <aside className="w-full lg:w-64 bg-[#0A162B] text-slate-300 border-r border-slate-800 p-4 space-y-1 overflow-y-auto shrink-0 max-h-[calc(100vh-70px)]">
          <div className="px-3 py-2 text-[10px] font-mono uppercase tracking-widest text-slate-400 font-semibold">
            User Workspace
          </div>
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.name;
            return (
              <button
                key={item.name}
                onClick={() => setActiveTab(item.name)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-medium transition-colors text-left ${
                  isActive
                    ? 'bg-[#0B4DA2] text-white shadow-xs font-semibold'
                    : 'hover:bg-slate-800/70 text-slate-300 hover:text-white'
                }`}
              >
                <Icon className={`w-4 h-4 ${isActive ? 'text-white' : 'text-slate-400'}`} />
                <span>{item.name}</span>
              </button>
            );
          })}
        </aside>

        {/* User Main Content Area */}
        <main className="flex-1 p-6 lg:p-8 space-y-6 overflow-y-auto">
          {dashboardError && (
            <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
              Could not load dashboard data: {dashboardError}
            </div>
          )}
          {dashboardNotice && (
            <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              {dashboardNotice}
            </div>
          )}

          {!emailVerified && (
            <div className="bg-amber-50 border border-amber-200 px-6 py-3.5 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
              <div className="flex items-center gap-2.5 text-amber-900 text-xs sm:text-sm">
                <Mail className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  Email verification pending for <strong>{user.email}</strong>. Confirm your email to complete account setup.
                </span>
              </div>
              <button
                onClick={handleResendVerification}
                disabled={verifying}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white transition-colors shrink-0"
              >
                {verifying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />}
                Resend Verification Email
              </button>
              {verificationMessage && (
                <p role="status" className="text-xs text-amber-900">{verificationMessage}</p>
              )}
            </div>
          )}

          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-6 rounded-2xl border border-slate-200/90 shadow-xs">
            <div>
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full mb-2">
                <ShieldCheck className="w-3.5 h-3.5" />
                Verified User Role Session
              </div>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
                {activeTab}
              </h1>
              <p className="text-sm text-slate-500 mt-0.5">
                {[user.companyName, user.city, user.country].filter((value) => value && value !== '—').join(' • ') || 'Your Supabase account profile'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono bg-slate-100 border border-slate-200 px-3 py-2 rounded-xl text-slate-600">
                Profile Role: <strong className="text-slate-900">USER</strong>
              </span>
            </div>
          </div>

          {/* Dynamic User Views */}
          {activeTab === 'My Profile' && (
            <div className="bg-white rounded-2xl p-6 border border-slate-200/90 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-slate-900">Personal Profile</h3>
                {!profileEditing && (
                  <button
                    type="button"
                    onClick={() => {
                      setProfileForm({
                        fullName: user.fullName || '',
                        email: user.email || '',
                        phoneNumber: user.mobileNumber || '',
                        companyName: user.companyName || '',
                        country: user.country || '',
                        city: user.city || ''
                      });
                      setProfileEditing(true);
                      setProfileMessage('');
                      setProfileError('');
                    }}
                    className="px-3 py-2 rounded-lg bg-[#0B4DA2] text-white text-xs font-semibold"
                  >
                    Edit Profile
                  </button>
                )}
              </div>
              {profileMessage && <p role="status" className="text-xs text-emerald-700">{profileMessage}</p>}
              {profileError && <p role="alert" className="text-xs text-rose-700">{profileError}</p>}
              {profileEditing ? (
                <form onSubmit={handleSaveProfile} className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                  <label className="text-xs font-semibold text-slate-600">
                    Full Name
                    <input
                      value={profileForm.fullName}
                      maxLength={200}
                      onChange={(e) => setProfileForm({ ...profileForm, fullName: e.target.value })}
                      className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                    />
                  </label>
                  <label className="text-xs font-semibold text-slate-600">
                    Email Address
                    <input
                      type="email"
                      value={profileForm.email}
                      onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })}
                      className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                    />
                  </label>
                  <label className="text-xs font-semibold text-slate-600">
                    Phone Number
                    <input
                      type="tel"
                      value={profileForm.phoneNumber}
                      maxLength={40}
                      onChange={(e) => setProfileForm({ ...profileForm, phoneNumber: e.target.value })}
                      className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                    />
                  </label>
                  <label className="text-xs font-semibold text-slate-600">
                    Company Name
                    <input
                      value={profileForm.companyName}
                      maxLength={200}
                      onChange={(e) => setProfileForm({ ...profileForm, companyName: e.target.value })}
                      className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                    />
                  </label>
                  <label className="text-xs font-semibold text-slate-600">
                    Country
                    <input
                      value={profileForm.country}
                      maxLength={100}
                      onChange={(e) => setProfileForm({ ...profileForm, country: e.target.value })}
                      className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                    />
                  </label>
                  <label className="text-xs font-semibold text-slate-600">
                    City
                    <input
                      value={profileForm.city}
                      maxLength={100}
                      onChange={(e) => setProfileForm({ ...profileForm, city: e.target.value })}
                      className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                    />
                  </label>
                  <div className="sm:col-span-2 flex gap-2">
                    <button disabled={profileSaving} className="px-4 py-2 rounded-lg bg-[#0B4DA2] text-white text-xs font-semibold">
                      {profileSaving ? 'Saving…' : 'Save Changes'}
                    </button>
                    <button type="button" onClick={() => setProfileEditing(false)} className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold">
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-xs text-slate-400 font-semibold uppercase">Full Name</div>
                    <div className="font-bold text-slate-900 mt-1">{user.fullName}</div>
                  </div>
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-xs text-slate-400 font-semibold uppercase">Email Address</div>
                    <div className="font-bold text-slate-900 mt-1 font-mono">{user.email}</div>
                  </div>
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-xs text-slate-400 font-semibold uppercase">Phone Number</div>
                    <div className="font-bold text-slate-900 mt-1">{user.mobileNumber || 'Not provided'}</div>
                  </div>
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-xs text-slate-400 font-semibold uppercase">Company Name</div>
                    <div className="font-bold text-slate-900 mt-1">{user.companyName && user.companyName !== '—' ? user.companyName : 'Not provided'}</div>
                  </div>
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-xs text-slate-400 font-semibold uppercase">Country</div>
                    <div className="font-bold text-slate-900 mt-1">{user.country || 'Not provided'}</div>
                  </div>
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-xs text-slate-400 font-semibold uppercase">City</div>
                    <div className="font-bold text-slate-900 mt-1">{user.city || 'Not provided'}</div>
                  </div>
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-xs text-slate-400 font-semibold uppercase">Address Line 1</div>
                    <div className="font-bold text-slate-900 mt-1 break-words">{user.addressLine1 || 'Not provided'}</div>
                  </div>
                  {user.addressLine2 && (
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-xs text-slate-400 font-semibold uppercase">Address Line 2</div>
                      <div className="font-bold text-slate-900 mt-1 break-words">{user.addressLine2}</div>
                    </div>
                  )}
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-xs text-slate-400 font-semibold uppercase">PIN Code</div>
                    <div className="font-bold text-slate-900 mt-1">{user.pinCode || 'Not provided'}</div>
                  </div>
                  {user.gstNumber && (
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-xs text-slate-400 font-semibold uppercase">GST Number</div>
                      <div className="font-bold text-slate-900 mt-1 break-all">{user.gstNumber}</div>
                    </div>
                  )}
                  {user.invoiceNumber && (
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-xs text-slate-400 font-semibold uppercase">Invoice Number</div>
                      <div className="font-bold text-slate-900 mt-1 break-all">{user.invoiceNumber}</div>
                    </div>
                  )}
                  {user.receiptNumber && (
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-xs text-slate-400 font-semibold uppercase">Receipt Number</div>
                      <div className="font-bold text-slate-900 mt-1 break-all">{user.receiptNumber}</div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'Software Usage' && (
            <div className="bg-white rounded-2xl p-6 border border-slate-200/90 shadow-xs space-y-4">
              <h3 className="text-base font-semibold text-slate-900">Software Usage</h3>
              {dashboardLoading ? (
                <p className="text-sm text-slate-500">Loading subscription usage…</p>
              ) : !dashboardData.subscription ? (
                <p className="text-sm text-slate-500">No active subscription found.</p>
              ) : (
                <>
                  {(() => {
                    const subscription = dashboardData.subscription;
                    const now = new Date();
                    const start = subscription.start_date ? new Date(subscription.start_date) : null;
                    const end = subscription.end_date ? new Date(subscription.end_date) : null;
                    const calendar = getSubscriptionCalendarView(subscription, now);
                    const statusClass = calendar.isCurrent
                      ? calendar.daysRemaining <= 7
                        ? 'bg-amber-50 border-amber-200 text-amber-800'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-700';

                    return (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                            <div className="text-xs text-slate-500">Current Subscription Plan</div>
                            <div className="font-bold mt-1">{subscription.plan_name}</div>
                          </div>
                          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                            <div className="text-xs text-slate-500">Total Plan Duration</div>
                            <div className="font-bold mt-1">{calendar.totalDays || '—'} Days</div>
                          </div>
                          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                            <div className="text-xs text-slate-500">Plan Start Date</div>
                            <div className="font-bold mt-1">{start ? start.toLocaleDateString() : '—'}</div>
                          </div>
                          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                            <div className="text-xs text-slate-500">Plan Expiry Date</div>
                            <div className="font-bold mt-1">{end ? end.toLocaleDateString() : 'No expiry date'}</div>
                          </div>
                          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                            <div className="text-xs text-slate-500">Days Passed</div>
                            <div className="font-bold mt-1">{calendar.daysPassed} Days</div>
                          </div>
                          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                            <div className="text-xs text-slate-500">Days Remaining</div>
                            <div className="font-bold mt-1">{calendar.daysRemaining} Days</div>
                          </div>
                        </div>
                        <div className={`p-3 rounded-xl border text-xs ${statusClass}`}>
                          Subscription Status: <strong>{calendar.status}</strong>
                          {calendar.isCurrent && calendar.daysRemaining <= 7 && ` — ${calendar.daysRemaining} days remaining`}
                          {!calendar.isCurrent && ' — CAD access requires an eligible subscription period.'}
                        </div>
                      </>
                    );
                  })()}
                  <div className="space-y-2">
                    {dashboardData.usageLogs.map((log) => (
                      <div key={log.id} className="flex flex-wrap justify-between gap-2 p-3 rounded-lg border border-slate-200 text-xs">
                        <span className="text-slate-700">{log.activity_description || 'CAD session'}</span>
                        <span className="text-slate-500">
                          {new Date(log.session_start).toLocaleString()} · {log.duration_minutes} min
                          {!log.session_end && ' · In progress'}
                        </span>
                      </div>
                    ))}
                    {!dashboardData.usageLogs.length && (
                      <p className="text-sm text-slate-500">No usage sessions recorded.</p>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {activeTab === 'Subscription Plans' && (
            <div className="bg-white rounded-2xl p-6 border border-slate-200/90 shadow-xs">
              <h3 className="text-base font-semibold text-slate-900 mb-4">Current Subscribed Plan</h3>
              {dashboardLoading ? (
                <p className="text-sm text-slate-500">Loading subscription…</p>
              ) : dashboardData.subscription ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200"><span className="text-xs text-slate-500">Plan Name</span><div className="font-bold mt-1">{dashboardData.subscription.plan_name}</div></div>
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200"><span className="text-xs text-slate-500">Plan Duration</span><div className="font-bold mt-1">{dashboardData.subscription.duration_days || '—'} Days</div></div>
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200"><span className="text-xs text-slate-500">Subscription Status</span><div className="font-bold mt-1">{dashboardData.subscription.subscription_status}</div></div>
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200"><span className="text-xs text-slate-500">Subscription Start</span><div className="font-bold mt-1">{new Date(dashboardData.subscription.start_date).toLocaleDateString()}</div></div>
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200"><span className="text-xs text-slate-500">Subscription Expiry</span><div className="font-bold mt-1">{dashboardData.subscription.end_date ? new Date(dashboardData.subscription.end_date).toLocaleDateString() : 'No end date'}</div></div>
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-xs text-slate-500">Payment Status</span>
                    <div className={`font-bold mt-1 ${dashboardData.subscription.manual_payment_confirmed ? 'text-emerald-700' : 'text-amber-700'}`}>
                      {dashboardData.subscription.manual_payment_confirmed ? 'PAID' : 'PENDING'}
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-slate-500">No active subscription record found.</p>
              )}
            </div>
          )}

          {activeTab === 'Payment History' && (
            <div className="bg-white rounded-2xl p-6 border border-slate-200/90 shadow-xs space-y-4">
              <h3 className="text-base font-semibold text-slate-900">Payment History</h3>
              {dashboardLoading ? (
                <p className="text-sm text-slate-500">Loading payment records…</p>
              ) : dashboardData.payments.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[720px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 uppercase tracking-wide">
                        <th className="px-3 py-3 font-semibold">Plan Details</th>
                        <th className="px-3 py-3 font-semibold">Amount</th>
                        <th className="px-3 py-3 font-semibold">Payment Status</th>
                        <th className="px-3 py-3 font-semibold">Receipt</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {dashboardData.payments.map((payment) => {
                        const paid = Boolean(payment.manual_payment_confirmed);
                        const planDuration = payment.duration_value && payment.duration_unit
                          ? `${payment.duration_value} ${payment.duration_unit}`
                          : `${payment.duration_days || '—'} days`;
                        return (
                          <tr key={payment.subscription_id}>
                            <td className="px-3 py-4">
                              <div className="font-semibold text-slate-800">{payment.plan_name || 'Subscription plan'}</div>
                              <div className="mt-1 text-slate-500">{planDuration}</div>
                            </td>
                            <td className="px-3 py-4 font-semibold text-slate-800">{formatInr(payment.amount)}</td>
                            <td className="px-3 py-4">
                              <span className={`inline-flex rounded-full px-2.5 py-1 font-bold tracking-wide ${paid ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>
                                {paid ? 'PAID' : 'PENDING'}
                              </span>
                              {paid && payment.manual_payment_confirmed_at && (
                                <div className="mt-1 text-slate-500">
                                  {new Date(payment.manual_payment_confirmed_at).toLocaleDateString()}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-4">
                              {paid ? (
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    disabled={billingFallbackActive}
                                    onClick={() => openUserReceipt(payment)}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    <Eye className="h-3.5 w-3.5" />
                                    View Receipt
                                  </button>
                                  <button
                                    type="button"
                                    disabled={billingFallbackActive}
                                    onClick={() => openUserReceipt(payment, true)}
                                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B4DA2] px-3 py-2 font-semibold text-white hover:bg-[#083c80] disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                    Download Receipt PDF
                                  </button>
                                </div>
                              ) : (
                                <span className="text-slate-500">Receipt available after payment confirmation.</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-sm text-slate-500">No subscription or payment records found.</p>
              )}
            </div>
          )}

          {activeTab === 'Invoices' && (
            <div className="bg-white rounded-2xl p-6 border border-slate-200/90 shadow-xs space-y-3">
              <h3 className="text-base font-semibold text-slate-900">Invoices</h3>
              {dashboardLoading ? (
                <p className="text-sm text-slate-500">Loading invoices…</p>
              ) : dashboardData.invoices.length ? dashboardData.invoices.map((invoice) => (
                <div key={invoice.id} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 p-4 text-xs sm:grid-cols-2 lg:grid-cols-4 lg:items-center">
                  <div>
                    <span className="text-slate-400">Plan Details</span>
                    <div className="mt-1 font-bold text-slate-800">{invoice.purchased_product}</div>
                    <div className="mt-1 text-slate-500">
                      {invoice.duration_value && invoice.duration_unit
                        ? `${invoice.duration_value} ${invoice.duration_unit}`
                        : 'Subscription plan'}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-400">Invoice</span>
                    <div className="mt-1 break-all font-bold text-slate-800">{invoice.invoice_number}</div>
                  </div>
                  <div>
                    <span className="text-slate-400">Amount</span>
                    <div className="mt-1 font-bold text-slate-800">{formatInr(invoice.total_amount)}</div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={billingFallbackActive}
                      onClick={() => openUserInvoice(invoice)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      View Invoice
                    </button>
                    <button
                      type="button"
                      disabled={billingFallbackActive}
                      onClick={() => openUserInvoice(invoice, true)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B4DA2] px-3 py-2 font-semibold text-white hover:bg-[#083c80] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download Invoice PDF
                    </button>
                  </div>
                </div>
              )) : (
                <p className="text-sm text-slate-500">
                  {dashboardData.subscriptions.length
                    ? 'No invoice records are linked to your subscriptions yet.'
                    : 'No subscriptions or invoices found.'}
                </p>
              )}
            </div>
          )}

          {activeTab === 'Login Activity' && (
            <div className="bg-white rounded-2xl p-6 border border-slate-200/90 shadow-xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">Login Activity</h3>
                  <p className="text-xs text-slate-500 mt-1">Verified sessions recorded for this account</p>
                </div>
                <span className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-700">
                  {dashboardData.sessions.filter((session) => session.status === 'active').length} Active Devices
                </span>
              </div>
              {dashboardLoading ? (
                <p className="text-sm text-slate-500">Loading login sessions…</p>
              ) : dashboardData.sessions.length ? (
                <div className="space-y-3">
                  {dashboardData.sessions.map((session) => (
                    <div key={session.id} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-4 rounded-xl border border-slate-200 text-xs">
                      <div>
                        <div className="text-slate-400">Device</div>
                        <div className="font-bold text-slate-900 mt-1">{session.device_name || 'Unknown device'}</div>
                        <div className="text-slate-500 mt-1">{session.device_type || 'Type unavailable'} · {session.operating_system || 'OS unavailable'}</div>
                      </div>
                      <div>
                        <div className="text-slate-400">Browser</div>
                        <div className="font-bold text-slate-900 mt-1 break-all">{session.browser || 'Unavailable'}</div>
                        <div className="text-slate-500 mt-1">{session.ip_address || 'IP unavailable'}</div>
                      </div>
                      <div>
                        <div className="text-slate-400">Login</div>
                        <div className="font-bold text-slate-900 mt-1">{new Date(session.login_at).toLocaleString()}</div>
                        <div className="text-slate-500 mt-1">Last active: {new Date(session.last_active_at).toLocaleString()}</div>
                      </div>
                      <div className="sm:text-right">
                        <span className={`inline-flex px-2 py-1 rounded-full font-bold ${session.status === 'active' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
                          {session.status}
                        </span>
                        {session.status === 'active' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await supabase.rpc('end_login_session', { p_session_key: session.session_key });
                              setDashboardData((current) => ({
                                ...current,
                                sessions: current.sessions.map((item) => item.id === session.id
                                  ? { ...item, status: 'logged_out', logout_at: new Date().toISOString(), last_active_at: new Date().toISOString() }
                                  : item)
                              }));
                            }}
                            className="block sm:ml-auto mt-3 text-xs font-semibold text-rose-700"
                          >
                            Terminate Session
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-slate-500">No login activity has been recorded.</p>
              )}
            </div>
          )}

          {false && (
            <div className="bg-white rounded-2xl p-6 border border-slate-200/90 shadow-xs space-y-3">
              <h3 className="text-base font-semibold text-slate-900">CAD Workspace</h3>
              <form onSubmit={handleSaveProject} className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200">
                <input
                  type="text"
                  maxLength={200}
                  placeholder="Project name"
                  value={projectForm.projectName}
                  onChange={(e) => setProjectForm({ ...projectForm, projectName: e.target.value })}
                  className="px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  required
                />
                <select
                  value={projectForm.projectStatus}
                  onChange={(e) => setProjectForm({ ...projectForm, projectStatus: e.target.value })}
                  className="px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  <option value="draft">Draft</option>
                  <option value="in_progress">In progress</option>
                  <option value="completed">Completed</option>
                  <option value="archived">Archived</option>
                </select>
                <input
                  type="text"
                  maxLength={100}
                  placeholder="Project type"
                  value={projectForm.projectType}
                  onChange={(e) => setProjectForm({ ...projectForm, projectType: e.target.value })}
                  className="px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
                <textarea
                  maxLength={10000}
                  placeholder="Description (optional)"
                  value={projectForm.description}
                  onChange={(e) => setProjectForm({ ...projectForm, description: e.target.value })}
                  className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  rows={2}
                />
                <div className="sm:col-span-2 flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={isSavingProject}
                    className="px-4 py-2 rounded-lg bg-[#0B4DA2] text-white text-xs font-semibold disabled:opacity-60"
                  >
                    {isSavingProject ? 'Saving…' : editingProjectId ? 'Update Project' : 'Create Project'}
                  </button>
                  {editingProjectId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingProjectId(null);
                        setProjectForm({ projectName: '', description: '', projectStatus: 'draft', projectType: 'Garment Pattern' });
                      }}
                      className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold"
                    >
                      Cancel
                    </button>
                  )}
                  {projectError && <p role="alert" className="self-center text-xs text-rose-700">{projectError}</p>}
                </div>
              </form>
              {dashboardLoading ? (
                <p className="text-sm text-slate-500">Loading projects…</p>
              ) : dashboardData.projects.length ? dashboardData.projects.map((project) => (
                <div key={project.id} className="p-4 rounded-xl border border-slate-200">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="font-semibold text-sm text-slate-900">{project.project_name}</span>
                    <div className="flex items-center gap-3">
                      <span className="text-xs text-slate-500">{project.project_status}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingProjectId(project.id);
                          setProjectForm({
                            projectName: project.project_name,
                            description: project.description || '',
                            projectStatus: project.project_status,
                            projectType: project.project_type || 'Garment Pattern'
                          });
                          setProjectError('');
                        }}
                        className="text-xs font-semibold text-[#0B4DA2]"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteProject(project.id)}
                        className="text-xs font-semibold text-rose-700"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                  {project.description && <p className="text-xs text-slate-600 mt-2">{project.description}</p>}
                  <p className="text-[11px] text-slate-400 mt-2">
                    Updated {new Date(project.updated_at).toLocaleDateString()}
                  </p>
                </div>
              )) : (
                <p className="text-sm text-slate-500">No CAD projects found.</p>
              )}
            </div>
          )}

          {activeTab !== 'My Profile'
            && activeTab !== 'Software Usage'
            && activeTab !== 'Login Activity'
            && activeTab !== 'Subscription Plans'
            && activeTab !== 'Payment History'
            && activeTab !== 'Invoices' && (
            <div className="bg-white rounded-2xl p-12 text-center border border-slate-200/90 shadow-xs space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-blue-50 text-[#0B4DA2] flex items-center justify-center mx-auto">
                <Scissors className="w-6 h-6" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">User Module: {activeTab}</h3>
              <p className="text-sm text-slate-500 max-w-md mx-auto">
                {activeTab} data is not connected to a dashboard view yet.
              </p>
            </div>
          )}
        </main>
      </div>
    </div>
    {billingDocument && (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm sm:p-6"
        onClick={closeUserBillingDocument}
      >
        <section
          role="dialog"
          aria-modal="true"
          aria-label={billingDocument.type === 'invoice' ? 'Invoice Preview' : 'Receipt Preview'}
          className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
          onClick={(event) => event.stopPropagation()}
        >
          <header className="flex items-center justify-between gap-4 bg-[#081A38] px-4 py-3 text-white sm:px-6">
            <div>
              <h2 className="text-sm font-bold sm:text-base">
                {billingDocument.type === 'invoice' ? 'Invoice Preview' : 'Payment Receipt Preview'}
              </h2>
              <p className="mt-1 text-[11px] text-slate-300">
                {billingDocument.type === 'invoice'
                  ? billingDocument.data?.invoiceNumber || 'Loading invoice details…'
                  : billingDocument.data?.payment?.receipt_number || 'Loading receipt details…'}
              </p>
            </div>
            <button
              type="button"
              onClick={closeUserBillingDocument}
              className="rounded-lg p-2 text-slate-300 hover:bg-slate-700 hover:text-white"
              aria-label="Close preview"
            >
              <X className="h-5 w-5" />
            </button>
          </header>

          {billingDocument.loading ? (
            <div className="flex min-h-64 items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading secure document…
            </div>
          ) : billingDocument.error ? (
            <div role="alert" className="m-5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
              {billingDocument.error}
            </div>
          ) : (
            <iframe
              title={billingDocument.type === 'invoice' ? 'Invoice PDF preview' : 'Receipt PDF preview'}
              src={billingDocument.pdfUrl}
              className="min-h-[65vh] w-full flex-1 bg-slate-100"
            />
          )}

          {billingDocument.downloadError && (
            <p role="alert" className="px-5 pt-3 text-xs text-rose-700">
              {billingDocument.downloadError}
            </p>
          )}
          <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3 sm:px-6">
            <button
              type="button"
              onClick={closeUserBillingDocument}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-white"
            >
              Close
            </button>
            <button
              type="button"
              disabled={billingDocument.loading || Boolean(billingDocument.error) || billingDocumentDownloading}
              onClick={downloadUserBillingDocument}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0B4DA2] px-4 py-2 text-xs font-semibold text-white hover:bg-[#083c80] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {billingDocumentDownloading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {billingDocument.type === 'invoice' ? 'Download Invoice PDF' : 'Download Receipt PDF'}
            </button>
          </footer>
        </section>
      </div>
    )}
    </>
  );
};

// ============================================================================
// UNAUTHORIZED ACCESS PAGE (RBAC Violation Handler)
// ============================================================================
const UnauthorizedAccessPage = ({ user, onLogout }) => (
  <div className="min-h-screen bg-[#06132B] text-white flex flex-col items-center justify-center p-6 text-center">
    <div className="w-16 h-16 rounded-2xl bg-rose-500/20 border border-rose-500/40 flex items-center justify-center text-rose-400 mb-6">
      <ShieldAlert className="w-8 h-8" />
    </div>

    <span className="text-xs font-mono uppercase tracking-widest text-rose-400 font-semibold bg-rose-950/80 px-3 py-1 rounded-full border border-rose-800/60 mb-3">
      RBAC Security Violation • 403 Forbidden
    </span>

    <h1 className="text-3xl font-bold tracking-tight mb-2">Unauthorized Access Attempt</h1>
    <p className="text-slate-400 max-w-md text-sm leading-relaxed mb-8">
      Account <strong className="text-white">{user.email}</strong> is assigned role <strong className="text-white">{user.role}</strong>, which lacks administrative privileges required to access restricted admin routes.
    </p>

    <div className="flex flex-wrap gap-3 justify-center">
      <button
        onClick={onLogout}
        className="px-5 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold text-sm transition-colors cursor-pointer"
      >
        Sign Out & Switch Account
      </button>
    </div>
  </div>
);

// ============================================================================
// MAIN ROOT APP COMPONENT
// ============================================================================
export default function App() {
  const desktopLaunchParams = new URLSearchParams(window.location.search);
  const requestedDesktopState = desktopLaunchParams.get('wincad_state') || '';
  const desktopState = /^[A-Za-z0-9_-]{32,128}$/.test(requestedDesktopState)
    ? requestedDesktopState
    : '';
  const requestedAuthView = desktopLaunchParams.get('wincad_view');
  const dashboardHandoffCode = desktopLaunchParams.get('wincad_dashboard_code') || '';
  const isDashboardHandoff = requestedAuthView === 'dashboard'
    && Boolean(desktopState)
    && /^[A-Za-z0-9_-]{32,128}$/.test(dashboardHandoffCode);
  const isDesktopAuthFlow = Boolean(desktopState)
    && ['login', 'register'].includes(requestedAuthView);
  const [authView, setAuthView] = useState(
    isDesktopAuthFlow && requestedAuthView === 'register' ? 'signup' : 'signin'
  );
  const [desktopHandoffPending, setDesktopHandoffPending] = useState(false);
  const [desktopHandoffComplete, setDesktopHandoffComplete] = useState(false);
  const [showBackendModal, setShowBackendModal] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);
  const [hasSession, setHasSession] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState('');
  const [usersList, setUsersList] = useState([]);
  const [usersTotalCount, setUsersTotalCount] = useState(0);
  const [usersLoadError, setUsersLoadError] = useState('');
  const [usersLoading, setUsersLoading] = useState(false);
  const [adminData, setAdminData] = useState({
    projects: [],
    subscriptions: [],
    payments: [],
    invoices: [],
    sessions: [],
    usageLogs: [],
    plans: [],
    accessAudit: []
  });
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminRefreshVersion, setAdminRefreshVersion] = useState(0);
  const authRequestId = useRef(0);
  const dashboardHandoffPromise = useRef(null);
  const desktopAdminNoticeInFlight = useRef(false);
  const desktopRegistrationNoticeInFlight = useRef(false);
  const desktopAuthIntent = useRef(null);
  const refreshAdminData = () => setAdminRefreshVersion((version) => version + 1);

  const [signInForm, setSignInForm] = useState({ email: '', password: '', rememberMe: false });
  const [showSignInPass, setShowSignInPass] = useState(false);
  const [signInErrors, setSignInErrors] = useState({});
  const [signInAlert, setSignInAlert] = useState(null);
  const [canResendSignInConfirmation, setCanResendSignInConfirmation] = useState(false);
  const [isResendingSignInConfirmation, setIsResendingSignInConfirmation] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);

  // Registration form state
  const [regForm, setRegForm] = useState({
    fullName: '',
    email: '',
    mobileNumber: '',
    password: '',
    confirmPassword: '',
    companyName: '',
    companyType: 'Manufacturer',
    country: '',
    city: '',
    addressLine1: '',
    addressLine2: '',
    pinCode: '',
    gstNumber: '',
    jobRole: 'CAD Designer',
    experienceLevel: 'Intermediate',
    accountType: 'Business',
    agreeTerms: false
  });
  const [showRegPass, setShowRegPass] = useState(false);
  const [showRegConfirmPass, setShowRegConfirmPass] = useState(false);
  const [regErrors, setRegErrors] = useState({});
  const [regAlert, setRegAlert] = useState(null);
  const [isRegistering, setIsRegistering] = useState(false);

  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotError, setForgotError] = useState('');
  const [forgotSuccess, setForgotSuccess] = useState(false);
  const [isSendingReset, setIsSendingReset] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [passwordUpdateError, setPasswordUpdateError] = useState('');
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);
  const desktopHandoffInFlight = useRef(false);
  const logDesktopAuth = (stage) => {
    if (isDesktopAuthFlow && import.meta.env.DEV) {
      console.info(`[WinCAD auth] ${stage}`);
    }
  };

  const returnToWinCadAfterSignIn = async (session) => {
    if (!isDesktopAuthFlow || !session || desktopHandoffInFlight.current) return;
    logDesktopAuth('browser.handoff_started');
    desktopHandoffInFlight.current = true;
    setDesktopHandoffPending(true);
    setAuthError('');
    try {
      const response = await fetch('/api/wincad/handoffs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          accessToken: session.access_token,
          refreshToken: session.refresh_token,
          state: desktopState
        })
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || 'WinCAD could not verify this account.');
      }
      logDesktopAuth('browser.handoff_code_issued');
      if (!/^[A-Za-z0-9_-]{32,128}$/.test(result.code || '')) {
        throw new Error('The WinCAD handoff service returned an invalid one-time code.');
      }

      const callbackUrl = new URL(result.callbackUrl);
      if (callbackUrl.protocol !== 'http:'
        || callbackUrl.hostname !== '127.0.0.1'
        || callbackUrl.pathname !== '/auth/callback') {
        throw new Error('The WinCAD callback configuration is invalid.');
      }
      logDesktopAuth('browser.callback_post_started');
      await postWinCadCallback(callbackUrl, {
        code: result.code,
        state: desktopState
      }, 'Could not securely return to WinCAD.');
      logDesktopAuth('browser.callback_listener_acknowledged');
      setDesktopHandoffPending(false);
      setDesktopHandoffComplete(true);
      try {
        window.location.assign('wincad://activate');
        logDesktopAuth('browser.activation_protocol_requested');
      } catch (error) {
        logDesktopAuth(`browser.activation_protocol_failed_${error instanceof Error ? error.name : 'unknown'}`);
      }
    } catch (error) {
      logDesktopAuth(`browser.handoff_failed_${error instanceof Error ? error.name : 'unknown'}`);
      desktopHandoffInFlight.current = false;
      setDesktopHandoffPending(false);
      setAuthError(error.message || 'Could not securely return to WinCAD.');
    }
  };

  const postWinCadCallback = async (callbackUrl, payload, fallbackMessage) => {
    const response = await fetch(callbackUrl.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store',
      credentials: 'omit',
      mode: 'cors',
      referrerPolicy: 'no-referrer'
    });
    if (!response.ok) {
      let result = {};
      try {
        result = await response.json();
      } catch {
        result = {};
      }
      throw new Error(result.error || fallbackMessage);
    }
  };

  const notifyWinCadAdminLogin = async () => {
    if (!isDesktopAuthFlow || desktopAdminNoticeInFlight.current) return;
    desktopAdminNoticeInFlight.current = true;
    try {
      await notifyWinCadCallbackStatus(
        'admin-dashboard',
        'Could not notify WinCAD about the Admin sign-in.'
      );
    } catch (error) {
      desktopAdminNoticeInFlight.current = false;
      setAuthError(error.message || 'WinCAD could not be notified about the Admin sign-in.');
    }
  };

  const notifyWinCadCallbackStatus = async (status, fallbackMessage) => {
    const response = await fetch('/api/wincad/config', { cache: 'no-store' });
    const config = await response.json();
    if (!response.ok) {
      throw new Error(config.error || fallbackMessage);
    }

    const callbackUrl = new URL(config.callbackUrl);
    if (callbackUrl.protocol !== 'http:'
      || callbackUrl.hostname !== '127.0.0.1'
      || callbackUrl.pathname !== '/auth/callback') {
      throw new Error('The WinCAD callback configuration is invalid.');
    }
    await postWinCadCallback(callbackUrl, {
      state: desktopState,
      status
    }, fallbackMessage);
  };

  const notifyWinCadRegistrationPending = async () => {
    if (!isDesktopAuthFlow || desktopRegistrationNoticeInFlight.current) return;
    desktopRegistrationNoticeInFlight.current = true;
    try {
      await notifyWinCadCallbackStatus(
        'registration-pending',
        'Could not notify WinCAD that registration was submitted.'
      );
    } catch (error) {
      desktopRegistrationNoticeInFlight.current = false;
      setAuthError(error.message || 'WinCAD could not be notified that registration was submitted.');
    }
  };

  const syncAuthSession = async (session, { allowDesktopHandoff = false } = {}) => {
    const requestId = ++authRequestId.current;

    if (!session) {
      setCurrentUser(null);
      setHasSession(false);
      setAuthLoading(false);
      return;
    }

    if (isDesktopAuthFlow && !allowDesktopHandoff) {
      setCurrentUser(null);
      setHasSession(false);
      setAuthLoading(false);
      return;
    }

    try {
      logDesktopAuth('browser.profile_check_started');
      const { data: profile, error } = await supabase
        .from('profiles')
        .select('id, full_name, email, phone_number, company_name, country, city, address_line_1, address_line_2, pin_code, gst_number, invoice_number, receipt_number, invoice_number_assigned_at, receipt_number_assigned_at, role, software_access_status, approval_status, email_confirmed_at, approved_at, approved_by, rejected_at, rejected_by')
        .eq('id', session.user.id)
        .single();

      if (error) throw error;
      if (requestId !== authRequestId.current) return;

      const emailConfirmed = Boolean(session.user.email_confirmed_at || session.user.confirmed_at);
      const role = String(profile.role || '').toUpperCase();
      const softwareAccessStatus = String(profile.software_access_status || '').toUpperCase();
      const blockedMessage = !emailConfirmed
        ? 'Please confirm your email address before accessing GarmentCAD Pro.'
        : profile.approval_status === 'REJECTED'
          ? 'Your account registration has been rejected. Please contact the administrator for further assistance.'
          : profile.approval_status !== 'APPROVED'
            ? 'Your email has been verified. Your account is waiting for administrator approval.'
            : !['ADMIN', 'USER'].includes(role)
              ? 'This account does not have an authorized GarmentCAD role.'
              : role === 'USER' && !['ACTIVE', 'PAUSED'].includes(softwareAccessStatus)
                ? 'This account does not have active WinCAD software access. Contact an administrator.'
                : '';
      if (blockedMessage) {
        logDesktopAuth('browser.profile_check_denied');
        setCurrentUser(null);
        setHasSession(false);
        setAuthLoading(false);
        setAuthError(blockedMessage);
        const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' });
        if (signOutError) {
          setAuthError(`${blockedMessage} Could not clear the local session: ${signOutError.message}`);
        }
        return blockedMessage;
      }

      const metadata = session.user.user_metadata || {};
      logDesktopAuth(`browser.profile_check_passed_role_${role.toLowerCase()}`);
      setAuthError('');
      setCurrentUser({
        id: profile.id,
        fullName: profile.full_name || profile.email,
        email: profile.email,
        role,
        mobileNumber: profile.phone_number || metadata.mobile_number || '',
        companyName: profile.company_name || metadata.company_name || '—',
        companyType: metadata.company_type || '',
        country: profile.country || metadata.country || '',
        city: profile.city || metadata.city || '',
        addressLine1: profile.address_line_1 || metadata.address_line_1 || '',
        addressLine2: profile.address_line_2 || metadata.address_line_2 || '',
        pinCode: profile.pin_code || metadata.pin_code || '',
        gstNumber: profile.gst_number || metadata.gst_number || '',
        invoiceNumber: profile.invoice_number || '',
        receiptNumber: profile.receipt_number || '',
        invoiceNumberAssignedAt: profile.invoice_number_assigned_at || null,
        receiptNumberAssignedAt: profile.receipt_number_assigned_at || null,
        softwareAccessStatus,
        jobRole: metadata.job_role || '',
        experienceLevel: metadata.experience_level || '',
        accountType: metadata.account_type || '',
        isEmailVerified: emailConfirmed,
        approvalStatus: profile.approval_status,
        approvedAt: profile.approved_at || null,
        approvedBy: profile.approved_by || null,
        rejectedAt: profile.rejected_at || null,
        rejectedBy: profile.rejected_by || null
      });
      setHasSession(true);
      setAuthLoading(false);
      if (isDesktopAuthFlow && allowDesktopHandoff && role === 'USER' && softwareAccessStatus === 'ACTIVE') {
        await returnToWinCadAfterSignIn(session);
      } else if (isDesktopAuthFlow && allowDesktopHandoff && role === 'ADMIN') {
        void notifyWinCadAdminLogin();
      }
      return role;
    } catch (error) {
      if (requestId !== authRequestId.current) return;
      logDesktopAuth(`browser.profile_check_failed_${error instanceof Error ? error.name : 'unknown'}`);
      setCurrentUser(null);
      setHasSession(false);
      setAuthError(
        getSupabaseAuthErrorMessage(
          error,
          `Could not load your profile from Supabase: ${error.message}`
        )
      );
      setAuthLoading(false);
      return '';
    }
  };

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setAuthError('Supabase is not configured. Add your project URL and anon/publishable key to .env.local, then restart Vite.');
      setAuthLoading(false);
      return undefined;
    }

    let active = true;
    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        setAuthView('updatePassword');
        setPasswordUpdateError('');
      }
      const allowDesktopHandoff = !isDesktopAuthFlow
        || (event === 'SIGNED_IN' && desktopAuthIntent.current === 'login');
      window.setTimeout(() => {
        if (active) void syncAuthSession(session, { allowDesktopHandoff });
      }, 0);
    });

    const initializeSession = async () => {
      try {
        if (isDashboardHandoff) {
          if (!dashboardHandoffPromise.current) {
            dashboardHandoffPromise.current = (async () => {
              window.history.replaceState({}, '', window.location.pathname);
              const response = await fetch('/api/wincad/handoffs/exchange', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                cache: 'no-store',
                body: JSON.stringify({ code: dashboardHandoffCode, state: desktopState })
              });
              const result = await response.json();
              if (!response.ok) {
                throw new Error(result.error || 'The WinCAD dashboard link expired or was already used.');
              }
              if (typeof result.access_token !== 'string' || typeof result.refresh_token !== 'string') {
                throw new Error('The WinCAD dashboard handoff did not contain a valid session.');
              }

              const { data, error } = await supabase.auth.setSession({
                access_token: result.access_token,
                refresh_token: result.refresh_token
              });
              if (error) throw error;
              if (!data.session) throw new Error('Supabase did not restore the dashboard session.');
              return data.session;
            })();
          }
          const dashboardSession = await dashboardHandoffPromise.current;
          if (active) await syncAuthSession(dashboardSession);
          return;
        }

        const { data, error } = await supabase.auth.getSession();
        if (!active) return;
        if (error) {
          setAuthError(`Could not restore your Supabase session: ${error.message}`);
          setAuthLoading(false);
          return;
        }
        void syncAuthSession(data.session);
      } catch (error) {
        if (!active) return;
        setAuthError(`Could not securely open the User Dashboard: ${error.message}`);
        setAuthLoading(false);
      }
    };
    void initializeSession();

    return () => {
      active = false;
      authRequestId.current += 1;
      authListener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!supabase || currentUser?.role !== 'ADMIN') {
      setUsersList([]);
      setUsersTotalCount(0);
      setUsersLoadError('');
      setUsersLoading(false);
      setAdminData({ projects: [], subscriptions: [], payments: [], invoices: [], sessions: [], usageLogs: [], plans: [], accessAudit: [] });
      return undefined;
    }

    let cancelled = false;
    const loadUsers = async () => {
      setUsersLoading(true);
      setAdminLoading(true);
      try {
        const { data, error, count } = await supabase
          .from('profiles')
          .select('id, full_name, email, phone_number, company_name, country, city, address_line_1, address_line_2, pin_code, gst_number, invoice_number, receipt_number, invoice_number_assigned_at, receipt_number_assigned_at, role, created_at, software_access_status, software_access_reason, software_access_updated_at, approval_status, email_confirmed_at, approved_at, approved_by, rejected_at, rejected_by', { count: 'exact' })
          .order('created_at', { ascending: false });

        if (cancelled) return;
        if (error) throw error;

        setUsersLoadError('');
        setUsersTotalCount(count ?? data.length);
        setUsersList(data.map((profile) => ({
          id: profile.id,
          fullName: profile.full_name || profile.email,
          email: profile.email,
          phoneNumber: profile.phone_number || '',
          companyName: profile.company_name || '',
          country: profile.country || '',
          city: profile.city || '',
          addressLine1: profile.address_line_1 || '',
          addressLine2: profile.address_line_2 || '',
          pinCode: profile.pin_code || '',
          gstNumber: profile.gst_number || '',
          invoiceNumber: profile.invoice_number || '',
          receiptNumber: profile.receipt_number || '',
          invoiceNumberAssignedAt: profile.invoice_number_assigned_at || null,
          receiptNumberAssignedAt: profile.receipt_number_assigned_at || null,
          role: profile.role.toUpperCase(),
          softwareAccessStatus: profile.software_access_status || 'ACTIVE',
          softwareAccessReason: profile.software_access_reason || '',
          softwareAccessUpdatedAt: profile.software_access_updated_at,
          approvalStatus: profile.approval_status || 'PENDING',
          emailConfirmedAt: profile.email_confirmed_at || null,
          approvedAt: profile.approved_at || null,
          approvedBy: profile.approved_by || null,
          rejectedAt: profile.rejected_at || null,
          rejectedBy: profile.rejected_by || null,
          createdAt: profile.created_at
        })));
        const [projectsResult, subscriptionsResult, paymentsResult, invoicesResult, sessionsResult, usageLogsResult, plansResult, accessAuditResult] = await Promise.all([
          supabase.from('projects').select('id, user_id, project_name, project_status, project_type, created_at, updated_at').order('updated_at', { ascending: false }).limit(200),
          supabase.from('subscriptions').select('id, user_id, plan_id, plan_name, duration_days, subscription_status, payment_status, start_date, end_date, manual_payment_confirmed, manual_payment_confirmed_at, manual_payment_confirmed_by, created_at').order('created_at', { ascending: false }).limit(1000),
          supabase.from('payments').select('id, user_id, subscription_id, amount, currency, payment_status, payment_method, transaction_id, transaction_reference, subscription_period, payment_date, created_at').order('payment_date', { ascending: false }).limit(200),
          supabase.from('invoices').select('id, user_id, payment_id, invoice_number, purchased_product, purchase_date, customer_name, customer_email, billing_amount, tax_amount, total_amount, payment_status, plan_id, duration_value, duration_unit, created_at').order('created_at', { ascending: false }).limit(200),
          supabase.from('user_login_sessions').select('id, user_id, device_name, device_type, operating_system, browser, ip_address, login_at, last_active_at, logout_at, status').order('login_at', { ascending: false }).limit(200),
          supabase.from('usage_logs').select('id, user_id, subscription_id, session_start, session_end, duration_minutes, activity_description').order('session_start', { ascending: false }).limit(1000),
          supabase.from('subscription_plans').select('id, name, duration_days, duration_value, duration_unit, price, amount, currency, is_active, status, created_at, updated_at').order('created_at', { ascending: false }).limit(200),
          supabase.from('software_access_audit').select('id, user_id, admin_id, action, reason, created_at').order('created_at', { ascending: false }).limit(200)
        ]);
        const adminError = [projectsResult, subscriptionsResult, paymentsResult, invoicesResult, sessionsResult, usageLogsResult, plansResult, accessAuditResult].find((result) => result.error);
        if (adminError) throw adminError.error;
        setAdminData({
          projects: projectsResult.data || [],
          subscriptions: subscriptionsResult.data || [],
          payments: paymentsResult.data || [],
          invoices: invoicesResult.data || [],
          sessions: sessionsResult.data || [],
          usageLogs: usageLogsResult.data || [],
          plans: plansResult.data || [],
          accessAudit: accessAuditResult.data || []
        });
      } catch (error) {
        if (cancelled) return;
        setUsersLoadError(
          getSupabaseAuthErrorMessage(error, 'Could not load profiles.')
        );
        setUsersList([]);
        setUsersTotalCount(0);
      } finally {
        if (!cancelled) setUsersLoading(false);
        if (!cancelled) setAdminLoading(false);
      }
    };

    void loadUsers();
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id, currentUser?.role, adminRefreshVersion]);

  useEffect(() => {
    if (!supabase || currentUser?.role !== 'ADMIN') return undefined;
    const channel = supabase
      .channel('garmentcad-admin-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'subscription_plans' }, refreshAdminData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payments' }, refreshAdminData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'subscriptions' }, refreshAdminData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, refreshAdminData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'usage_logs' }, refreshAdminData)
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [currentUser?.id, currentUser?.role]);

  // Password strength evaluator
  const passwordStrength = useMemo(() => {
    const pw = regForm.password;
    if (!pw) return { score: 0, label: '', color: 'bg-slate-200' };
    let score = 0;
    if (pw.length >= 8) score++;
    if (/[A-Z]/.test(pw)) score++;
    if (/[0-9]/.test(pw)) score++;
    if (/[^A-Za-z0-9]/.test(pw)) score++;

    if (score <= 1) return { score: 1, label: 'Weak', color: 'bg-rose-500' };
    if (score === 2) return { score: 2, label: 'Fair', color: 'bg-amber-500' };
    if (score === 3) return { score: 3, label: 'Strong', color: 'bg-sky-500' };
    return { score: 4, label: 'Enterprise Grade', color: 'bg-emerald-500' };
  }, [regForm.password]);

  const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const isValidPhone = (phone) => /^\+?[\d\s\-().]{7,20}$/.test(phone.trim());
  const updateRegField = (field, value) => {
    setRegForm((previous) => ({ ...previous, [field]: value }));
    setRegErrors((previous) => {
      if (!previous[field]) return previous;
      const next = { ...previous };
      delete next[field];
      return next;
    });
    setRegAlert(null);
  };

  const handleSignIn = async (e) => {
    e.preventDefault();
    setSignInAlert(null);
    setCanResendSignInConfirmation(false);
    setAuthError('');
    if (!supabase) {
      setSignInAlert({ type: 'error', message: 'Configure Supabase in .env.local before signing in.' });
      return;
    }
    const emailToUse = signInForm.email;
    const passToUse = signInForm.password;

    const errors = {};
    if (!emailToUse.trim()) {
      errors.email = 'Email address is required.';
    } else if (!isValidEmail(emailToUse)) {
      errors.email = 'Enter a valid corporate email address.';
    }
    if (!passToUse) {
      errors.password = 'Password is required.';
    }

    setSignInErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setIsSigningIn(true);
    try {
      if (isDesktopAuthFlow) desktopAuthIntent.current = 'login';
      logDesktopAuth('browser.supabase_login_submitted');
      const { data, error } = await supabase.auth.signInWithPassword({
        email: emailToUse.trim().toLowerCase(),
        password: passToUse
      });
      if (error) throw error;
      logDesktopAuth('browser.supabase_login_succeeded');
      const accessResult = await syncAuthSession(data.session, { allowDesktopHandoff: true });
      if (accessResult && !['ADMIN', 'USER'].includes(accessResult)) {
        setSignInAlert({
          type: 'error',
          message: accessResult
        });
      }
    } catch (err) {
      logDesktopAuth(`browser.supabase_login_failed_${err instanceof Error ? err.name : 'unknown'}`);
      const emailNotConfirmed = err?.code === 'email_not_confirmed'
        || /email not confirmed/i.test(err?.message || '');
      setCanResendSignInConfirmation(emailNotConfirmed);
      setSignInAlert({
        type: 'error',
        message: getSupabaseAuthErrorMessage(err, 'Sign in failed.')
      });
    } finally {
      if (isDesktopAuthFlow) desktopAuthIntent.current = null;
      setIsSigningIn(false);
    }
  };

  const handleSignInResendConfirmation = async () => {
    if (!supabase || !isValidEmail(signInForm.email)) {
      setSignInAlert({ type: 'error', message: 'Enter a valid email address first.' });
      return;
    }
    setIsResendingSignInConfirmation(true);
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: signInForm.email.trim().toLowerCase(),
        options: { emailRedirectTo: window.location.origin }
      });
      if (error) throw error;
      setCanResendSignInConfirmation(false);
      setSignInAlert({
        type: 'success',
        message: 'A new email confirmation link has been sent. Confirm your email before signing in.'
      });
    } catch (error) {
      setSignInAlert({
        type: 'error',
        message: getSupabaseAuthErrorMessage(error, 'Could not resend the confirmation email.')
      });
    } finally {
      setIsResendingSignInConfirmation(false);
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    setRegAlert(null);
    if (!supabase) {
      setRegAlert({ type: 'error', message: 'Configure Supabase in .env.local before creating an account.' });
      return;
    }

    const errors = {};
    if (!regForm.fullName.trim()) errors.fullName = 'Full name is required.';
    if (!regForm.email.trim() || !isValidEmail(regForm.email)) errors.email = 'Valid email required.';
    if (!regForm.mobileNumber.trim() || !isValidPhone(regForm.mobileNumber)) errors.mobileNumber = 'Valid mobile number required.';
    if (!regForm.password || regForm.password.length < 8) errors.password = 'Min 8 characters required.';
    if (regForm.confirmPassword !== regForm.password) errors.confirmPassword = 'Passwords do not match.';
    if (!regForm.companyName.trim()) errors.companyName = 'Company name required.';
    if (!regForm.country.trim()) errors.country = 'Country required.';
    if (!regForm.city.trim()) errors.city = 'City required.';
    if (!regForm.addressLine1.trim()) errors.addressLine1 = 'Address Line 1 is required.';
    if (!regForm.pinCode.trim()) {
      errors.pinCode = 'PIN Code is required.';
    } else if (!isValidPostalCode(regForm.pinCode, regForm.country)) {
      errors.pinCode = `Enter a valid postal code for ${regForm.country.trim()}.`;
    }
    if (regForm.gstNumber.trim() && isIndiaCountry(regForm.country) && !isValidIndianGstNumber(regForm.gstNumber)) {
      errors.gstNumber = 'Enter a valid 15-character Indian GST number.';
    }
    if (!regForm.agreeTerms) errors.agreeTerms = 'Must accept terms.';

    setRegErrors(errors);
    if (Object.keys(errors).length > 0) {
      setRegAlert({ type: 'error', message: 'Please correct highlighted registration fields.' });
      return;
    }

    setIsRegistering(true);
    try {
      const { data: numberingReady, error: numberingError } = await supabase.rpc(
        'registration_document_numbering_ready'
      );
      if (numberingError) throw numberingError;
      if (!numberingReady) {
        throw new Error('Registration is unavailable until an Admin saves invoice and receipt prefixes in Settings.');
      }

      if (isDesktopAuthFlow) desktopAuthIntent.current = 'register';
      const { data, error } = await supabase.auth.signUp({
        email: regForm.email.trim().toLowerCase(),
        password: regForm.password,
        options: {
          emailRedirectTo: window.location.origin,
          data: {
            full_name: regForm.fullName.trim(),
            mobile_number: regForm.mobileNumber.trim(),
            company_name: regForm.companyName.trim(),
            company_type: regForm.companyType,
            country: regForm.country.trim(),
            city: regForm.city.trim(),
            address_line_1: regForm.addressLine1.trim(),
            address_line_2: regForm.addressLine2.trim() || null,
            pin_code: regForm.pinCode.trim(),
            gst_number: regForm.gstNumber.trim().toUpperCase() || null,
            job_role: regForm.jobRole,
            experience_level: regForm.experienceLevel,
            account_type: regForm.accountType
          }
        }
      });
      if (error) throw error;

      if (data.session) {
        await supabase.auth.signOut({ scope: 'local' });
      }
      setAuthView('signin');
      setSignInForm((previous) => ({
        ...previous,
        email: regForm.email.trim().toLowerCase(),
        password: ''
      }));
      setSignInAlert({
        type: 'success',
        message: isDesktopAuthFlow
          ? 'Registration submitted. Confirm your email and wait for an administrator to approve your account. Then choose Log In in WinCAD. Registration does not grant CAD access.'
          : 'Account created with Pending Approval. Confirm your email, then wait for an administrator to approve your account before signing in.'
      });
      setAuthError('');
      await notifyWinCadRegistrationPending();
    } catch (err) {
      setRegAlert({ type: 'error', message: getSupabaseAuthErrorMessage(err, 'Registration failed.') });
    } finally {
      if (isDesktopAuthFlow) desktopAuthIntent.current = null;
      setIsRegistering(false);
    }
  };

  const handleLogout = async () => {
    try {
      const sessionKey = sessionStorage.getItem('garmentcad-session-key');
      if (sessionKey) await supabase.rpc('end_login_session', { p_session_key: sessionKey });
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      setAuthView('signin');
    } catch (error) {
      setAuthError(`Could not sign out: ${error.message}`);
    }
  };

  const handlePasswordResetRequest = async (e) => {
    e.preventDefault();
    setForgotError('');
    if (!supabase) {
      setForgotError('Configure Supabase in .env.local before requesting a password reset.');
      return;
    }
    if (!isValidEmail(forgotEmail)) {
      setForgotError('Enter a valid email address.');
      return;
    }

    setIsSendingReset(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(forgotEmail.trim(), {
        redirectTo: window.location.origin
      });
      if (error) throw error;
      setForgotSuccess(true);
    } catch (error) {
      setForgotError(getSupabaseAuthErrorMessage(error, 'Could not send the password reset email.'));
    } finally {
      setIsSendingReset(false);
    }
  };

  const handlePasswordUpdate = async (e) => {
    e.preventDefault();
    setPasswordUpdateError('');
    if (!supabase) {
      setPasswordUpdateError('Supabase is not configured.');
      return;
    }
    if (newPassword.length < 8) {
      setPasswordUpdateError('Password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordUpdateError('Passwords do not match.');
      return;
    }

    setIsUpdatingPassword(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) throw signOutError;
      setAuthView('signin');
      setSignInAlert({ type: 'success', message: 'Password updated. Sign in with your new password.' });
      setNewPassword('');
      setConfirmNewPassword('');
    } catch (error) {
      setPasswordUpdateError(error.message || 'Could not update the password.');
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  const handleResendVerification = async () => {
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: currentUser.email
    });
    if (error) throw new Error(getSupabaseAuthErrorMessage(error, 'Could not send the verification email.'));
  };

  // =========================================================================
  // AUTOMATIC ROLE-BASED ROUTING & REDIRECTION AFTER AUTHENTICATION
  // =========================================================================
  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100 text-slate-700">
        <div className="flex items-center gap-3 text-sm font-medium">
          <Loader2 className="w-5 h-5 animate-spin text-[#0B4DA2]" />
          Connecting to Supabase...
        </div>
      </div>
    );
  }

  if (desktopHandoffPending) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100 text-slate-700">
        <div className="text-sm font-medium">Returning securely to WinCAD…</div>
      </div>
    );
  }

  if (desktopHandoffComplete) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100 text-slate-700 p-6 text-center">
        <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-lg">
          <h1 className="text-2xl font-bold text-slate-900">Sign-in handoff sent</h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-600">
            WinCAD received your sign-in handoff. No further action is needed here; you can leave this tab open or close it.
          </p>
        </div>
      </div>
    );
  }

  if (currentUser && hasSession && authView !== 'updatePassword') {
    if (currentUser.role === 'ADMIN') {
      return (
        <>
          <AdminDashboard
            user={currentUser}
            usersList={usersList}
            usersTotalCount={usersTotalCount}
            usersLoadError={usersLoadError}
            usersLoading={usersLoading}
            adminData={adminData}
            adminLoading={adminLoading}
            onLogout={handleLogout}
            onOpenBackendModal={() => setShowBackendModal(true)}
            onRefreshAdminData={refreshAdminData}
          />
          {authError && <div role="alert" className="fixed bottom-4 right-4 z-40 max-w-md rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800">{authError}</div>}
          <BackendArchitectureModal isOpen={showBackendModal} onClose={() => setShowBackendModal(false)} />
        </>
      );
    }

    if (currentUser.role === 'USER') {
      if (currentUser.softwareAccessStatus === 'PAUSED') {
        return (
          <div className="min-h-screen bg-[#06132B] text-white flex flex-col items-center justify-center p-6 text-center">
            <div className="w-16 h-16 rounded-2xl bg-rose-500/20 border border-rose-500/40 flex items-center justify-center text-rose-400 mb-6">
              <LockKeyhole className="w-8 h-8" />
            </div>
            <span className="text-xs font-mono uppercase tracking-widest text-rose-400 font-semibold bg-rose-950/80 px-3 py-1 rounded-full border border-rose-800/60 mb-3">
              Software Access Paused
            </span>
            <h1 className="text-3xl font-bold tracking-tight mb-2">Your CAD access is temporarily paused</h1>
            <p className="text-slate-400 max-w-md text-sm leading-relaxed mb-8">
              Contact an administrator to restore access. Subscription and account changes cannot bypass this restriction.
            </p>
            <button onClick={handleLogout} className="px-5 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 font-semibold text-sm">
              Sign Out
            </button>
          </div>
        );
      }
      return (
        <>
          <UserDashboard
            user={currentUser}
            onLogout={handleLogout}
            onResendVerification={handleResendVerification}
            onOpenBackendModal={() => setShowBackendModal(true)}
          />
          {authError && <div role="alert" className="fixed bottom-4 right-4 z-40 max-w-md rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800">{authError}</div>}
          <BackendArchitectureModal isOpen={showBackendModal} onClose={() => setShowBackendModal(false)} />
        </>
      );
    }

    // Fallback if role is unrecognized
    return (
      <UnauthorizedAccessPage
        user={currentUser}
        onLogout={handleLogout}
      />
    );
  }

  // =========================================================================
  // UNIFIED SPLIT-SCREEN AUTHENTICATION PAGE
  // =========================================================================
  return (
    <div className="min-h-screen w-full bg-[#F1F5F9] text-slate-900 flex flex-col lg:flex-row font-sans antialiased selection:bg-[#0B3B8C] selection:text-white overflow-x-hidden">
      {/* Left Branding & Showcase Panel */}
      <aside className="w-full lg:w-[52%] xl:w-[53%] bg-gradient-to-br from-[#081A3A] via-[#0A224A] to-[#06132B] text-white flex flex-col justify-between relative overflow-hidden shrink-0">
        <div className="hidden sm:block absolute inset-0 z-0 opacity-95">
          <AtelierStudioScene />
        </div>
        <div
          className="hidden sm:block absolute inset-0 z-0 pointer-events-none"
          style={{
            background: 'linear-gradient(90deg, rgba(6,19,43,0.96) 0%, rgba(8,25,56,0.86) 48%, rgba(8,25,56,0.18) 100%)'
          }}
        />

        <div className="relative z-10 px-6 pt-7 sm:px-12 sm:pt-10 flex items-center justify-between">
          <GarmentCADProLogo />
          <button
            type="button"
            onClick={() => setShowBackendModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/15 hover:bg-white/20 text-white border border-white/20 backdrop-blur-xs transition-colors cursor-pointer"
          >
            <FileCode2 className="w-3.5 h-3.5 text-sky-400" />
            <span className="hidden xl:inline">RBAC API Spec</span>
          </button>
        </div>

        <div className="relative z-10 px-6 py-10 sm:px-12 sm:my-auto max-w-xl">
          <h1 className="text-4xl sm:text-5xl xl:text-[52px] font-bold tracking-tight text-white leading-[1.12]">
            Precision in
            <br />
            Every <span className="text-[#2B7FFF]">Pattern.</span>
          </h1>

          <p className="mt-5 text-base sm:text-[17px] text-slate-200/90 leading-relaxed max-w-md font-normal">
            Streamline your garment design, pattern development, grading, and production workflow with intelligent CAD technology.
          </p>

          <div className="mt-9 space-y-4">
            <div className="flex items-center gap-4">
              <div className="w-11 h-11 rounded-full border border-[#2B7FFF]/70 bg-[#0B2552]/70 flex items-center justify-center text-[#3B82F6] shrink-0 shadow-[0_0_15px_rgba(43,127,255,0.18)]">
                <PenTool className="w-5 h-5" />
              </div>
              <span className="text-[15px] font-medium text-white tracking-wide">Advanced Pattern Making</span>
            </div>

            <div className="flex items-center gap-4">
              <div className="w-11 h-11 rounded-full border border-[#2B7FFF]/70 bg-[#0B2552]/70 flex items-center justify-center text-[#3B82F6] shrink-0 shadow-[0_0_15px_rgba(43,127,255,0.18)]">
                <Layers className="w-5 h-5" />
              </div>
              <span className="text-[15px] font-medium text-white tracking-wide">Intelligent Pattern Grading</span>
            </div>

            <div className="flex items-center gap-4">
              <div className="w-11 h-11 rounded-full border border-[#2B7FFF]/70 bg-[#0B2552]/70 flex items-center justify-center text-[#3B82F6] shrink-0 shadow-[0_0_15px_rgba(43,127,255,0.18)]">
                <Ruler className="w-5 h-5" />
              </div>
              <span className="text-[15px] font-medium text-white tracking-wide">Smart Marker Optimization</span>
            </div>
          </div>

        </div>

        <footer className="relative z-10 px-6 pb-6 sm:px-12 sm:pb-7 text-xs text-slate-300/90">
          © 2025 GarmentCAD Pro. All rights reserved. Role-Based Access Control (RBAC) Enabled.
        </footer>
      </aside>

      {/* Right Authentication Panel */}
      <main className="flex-1 relative flex flex-col items-center justify-center px-4 py-8 sm:px-8 lg:px-12 overflow-y-auto bg-gradient-to-br from-[#F8FAFC] via-[#EEF2F6] to-[#E2E8F0]">
        <svg
          className="absolute inset-0 w-full h-full pointer-events-none opacity-35"
          viewBox="0 0 800 900"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <g stroke="#94A3B8" strokeOpacity="0.35" strokeWidth="1.2">
            <line x1="0" y1="140" x2="800" y2="340" />
            <line x1="120" y1="0" x2="620" y2="900" />
            <path d="M560 40 L740 120 L690 360 L490 290 Z" />
            <circle cx="630" cy="210" r="85" />
          </g>
        </svg>

        <div className="relative z-10 w-full max-w-[490px] bg-white rounded-[22px] shadow-[0_20px_50px_rgba(15,23,42,0.09)] border border-slate-200/75 p-6 sm:p-8">
          {authError && (
            <div role="alert" className="mb-5 p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
              {authError}
            </div>
          )}

          {authView !== 'forgot' && authView !== 'updatePassword' && (
            <div
              role="tablist"
              aria-label="Authentication mode"
              className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#F1F5F9] border border-slate-200/80 mb-7"
            >
              <button
                type="button"
                role="tab"
                aria-selected={authView === 'signin'}
                onClick={() => {
                  setAuthView('signin');
                  setSignInAlert(null);
                }}
                className={`py-3 px-4 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  authView === 'signin'
                    ? 'bg-gradient-to-r from-[#0A3A82] to-[#0B4DA2] text-white shadow-sm'
                    : 'text-slate-700 hover:text-slate-950'
                }`}
              >
                <User className="w-4 h-4" />
                Sign In
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={authView === 'signup'}
                onClick={() => {
                  setAuthView('signup');
                  setRegAlert(null);
                }}
                className={`py-3 px-4 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  authView === 'signup'
                    ? 'bg-gradient-to-r from-[#0A3A82] to-[#0B4DA2] text-white shadow-sm'
                    : 'text-slate-700 hover:text-slate-950'
                }`}
              >
                <UserPlus className="w-4 h-4" />
                Create Account
              </button>
            </div>
          )}

          {/* SIGN IN FORM */}
          {authView === 'signin' && (
            <div>
              <div className="flex items-start justify-between gap-2 mb-6">
                <div>
                  <h2 className="text-[26px] font-bold text-slate-900 tracking-tight leading-tight">Welcome Back!</h2>
                  <p className="text-sm text-slate-500 mt-1">Sign in to automatically access your role dashboard</p>
                </div>
              </div>

              {signInAlert && (
                <div
                  role="alert"
                  className={`mb-5 p-3 rounded-xl border flex items-start gap-2.5 text-xs ${
                    signInAlert.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {signInAlert.type === 'success'
                    ? <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    : <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />}
                  <span>{signInAlert.message}</span>
                </div>
              )}
              {canResendSignInConfirmation && (
                <button
                  type="button"
                  onClick={handleSignInResendConfirmation}
                  disabled={isResendingSignInConfirmation}
                  className="mb-5 inline-flex items-center gap-2 text-xs font-semibold text-[#0B4DA2] hover:underline disabled:opacity-50"
                >
                  {isResendingSignInConfirmation && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Resend confirmation email
                </button>
              )}

              <form onSubmit={(e) => handleSignIn(e)} noValidate className="space-y-4">
                <div>
                  <div className="relative">
                    <Mail className="w-[18px] h-[18px] text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="email"
                      placeholder="Email Address"
                      value={signInForm.email}
                      onChange={(e) => {
                        setSignInForm({ ...signInForm, email: e.target.value });
                        if (signInErrors.email) setSignInErrors({ ...signInErrors, email: '' });
                      }}
                      className={`w-full pl-11 pr-4 py-3 rounded-xl border text-sm bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 transition-all ${
                        signInErrors.email ? 'border-rose-400 focus:ring-rose-500/20' : 'border-slate-300/90 focus:border-[#0B4DA2] focus:ring-[#0B4DA2]/15'
                      }`}
                    />
                  </div>
                  {signInErrors.email && <p className="mt-1 text-xs text-rose-600">{signInErrors.email}</p>}
                </div>

                <div>
                  <div className="relative">
                    <Lock className="w-[18px] h-[18px] text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type={showSignInPass ? 'text' : 'password'}
                      placeholder="Password"
                      value={signInForm.password}
                      onChange={(e) => {
                        setSignInForm({ ...signInForm, password: e.target.value });
                        if (signInErrors.password) setSignInErrors({ ...signInErrors, password: '' });
                      }}
                      className={`w-full pl-11 pr-11 py-3 rounded-xl border text-sm bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 transition-all ${
                        signInErrors.password ? 'border-rose-400 focus:ring-rose-500/20' : 'border-slate-300/90 focus:border-[#0B4DA2] focus:ring-[#0B4DA2]/15'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowSignInPass(!showSignInPass)}
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
                    >
                      {showSignInPass ? <Eye className="w-[18px] h-[18px]" /> : <EyeOff className="w-[18px] h-[18px]" />}
                    </button>
                  </div>
                  {signInErrors.password && <p className="mt-1 text-xs text-rose-600">{signInErrors.password}</p>}
                </div>

                <div className="flex items-center justify-between pt-0.5">
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={signInForm.rememberMe}
                      onChange={(e) => setSignInForm({ ...signInForm, rememberMe: e.target.checked })}
                      className="w-4 h-4 rounded border-slate-300 text-[#0B4DA2] focus:ring-[#0B4DA2]"
                    />
                    <span className="text-[13px] font-medium text-slate-700">Remember Me</span>
                  </label>

                  <button
                    type="button"
                    onClick={() => {
                      setAuthView('forgot');
                      setForgotEmail(signInForm.email);
                      setForgotSuccess(false);
                      setForgotError('');
                    }}
                    className="text-[13px] font-semibold text-[#1565C0] hover:text-[#0A3A82] transition-colors"
                  >
                    Forgot Password?
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={isSigningIn}
                  className="w-full py-3 px-5 rounded-xl bg-gradient-to-r from-[#0A479E] to-[#1565C0] hover:from-[#083A82] hover:to-[#0F52A3] disabled:opacity-60 text-white font-semibold text-[15px] shadow-[0_6px_18px_rgba(11,77,162,0.28)] transition-all flex items-center justify-center gap-2 cursor-pointer mt-2"
                >
                  {isSigningIn ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Verifying Role & Redirection...
                    </>
                  ) : (
                    <>
                      <LogIn className="w-4 h-4" />
                      Sign In & Route to Dashboard
                    </>
                  )}
                </button>
              </form>

              <div className="mt-6 text-center">
                <p className="text-[13px] text-slate-600">
                  Don&apos;t have an account?{' '}
                  <button
                    type="button"
                    onClick={() => setAuthView('signup')}
                    className="font-semibold text-[#1565C0] hover:text-[#0A3A82] underline underline-offset-4 cursor-pointer"
                  >
                    Create Account
                  </button>
                </p>
              </div>
            </div>
          )}

          {/* REGISTRATION FORM */}
          {authView === 'signup' && (
            <div className="max-h-[76vh] overflow-y-auto pr-1">
              <div className="mb-5">
                <h2 className="text-2xl font-bold text-slate-900 tracking-tight">Create your GarmentCAD account</h2>
                <p className="text-xs text-slate-500 mt-1">New accounts are provisioned with standard user role (/user/dashboard).</p>
              </div>

              {regAlert && (
                <div
                  role="alert"
                  className={`mb-5 p-3 rounded-xl border flex items-start gap-2 text-xs ${
                    regAlert.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {regAlert.type === 'success'
                    ? <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    : <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />}
                  <span>{regAlert.message}</span>
                </div>
              )}

              <form onSubmit={handleRegister} noValidate className="space-y-6">
                <fieldset className="space-y-3.5">
                  <legend className="text-[11px] font-bold uppercase tracking-wider text-[#0B4DA2] flex items-center gap-1.5 pb-1 border-b border-slate-100 w-full">
                    <User className="w-3.5 h-3.5" />
                    1. Personal Details
                  </legend>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name *</label>
                      <input
                        type="text"
                        placeholder="e.g., Marcus Sterling"
                        value={regForm.fullName}
                        onChange={(e) => updateRegField('fullName', e.target.value)}
                        aria-invalid={Boolean(regErrors.fullName)}
                        className={`w-full px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none focus:ring-2 ${
                          regErrors.fullName ? 'border-rose-400 focus:ring-rose-500/20' : 'border-slate-300 focus:ring-[#0B4DA2]/15'
                        }`}
                      />
                      {regErrors.fullName && <p className="mt-1 text-xs text-rose-600">{regErrors.fullName}</p>}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Email Address *</label>
                      <input
                        type="email"
                        placeholder="marcus@apparelgroup.com"
                        value={regForm.email}
                        onChange={(e) => updateRegField('email', e.target.value)}
                        aria-invalid={Boolean(regErrors.email)}
                        className={`w-full px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none focus:ring-2 ${
                          regErrors.email ? 'border-rose-400 focus:ring-rose-500/20' : 'border-slate-300 focus:ring-[#0B4DA2]/15'
                        }`}
                      />
                      {regErrors.email && <p className="mt-1 text-xs text-rose-600">{regErrors.email}</p>}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Mobile Number *</label>
                      <input
                        type="tel"
                        placeholder="+1 (555) 234-5678"
                        value={regForm.mobileNumber}
                        onChange={(e) => updateRegField('mobileNumber', e.target.value)}
                        aria-invalid={Boolean(regErrors.mobileNumber)}
                        className={`w-full px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none focus:ring-2 ${
                          regErrors.mobileNumber ? 'border-rose-400 focus:ring-rose-500/20' : 'border-slate-300 focus:ring-[#0B4DA2]/15'
                        }`}
                      />
                      {regErrors.mobileNumber && <p className="mt-1 text-xs text-rose-600">{regErrors.mobileNumber}</p>}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Password *</label>
                      <input
                        type="password"
                        placeholder="Min. 8 characters"
                        value={regForm.password}
                        onChange={(e) => updateRegField('password', e.target.value)}
                        aria-invalid={Boolean(regErrors.password)}
                        className={`w-full px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none focus:ring-2 ${
                          regErrors.password ? 'border-rose-400 focus:ring-rose-500/20' : 'border-slate-300 focus:ring-[#0B4DA2]/15'
                        }`}
                      />
                      {regErrors.password && <p className="mt-1 text-xs text-rose-600">{regErrors.password}</p>}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Confirm Password *</label>
                      <input
                        type="password"
                        placeholder="Re-enter password"
                        value={regForm.confirmPassword}
                        onChange={(e) => updateRegField('confirmPassword', e.target.value)}
                        aria-invalid={Boolean(regErrors.confirmPassword)}
                        className={`w-full px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none focus:ring-2 ${
                          regErrors.confirmPassword ? 'border-rose-400 focus:ring-rose-500/20' : 'border-slate-300 focus:ring-[#0B4DA2]/15'
                        }`}
                      />
                      {regErrors.confirmPassword && <p className="mt-1 text-xs text-rose-600">{regErrors.confirmPassword}</p>}
                    </div>
                  </div>
                </fieldset>

                <fieldset className="space-y-3.5">
                  <legend className="text-[11px] font-bold uppercase tracking-wider text-[#0B4DA2] flex items-center gap-1.5 pb-1 border-b border-slate-100 w-full">
                    <Building2 className="w-3.5 h-3.5" />
                    2. Company Details
                  </legend>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Company Name *</label>
                      <input
                        type="text"
                        placeholder="Meridian Textiles Ltd."
                        value={regForm.companyName}
                        onChange={(e) => updateRegField('companyName', e.target.value)}
                        aria-invalid={Boolean(regErrors.companyName)}
                        className={`w-full px-3.5 py-2.5 rounded-xl border text-sm ${
                          regErrors.companyName ? 'border-rose-400' : 'border-slate-300'
                        }`}
                      />
                      {regErrors.companyName && <p className="mt-1 text-xs text-rose-600">{regErrors.companyName}</p>}
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Country *</label>
                      <input
                        type="text"
                        placeholder="Italy"
                        value={regForm.country}
                        onChange={(e) => updateRegField('country', e.target.value)}
                        aria-invalid={Boolean(regErrors.country)}
                        className={`w-full px-3.5 py-2.5 rounded-xl border text-sm ${
                          regErrors.country ? 'border-rose-400' : 'border-slate-300'
                        }`}
                      />
                      {regErrors.country && <p className="mt-1 text-xs text-rose-600">{regErrors.country}</p>}
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">City *</label>
                      <input
                        type="text"
                        placeholder="Milan"
                        value={regForm.city}
                        onChange={(e) => updateRegField('city', e.target.value)}
                        aria-invalid={Boolean(regErrors.city)}
                        className={`w-full px-3.5 py-2.5 rounded-xl border text-sm ${
                          regErrors.city ? 'border-rose-400' : 'border-slate-300'
                        }`}
                      />
                      {regErrors.city && <p className="mt-1 text-xs text-rose-600">{regErrors.city}</p>}
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Address Line 1 *</label>
                      <input
                        type="text"
                        maxLength={250}
                        placeholder="Enter building number, street name, etc."
                        value={regForm.addressLine1}
                        onChange={(e) => updateRegField('addressLine1', e.target.value)}
                        aria-invalid={Boolean(regErrors.addressLine1)}
                        className={`w-full px-3.5 py-2.5 rounded-xl border text-sm ${
                          regErrors.addressLine1 ? 'border-rose-400' : 'border-slate-300'
                        }`}
                      />
                      {regErrors.addressLine1 && <p className="mt-1 text-xs text-rose-600">{regErrors.addressLine1}</p>}
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Address Line 2 (Optional)</label>
                      <input
                        type="text"
                        maxLength={250}
                        placeholder="Enter area, locality, landmark, etc."
                        value={regForm.addressLine2}
                        onChange={(e) => updateRegField('addressLine2', e.target.value)}
                        aria-invalid={Boolean(regErrors.addressLine2)}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">PIN Code *</label>
                      <input
                        type="text"
                        autoComplete="postal-code"
                        maxLength={20}
                        placeholder="Enter PIN / Postal Code"
                        value={regForm.pinCode}
                        onChange={(e) => updateRegField('pinCode', e.target.value)}
                        aria-invalid={Boolean(regErrors.pinCode)}
                        className={`w-full px-3.5 py-2.5 rounded-xl border text-sm ${
                          regErrors.pinCode ? 'border-rose-400' : 'border-slate-300'
                        }`}
                      />
                      {regErrors.pinCode && <p className="mt-1 text-xs text-rose-600">{regErrors.pinCode}</p>}
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">GST Number (Optional)</label>
                      <input
                        type="text"
                        maxLength={30}
                        placeholder="Enter GST Number (Optional)"
                        value={regForm.gstNumber}
                        onChange={(e) => updateRegField('gstNumber', e.target.value)}
                        aria-invalid={Boolean(regErrors.gstNumber)}
                        className={`w-full px-3.5 py-2.5 rounded-xl border text-sm ${
                          regErrors.gstNumber ? 'border-rose-400' : 'border-slate-300'
                        }`}
                      />
                      {regErrors.gstNumber && <p className="mt-1 text-xs text-rose-600">{regErrors.gstNumber}</p>}
                    </div>
                  </div>
                </fieldset>

                <div>
                  <label className="flex items-start gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={regForm.agreeTerms}
                      onChange={(e) => updateRegField('agreeTerms', e.target.checked)}
                      className="w-4 h-4 mt-0.5 rounded border-slate-300 text-[#0B4DA2]"
                    />
                    <span className="text-xs text-slate-600">I agree to the Terms and Conditions and Privacy Policy.</span>
                  </label>
                  {regErrors.agreeTerms && <p className="mt-1 text-xs text-rose-600">{regErrors.agreeTerms}</p>}
                </div>

                <button
                  type="submit"
                  disabled={isRegistering}
                  className="w-full py-3 px-5 rounded-xl bg-gradient-to-r from-[#0A479E] to-[#1565C0] text-white font-semibold text-sm shadow-md flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isRegistering ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Create User Account & Route'}
                </button>
              </form>

              <div className="mt-5 pt-4 border-t border-slate-100 text-center">
                <p className="text-[13px] text-slate-600">
                  Already have an account?{' '}
                  <button type="button" onClick={() => setAuthView('signin')} className="font-semibold text-[#1565C0] underline cursor-pointer">
                    Sign In
                  </button>
                </p>
              </div>
            </div>
          )}

          {/* FORGOT PASSWORD */}
          {authView === 'forgot' && (
            <div>
              <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center text-[#0B4DA2] mb-5">
                <KeyRound className="w-5 h-5" />
              </div>
              <h2 className="text-2xl font-bold text-slate-900 tracking-tight">Reset your password</h2>
              <p className="text-sm text-slate-500 mt-1.5 leading-relaxed">Enter your registered email address for password recovery.</p>

              {forgotSuccess ? (
                <div className="mt-6 p-4 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">
                  <div className="flex items-center gap-2 text-emerald-800 font-semibold text-sm">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Password reset email sent. Follow its link to choose a new password.</span>
                  </div>
                </div>
              ) : (
                <form onSubmit={handlePasswordResetRequest} className="mt-6 space-y-4">
                  <input
                    type="email"
                    placeholder="Email Address"
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl border border-slate-300 text-sm"
                  />
                  {forgotError && <p className="text-xs text-rose-600">{forgotError}</p>}
                  <button
                    type="submit"
                    disabled={isSendingReset}
                    className="w-full py-3 rounded-xl bg-gradient-to-r from-[#0A479E] to-[#1565C0] text-white font-semibold text-sm cursor-pointer"
                  >
                    {isSendingReset ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Send Reset Link'}
                  </button>
                </form>
              )}

              <div className="mt-6 pt-5 border-t border-slate-100 text-center">
                <button
                  type="button"
                  onClick={() => setAuthView('signin')}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1565C0] cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back to Sign In
                </button>
              </div>
            </div>
          )}

          {authView === 'updatePassword' && (
            <div>
              <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center text-[#0B4DA2] mb-5">
                <LockKeyhole className="w-5 h-5" />
              </div>
              <h2 className="text-2xl font-bold text-slate-900 tracking-tight">Choose a new password</h2>
              <p className="text-sm text-slate-500 mt-1.5">Enter and confirm your new account password.</p>
              <form onSubmit={handlePasswordUpdate} className="mt-6 space-y-4">
                <input
                  type="password"
                  autoComplete="new-password"
                  placeholder="New password (at least 8 characters)"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-4 py-3 rounded-xl border border-slate-300 text-sm"
                />
                <input
                  type="password"
                  autoComplete="new-password"
                  placeholder="Confirm new password"
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  className="w-full px-4 py-3 rounded-xl border border-slate-300 text-sm"
                />
                {passwordUpdateError && <p role="alert" className="text-xs text-rose-600">{passwordUpdateError}</p>}
                <button
                  type="submit"
                  disabled={isUpdatingPassword}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-[#0A479E] to-[#1565C0] text-white font-semibold text-sm disabled:opacity-60"
                >
                  {isUpdatingPassword ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Update Password'}
                </button>
              </form>
            </div>
          )}
        </div>
      </main>

      <BackendArchitectureModal isOpen={showBackendModal} onClose={() => setShowBackendModal(false)} />
    </div>
  );
}