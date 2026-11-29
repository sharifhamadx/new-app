import {
  MatchmakerResult,
  TripItinerary,
  CityLiveConditions,
  OfflineVaultEntry,
  SosMedicalProfile,
  WellnessPlanResult,
} from '../types';

export interface SharedTripPayload {
  city: string;
  result: MatchmakerResult;
  itinerary?: TripItinerary | null;
  sharedAt?: string;
}

export interface OfflineVaultPayload {
  city: string;
  result: MatchmakerResult;
  itinerary?: TripItinerary | null;
  weather?: CityLiveConditions | null;
  savedAt: string;
}

const OFFLINE_VAULT_STORAGE_KEY = 'aegea_offline_vault_v1';
const OFFLINE_VAULT_ENTRIES_KEY = 'aegea_offline_vault_entries_v2';
const SOS_PROFILE_STORAGE_KEY = 'aegea_sos_profile_v1';

export const GREECE_EMERGENCY_NUMBERS = [
  { number: '112', key: 'emergencyGeneral' as const },
  { number: '100', key: 'emergencyPolice' as const },
  { number: '166', key: 'emergencyAmbulance' as const },
  { number: '171', key: 'emergencyTouristPolice' as const },
  { number: '108', key: 'emergencyCoastGuard' as const },
];

export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function formatDistanceLabel(km: number, lang: string): string {
  const isAr = String(lang || '').toLowerCase().startsWith('ar');
  const isEl = String(lang || '').toLowerCase().startsWith('el');
  if (!Number.isFinite(km) || km < 0) return '';
  if (km < 1) {
    const meters = Math.max(20, Math.round(km * 1000));
    return isAr ? `${meters} م` : isEl ? `${meters} μ.` : `${meters} m`;
  }
  const rounded = km < 10 ? km.toFixed(1) : Math.round(km).toString();
  return isAr ? `${rounded} كم` : isEl ? `${rounded} χλμ.` : `${rounded} km`;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64Url: string): Uint8Array {
  const padded = b64Url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64Url.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function compactTripForShareUrl(payload: SharedTripPayload): SharedTripPayload {
  const r = payload.result;
  return {
    city: payload.city,
    sharedAt: payload.sharedAt || new Date().toISOString(),
    result: {
      summary: r.summary,
      guideCategory: r.guideCategory,
      searchedAt: r.searchedAt,
      tavernas: (r.tavernas || []).slice(0, 4).map((t) => ({
        ...t,
        imageUrl: t.imageUrl || '',
        signatureDishes: (t.signatureDishes || []).slice(0, 3),
      })),
      hotels: (r.hotels || []).slice(0, 4).map((h) => ({
        ...h,
        imageUrl: h.imageUrl || '',
        amenities: (h.amenities || []).slice(0, 4),
      })),
      archaeologicalSites: (r.archaeologicalSites || []).slice(0, 3).map((s) => ({
        ...s,
        imageUrl: s.imageUrl || '',
        highlights: (s.highlights || []).slice(0, 3),
        nearbyHotels: (s.nearbyHotels || []).slice(0, 2),
        nearbyRestaurants: (s.nearbyRestaurants || []).slice(0, 2),
      })),
      dishes: (r.dishes || []).slice(0, 3).map((d) => ({
        ...d,
        imageUrl: d.imageUrl || '',
      })),
      hiddenGems: (r.hiddenGems || []).slice(0, 2).map((g) => ({
        ...g,
        imageUrl: g.imageUrl || '',
      })),
      localPhrases: (r.localPhrases || []).slice(0, 4),
      groundingSources: (r.groundingSources || []).slice(0, 5),
    },
    itinerary: payload.itinerary || null,
  };
}

export function encodeSharedTripUrl(payload: SharedTripPayload): string {
  const compact = compactTripForShareUrl(payload);
  const json = JSON.stringify(compact);
  const bytes = new TextEncoder().encode(json);
  const encoded = bytesToBase64Url(bytes);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/?trip=${encoded}`;
}

export function decodeSharedTripFromSearch(searchStr: string): SharedTripPayload | null {
  try {
    const params = new URLSearchParams(searchStr);
    const raw = params.get('trip');
    if (!raw) return null;
    const bytes = base64UrlToBytes(raw);
    const json = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object' || !parsed.result || typeof parsed.city !== 'string') {
      return null;
    }
    return parsed as SharedTripPayload;
  } catch {
    return null;
  }
}

export function buildWhatsappShareUrl(opts: {
  city: string;
  result: MatchmakerResult;
  shareUrl: string;
}): string {
  const { city, result, shareUrl } = opts;
  const topTaverna = result.tavernas?.[0]?.name;
  const topHotel = result.hotels?.[0]?.name;
  const topSite = result.archaeologicalSites?.[0]?.name;
  const lines = [
    `AEGEA · ${city}`,
    topTaverna ? `• ${topTaverna}` : '',
    topHotel ? `• ${topHotel}` : '',
    topSite ? `• ${topSite}` : '',
    '',
    shareUrl,
  ].filter(Boolean);
  return `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
}

export function listOfflineVaultEntries(): OfflineVaultEntry[] {
  try {
    const raw = localStorage.getItem(OFFLINE_VAULT_ENTRIES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (entry) =>
            entry &&
            typeof entry.id === 'string' &&
            (entry.kind === 'guide' || entry.kind === 'wellness')
        );
      }
    }
    // Migrate single legacy vault entry if present
    const legacy = loadOfflineTripVault();
    if (legacy) {
      const migrated: OfflineVaultEntry = {
        id: `guide_${legacy.city.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        kind: 'guide',
        title: `${legacy.city} Travel & Food Guide`,
        destination: legacy.city,
        savedAt: legacy.savedAt || new Date().toISOString(),
        guideData: {
          city: legacy.city,
          result: legacy.result,
          itinerary: legacy.itinerary || null,
          weather: legacy.weather || null,
        },
      };
      localStorage.setItem(OFFLINE_VAULT_ENTRIES_KEY, JSON.stringify([migrated]));
      return [migrated];
    }
  } catch {
    // ignore storage errors
  }
  return [];
}

function persistOfflineVaultEntries(entries: OfflineVaultEntry[]): boolean {
  try {
    localStorage.setItem(OFFLINE_VAULT_ENTRIES_KEY, JSON.stringify(entries.slice(0, 15)));
    return true;
  } catch {
    try {
      // Trim oldest entries if localStorage quota is tight
      localStorage.setItem(OFFLINE_VAULT_ENTRIES_KEY, JSON.stringify(entries.slice(0, 5)));
      return true;
    } catch {
      return false;
    }
  }
}

export function saveGuideToOfflineVault(payload: OfflineVaultPayload): OfflineVaultEntry[] {
  const existing = listOfflineVaultEntries();
  const safeCity = String(payload.city || 'Greece').trim();
  const entryId = `guide_${safeCity.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${
    payload.result.searchedAt ? payload.result.searchedAt.slice(0, 16) : Date.now()
  }`;

  const nextEntry: OfflineVaultEntry = {
    id: entryId,
    kind: 'guide',
    title: payload.itinerary?.headline || `${safeCity} Travel & Culinary Guide`,
    destination: safeCity,
    savedAt: payload.savedAt || new Date().toISOString(),
    guideData: {
      city: safeCity,
      result: payload.result,
      itinerary: payload.itinerary || null,
      weather: payload.weather || null,
    },
  };

  const filtered = existing.filter(
    (item) =>
      item.id !== entryId &&
      !(
        item.kind === 'guide' &&
        item.destination.toLowerCase() === safeCity.toLowerCase() &&
        item.guideData?.result?.searchedAt === payload.result.searchedAt
      )
  );
  const updated = [nextEntry, ...filtered].slice(0, 15);
  persistOfflineVaultEntries(updated);
  return updated;
}

export function saveWellnessToOfflineVault(plan: WellnessPlanResult): OfflineVaultEntry[] {
  const existing = listOfflineVaultEntries();
  const safeDest = String(plan.destination || 'Greece').trim();
  const entryId = `wellness_${safeDest.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${
    plan.generatedAt ? plan.generatedAt.slice(0, 16) : Date.now()
  }`;

  const nextEntry: OfflineVaultEntry = {
    id: entryId,
    kind: 'wellness',
    title: plan.headline || `${safeDest} (${plan.durationDays}d) Wellness Schedule`,
    destination: safeDest,
    savedAt: new Date().toISOString(),
    wellnessData: plan,
  };

  const filtered = existing.filter(
    (item) =>
      item.id !== entryId &&
      !(
        item.kind === 'wellness' &&
        item.destination.toLowerCase() === safeDest.toLowerCase() &&
        item.wellnessData?.generatedAt === plan.generatedAt
      )
  );
  const updated = [nextEntry, ...filtered].slice(0, 15);
  persistOfflineVaultEntries(updated);
  return updated;
}

export function deleteOfflineVaultEntry(entryId: string): OfflineVaultEntry[] {
  const existing = listOfflineVaultEntries();
  const updated = existing.filter((e) => e.id !== entryId);
  persistOfflineVaultEntries(updated);
  return updated;
}

export function saveOfflineTripVault(payload: OfflineVaultPayload): boolean {
  saveGuideToOfflineVault(payload);
  try {
    localStorage.setItem(OFFLINE_VAULT_STORAGE_KEY, JSON.stringify(payload));
    localStorage.setItem(
      'aegea_offline_last_guide_v1',
      JSON.stringify({ city: payload.city, result: payload.result })
    );
    return true;
  } catch {
    return false;
  }
}

export function loadOfflineTripVault(): OfflineVaultPayload | null {
  try {
    const raw = localStorage.getItem(OFFLINE_VAULT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.result || !parsed?.city) return null;
    return parsed as OfflineVaultPayload;
  } catch {
    return null;
  }
}

export function clearOfflineTripVault(): void {
  try {
    localStorage.removeItem(OFFLINE_VAULT_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function loadSosMedicalProfile(): SosMedicalProfile {
  try {
    const raw = localStorage.getItem(SOS_PROFILE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        bloodType: typeof parsed?.bloodType === 'string' ? parsed.bloodType : '',
        emergencyContactName:
          typeof parsed?.emergencyContactName === 'string' ? parsed.emergencyContactName : '',
        emergencyContactPhone:
          typeof parsed?.emergencyContactPhone === 'string' ? parsed.emergencyContactPhone : '',
        medications: typeof parsed?.medications === 'string' ? parsed.medications : '',
        insuranceOrNotes: typeof parsed?.insuranceOrNotes === 'string' ? parsed.insuranceOrNotes : '',
        updatedAt: typeof parsed?.updatedAt === 'string' ? parsed.updatedAt : '',
      };
    }
  } catch {
    // ignore storage read error
  }
  return {
    bloodType: '',
    emergencyContactName: '',
    emergencyContactPhone: '',
    medications: '',
    insuranceOrNotes: '',
  };
}

export function saveSosMedicalProfile(profile: SosMedicalProfile): SosMedicalProfile {
  const next: SosMedicalProfile = {
    bloodType: String(profile.bloodType || '').trim().slice(0, 12),
    emergencyContactName: String(profile.emergencyContactName || '').trim().slice(0, 80),
    emergencyContactPhone: String(profile.emergencyContactPhone || '').trim().slice(0, 40),
    medications: String(profile.medications || '').trim().slice(0, 240),
    insuranceOrNotes: String(profile.insuranceOrNotes || '').trim().slice(0, 240),
    updatedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(SOS_PROFILE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore quota error
  }
  return next;
}
