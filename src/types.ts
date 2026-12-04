import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'admin' | 'supervisor' | 'monitor';
export type ShiftType = 'morning' | 'night';
export type EmployeeStatus = 'active' | 'suspended';
export type AttendanceStatus = 'checked_in' | 'completed' | 'flagged';
export type AdjustmentType = 'deduction' | 'bonus';
export type InviteStatus = 'pending' | 'claimed' | 'revoked';

export const ADMIN_EMAIL = 'mohammedthehunter55@gmail.com';
export const ADMIN_DISPLAY_NAME = 'محمد شعبان عبد العزيز';
export const COMPANY_NAME = 'فورسيز';

export const LIMITS = {
  NAME_MIN: 2,
  NAME_MAX: 120,
  GATE_MAX: 120,
  REASON_MIN: 2,
  REASON_MAX: 300,
  NOTES_MAX: 300,
  PHONE_MAX: 32,
  EMAIL_MAX: 160,
} as const;

export interface Employee {
  id: string;
  uid: string;
  fullName: string;
  role: UserRole;
  shiftType: ShiftType;
  gateLocation: string;
  status: EmployeeStatus;
  faceEnrolled: boolean;
  dailyRateEgp: number;
  supervisorUid?: string;
  inviteToken?: string;
  createdByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface EmployeePrivateInfo {
  employeeId: string;
  uid: string;
  email?: string;
  phone?: string;
  faceReferenceDataUrl?: string;
  updatedAt?: Timestamp;
}

export interface WorkSite {
  id: string;
  name: string;
  sector: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  isActive: boolean;
  createdByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AttendanceRecord {
  id: string;
  employeeId: string;
  employeeUid: string;
  employeeName: string;
  employeeRole: UserRole;
  shiftType: ShiftType;
  dateKey: string;
  siteId: string;
  siteName: string;
  checkInAt?: Timestamp;
  checkInLat: number;
  checkInLng: number;
  checkInDistanceMeters: number;
  checkInFaceVerified: boolean;
  checkInFaceConfidence: number;
  checkOutAt?: Timestamp;
  checkOutLat?: number;
  checkOutLng?: number;
  checkOutDistanceMeters?: number;
  checkOutFaceVerified?: boolean;
  workedHours?: number;
  status: AttendanceStatus;
  supervisorUid?: string;
  notes?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Adjustment {
  id: string;
  employeeId: string;
  employeeUid: string;
  employeeName: string;
  type: AdjustmentType;
  amountEgp: number;
  reason: string;
  dateKey: string;
  issuedByUid: string;
  issuedByName: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Invite {
  id: string;
  token: string;
  targetName: string;
  targetPhone?: string;
  role: 'supervisor' | 'monitor';
  shiftType: ShiftType;
  gateLocation: string;
  dailyRateEgp: number;
  status: InviteStatus;
  claimedByUid?: string;
  preassignedEmployeeId?: string;
  createdByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  createdTime?: string;
  webViewLink?: string;
}
