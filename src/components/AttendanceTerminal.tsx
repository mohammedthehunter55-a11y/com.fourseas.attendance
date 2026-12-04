import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Crosshair,
  MapPin,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  formatRoleLabel,
  formatShiftLabel,
  getActiveShiftInfo,
  getCairoDateKey,
  UPTOWN_CAIRO_CENTER,
  verifyUptownCairoGeofence,
  type GeofenceCheckResult,
} from '../lib/geofence';
import type {
  Adjustment,
  AttendanceRecord,
  Employee,
  EmployeePrivateInfo,
  WorkSite,
} from '../types';
import { FaceBiometricScanner } from './FaceBiometricScanner';

interface AttendanceTerminalProps {
  employee: Employee;
  privateInfo: EmployeePrivateInfo | null;
  sites: WorkSite[];
  myAttendance: AttendanceRecord[];
  myAdjustments: Adjustment[];
}

export const AttendanceTerminal: React.FC<AttendanceTerminalProps> = ({
  employee,
  privateInfo,
  sites,
  myAttendance,
  myAdjustments,
}) => {
  const [now, setNow] = useState(() => new Date());
  const [coords, setCoords] = useState<{ lat: number; lng: number; accuracy: number } | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsLoading, setGpsLoading] = useState(true);
  const [geofence, setGeofence] = useState<GeofenceCheckResult | null>(null);
  const [actionMessage, setActionMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const requestGps = () => {
    setGpsLoading(true);
    setGpsError(null);
    if (!navigator.geolocation) {
      setGpsError('هذا المتصفح لا يدعم تحديد الموقع الجغرافي GPS.');
      setGpsLoading(false);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const nextCoords = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy),
        };
        setCoords(nextCoords);
        setGeofence(verifyUptownCairoGeofence(nextCoords.lat, nextCoords.lng, sites));
        setGpsLoading(false);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGpsError(
            'يرجى تفعيل صلاحية الموقع (GPS) للتأكد من وجودك داخل كومباوند أب تاون كايرو بالمقطم.'
          );
        } else {
          setGpsError('تعذر تحديد الموقع الجغرافي حالياً. تأكد من تفعيل GPS وحاول مجدداً.');
        }
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 15000 }
    );
  };

  useEffect(() => {
    requestGps();
  }, [sites.length]);

  useEffect(() => {
    if (coords) {
      setGeofence(verifyUptownCairoGeofence(coords.lat, coords.lng, sites));
    }
  }, [sites, coords]);

  const activeShift = getActiveShiftInfo(now);
  const todayKey = getCairoDateKey(now);
  const openRecord = myAttendance.find((r) => r.status === 'checked_in');
  const todayCompleted = myAttendance.find(
    (r) => r.dateKey === todayKey && r.status === 'completed'
  );

  const handleEnrollFace = async (result: {
    capturedDataUrl: string;
    confidence: number;
    reasonAr: string;
  }) => {
    setActionMessage(null);
    const batch = writeBatch(db);
    const empRef = doc(db, 'employees', employee.id);
    const privRef = doc(db, 'employees', employee.id, 'private', 'info');

    batch.update(empRef, {
      faceEnrolled: true,
      updatedAt: serverTimestamp(),
    });

    batch.set(
      privRef,
      {
        employeeId: employee.id,
        uid: employee.uid,
        email: privateInfo?.email || '',
        phone: privateInfo?.phone || '',
        faceReferenceDataUrl: result.capturedDataUrl,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    try {
      await batch.commit();
      setActionMessage({
        type: 'success',
        text: 'تم تسجيل بصمة الوجه المرجعية بنجاح. يمكنك الآن تسجيل الحضور والانصراف.',
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `employees/${employee.id}`);
    }
  };

  const handleAttendanceFaceSuccess = async (result: {
    capturedDataUrl: string;
    confidence: number;
    reasonAr: string;
  }) => {
    setActionMessage(null);

    if (!coords || !geofence) {
      setActionMessage({
        type: 'error',
        text: 'يجب تحديد الموقع الجغرافي أولاً قبل تسجيل الحضور أو الانصراف.',
      });
      return;
    }

    if (!geofence.isInside) {
      setActionMessage({
        type: 'error',
        text: `لا يمكن تسجيل البصمة خارج نطاق كومباوند أب تاون كايرو بالمقطم (المسافة الحالية ${geofence.distanceMeters} متر، الحد المسموح ${geofence.allowedRadiusMeters} متر).`,
      });
      return;
    }

    if (employee.status !== 'active') {
      setActionMessage({
        type: 'error',
        text: 'حسابك موقوف إدارياً حالياً. يرجى مراجعة الإدارة.',
      });
      return;
    }

    if (!openRecord) {
      // Check In
      const recordId = `att_${employee.id}_${Date.now()}`;
      const recordRef = doc(db, 'attendance', recordId);
      const payload = {
        employeeId: employee.id,
        employeeUid: employee.uid,
        employeeName: employee.fullName,
        employeeRole: employee.role,
        shiftType: employee.shiftType,
        dateKey: todayKey,
        siteId: geofence.nearestSite.id,
        siteName: geofence.nearestSite.name,
        checkInAt: serverTimestamp(),
        checkInLat: coords.lat,
        checkInLng: coords.lng,
        checkInDistanceMeters: geofence.distanceMeters,
        checkInFaceVerified: true,
        checkInFaceConfidence: Math.round(result.confidence),
        status: 'checked_in',
        ...(employee.supervisorUid ? { supervisorUid: employee.supervisorUid } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      try {
        await setDoc(recordRef, payload);
        setActionMessage({
          type: 'success',
          text: `تم تسجيل حضورك بنجاح في ${geofence.nearestSite.name} — وردية 12 ساعة.`,
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `attendance/${recordId}`);
      }
    } else {
      // Check Out
      const checkInDate = (openRecord.checkInAt as Timestamp | undefined)?.toDate() ?? new Date();
      const diffHours = Math.max(
        0,
        Math.min(24, Number(((Date.now() - checkInDate.getTime()) / 3600000).toFixed(2)))
      );
      const recordRef = doc(db, 'attendance', openRecord.id);

      try {
        await updateDoc(recordRef, {
          checkOutAt: serverTimestamp(),
          checkOutLat: coords.lat,
          checkOutLng: coords.lng,
          checkOutDistanceMeters: geofence.distanceMeters,
          checkOutFaceVerified: true,
          workedHours: diffHours,
          status: 'completed',
          updatedAt: serverTimestamp(),
        });
        setActionMessage({
          type: 'success',
          text: `تم تسجيل انصرافك بنجاح. إجمالي ساعات العمل المسجلة: ${diffHours.toFixed(2)} ساعة.`,
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `attendance/${openRecord.id}`);
      }
    }
  };

  const totalBonuses = myAdjustments
    .filter((a) => a.type === 'bonus')
    .reduce((sum, a) => sum + a.amountEgp, 0);
  const totalDeductions = myAdjustments
    .filter((a) => a.type === 'deduction')
    .reduce((sum, a) => sum + a.amountEgp, 0);

  const canCheckInOut =
    Boolean(coords && geofence?.isInside) && employee.status === 'active';

  return (
    <div className="space-y-6">
      {/* Compound Architectural Hero Banner */}
      <section className="relative overflow-hidden rounded-2xl border border-slate-200 bg-slate-950 text-white">
        <img
          src="/src/assets/images/uptown_cairo_compound_1796350112865.jpg"
          alt="كومباوند أب تاون كايرو بالمقطم"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-35"
        />
        <div className="relative bg-gradient-to-l from-slate-950/90 via-slate-950/75 to-slate-950/60 p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <p className="text-xs font-semibold text-amber-400">
              شركة فورسيز للأمن والحراسة · كومباوند أب تاون كايرو — المقطم
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold text-white leading-snug">
              مرحباً، {employee.fullName}
            </h1>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-200">
              <span>{formatRoleLabel(employee.role)}</span>
              <span aria-hidden="true">·</span>
              <span>{formatShiftLabel(employee.shiftType)}</span>
              <span aria-hidden="true">·</span>
              <span>{employee.gateLocation}</span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end gap-2 shrink-0">
            <div className="font-mono text-2xl sm:text-3xl font-bold text-white tabular-nums tracking-tight">
              {now.toLocaleTimeString('ar-EG', {
                timeZone: 'Africa/Cairo',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </div>
            <div className="text-xs text-amber-300 font-medium">
              {activeShift.labelAr} · {activeShift.windowAr}
            </div>
          </div>
        </div>
      </section>

      {/* Main 2-Column Operational Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left / Primary: Biometric Face Terminal */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                {!employee.faceEnrolled
                  ? 'تفعيل بصمة الوجه للمرة الأولى'
                  : openRecord
                    ? 'تسجيل الانصراف ببصمة الوجه'
                    : 'تسجيل الحضور ببصمة الوجه'}
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                {!employee.faceEnrolled
                  ? 'التقط صورة واضحة لوجهك لحفظها كمرجع معتمد للتحقق اليومي'
                  : 'نظام ورديات 12 ساعة على مدار 24 ساعة — يتم التحقق من الوجه والموقع معاً'}
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-800 flex items-center justify-center shrink-0">
              <UserCheck className="w-5 h-5" />
            </div>
          </div>

          {actionMessage && (
            <div
              className={`flex items-start gap-2.5 rounded-xl border p-4 text-sm ${
                actionMessage.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-red-200 bg-red-50 text-red-900'
              }`}
            >
              {actionMessage.type === 'success' ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              )}
              <span className="font-medium leading-relaxed">{actionMessage.text}</span>
            </div>
          )}

          {!employee.faceEnrolled ? (
            <FaceBiometricScanner
              mode="enroll"
              employeeName={employee.fullName}
              actionLabel="حفظ بصمة الوجه المرجعية"
              onSuccess={handleEnrollFace}
            />
          ) : (
            <>
              {!canCheckInOut && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs font-medium text-amber-900">
                  تنبيه أمني: زر تسجيل الحضور والانصراف مفعّل حصرياً عند التواجد داخل النطاق الجغرافي لكومباوند أب تاون كايرو بالمقطم.
                </div>
              )}
              <FaceBiometricScanner
                mode="verify"
                employeeName={employee.fullName}
                referenceImageDataUrl={privateInfo?.faceReferenceDataUrl}
                actionLabel={
                  openRecord ? 'تأكيد بصمة الوجه وتسجيل الانصراف' : 'تأكيد بصمة الوجه وتسجيل الحضور'
                }
                disabled={!canCheckInOut}
                onSuccess={handleAttendanceFaceSuccess}
              />
            </>
          )}
        </div>

        {/* Right: Uptown Cairo Geofencing & Shift Status */}
        <div className="lg:col-span-5 space-y-6">
          {/* GPS Geofence Panel */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-slate-900 text-amber-400 flex items-center justify-center shrink-0">
                  <MapPin className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    نطاق أب تاون كايرو — المقطم
                  </h3>
                  <p className="text-xs text-slate-500">التحقق الجغرافي المباشر (GPS Geofencing)</p>
                </div>
              </div>
              <button
                type="button"
                onClick={requestGps}
                disabled={gpsLoading}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${gpsLoading ? 'animate-spin' : ''}`} />
                تحديث الموقع
              </button>
            </div>

            {gpsError ? (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-800 leading-relaxed">
                {gpsError}
              </div>
            ) : geofence ? (
              <div className="space-y-3">
                <div
                  className={`flex items-center gap-2.5 rounded-xl border p-3.5 text-sm font-semibold ${
                    geofence.isInside
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-red-200 bg-red-50 text-red-900'
                  }`}
                >
                  {geofence.isInside ? (
                    <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
                  ) : (
                    <XCircle className="w-5 h-5 text-red-600 shrink-0" />
                  )}
                  <span>
                    {geofence.isInside
                      ? 'أنت داخل النطاق المعتمد لكومباوند أب تاون كايرو'
                      : 'أنت خارج النطاق الجغرافي لكومباوند أب تاون كايرو'}
                  </span>
                </div>

                <dl className="grid grid-cols-2 gap-3 text-xs pt-1">
                  <div className="border border-slate-200 rounded-xl p-3">
                    <dt className="text-slate-500">أقرب نقطة معتمدة</dt>
                    <dd className="mt-1 font-bold text-slate-900">{geofence.nearestSite.name}</dd>
                  </div>
                  <div className="border border-slate-200 rounded-xl p-3">
                    <dt className="text-slate-500">المسافة من النقطة</dt>
                    <dd className="mt-1 font-mono font-bold text-slate-900 tabular-nums">
                      {geofence.distanceMeters.toLocaleString('en-US')} م / {geofence.allowedRadiusMeters} م
                    </dd>
                  </div>
                  <div className="border border-slate-200 rounded-xl p-3 col-span-2 flex items-center justify-between">
                    <span className="text-slate-500 flex items-center gap-1.5">
                      <Crosshair className="w-3.5 h-3.5" />
                      إحداثياتك الحالية
                    </span>
                    <span className="font-mono text-slate-800 tabular-nums" dir="ltr">
                      {coords?.lat.toFixed(5)}, {coords?.lng.toFixed(5)} (±{coords?.accuracy}m)
                    </span>
                  </div>
                </dl>
              </div>
            ) : (
              <div className="text-xs text-slate-500 py-4 text-center">
                جاري تحديد موقعك الجغرافي داخل المقطم...
              </div>
            )}

            <p className="text-[11px] text-slate-500">
              المركز المرجعي للكومباوند: {UPTOWN_CAIRO_CENTER.lat}, {UPTOWN_CAIRO_CENTER.lng}
            </p>
          </div>

          {/* Shift Status & Personal Payroll Summary */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-800 flex items-center justify-center shrink-0">
                <Clock className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">حالة الوردية والحساب المالي</h3>
                <p className="text-xs text-slate-500">تاريخ اليوم: {todayKey}</p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-xl border border-slate-200 p-3">
                <div className="text-[11px] text-slate-500">اليومية الأساسية</div>
                <div className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                  {employee.dailyRateEgp} ج.م
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 p-3">
                <div className="text-[11px] text-slate-500">المكافآت</div>
                <div className="mt-1 font-mono text-base font-bold text-emerald-700 tabular-nums">
                  +{totalBonuses} ج.م
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 p-3">
                <div className="text-[11px] text-slate-500">الخصومات</div>
                <div className="mt-1 font-mono text-base font-bold text-red-700 tabular-nums">
                  -{totalDeductions} ج.م
                </div>
              </div>
            </div>

            <div className="border-t border-slate-100 pt-3 text-xs text-slate-600 flex items-center justify-between">
              <span>حالة وردية اليوم:</span>
              <span className="font-bold text-slate-900">
                {openRecord
                  ? 'حاضر الآن (في انتظار الانصراف)'
                  : todayCompleted
                    ? `مكتملة (${todayCompleted.workedHours?.toFixed(2) ?? '12.00'} ساعة)`
                    : 'لم يتم تسجيل الحضور بعد'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Personal Attendance & Adjustments History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6">
          <h3 className="text-base font-bold text-slate-900 mb-4">سجل حضوري الأخير</h3>
          {myAttendance.length === 0 ? (
            <p className="text-sm text-slate-500 py-6 text-center">
              لا توجد بصمات حضور مسجلة حتى الآن.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {myAttendance.slice(0, 8).map((rec) => (
                <div key={rec.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                  <div>
                    <div className="font-semibold text-slate-900">{rec.siteName}</div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {rec.dateKey} ·{' '}
                      {rec.checkInAt?.toDate().toLocaleTimeString('ar-EG', {
                        hour: '2-digit',
                        minute: '2-digit',
                      }) ?? '—'}
                      {rec.checkOutAt
                        ? ` ← ${rec.checkOutAt.toDate().toLocaleTimeString('ar-EG', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}`
                        : ''}
                    </div>
                  </div>
                  <div className="text-left shrink-0">
                    <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                      {rec.workedHours != null ? `${rec.workedHours.toFixed(2)} س` : 'حاضر'}
                    </div>
                    <div className="text-[11px] text-slate-500">{rec.checkInDistanceMeters} م</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6">
          <h3 className="text-base font-bold text-slate-900 mb-4">الجزاءات والمكافآت المسجلة</h3>
          {myAdjustments.length === 0 ? (
            <p className="text-sm text-slate-500 py-6 text-center">
              لا توجد مكافآت أو خصومات مسجلة على حسابك.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {myAdjustments.slice(0, 8).map((adj) => (
                <div key={adj.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                  <div>
                    <div className="font-semibold text-slate-900">{adj.reason}</div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {adj.dateKey} · بواسطة {adj.issuedByName}
                    </div>
                  </div>
                  <div
                    className={`font-mono text-sm font-bold tabular-nums shrink-0 ${
                      adj.type === 'bonus' ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {adj.type === 'bonus' ? `+${adj.amountEgp}` : `-${adj.amountEgp}`} ج.م
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
