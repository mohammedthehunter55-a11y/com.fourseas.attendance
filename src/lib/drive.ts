import type { Adjustment, AttendanceRecord, DriveFileItem, Employee } from '../types';
import { formatRoleLabel, formatShiftLabel } from './geofence';

export function buildAttendanceCsv(
  records: AttendanceRecord[],
  employees: Employee[],
  adjustments: Adjustment[],
  dateFilterLabel: string
): string {
  const empMap = new Map(employees.map((e) => [e.id, e]));
  const adjByEmployee = new Map<string, { bonus: number; deduction: number }>();

  for (const adj of adjustments) {
    const current = adjByEmployee.get(adj.employeeId) ?? { bonus: 0, deduction: 0 };
    if (adj.type === 'bonus') {
      current.bonus += adj.amountEgp;
    } else {
      current.deduction += adj.amountEgp;
    }
    adjByEmployee.set(adj.employeeId, current);
  }

  const header = [
    'التاريخ',
    'الاسم',
    'الصفة',
    'الوردية (12 ساعة)',
    'الموقع داخل أب تاون كايرو',
    'وقت الحضور',
    'وقت الانصراف',
    'ساعات العمل',
    'المسافة من النقطة (متر)',
    'تأكيد بصمة الوجه',
    'الحالة',
    'إجمالي المكافآت (ج.م)',
    'إجمالي الخصومات (ج.م)',
    'الأجر اليومي الأساسي (ج.م)',
    'الصافي التقديري (ج.م)',
  ];

  const rows = records.map((rec) => {
    const emp = empMap.get(rec.employeeId);
    const adj = adjByEmployee.get(rec.employeeId) ?? { bonus: 0, deduction: 0 };
    const dailyRate = emp?.dailyRateEgp ?? 0;
    const net = Math.max(0, dailyRate + adj.bonus - adj.deduction);

    const checkInTime = rec.checkInAt
      ? rec.checkInAt.toDate().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })
      : '—';
    const checkOutTime = rec.checkOutAt
      ? rec.checkOutAt.toDate().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })
      : 'قيد العمل';

    const statusAr =
      rec.status === 'completed'
        ? 'مكتمل (12 ساعة)'
        : rec.status === 'checked_in'
          ? 'حاضر بالوردية'
          : 'ملاحظة إدارية';

    return [
      rec.dateKey,
      rec.employeeName,
      formatRoleLabel(rec.employeeRole),
      formatShiftLabel(rec.shiftType),
      rec.siteName,
      checkInTime,
      checkOutTime,
      rec.workedHours != null ? rec.workedHours.toFixed(2) : '—',
      String(rec.checkInDistanceMeters),
      rec.checkInFaceVerified ? `مطابق (${Math.round(rec.checkInFaceConfidence)}%)` : 'غير مؤكد',
      statusAr,
      String(adj.bonus),
      String(adj.deduction),
      String(dailyRate),
      String(net),
    ]
      .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
      .join(',');
  });

  const metaLine = `"شركة فورسيز للأمن والحراسة — تقرير الحضور والانصراف (${dateFilterLabel}) — إدارة: محمد شعبان عبد العزيز"`;
  return '\uFEFF' + [metaLine, header.map((h) => `"${h}"`).join(','), ...rows].join('\n');
}

export function buildPrintableHtmlReport(
  records: AttendanceRecord[],
  adjustments: Adjustment[],
  dateLabel: string
): string {
  const rowsHtml = records
    .map((r) => {
      const checkIn = r.checkInAt ? r.checkInAt.toDate().toLocaleTimeString('ar-EG') : '—';
      const checkOut = r.checkOutAt ? r.checkOutAt.toDate().toLocaleTimeString('ar-EG') : 'حاضر';
      return `<tr>
        <td>${r.dateKey}</td>
        <td>${r.employeeName}</td>
        <td>${formatRoleLabel(r.employeeRole)}</td>
        <td>${formatShiftLabel(r.shiftType)}</td>
        <td>${r.siteName} (${r.checkInDistanceMeters} م)</td>
        <td>${checkIn}</td>
        <td>${checkOut}</td>
        <td>${r.workedHours != null ? r.workedHours.toFixed(2) + ' س' : '—'}</td>
        <td>${r.checkInFaceVerified ? 'نعم' : 'لا'}</td>
      </tr>`;
    })
    .join('');

  const adjHtml = adjustments
    .map(
      (a) => `<tr>
      <td>${a.dateKey}</td>
      <td>${a.employeeName}</td>
      <td>${a.type === 'bonus' ? 'مكافأة' : 'خصم'}</td>
      <td>${a.amountEgp} ج.م</td>
      <td>${a.reason}</td>
    </tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>تقرير حضور فورسيز — ${dateLabel}</title>
  <style>
    body { font-family: Tahoma, Arial, sans-serif; padding: 24px; color: #0f172a; }
    h1, h2 { margin-bottom: 8px; }
    p.meta { color: #475569; margin-bottom: 20px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 24px; font-size: 13px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: right; }
    th { background: #0b1324; color: #ffffff; }
  </style>
</head>
<body>
  <h1>شركة فورسيز — تقرير الحضور والانصراف</h1>
  <p class="meta">الموقع: كومباوند أب تاون كايرو، المقطم · التاريخ: ${dateLabel} · الإدارة والتصميم: محمد شعبان عبد العزيز</p>
  <h2>سجل الحضور بالورديات (12 ساعة / 24 ساعة)</h2>
  <table>
    <thead>
      <tr>
        <th>التاريخ</th><th>الاسم</th><th>الصفة</th><th>الوردية</th><th>الموقع</th>
        <th>الحضور</th><th>الانصراف</th><th>الساعات</th><th>بصمة الوجه</th>
      </tr>
    </thead>
    <tbody>${rowsHtml || '<tr><td colspan="9">لا توجد سجلات</td></tr>'}</tbody>
  </table>
  <h2>سجل الجزاءات والمكافآت</h2>
  <table>
    <thead>
      <tr><th>التاريخ</th><th>الاسم</th><th>النوع</th><th>المبلغ</th><th>السبب</th></tr>
    </thead>
    <tbody>${adjHtml || '<tr><td colspan="5">لا توجد جزاءات أو مكافآت</td></tr>'}</tbody>
  </table>
</body>
</html>`;
}

export async function uploadReportToDrive(
  accessToken: string,
  filename: string,
  content: string,
  mimeType: string
): Promise<DriveFileItem> {
  const metadata = {
    name: filename,
    mimeType,
    description: 'Four Seas Uptown Cairo Attendance & Payroll Report',
  };

  const boundary = 'fourseas_boundary_' + Date.now();
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mimeType}; charset=UTF-8\r\n\r\n` +
    `${content}\r\n` +
    `--${boundary}--`;

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,createdTime,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`فشل الرفع إلى Google Drive (${res.status}): ${errText}`);
  }

  return (await res.json()) as DriveFileItem;
}

export async function listFourSeasDriveFiles(accessToken: string): Promise<DriveFileItem[]> {
  const params = new URLSearchParams({
    q: "trashed = false",
    orderBy: 'createdTime desc',
    pageSize: '20',
    fields: 'files(id,name,mimeType,size,createdTime,webViewLink)',
  });

  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`تعذر قراءة ملفات Google Drive (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as { files?: DriveFileItem[] };
  return data.files ?? [];
}

export async function deleteDriveFile(accessToken: string, fileId: string): Promise<void> {
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`تعذر حذف الملف من Google Drive (${res.status}): ${errText}`);
  }
}
