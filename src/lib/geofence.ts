import type { ShiftType, WorkSite } from '../types';

export const UPTOWN_CAIRO_CENTER = {
  lat: 30.0258,
  lng: 31.309,
  radiusMeters: 2000,
  name: 'كومباوند أب تاون كايرو — المقطم',
} as const;

export const DEFAULT_UPTOWN_SITES: Omit<WorkSite, 'createdByUid' | 'createdAt' | 'updatedAt'>[] = [
  {
    id: 'uptown_main_gate',
    name: 'البوابة الرئيسية — أب تاون كايرو',
    sector: 'محور أب تاون الرئيسي · المقطم',
    lat: 30.0258,
    lng: 31.309,
    radiusMeters: 2000,
    isActive: true,
  },
  {
    id: 'uptown_celesta',
    name: 'بوابة قطاع سيليستا (Celesta)',
    sector: 'المنطقة السكنية الشرقية · أب تاون كايرو',
    lat: 30.0294,
    lng: 31.3145,
    radiusMeters: 1500,
    isActive: true,
  },
  {
    id: 'uptown_levana',
    name: 'بوابة قطاع ليفانا وجولف فيو',
    sector: 'هضبة المقطم الغربية · أب تاون كايرو',
    lat: 30.0215,
    lng: 31.3038,
    radiusMeters: 1500,
    isActive: true,
  },
  {
    id: 'uptown_clubhouse',
    name: 'نادي أب تاون والكلوب هاوس',
    sector: 'المركز الاجتماعي · أب تاون كايرو',
    lat: 30.0272,
    lng: 31.3072,
    radiusMeters: 1200,
    isActive: true,
  },
];

/**
 * Computes great-circle distance between two GPS coordinates in meters (Haversine formula).
 */
export function calculateDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export interface GeofenceCheckResult {
  isInside: boolean;
  distanceMeters: number;
  allowedRadiusMeters: number;
  nearestSite: {
    id: string;
    name: string;
    sector: string;
    lat: number;
    lng: number;
    radiusMeters: number;
  };
}

/**
 * Verifies whether a user's GPS location lies within Uptown Cairo, Mokattam active work sites.
 */
export function verifyUptownCairoGeofence(
  userLat: number,
  userLng: number,
  sites: WorkSite[]
): GeofenceCheckResult {
  const activeSites = sites.filter((s) => s.isActive);
  const candidates =
    activeSites.length > 0
      ? activeSites
      : DEFAULT_UPTOWN_SITES.map((s) => ({ ...s, createdByUid: 'system' }));

  let bestSite = candidates[0];
  let minDistance = calculateDistanceMeters(userLat, userLng, bestSite.lat, bestSite.lng);
  let insideAny = minDistance <= bestSite.radiusMeters;

  for (const site of candidates) {
    const dist = calculateDistanceMeters(userLat, userLng, site.lat, site.lng);
    if (dist <= site.radiusMeters) {
      if (!insideAny || dist < minDistance) {
        bestSite = site;
        minDistance = dist;
        insideAny = true;
      }
    } else if (!insideAny && dist < minDistance) {
      bestSite = site;
      minDistance = dist;
    }
  }

  return {
    isInside: insideAny,
    distanceMeters: minDistance,
    allowedRadiusMeters: bestSite.radiusMeters,
    nearestSite: {
      id: bestSite.id,
      name: bestSite.name,
      sector: bestSite.sector,
      lat: bestSite.lat,
      lng: bestSite.lng,
      radiusMeters: bestSite.radiusMeters,
    },
  };
}

export function getCairoDateKey(date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(date);
}

export function getCairoHour(date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Cairo',
    hour: 'numeric',
    hour12: false,
  }).formatToParts(date);
  const hourStr = parts.find((p) => p.type === 'hour')?.value ?? '8';
  const h = Number(hourStr);
  return Number.isNaN(h) ? 8 : h % 24;
}

export function getActiveShiftInfo(date = new Date()): {
  shiftType: ShiftType;
  labelAr: string;
  windowAr: string;
  hoursInShift: number;
} {
  const hour = getCairoHour(date);
  if (hour >= 8 && hour < 20) {
    return {
      shiftType: 'morning',
      labelAr: 'الوردية الصباحية (12 ساعة)',
      windowAr: '08:00 صباحاً – 08:00 مساءً',
      hoursInShift: 12,
    };
  }
  return {
    shiftType: 'night',
    labelAr: 'الوردية المسائية (12 ساعة)',
    windowAr: '08:00 مساءً – 08:00 صباحاً',
    hoursInShift: 12,
  };
}

export function formatShiftLabel(shift: ShiftType): string {
  return shift === 'morning'
    ? 'الوردية الصباحية (08:00 ص – 08:00 م)'
    : 'الوردية المسائية (08:00 م – 08:00 ص)';
}

export function formatRoleLabel(role: 'admin' | 'supervisor' | 'monitor'): string {
  if (role === 'admin') return 'الإدارة العامة';
  if (role === 'supervisor') return 'مشرف';
  return 'مراقب أمن';
}
