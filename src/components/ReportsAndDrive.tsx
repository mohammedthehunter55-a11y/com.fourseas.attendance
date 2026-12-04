import React, { useEffect, useMemo, useState } from 'react';
import {
  CloudUpload,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  buildAttendanceCsv,
  buildPrintableHtmlReport,
  deleteDriveFile,
  listFourSeasDriveFiles,
  uploadReportToDrive,
} from '../lib/drive';
import { formatRoleLabel, getCairoDateKey } from '../lib/geofence';
import type {
  Adjustment,
  AttendanceRecord,
  DriveFileItem,
  Employee,
} from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { GoogleSignInButton } from './GoogleSignInButton';

interface ReportsAndDriveProps {
  employees: Employee[];
  attendance: AttendanceRecord[];
  adjustments: Adjustment[];
  driveToken: string | null;
  onReconnectDrive: () => Promise<void>;
}

function triggerFileDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const ReportsAndDrive: React.FC<ReportsAndDriveProps> = ({
  employees,
  attendance,
  adjustments,
  driveToken,
  onReconnectDrive,
}) => {
  const [dateFilter, setDateFilter] = useState(getCairoDateKey());
  const [showAllDates, setShowAllDates] = useState(true);
  const [shiftFilter, setShiftFilter] = useState<'all' | 'morning' | 'night'>('all');

  const [driveFiles, setDriveFiles] = useState<DriveFileItem[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [fileToDelete, setFileToDelete] = useState<DriveFileItem | null>(null);
  const [deletingFile, setDeletingFile] = useState(false);

  const filteredRecords = useMemo(() => {
    return attendance.filter((rec) => {
      if (!showAllDates && rec.dateKey !== dateFilter) return false;
      if (shiftFilter !== 'all' && rec.shiftType !== shiftFilter) return false;
      return true;
    });
  }, [attendance, dateFilter, showAllDates, shiftFilter]);

  const filteredAdjustments = useMemo(() => {
    if (showAllDates) return adjustments;
    return adjustments.filter((a) => a.dateKey === dateFilter);
  }, [adjustments, dateFilter, showAllDates]);

  const dateLabel = showAllDates ? 'جميع الأيام' : dateFilter;

  const refreshDriveFiles = async () => {
    if (!driveToken) return;
    setLoadingFiles(true);
    try {
      const files = await listFourSeasDriveFiles(driveToken);
      setDriveFiles(files);
    } catch (err) {
      setStatusMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'تعذر تحميل ملفات Google Drive.',
      });
    } finally {
      setLoadingFiles(false);
    }
  };

  useEffect(() => {
    if (driveToken) {
      refreshDriveFiles();
    }
  }, [driveToken]);

  const handleDownloadCsv = () => {
    const csv = buildAttendanceCsv(filteredRecords, employees, filteredAdjustments, dateLabel);
    const filename = `FourSeas_Attendance_${showAllDates ? 'All' : dateFilter}.csv`;
    triggerFileDownload(filename, csv, 'text/csv');
    setStatusMsg({
      type: 'success',
      text: `تم تجهيز وتنزيل ملف (${filename}) القابل للفتح في Excel والرفع على أي منصة ويب.`,
    });
  };

  const handleDownloadHtml = () => {
    const html = buildPrintableHtmlReport(filteredRecords, filteredAdjustments, dateLabel);
    const filename = `FourSeas_Report_${showAllDates ? 'All' : dateFilter}.html`;
    triggerFileDownload(filename, html, 'text/html');
    setStatusMsg({
      type: 'success',
      text: `تم تنزيل ملف التقرير الكامل (${filename}) بنجاح.`,
    });
  };

  const handleUploadToDrive = async (format: 'csv' | 'html') => {
    if (!driveToken) {
      setStatusMsg({
        type: 'error',
        text: 'يرجى ربط حساب Google Drive أولاً لرفع التقارير.',
      });
      return;
    }

    setUploading(true);
    setStatusMsg(null);
    try {
      const stamp = showAllDates ? getCairoDateKey() : dateFilter;
      const content =
        format === 'csv'
          ? buildAttendanceCsv(filteredRecords, employees, filteredAdjustments, dateLabel)
          : buildPrintableHtmlReport(filteredRecords, filteredAdjustments, dateLabel);
      const filename =
        format === 'csv'
          ? `FourSeas_Attendance_${stamp}.csv`
          : `FourSeas_Report_${stamp}.html`;
      const mimeType = format === 'csv' ? 'text/csv' : 'text/html';

      const uploaded = await uploadReportToDrive(driveToken, filename, content, mimeType);
      setStatusMsg({
        type: 'success',
        text: `تم رفع الملف "${uploaded.name}" إلى Google Drive بنجاح.`,
      });
      await refreshDriveFiles();
    } catch (err) {
      setStatusMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'فشل رفع الملف إلى Google Drive.',
      });
    } finally {
      setUploading(false);
    }
  };

  const confirmDeleteDriveFile = async () => {
    if (!driveToken || !fileToDelete) return;
    setDeletingFile(true);
    try {
      await deleteDriveFile(driveToken, fileToDelete.id);
      setStatusMsg({
        type: 'success',
        text: `تم حذف الملف "${fileToDelete.name}" من Google Drive.`,
      });
      setFileToDelete(null);
      await refreshDriveFiles();
    } catch (err) {
      setStatusMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'تعذر حذف الملف من Google Drive.',
      });
    } finally {
      setDeletingFile(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Filter Controls */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
            تقارير الحضور والانصراف وملفات Google Drive
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            تصدير ملفات الحضور اليومية بصيغة CSV / HTML قابلة للرفع على الويب أو الحفظ المباشر على Google Drive
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 border border-slate-200 rounded-xl px-3 min-h-[40px] cursor-pointer">
            <input
              type="checkbox"
              checked={showAllDates}
              onChange={(e) => setShowAllDates(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span>كل الأيام</span>
          </label>

          {!showAllDates && (
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs font-mono"
            />
          )}

          <select
            value={shiftFilter}
            onChange={(e) => setShiftFilter(e.target.value as 'all' | 'morning' | 'night')}
            className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold"
          >
            <option value="all">جميع الورديات (24 ساعة)</option>
            <option value="morning">الوردية الصباحية (8ص-8م)</option>
            <option value="night">الوردية المسائية (8م-8ص)</option>
          </select>
        </div>
      </div>

      {statusMsg && (
        <div
          className={`rounded-xl border p-4 text-sm font-medium ${
            statusMsg.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      {/* Export & Google Drive Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
          <h2 className="text-base font-bold text-slate-900">تصدير الملف ورفعه على الويب</h2>
          <p className="text-xs text-slate-500 leading-relaxed">
            قم بتنزيل ملف التقرير على جهازك لرفعه على أي صفحة ويب، أو ارفعه بضغطة واحدة إلى Google Drive الخاص بك.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800"
            >
              <FileSpreadsheet className="w-4 h-4 text-amber-400" />
              <span>تنزيل ملف Excel (CSV)</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadHtml}
              className="min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-bold text-slate-800 hover:bg-slate-50"
            >
              <Download className="w-4 h-4" />
              <span>تنزيل تقرير HTML</span>
            </button>
          </div>

          <div className="border-t border-slate-100 pt-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800">المزامنة مع Google Drive</span>
              <span className="text-xs text-slate-500">
                {driveToken ? 'متصل وجاهز للرفع' : 'يتطلب تأكيد الدخول'}
              </span>
            </div>

            {!driveToken ? (
              <GoogleSignInButton
                onClick={onReconnectDrive}
                label="ربط Google Drive لرفع الملفات"
              />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => handleUploadToDrive('csv')}
                  className="min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50"
                >
                  <CloudUpload className="w-4 h-4" />
                  <span>{uploading ? 'جاري الرفع...' : 'رفع CSV على Drive'}</span>
                </button>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => handleUploadToDrive('html')}
                  className="min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                >
                  <FileText className="w-4 h-4" />
                  <span>رفع HTML على Drive</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Google Drive Saved Files */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <FolderOpen className="w-5 h-5 text-amber-700" />
              <h2 className="text-base font-bold text-slate-900">
                ملفات تقارير فورسيز على Google Drive
              </h2>
            </div>
            {driveToken && (
              <button
                type="button"
                onClick={refreshDriveFiles}
                disabled={loadingFiles}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingFiles ? 'animate-spin' : ''}`} />
                تحديث
              </button>
            )}
          </div>

          {!driveToken ? (
            <div className="py-10 text-center text-sm text-slate-500">
              اضغط على "ربط Google Drive لرفع الملفات" لعرض وإدارة ملفات التقارير المحفوظة في حسابك.
            </div>
          ) : loadingFiles ? (
            <div className="py-10 text-center text-sm text-slate-500">
              جاري قراءة الملفات من Google Drive...
            </div>
          ) : driveFiles.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              لا توجد ملفات مرفوعة من التطبيق حتى الآن. استخدم زر الرفع لإرسال أول تقرير.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {driveFiles.map((file) => (
                <div
                  key={file.id}
                  className="py-3 flex items-center justify-between gap-3 text-sm"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate">{file.name}</div>
                    <div className="text-xs text-slate-500 font-mono mt-0.5">
                      {file.createdTime
                        ? new Date(file.createdTime).toLocaleString('ar-EG')
                        : '—'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {file.webViewLink && (
                      <a
                        href={file.webViewLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        فتح
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => setFileToDelete(file)}
                      className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-red-200 text-red-600 hover:bg-red-50"
                      title="حذف من Google Drive"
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

      {/* Live Attendance Log Preview Table */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <h2 className="text-base font-bold text-slate-900">
          معاينة سجل الحضور والانصراف ({filteredRecords.length} سجل)
        </h2>

        {filteredRecords.length === 0 ? (
          <p className="text-sm text-slate-500 py-8 text-center">
            لا توجد سجلات حضور مطابقة للتصفية الحالية.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-3 px-2 font-semibold">التاريخ</th>
                  <th className="py-3 px-2 font-semibold">الاسم</th>
                  <th className="py-3 px-2 font-semibold">الصفة</th>
                  <th className="py-3 px-2 font-semibold">الوردية</th>
                  <th className="py-3 px-2 font-semibold">الموقع (GPS)</th>
                  <th className="py-3 px-2 font-semibold">الحضور</th>
                  <th className="py-3 px-2 font-semibold">الانصراف</th>
                  <th className="py-3 px-2 font-semibold">الساعات</th>
                  <th className="py-3 px-2 font-semibold">بصمة الوجه</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRecords.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50/80">
                    <td className="py-3 px-2 font-mono text-xs tabular-nums">{rec.dateKey}</td>
                    <td className="py-3 px-2 font-bold text-slate-900">{rec.employeeName}</td>
                    <td className="py-3 px-2 text-xs text-slate-600">
                      {formatRoleLabel(rec.employeeRole)}
                    </td>
                    <td className="py-3 px-2 text-xs text-slate-700">
                      {rec.shiftType === 'morning' ? 'صباحي' : 'مسائي'}
                    </td>
                    <td className="py-3 px-2 text-xs text-slate-600">
                      {rec.siteName} ·{' '}
                      <span className="font-mono tabular-nums">{rec.checkInDistanceMeters} م</span>
                    </td>
                    <td className="py-3 px-2 font-mono text-xs tabular-nums">
                      {rec.checkInAt
                        ? rec.checkInAt.toDate().toLocaleTimeString('ar-EG', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : '—'}
                    </td>
                    <td className="py-3 px-2 font-mono text-xs tabular-nums">
                      {rec.checkOutAt
                        ? rec.checkOutAt.toDate().toLocaleTimeString('ar-EG', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : 'حاضر'}
                    </td>
                    <td className="py-3 px-2 font-mono text-xs font-bold tabular-nums">
                      {rec.workedHours != null ? `${rec.workedHours.toFixed(2)} س` : '—'}
                    </td>
                    <td className="py-3 px-2 text-xs text-emerald-700 font-semibold">
                      {rec.checkInFaceVerified
                        ? `مطابق (${Math.round(rec.checkInFaceConfidence)}%)`
                        : 'غير مؤكد'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(fileToDelete)}
        title="تأكيد حذف ملف من Google Drive"
        description={`هل أنت متأكد من حذف الملف "${fileToDelete?.name ?? ''}" نهائياً من Google Drive؟ لا يمكن التراجع عن هذا الإجراء.`}
        confirmLabel="حذف من Drive"
        busy={deletingFile}
        onConfirm={confirmDeleteDriveFile}
        onCancel={() => setFileToDelete(null)}
      />
    </div>
  );
};
