import React, { useMemo, useState } from 'react';
import {
  Award,
  Check,
  Copy,
  Link2,
  MapPin,
  MinusCircle,
  Plus,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  DEFAULT_UPTOWN_SITES,
  formatRoleLabel,
  formatShiftLabel,
  getCairoDateKey,
} from '../lib/geofence';
import {
  ADMIN_DISPLAY_NAME,
  LIMITS,
  type Adjustment,
  type AdjustmentType,
  type AttendanceRecord,
  type Employee,
  type Invite,
  type ShiftType,
  type WorkSite,
} from '../types';
import { ConfirmDialog } from './ConfirmDialog';

interface AdminConsoleProps {
  section: 'team' | 'adjustments';
  adminUid: string;
  adminName: string;
  employees: Employee[];
  attendance: AttendanceRecord[];
  adjustments: Adjustment[];
  invites: Invite[];
  sites: WorkSite[];
}

function makeToken(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'FS_';
  for (let i = 0; i < 8; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

export const AdminConsole: React.FC<AdminConsoleProps> = ({
  section,
  adminUid,
  adminName,
  employees,
  attendance,
  adjustments,
  invites,
  sites,
}) => {
  const todayKey = getCairoDateKey();

  // Add Employee + Invite state
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<'monitor' | 'supervisor'>('monitor');
  const [shiftType, setShiftType] = useState<ShiftType>('morning');
  const [gateLocation, setGateLocation] = useState('البوابة الرئيسية — أب تاون كايرو');
  const [dailyRateEgp, setDailyRateEgp] = useState('350');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [supervisorUid, setSupervisorUid] = useState('');
  const [createInviteToo, setCreateInviteToo] = useState(true);
  const [submittingEmp, setSubmittingEmp] = useState(false);

  // Quick Invite state
  const [inviteName, setInviteName] = useState('');
  const [invitePhone, setInvitePhone] = useState('');
  const [inviteRole, setInviteRole] = useState<'monitor' | 'supervisor'>('monitor');
  const [inviteShift, setInviteShift] = useState<ShiftType>('morning');
  const [inviteGate, setInviteGate] = useState('البوابة الرئيسية — أب تاون كايرو');
  const [inviteRate, setInviteRate] = useState('350');
  const [submittingInvite, setSubmittingInvite] = useState(false);

  // Adjustment state
  const [adjEmpId, setAdjEmpId] = useState('');
  const [adjType, setAdjType] = useState<AdjustmentType>('deduction');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjDate, setAdjDate] = useState(todayKey);
  const [submittingAdj, setSubmittingAdj] = useState(false);

  // Work Site state
  const [siteName, setSiteName] = useState('');
  const [siteSector, setSiteSector] = useState('أب تاون كايرو — المقطم');
  const [siteLat, setSiteLat] = useState('30.0258');
  const [siteLng, setSiteLng] = useState('31.3090');
  const [siteRadius, setSiteRadius] = useState('1500');
  const [submittingSite, setSubmittingSite] = useState(false);

  // Filters & UI feedback
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'monitor' | 'supervisor'>('all');
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Confirmation modal state
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const supervisors = useMemo(
    () => employees.filter((e) => e.role === 'supervisor' && e.uid),
    [employees]
  );

  const filteredEmployees = useMemo(() => {
    return employees.filter((e) => {
      if (roleFilter !== 'all' && e.role !== roleFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        return (
          e.fullName.toLowerCase().includes(q) ||
          e.gateLocation.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [employees, roleFilter, searchQuery]);

  const activeNowCount = useMemo(
    () => attendance.filter((a) => a.status === 'checked_in').length,
    [attendance]
  );
  const pendingInvitesCount = useMemo(
    () => invites.filter((i) => i.status === 'pending').length,
    [invites]
  );

  const handleCopyInviteUrl = async (token: string) => {
    const url = `${window.location.origin}/?invite=${token}`;
    await navigator.clipboard.writeText(url);
    setCopiedToken(token);
    setTimeout(() => setCopiedToken(null), 2500);
  };

  const buildWhatsAppHref = (token: string, name: string, targetPhone?: string, targetRole?: 'monitor' | 'supervisor') => {
    const url = `${window.location.origin}/?invite=${token}`;
    const roleAr = targetRole === 'supervisor' ? 'مشرف' : 'مراقب أمن';
    const text = `مرحباً ${name}، دعوة للانضمام إلى نظام حضور شركة فورسيز في كومباوند أب تاون كايرو بالمقطم بصفة (${roleAr}). افتح الرابط لتسجيل الدخول وتفعيل بصمة الوجه:\n${url}`;
    const cleanPhone = (targetPhone || '').replace(/[^\d]/g, '');
    const intlPhone = cleanPhone.startsWith('01') ? `2${cleanPhone}` : cleanPhone;
    return intlPhone
      ? `https://wa.me/${intlPhone}?text=${encodeURIComponent(text)}`
      : `https://wa.me/?text=${encodeURIComponent(text)}`;
  };

  const handleAddEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);

    const trimmedName = fullName.trim().slice(0, LIMITS.NAME_MAX);
    const trimmedGate = gateLocation.trim().slice(0, LIMITS.GATE_MAX);
    const rate = Math.max(0, Math.min(100000, Number(dailyRateEgp) || 0));

    if (trimmedName.length < LIMITS.NAME_MIN) {
      setBanner({ type: 'error', text: 'يرجى إدخال الاسم بالكامل (حرفين على الأقل).' });
      return;
    }

    setSubmittingEmp(true);
    const employeeId = `emp_${Date.now()}`;
    const token = createInviteToo ? makeToken() : '';

    try {
      const batch = writeBatch(db);
      const empRef = doc(db, 'employees', employeeId);
      batch.set(empRef, {
        uid: '',
        fullName: trimmedName,
        role,
        shiftType,
        gateLocation: trimmedGate || 'أب تاون كايرو — المقطم',
        status: 'active',
        faceEnrolled: false,
        dailyRateEgp: rate,
        ...(supervisorUid ? { supervisorUid } : {}),
        createdByUid: adminUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const privRef = doc(db, 'employees', employeeId, 'private', 'info');
      batch.set(privRef, {
        employeeId,
        uid: '',
        email: email.trim().slice(0, LIMITS.EMAIL_MAX),
        phone: phone.trim().slice(0, LIMITS.PHONE_MAX),
        updatedAt: serverTimestamp(),
      });

      if (createInviteToo && token) {
        const invRef = doc(db, 'invites', token);
        batch.set(invRef, {
          token,
          targetName: trimmedName,
          targetPhone: phone.trim().slice(0, LIMITS.PHONE_MAX),
          role,
          shiftType,
          gateLocation: trimmedGate || 'أب تاون كايرو — المقطم',
          dailyRateEgp: rate,
          status: 'pending',
          preassignedEmployeeId: employeeId,
          createdByUid: adminUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      setFullName('');
      setPhone('');
      setEmail('');
      setBanner({
        type: 'success',
        text: createInviteToo
          ? `تمت إضافة ${trimmedName} وإنشاء رابط الدعوة (${token}) بنجاح.`
          : `تمت إضافة ${trimmedName} بنجاح.`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `employees/${employeeId}`);
    } finally {
      setSubmittingEmp(false);
    }
  };

  const handleCreateQuickInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    const trimmed = inviteName.trim().slice(0, LIMITS.NAME_MAX);
    if (trimmed.length < LIMITS.NAME_MIN) {
      setBanner({ type: 'error', text: 'يرجى كتابة اسم الموظف أو المشرف المدعو.' });
      return;
    }

    setSubmittingInvite(true);
    const token = makeToken();
    try {
      await setDoc(doc(db, 'invites', token), {
        token,
        targetName: trimmed,
        targetPhone: invitePhone.trim().slice(0, LIMITS.PHONE_MAX),
        role: inviteRole,
        shiftType: inviteShift,
        gateLocation: inviteGate.trim().slice(0, LIMITS.GATE_MAX) || 'أب تاون كايرو — المقطم',
        dailyRateEgp: Math.max(0, Math.min(100000, Number(inviteRate) || 0)),
        status: 'pending',
        createdByUid: adminUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setInviteName('');
      setInvitePhone('');
      setBanner({
        type: 'success',
        text: `تم إنشاء رابط الدعوة لـ ${trimmed} — يمكنك نسخه أو إرساله عبر واتساب الآن.`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `invites/${token}`);
    } finally {
      setSubmittingInvite(false);
    }
  };

  const handleGenerateInviteForExisting = async (emp: Employee) => {
    if (emp.role === 'admin') return;
    const token = makeToken();
    try {
      await setDoc(doc(db, 'invites', token), {
        token,
        targetName: emp.fullName,
        role: emp.role,
        shiftType: emp.shiftType,
        gateLocation: emp.gateLocation,
        dailyRateEgp: emp.dailyRateEgp,
        status: 'pending',
        preassignedEmployeeId: emp.id,
        createdByUid: adminUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await handleCopyInviteUrl(token);
      setBanner({
        type: 'success',
        text: `تم إنشاء ونسخ رابط دعوة مباشر لـ ${emp.fullName}.`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `invites/${token}`);
    }
  };

  const handleToggleStatus = async (emp: Employee) => {
    const nextStatus = emp.status === 'active' ? 'suspended' : 'active';
    try {
      await updateDoc(doc(db, 'employees', emp.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `employees/${emp.id}`);
    }
  };

  const handleToggleShift = async (emp: Employee) => {
    const nextShift: ShiftType = emp.shiftType === 'morning' ? 'night' : 'morning';
    try {
      await updateDoc(doc(db, 'employees', emp.id), {
        shiftType: nextShift,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `employees/${emp.id}`);
    }
  };

  const requestDeleteEmployee = (emp: Employee) => {
    setConfirmState({
      open: true,
      title: `حذف ${emp.fullName}`,
      description: `هل أنت متأكد من حذف (${emp.fullName}) نهائياً من قاعدة بيانات شركة فورسيز؟ لن يتمكن من تسجيل الحضور بعد الحذف.`,
      confirmLabel: 'حذف نهائي',
      onConfirm: async () => {
        try {
          await deleteDoc(doc(db, 'employees', emp.id, 'private', 'info')).catch(() => null);
          await deleteDoc(doc(db, 'employees', emp.id));
          setBanner({ type: 'success', text: `تم حذف ${emp.fullName} من النظام.` });
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, `employees/${emp.id}`);
        }
      },
    });
  };

  const requestDeleteInvite = (inv: Invite) => {
    setConfirmState({
      open: true,
      title: 'حذف رابط الدعوة',
      description: `هل تريد حذف رابط الدعوة الخاص بـ (${inv.targetName})؟ لن يعمل الرابط بعد الآن.`,
      confirmLabel: 'حذف الرابط',
      onConfirm: async () => {
        try {
          await deleteDoc(doc(db, 'invites', inv.id));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, `invites/${inv.id}`);
        }
      },
    });
  };

  const handleIssueAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    const targetEmp = employees.find((emp) => emp.id === adjEmpId);
    const amount = Number(adjAmount);
    const reason = adjReason.trim().slice(0, LIMITS.REASON_MAX);

    if (!targetEmp) {
      setBanner({ type: 'error', text: 'يرجى اختيار المراقب أو المشرف أولاً.' });
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) {
      setBanner({ type: 'error', text: 'يرجى إدخال مبلغ صحيح أكبر من صفر.' });
      return;
    }
    if (reason.length < LIMITS.REASON_MIN) {
      setBanner({ type: 'error', text: 'يرجى كتابة سبب الخصم أو المكافأة.' });
      return;
    }

    setSubmittingAdj(true);
    const adjId = `adj_${Date.now()}`;
    try {
      await setDoc(doc(db, 'adjustments', adjId), {
        employeeId: targetEmp.id,
        employeeUid: targetEmp.uid || targetEmp.id,
        employeeName: targetEmp.fullName,
        type: adjType,
        amountEgp: amount,
        reason,
        dateKey: adjDate || todayKey,
        issuedByUid: adminUid,
        issuedByName: adminName || ADMIN_DISPLAY_NAME,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setAdjAmount('');
      setAdjReason('');
      setBanner({
        type: 'success',
        text: `تم تسجيل ${adjType === 'bonus' ? 'مكافأة' : 'خصم'} بقيمة ${amount} ج.م لـ ${targetEmp.fullName}.`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `adjustments/${adjId}`);
    } finally {
      setSubmittingAdj(false);
    }
  };

  const requestDeleteAdjustment = (adj: Adjustment) => {
    setConfirmState({
      open: true,
      title: `حذف ${adj.type === 'bonus' ? 'المكافأة' : 'الخصم'}`,
      description: `تأكيد حذف البند (${adj.reason} — ${adj.amountEgp} ج.م) الخاص بـ ${adj.employeeName}؟`,
      confirmLabel: 'حذف البند',
      onConfirm: async () => {
        try {
          await deleteDoc(doc(db, 'adjustments', adj.id));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, `adjustments/${adj.id}`);
        }
      },
    });
  };

  const handleAddSite = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = siteName.trim().slice(0, LIMITS.GATE_MAX);
    const lat = Number(siteLat);
    const lng = Number(siteLng);
    const radiusMeters = Number(siteRadius);

    if (trimmed.length < 2 || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      setBanner({ type: 'error', text: 'تحقق من اسم النقطة وإحداثيات خطوط الطول والعرض.' });
      return;
    }

    setSubmittingSite(true);
    const siteId = `site_${Date.now()}`;
    try {
      await setDoc(doc(db, 'sites', siteId), {
        name: trimmed,
        sector: siteSector.trim() || 'أب تاون كايرو — المقطم',
        lat,
        lng,
        radiusMeters: Math.max(50, Math.min(10000, radiusMeters || 1500)),
        isActive: true,
        createdByUid: adminUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setSiteName('');
      setBanner({ type: 'success', text: `تمت إضافة نقطة العمل (${trimmed}) بنجاح.` });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `sites/${siteId}`);
    } finally {
      setSubmittingSite(false);
    }
  };

  const handleSeedDefaultSites = async () => {
    const batch = writeBatch(db);
    for (const site of DEFAULT_UPTOWN_SITES) {
      batch.set(doc(db, 'sites', site.id), {
        name: site.name,
        sector: site.sector,
        lat: site.lat,
        lng: site.lng,
        radiusMeters: site.radiusMeters,
        isActive: true,
        createdByUid: adminUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
      setBanner({
        type: 'success',
        text: 'تم تفعيل جميع بوابات ونقاط كومباوند أب تاون كايرو بالمقطم.',
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'sites');
    }
  };

  const runConfirm = async () => {
    if (!confirmState) return;
    setConfirmBusy(true);
    try {
      await confirmState.onConfirm();
      setConfirmState(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  const totalBonuses = adjustments
    .filter((a) => a.type === 'bonus')
    .reduce((sum, a) => sum + a.amountEgp, 0);
  const totalDeductions = adjustments
    .filter((a) => a.type === 'deduction')
    .reduce((sum, a) => sum + a.amountEgp, 0);

  return (
    <div className="space-y-6">
      {/* Executive Header Strip */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-amber-700">
            الإدارة العامة — {ADMIN_DISPLAY_NAME}
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 mt-0.5">
            {section === 'team'
              ? 'إدارة المراقبين والمشرفين وروابط الدعوة'
              : 'إدارة الجزاءات والمكافآت المالية'}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            تحكم كامل في إضافة وحذف الأفراد، ورديات 12 ساعة (24 ساعة متواصلة)، ونطاق كومباوند أب تاون كايرو
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
          <div className="border border-slate-200 rounded-xl px-3.5 py-2.5">
            <div className="text-[11px] text-slate-500">إجمالي القوة</div>
            <div className="font-mono text-lg font-bold text-slate-900 tabular-nums">
              {employees.length}
            </div>
          </div>
          <div className="border border-slate-200 rounded-xl px-3.5 py-2.5">
            <div className="text-[11px] text-slate-500">متواجدون الآن</div>
            <div className="font-mono text-lg font-bold text-emerald-700 tabular-nums">
              {activeNowCount}
            </div>
          </div>
          <div className="border border-slate-200 rounded-xl px-3.5 py-2.5">
            <div className="text-[11px] text-slate-500">دعوات معلقة</div>
            <div className="font-mono text-lg font-bold text-amber-700 tabular-nums">
              {pendingInvitesCount}
            </div>
          </div>
          <div className="border border-slate-200 rounded-xl px-3.5 py-2.5">
            <div className="text-[11px] text-slate-500">نقاط الكومباوند</div>
            <div className="font-mono text-lg font-bold text-slate-900 tabular-nums">
              {sites.length}
            </div>
          </div>
        </div>
      </div>

      {banner && (
        <div
          className={`rounded-xl border p-4 text-sm font-medium ${
            banner.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {banner.text}
        </div>
      )}

      {section === 'team' ? (
        <>
          {/* Forms Grid: Add Employee + Quick Invite */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Add Guard or Supervisor */}
            <form
              onSubmit={handleAddEmployee}
              className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
                <UserPlus className="w-5 h-5 text-slate-900" />
                <h2 className="text-base font-bold text-slate-900">
                  إضافة مراقب أو مشرف جديد
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    الاسم الكامل
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="مثال: أحمد محمود علي"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    الصفة الوظيفية
                  </label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as 'monitor' | 'supervisor')}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                  >
                    <option value="monitor">مراقب أمن</option>
                    <option value="supervisor">مشرف وردية</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    نظام الوردية (12 ساعة)
                  </label>
                  <select
                    value={shiftType}
                    onChange={(e) => setShiftType(e.target.value as ShiftType)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                  >
                    <option value="morning">الوردية الصباحية (08:00 ص – 08:00 م)</option>
                    <option value="night">الوردية المسائية (08:00 م – 08:00 ص)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    البوابة / القطاع داخل أب تاون كايرو
                  </label>
                  <input
                    type="text"
                    value={gateLocation}
                    onChange={(e) => setGateLocation(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    رقم الهاتف (لواتساب الدعوة)
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="010xxxxxxxx"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    الأجر اليومي للوردية (ج.م)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={dailyRateEgp}
                    onChange={(e) => setDailyRateEgp(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                {role === 'monitor' && supervisors.length > 0 && (
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      المشرف المباشر (اختياري)
                    </label>
                    <select
                      value={supervisorUid}
                      onChange={(e) => setSupervisorUid(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                    >
                      <option value="">بدون ربط بمشرف محدد</option>
                      {supervisors.map((s) => (
                        <option key={s.id} value={s.uid}>
                          {s.fullName} — {formatShiftLabel(s.shiftType)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={createInviteToo}
                  onChange={(e) => setCreateInviteToo(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-slate-900"
                />
                <span>إنشاء رابط دعوة مباشر له فور الحفظ لإرساله على هاتفه</span>
              </label>

              <button
                type="submit"
                disabled={submittingEmp}
                className="min-h-[46px] w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-6 py-2.5 text-sm font-bold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Plus className="w-4 h-4 text-amber-400" />
                <span>{submittingEmp ? 'جاري الحفظ...' : 'إضافة إلى فريق فورسيز'}</span>
              </button>
            </form>

            {/* Direct Invite Link Generator */}
            <form
              onSubmit={handleCreateQuickInvite}
              className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
                <Link2 className="w-5 h-5 text-amber-700" />
                <h2 className="text-base font-bold text-slate-900">
                  إرسال رابط دعوة سريع (أفراد / مشرفين)
                </h2>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    اسم المدعو
                  </label>
                  <input
                    type="text"
                    required
                    value={inviteName}
                    onChange={(e) => setInviteName(e.target.value)}
                    placeholder="اسم الفرد أو المشرف"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      الصفة
                    </label>
                    <select
                      value={inviteRole}
                      onChange={(e) => setInviteRole(e.target.value as 'monitor' | 'supervisor')}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm"
                    >
                      <option value="monitor">مراقب أمن</option>
                      <option value="supervisor">مشرف</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      الوردية
                    </label>
                    <select
                      value={inviteShift}
                      onChange={(e) => setInviteShift(e.target.value as ShiftType)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm"
                    >
                      <option value="morning">صباحي (8ص-8م)</option>
                      <option value="night">مسائي (8م-8ص)</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      رقم الموبايل (اختياري)
                    </label>
                    <input
                      type="tel"
                      value={invitePhone}
                      onChange={(e) => setInvitePhone(e.target.value)}
                      placeholder="01xxxxxxxxx"
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      اليومية (ج.م)
                    </label>
                    <input
                      type="number"
                      value={inviteRate}
                      onChange={(e) => setInviteRate(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    موقع البوابة
                  </label>
                  <input
                    type="text"
                    value={inviteGate}
                    onChange={(e) => setInviteGate(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submittingInvite}
                className="min-h-[46px] w-full inline-flex items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                <span>{submittingInvite ? 'جاري التوليد...' : 'توليد رابط الدعوة'}</span>
              </button>
            </form>
          </div>

          {/* Employees Directory Table */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-center gap-2">
                <Users className="w-5 h-5 text-slate-900" />
                <h2 className="text-base font-bold text-slate-900">
                  سجل المراقبين والمشرفين ({filteredEmployees.length})
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 sm:w-56">
                  <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="بحث بالاسم أو البوابة..."
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 pr-9 pl-3 text-xs focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
                  {(['all', 'monitor', 'supervisor'] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setRoleFilter(r)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                        roleFilter === r
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {r === 'all' ? 'الكل' : r === 'monitor' ? 'المراقبون' : 'المشرفون'}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {filteredEmployees.length === 0 ? (
              <p className="text-sm text-slate-500 py-8 text-center">
                لا يوجد أفراد مسجلون مطابقون للبحث الحالي.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-slate-500">
                      <th className="py-3 px-2 font-semibold">الاسم والربط</th>
                      <th className="py-3 px-2 font-semibold">الصفة</th>
                      <th className="py-3 px-2 font-semibold">الوردية (12 ساعة)</th>
                      <th className="py-3 px-2 font-semibold">الموقع</th>
                      <th className="py-3 px-2 font-semibold">اليومية</th>
                      <th className="py-3 px-2 font-semibold">الحالة والبصمة</th>
                      <th className="py-3 px-2 font-semibold">إجراءات الإدارة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredEmployees.map((emp) => (
                      <tr key={emp.id} className="hover:bg-slate-50/80">
                        <td className="py-3 px-2">
                          <div className="font-bold text-slate-900">{emp.fullName}</div>
                          <div className="text-xs text-slate-500">
                            {emp.uid ? 'مربوط بحساب Google' : 'في انتظار قبول الدعوة'}
                          </div>
                        </td>
                        <td className="py-3 px-2 text-slate-700 whitespace-nowrap">
                          {formatRoleLabel(emp.role)}
                        </td>
                        <td className="py-3 px-2">
                          <button
                            type="button"
                            onClick={() => handleToggleShift(emp)}
                            className="text-xs font-medium text-slate-700 hover:text-amber-700 underline decoration-slate-300 underline-offset-4 whitespace-nowrap"
                          >
                            {emp.shiftType === 'morning'
                              ? 'صباحي (8ص - 8م)'
                              : 'مسائي (8م - 8ص)'}
                          </button>
                        </td>
                        <td className="py-3 px-2 text-xs text-slate-600">{emp.gateLocation}</td>
                        <td className="py-3 px-2 font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          {emp.dailyRateEgp} ج.م
                        </td>
                        <td className="py-3 px-2 text-xs">
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(emp)}
                            className={`font-semibold whitespace-nowrap ${
                              emp.status === 'active' ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {emp.status === 'active' ? 'نشط' : 'موقوف'}
                          </button>
                          <span className="mx-1.5 text-slate-300">·</span>
                          <span className="text-slate-600">
                            {emp.faceEnrolled ? 'بصمة مسجلة' : 'بدون بصمة'}
                          </span>
                        </td>
                        <td className="py-3 px-2">
                          <div className="flex items-center gap-1.5">
                            {!emp.uid && emp.role !== 'admin' && (
                              <button
                                type="button"
                                onClick={() => handleGenerateInviteForExisting(emp)}
                                className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                              >
                                <Link2 className="w-3.5 h-3.5" />
                                رابط دعوة
                              </button>
                            )}
                            {emp.role !== 'admin' && (
                              <button
                                type="button"
                                onClick={() => requestDeleteEmployee(emp)}
                                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-red-200 text-red-600 hover:bg-red-50"
                                title="حذف نهائي"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Active & Claimed Invites */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900">
              روابط الدعوة المرسلة ({invites.length})
            </h2>
            {invites.length === 0 ? (
              <p className="text-sm text-slate-500 py-4 text-center">
                لم تقم بتوليد روابط دعوة بعد.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {invites.map((inv) => (
                  <div
                    key={inv.id}
                    className="py-3.5 flex flex-col md:flex-row md:items-center md:justify-between gap-3"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                        <span>{inv.targetName}</span>
                        <span className="text-xs font-normal text-slate-500">
                          · {formatRoleLabel(inv.role)} ·{' '}
                          {inv.shiftType === 'morning' ? 'صباحي' : 'مسائي'}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 font-mono" dir="ltr">
                        {`${window.location.origin}/?invite=${inv.token}`}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <span
                        className={`text-xs font-semibold ${
                          inv.status === 'pending'
                            ? 'text-amber-700'
                            : inv.status === 'claimed'
                              ? 'text-emerald-700'
                              : 'text-slate-500'
                        }`}
                      >
                        {inv.status === 'pending'
                          ? 'قيد الانتظار'
                          : inv.status === 'claimed'
                            ? 'تم الانضمام'
                            : 'ملغي'}
                      </span>

                      <button
                        type="button"
                        onClick={() => handleCopyInviteUrl(inv.token)}
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        {copiedToken === inv.token ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            <span>تم النسخ</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>نسخ الرابط</span>
                          </>
                        )}
                      </button>

                      <a
                        href={buildWhatsAppHref(inv.token, inv.targetName, inv.targetPhone, inv.role)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 whitespace-nowrap"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>إرسال واتساب</span>
                      </a>

                      <button
                        type="button"
                        onClick={() => requestDeleteInvite(inv)}
                        className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl border border-red-200 text-red-600 hover:bg-red-50"
                        title="حذف الدعوة"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Uptown Cairo Geofence Sites Management */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <MapPin className="w-5 h-5 text-slate-900" />
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    نقاط ومواقع العمل داخل أب تاون كايرو — المقطم
                  </h2>
                  <p className="text-xs text-slate-500">
                    لا يُسمح بتسجيل البصمة إلا ضمن نصف القطر المحدد لكل بوابة
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleSeedDefaultSites}
                className="min-h-[40px] rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                استعادة بوابات أب تاون كايرو الافتراضية
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {sites.map((site) => (
                <div
                  key={site.id}
                  className="border border-slate-200 rounded-xl p-3.5 flex items-center justify-between gap-3"
                >
                  <div>
                    <div className="text-sm font-bold text-slate-900">{site.name}</div>
                    <div className="text-xs text-slate-500 mt-0.5">{site.sector}</div>
                    <div className="font-mono text-[11px] text-slate-500 mt-1 tabular-nums" dir="ltr">
                      {site.lat.toFixed(4)}, {site.lng.toFixed(4)} · R={site.radiusMeters}m
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await updateDoc(doc(db, 'sites', site.id), {
                        isActive: !site.isActive,
                        updatedAt: serverTimestamp(),
                      });
                    }}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold border whitespace-nowrap ${
                      site.isActive
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-slate-50 text-slate-600'
                    }`}
                  >
                    {site.isActive ? 'مفعّل' : 'معطّل'}
                  </button>
                </div>
              ))}
            </div>

            <form
              onSubmit={handleAddSite}
              className="grid grid-cols-1 sm:grid-cols-5 gap-3 pt-2 border-t border-slate-100"
            >
              <input
                type="text"
                value={siteName}
                onChange={(e) => setSiteName(e.target.value)}
                placeholder="اسم البوابة / القطاع"
                className="sm:col-span-2 min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs"
              />
              <input
                type="text"
                value={siteLat}
                onChange={(e) => setSiteLat(e.target.value)}
                placeholder="Latitude"
                dir="ltr"
                className="min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs font-mono"
              />
              <input
                type="text"
                value={siteLng}
                onChange={(e) => setSiteLng(e.target.value)}
                placeholder="Longitude"
                dir="ltr"
                className="min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs font-mono"
              />
              <div className="flex gap-2">
                <input
                  type="number"
                  value={siteRadius}
                  onChange={(e) => setSiteRadius(e.target.value)}
                  placeholder="نصف القطر (م)"
                  className="w-24 min-h-[42px] rounded-xl border border-slate-300 px-2.5 text-xs font-mono"
                />
                <button
                  type="submit"
                  disabled={submittingSite}
                  className="flex-1 min-h-[42px] rounded-xl bg-slate-900 px-3 text-xs font-bold text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  إضافة نقطة
                </button>
              </div>
            </form>
          </div>
        </>
      ) : (
        /* Adjustments Section: Deductions & Bonuses */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleIssueAdjustment}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
              <ShieldAlert className="w-5 h-5 text-amber-700" />
              <h2 className="text-base font-bold text-slate-900">
                إصدار خصم أو مكافأة (صلاحية الإدارة)
              </h2>
            </div>

            <div className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  اختر المراقب أو المشرف
                </label>
                <select
                  required
                  value={adjEmpId}
                  onChange={(e) => setAdjEmpId(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm"
                >
                  <option value="">-- اختر فرداً من الفريق --</option>
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.fullName} ({formatRoleLabel(emp.role)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => setAdjType('deduction')}
                  className={`min-h-[40px] flex items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition-colors ${
                    adjType === 'deduction'
                      ? 'bg-red-600 text-white shadow-xs'
                      : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  <MinusCircle className="w-4 h-4" />
                  خصم مالي
                </button>
                <button
                  type="button"
                  onClick={() => setAdjType('bonus')}
                  className={`min-h-[40px] flex items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition-colors ${
                    adjType === 'bonus'
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  <Award className="w-4 h-4" />
                  مكافأة مالية
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    المبلغ (ج.م)
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={adjAmount}
                    onChange={(e) => setAdjAmount(e.target.value)}
                    placeholder="100"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    التاريخ
                  </label>
                  <input
                    type="date"
                    value={adjDate}
                    onChange={(e) => setAdjDate(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  السبب / البيان الإداري
                </label>
                <textarea
                  rows={3}
                  required
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder="مثال: مكافأة التزام وانضباط في الوردية الليلية أو خصم تأخير عن الموعد"
                  className="w-full rounded-xl border border-slate-300 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submittingAdj}
              className="min-h-[46px] w-full rounded-xl bg-slate-900 py-2.5 text-sm font-bold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {submittingAdj
                ? 'جاري التسجيل...'
                : adjType === 'bonus'
                  ? 'اعتماد المكافأة'
                  : 'اعتماد الخصم'}
            </button>
          </form>

          {/* Adjustments Ledger */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold text-slate-900">
                سجل الجزاءات والمكافآت ({adjustments.length})
              </h2>
              <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                <span className="text-emerald-700 font-bold">مكافآت: +{totalBonuses} ج.م</span>
                <span className="text-red-700 font-bold">خصومات: -{totalDeductions} ج.م</span>
              </div>
            </div>

            {adjustments.length === 0 ? (
              <p className="text-sm text-slate-500 py-8 text-center">
                لا توجد خصومات أو مكافآت مسجلة حتى الآن.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {adjustments.map((adj) => (
                  <div
                    key={adj.id}
                    className="py-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                        <span>{adj.employeeName}</span>
                        <span
                          className={`text-xs font-semibold ${
                            adj.type === 'bonus' ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          · {adj.type === 'bonus' ? 'مكافأة' : 'خصم'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">{adj.reason}</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        {adj.dateKey} · اعتماد: {adj.issuedByName}
                      </p>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <span
                        className={`font-mono text-sm font-bold tabular-nums ${
                          adj.type === 'bonus' ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {adj.type === 'bonus' ? `+${adj.amountEgp}` : `-${adj.amountEgp}`} ج.م
                      </span>
                      <button
                        type="button"
                        onClick={() => requestDeleteAdjustment(adj)}
                        className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:text-red-600 hover:border-red-200"
                        title="حذف البند"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmState?.open)}
        title={confirmState?.title ?? ''}
        description={confirmState?.description ?? ''}
        confirmLabel={confirmState?.confirmLabel}
        busy={confirmBusy}
        onConfirm={runConfirm}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
};
