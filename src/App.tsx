import React, { useEffect, useState } from 'react';
import {
  Award,
  FileSpreadsheet,
  KeyRound,
  LogOut,
  ScanFace,
  Users,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { AdminConsole } from './components/AdminConsole';
import { AttendanceTerminal } from './components/AttendanceTerminal';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls';
import { ReportsAndDrive } from './components/ReportsAndDrive';
import {
  db,
  googleSignIn,
  handleFirestoreError,
  initAuth,
  logout,
  OperationType,
  testConnection,
} from './lib/firebase';
import { DEFAULT_UPTOWN_SITES, formatRoleLabel, formatShiftLabel } from './lib/geofence';
import {
  ADMIN_DISPLAY_NAME,
  ADMIN_EMAIL,
  COMPANY_NAME,
  type Adjustment,
  type AttendanceRecord,
  type Employee,
  type EmployeePrivateInfo,
  type Invite,
  type WorkSite,
} from './types';

type TabKey = 'attendance' | 'team' | 'adjustments' | 'reports';

const FourSeasCrest: React.FC<{ className?: string }> = ({ className = 'w-8 h-8' }) => (
  <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
    <rect width="64" height="64" rx="14" fill="#0B1324" />
    <path
      d="M32 10L50 17V31C50 42.5 42.4 52.3 32 55C21.6 52.3 14 42.5 14 31V17L32 10Z"
      stroke="#D4AF37"
      strokeWidth="2.5"
      fill="#13223F"
    />
    <path
      d="M32 19L35 28L44 31L35 34L32 43L29 34L20 31L29 28L32 19Z"
      fill="#F6D78A"
    />
  </svg>
);

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [driveToken, setDriveToken] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [currentEmployee, setCurrentEmployee] = useState<Employee | null>(null);
  const [privateInfo, setPrivateInfo] = useState<EmployeePrivateInfo | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);

  const [activeTab, setActiveTab] = useState<TabKey>('attendance');

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [sites, setSites] = useState<WorkSite[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [adjustments, setAdjustments] = useState<Adjustment[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);

  // Invite onboarding state
  const [inviteTokenInput, setInviteTokenInput] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('invite')?.trim() || '';
  });
  const [pendingInvite, setPendingInvite] = useState<Invite | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [claimingInvite, setClaimingInvite] = useState(false);

  const isBootstrappedAdmin =
    Boolean(user?.emailVerified) && user?.email?.toLowerCase() === ADMIN_EMAIL;

  useEffect(() => {
    testConnection();
    const unsub = initAuth((nextUser, token) => {
      setUser(nextUser);
      setDriveToken(token);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  // Bootstrap admin or locate employee record
  useEffect(() => {
    if (!authReady || !user) {
      setCurrentEmployee(null);
      setPrivateInfo(null);
      return;
    }

    let cancelled = false;
    const bootstrapOrLoadProfile = async () => {
      setProfileLoading(true);
      let currentOp = OperationType.GET;
      let currentPath = `employees/${user.uid}`;
      try {
        if (isBootstrappedAdmin) {
          currentOp = OperationType.GET;
          currentPath = `admins/${user.uid}`;
          const adminDocRef = doc(db, 'admins', user.uid);
          const adminSnap = await getDoc(adminDocRef);
          if (!adminSnap.exists()) {
            currentOp = OperationType.CREATE;
            await setDoc(adminDocRef, {
              uid: user.uid,
              email: user.email ?? ADMIN_EMAIL,
              fullName: ADMIN_DISPLAY_NAME,
              createdAt: serverTimestamp(),
            });
          }

          currentOp = OperationType.GET;
          currentPath = `employees/${user.uid}`;
          const empDocRef = doc(db, 'employees', user.uid);
          const empSnap = await getDoc(empDocRef);
          if (!empSnap.exists()) {
            currentOp = OperationType.CREATE;
            await setDoc(empDocRef, {
              uid: user.uid,
              fullName: ADMIN_DISPLAY_NAME,
              role: 'admin',
              shiftType: 'morning',
              gateLocation: 'الإدارة العامة — أب تاون كايرو بالمقطم',
              status: 'active',
              faceEnrolled: false,
              dailyRateEgp: 0,
              createdByUid: user.uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            currentPath = `employees/${user.uid}/private/info`;
            await setDoc(doc(db, 'employees', user.uid, 'private', 'info'), {
              employeeId: user.uid,
              uid: user.uid,
              email: user.email ?? ADMIN_EMAIL,
              phone: '',
              updatedAt: serverTimestamp(),
            });
          }

          // Seed default Uptown Cairo sites if empty
          currentOp = OperationType.LIST;
          currentPath = 'sites';
          const sitesSnap = await getDocs(collection(db, 'sites'));
          if (sitesSnap.empty) {
            currentOp = OperationType.WRITE;
            const batch = writeBatch(db);
            for (const s of DEFAULT_UPTOWN_SITES) {
              batch.set(doc(db, 'sites', s.id), {
                name: s.name,
                sector: s.sector,
                lat: s.lat,
                lng: s.lng,
                radiusMeters: s.radiusMeters,
                isActive: true,
                createdByUid: user.uid,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
            await batch.commit();
          }
        }

        // Load own employee record (by direct doc id or uid query)
        currentOp = OperationType.GET;
        currentPath = `employees/${user.uid}`;
        const directSnap = await getDoc(doc(db, 'employees', user.uid));
        if (directSnap.exists() && !cancelled) {
          setCurrentEmployee({ id: directSnap.id, ...(directSnap.data() as Omit<Employee, 'id'>) });
          setProfileLoading(false);
          return;
        }

        currentOp = OperationType.LIST;
        currentPath = 'employees';
        const q = query(collection(db, 'employees'), where('uid', '==', user.uid));
        const qSnap = await getDocs(q);
        if (!qSnap.empty && !cancelled) {
          const first = qSnap.docs[0];
          setCurrentEmployee({ id: first.id, ...(first.data() as Omit<Employee, 'id'>) });
          setProfileLoading(false);
          return;
        }

        // Not linked yet — check if invite token is in URL
        if (inviteTokenInput && !cancelled) {
          currentOp = OperationType.GET;
          currentPath = `invites/${inviteTokenInput}`;
          const invSnap = await getDoc(doc(db, 'invites', inviteTokenInput));
          if (invSnap.exists()) {
            const invData = { id: invSnap.id, ...(invSnap.data() as Omit<Invite, 'id'>) };
            if (invData.status === 'pending') {
              setPendingInvite(invData);
            } else {
              setInviteError('رابط الدعوة هذا تم استخدامه مسبقاً أو لم يعد صالحاً.');
            }
          } else {
            setInviteError('لم يتم العثور على رابط الدعوة المطلوب.');
          }
        }
      } catch (err) {
        handleFirestoreError(err, currentOp, currentPath);
      } finally {
        if (!cancelled) setProfileLoading(false);
      }
    };

    bootstrapOrLoadProfile();
    return () => {
      cancelled = true;
    };
  }, [authReady, user, isBootstrappedAdmin]);

  // Real-time Firestore listeners once employee profile is active
  useEffect(() => {
    if (!authReady || !user || !currentEmployee) return;

    const isAdmin = currentEmployee.role === 'admin' || isBootstrappedAdmin;

    const sitesQuery = isAdmin
      ? collection(db, 'sites')
      : query(collection(db, 'sites'), where('isActive', '==', true));

    const unsubSites = onSnapshot(
      sitesQuery,
      (snap) => {
        setSites(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkSite, 'id'>) })));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'sites')
    );

    const unsubPriv = onSnapshot(
      doc(db, 'employees', currentEmployee.id, 'private', 'info'),
      (snap) => {
        if (snap.exists()) {
          setPrivateInfo(snap.data() as EmployeePrivateInfo);
        }
      },
      (err) =>
        handleFirestoreError(
          err,
          OperationType.GET,
          `employees/${currentEmployee.id}/private/info`
        )
    );

    const empQuery = isAdmin
      ? query(collection(db, 'employees'), orderBy('createdAt', 'desc'))
      : currentEmployee.role === 'supervisor'
        ? query(collection(db, 'employees'), where('supervisorUid', '==', user.uid))
        : query(collection(db, 'employees'), where('uid', '==', user.uid));

    const unsubEmployees = onSnapshot(
      empQuery,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Employee, 'id'>) }));
        setEmployees(list);
        const me = list.find((e) => e.id === currentEmployee.id);
        if (me) setCurrentEmployee(me);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'employees')
    );

    const attQuery = isAdmin
      ? query(collection(db, 'attendance'), orderBy('createdAt', 'desc'))
      : currentEmployee.role === 'supervisor'
        ? query(collection(db, 'attendance'), where('supervisorUid', '==', user.uid))
        : query(collection(db, 'attendance'), where('employeeUid', '==', user.uid));

    const unsubAttendance = onSnapshot(
      attQuery,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<AttendanceRecord, 'id'>),
        }));
        list.sort(
          (a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0)
        );
        setAttendance(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'attendance')
    );

    const adjQuery = isAdmin
      ? query(collection(db, 'adjustments'), orderBy('createdAt', 'desc'))
      : query(collection(db, 'adjustments'), where('employeeUid', '==', user.uid));

    const unsubAdjustments = onSnapshot(
      adjQuery,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Adjustment, 'id'>),
        }));
        list.sort(
          (a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0)
        );
        setAdjustments(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'adjustments')
    );

    let unsubInvites: (() => void) | undefined;
    if (isAdmin) {
      unsubInvites = onSnapshot(
        query(collection(db, 'invites'), orderBy('createdAt', 'desc')),
        (snap) => {
          setInvites(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Invite, 'id'>) })));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'invites')
      );
    }

    return () => {
      unsubSites();
      unsubPriv();
      unsubEmployees();
      unsubAttendance();
      unsubAdjustments();
      if (unsubInvites) unsubInvites();
    };
  }, [authReady, user?.uid, currentEmployee?.id, currentEmployee?.role, isBootstrappedAdmin]);

  const handleGoogleLogin = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      const res = await googleSignIn();
      setUser(res.user);
      setDriveToken(res.accessToken);
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? err.message
          : 'تعذر إتمام تسجيل الدخول بحساب Google. حاول مرة أخرى.'
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleLookupInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviteError(null);
    const cleaned = inviteTokenInput.trim();
    if (!cleaned) return;
    try {
      const snap = await getDoc(doc(db, 'invites', cleaned));
      if (!snap.exists()) {
        setInviteError('رمز الدعوة غير صحيح. تأكد من الرابط المرسل من الإدارة.');
        return;
      }
      const inv = { id: snap.id, ...(snap.data() as Omit<Invite, 'id'>) };
      if (inv.status !== 'pending') {
        setInviteError('تم استخدام رابط الدعوة هذا من قبل أو تم إلغاؤه.');
        return;
      }
      setPendingInvite(inv);
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `invites/${cleaned}`);
    }
  };

  const handleClaimInvite = async () => {
    if (!user || !pendingInvite) return;
    setClaimingInvite(true);
    setInviteError(null);
    try {
      const batch = writeBatch(db);
      const targetEmpId = pendingInvite.preassignedEmployeeId || user.uid;

      batch.update(doc(db, 'invites', pendingInvite.token), {
        status: 'claimed',
        claimedByUid: user.uid,
        updatedAt: serverTimestamp(),
      });

      if (pendingInvite.preassignedEmployeeId) {
        batch.update(doc(db, 'employees', targetEmpId), {
          uid: user.uid,
          inviteToken: pendingInvite.token,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(doc(db, 'employees', targetEmpId), {
          uid: user.uid,
          fullName: pendingInvite.targetName || user.displayName || 'موظف فورسيز',
          role: pendingInvite.role,
          shiftType: pendingInvite.shiftType,
          gateLocation: pendingInvite.gateLocation,
          status: 'active',
          faceEnrolled: false,
          dailyRateEgp: pendingInvite.dailyRateEgp,
          inviteToken: pendingInvite.token,
          createdByUid: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      batch.set(
        doc(db, 'employees', targetEmpId, 'private', 'info'),
        {
          employeeId: targetEmpId,
          uid: user.uid,
          email: user.email ?? '',
          phone: pendingInvite.targetPhone ?? '',
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      await batch.commit();

      const freshSnap = await getDoc(doc(db, 'employees', targetEmpId));
      if (freshSnap.exists()) {
        setCurrentEmployee({ id: freshSnap.id, ...(freshSnap.data() as Omit<Employee, 'id'>) });
      }
      setPendingInvite(null);
      window.history.replaceState({}, '', '/');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `invites/${pendingInvite.token}`);
    } finally {
      setClaimingInvite(false);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="text-sm font-semibold text-slate-600">جاري تجهيز نظام فورسيز...</div>
      </div>
    );
  }

  // Unauthenticated Screen
  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-4 sm:px-8 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
            <FourSeasCrest className="w-9 h-9" />
            <span className="text-lg font-bold text-slate-900">{COMPANY_NAME}</span>
          </div>
          <PWAInstallButton variant="header" />
        </header>

        <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
          <div className="max-w-5xl w-full grid grid-cols-1 lg:grid-cols-12 bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-xs items-stretch">
            <div className="lg:col-span-6 p-6 sm:p-10 flex flex-col justify-between space-y-6">
              <div className="space-y-4">
                <p className="text-xs font-semibold text-amber-700">
                  كومباوند أب تاون كايرو — المقطم
                </p>
                <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 leading-tight text-balance">
                  نظام الحضور والانصراف الذكي لشركة {COMPANY_NAME}
                </h1>
                <p className="text-sm text-slate-600 leading-relaxed">
                  بصمة الوجه المباشرة والتحقق الجغرافي الدقيق (GPS) للمراقبين والمشرفين بنظام الورديات 12 ساعة على مدار 24 ساعة، مع لوحة إدارة متكاملة وتقارير جاهزة للرفع على Google Drive.
                </p>

                {inviteTokenInput && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs font-semibold text-amber-900">
                    تم رصد رابط دعوة للانضمام إلى فريق العمل. سجل الدخول بحساب Google لإكمال الانضمام.
                  </div>
                )}

                {authError && (
                  <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs font-medium text-red-800">
                    {authError}
                  </div>
                )}

                <div className="pt-2 flex flex-col sm:flex-row gap-3">
                  <GoogleSignInButton onClick={handleGoogleLogin} disabled={signingIn} />
                </div>
              </div>

              <div className="border-t border-slate-100 pt-4 text-xs text-slate-500 space-y-1">
                <div>الإدارة العامة وتصميم التطبيق: <strong className="text-slate-800">{ADMIN_DISPLAY_NAME}</strong></div>
                <div>الوردية الصباحية 08:00 ص – 08:00 م · الوردية المسائية 08:00 م – 08:00 ص</div>
              </div>
            </div>

            <div className="lg:col-span-6 relative min-h-[260px] lg:min-h-[440px] bg-slate-950">
              <img
                src="/src/assets/images/uptown_cairo_compound_1796350112865.jpg"
                alt="بوابة كومباوند أب تاون كايرو بالمقطم"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-slate-950/20 to-transparent flex items-end p-6">
                <div className="text-white space-y-1">
                  <div className="text-xs font-semibold text-amber-300">نطاق العمل المعتمد</div>
                  <div className="text-base font-bold">كومباوند أب تاون كايرو — المقطم</div>
                </div>
              </div>
            </div>
          </div>
        </main>

        <OfflineIndicator />
      </div>
    );
  }

  // Loading Employee Profile
  if (profileLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="text-sm font-semibold text-slate-600">
          جاري تحميل بيانات الحساب والصلاحيات...
        </div>
      </div>
    );
  }

  // Authenticated User Waiting for Invite Claim
  if (!currentEmployee) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-4 sm:px-8 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <FourSeasCrest className="w-9 h-9" />
            <span className="text-lg font-bold text-slate-900">{COMPANY_NAME}</span>
          </div>
          <button
            type="button"
            onClick={logout}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="w-4 h-4" />
            خروج
          </button>
        </header>

        <main className="flex-1 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-slate-900 text-amber-400 flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">تفعيل الانضمام لفريق فورسيز</h2>
                <p className="text-xs text-slate-500">{user.email}</p>
              </div>
            </div>

            {inviteError && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-800">
                {inviteError}
              </div>
            )}

            {pendingInvite ? (
              <div className="space-y-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-sm">
                  <div className="font-bold text-slate-900">{pendingInvite.targetName}</div>
                  <div className="text-xs text-slate-600">
                    الصفة: <strong>{formatRoleLabel(pendingInvite.role)}</strong>
                  </div>
                  <div className="text-xs text-slate-600">
                    الوردية: <strong>{formatShiftLabel(pendingInvite.shiftType)}</strong>
                  </div>
                  <div className="text-xs text-slate-600">
                    الموقع: <strong>{pendingInvite.gateLocation}</strong>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={claimingInvite}
                  onClick={handleClaimInvite}
                  className="min-h-[48px] w-full rounded-xl bg-slate-900 py-3 text-sm font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {claimingInvite ? 'جاري تفعيل العضوية...' : 'تأكيد الانضمام وفتح البصمة'}
                </button>
              </div>
            ) : (
              <form onSubmit={handleLookupInvite} className="space-y-4">
                <p className="text-xs text-slate-600 leading-relaxed">
                  حسابك غير مسجل بعد في قاعدة بيانات شركة فورسيز. أدخل رمز الدعوة المرسل لك من الإدارة العامة ({ADMIN_DISPLAY_NAME}) أو افتح رابط الدعوة مباشرة.
                </p>
                <input
                  type="text"
                  value={inviteTokenInput}
                  onChange={(e) => setInviteTokenInput(e.target.value)}
                  placeholder="مثال: FS_A1B2C3D4"
                  dir="ltr"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm font-mono"
                />
                <button
                  type="submit"
                  className="min-h-[46px] w-full rounded-xl bg-amber-600 py-2.5 text-sm font-bold text-white hover:bg-amber-700"
                >
                  التحقق من الدعوة
                </button>
              </form>
            )}
          </div>
        </main>
      </div>
    );
  }

  const isAdmin = currentEmployee.role === 'admin' || isBootstrappedAdmin;
  const isSupervisor = currentEmployee.role === 'supervisor';

  const navItems: { key: TabKey; label: string; icon: React.ReactNode; visible: boolean }[] = [
    {
      key: 'attendance',
      label: 'البصمة والحضور',
      icon: <ScanFace className="w-5 h-5" />,
      visible: true,
    },
    {
      key: 'team',
      label: 'إدارة الفريق',
      icon: <Users className="w-5 h-5" />,
      visible: isAdmin,
    },
    {
      key: 'adjustments',
      label: 'الجزاءات والمكافآت',
      icon: <Award className="w-5 h-5" />,
      visible: isAdmin,
    },
    {
      key: 'reports',
      label: 'التقارير و Drive',
      icon: <FileSpreadsheet className="w-5 h-5" />,
      visible: isAdmin || isSupervisor,
    },
  ];

  const visibleNav = navItems.filter((item) => item.visible);

  const myAttendance = attendance.filter((a) => a.employeeUid === user.uid || a.employeeId === currentEmployee.id);
  const myAdjustments = adjustments.filter((a) => a.employeeUid === user.uid || a.employeeId === currentEmployee.id);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col pb-20 md:pb-0">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 sm:px-8 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <FourSeasCrest className="w-8 h-8" />
          <span className="text-lg font-bold tracking-tight text-slate-900">{COMPANY_NAME}</span>
        </div>

        {/* Zone 2: Clean Single-Line Nav Links */}
        <nav className="hidden md:flex items-center gap-6">
          {visibleNav.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setActiveTab(item.key)}
              className={`py-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === item.key
                  ? 'border-amber-600 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        {/* Zone 3: Primary Action + Sign out */}
        <div className="flex items-center gap-2.5 shrink-0">
          <PWAInstallButton variant="header" />
          <button
            type="button"
            onClick={logout}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <LogOut className="w-4 h-4" />
            <span>خروج</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-8 py-6">
        {activeTab === 'attendance' && (
          <AttendanceTerminal
            employee={currentEmployee}
            privateInfo={privateInfo}
            sites={sites}
            myAttendance={myAttendance}
            myAdjustments={myAdjustments}
          />
        )}

        {activeTab === 'team' && isAdmin && (
          <AdminConsole
            section="team"
            adminUid={user.uid}
            adminName={currentEmployee.fullName || ADMIN_DISPLAY_NAME}
            employees={employees}
            attendance={attendance}
            adjustments={adjustments}
            invites={invites}
            sites={sites}
          />
        )}

        {activeTab === 'adjustments' && isAdmin && (
          <AdminConsole
            section="adjustments"
            adminUid={user.uid}
            adminName={currentEmployee.fullName || ADMIN_DISPLAY_NAME}
            employees={employees}
            attendance={attendance}
            adjustments={adjustments}
            invites={invites}
            sites={sites}
          />
        )}

        {activeTab === 'reports' && (isAdmin || isSupervisor) && (
          <ReportsAndDrive
            employees={employees}
            attendance={attendance}
            adjustments={adjustments}
            driveToken={driveToken}
            onReconnectDrive={handleGoogleLogin}
          />
        )}
      </main>

      {/* Clean Footer */}
      <footer className="hidden md:block border-t border-slate-200 bg-white px-8 py-4 text-xs text-slate-500">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
          <span>
            شركة فورسيز للأمن والحراسة · كومباوند أب تاون كايرو — المقطم
          </span>
          <span>تصميم وإدارة التطبيق: {ADMIN_DISPLAY_NAME}</span>
        </div>
      </footer>

      {/* Mobile Bottom Tab Bar (<= 15% mobile height) */}
      <nav
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
        aria-label="التنقل الرئيسي"
      >
        <div
          className="grid h-16 items-center"
          style={{ gridTemplateColumns: `repeat(${visibleNav.length}, minmax(0, 1fr))` }}
        >
          {visibleNav.map((item) => {
            const isActive = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                className={`min-h-[48px] flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors ${
                  isActive ? 'text-amber-700' : 'text-slate-500'
                }`}
              >
                {item.icon}
                <span className="truncate max-w-[90px]">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <OfflineIndicator />
    </div>
  );
}
