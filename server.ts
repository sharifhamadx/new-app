import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type, ThinkingLevel, Modality, type LiveServerMessage } from '@google/genai';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import crypto from 'crypto';
import type * as WebPushTypes from 'web-push';

const require = createRequire(import.meta.url);
const webpush = require('web-push') as typeof WebPushTypes;

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let APP_VERSION = '2.1.0';
try {
  const pkgRaw = fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8');
  const pkgParsed = JSON.parse(pkgRaw);
  if (pkgParsed?.version) {
    APP_VERSION = String(pkgParsed.version);
  }
} catch {
  // fallback to default version
}

const app = express();
app.set('trust proxy', 1);
const port = parseInt(process.env.PORT || '3000', 10);

// Global security headers (without X-Frame-Options so AI Studio iFrame preview renders cleanly)
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(self)');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  next();
});

// Allow native Capacitor APK (https://localhost / capacitor://localhost), Render, and Cloud Run origins to call /api/*
app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  if (
    origin &&
    (origin === 'https://localhost' ||
      origin === 'http://localhost' ||
      origin === 'capacitor://localhost' ||
      origin.startsWith('http://localhost:') ||
      /^https:\/\/[a-z0-9-]+\.onrender\.com$/i.test(origin) ||
      /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/i.test(origin))
  ) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept, X-Requested-With');
  }
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  return next();
});

app.use(express.json({ limit: '15mb' }));

// Load Firebase config to verify Firebase ID tokens & Firestore user approval state
let firebaseApiKey = '';
let firebaseProjectId = '';
let firestoreDatabaseId = '(default)';
let firebaseClientConfig: Record<string, any> | null = null;
try {
  const fbConfigRaw = fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8');
  const fbConfig = JSON.parse(fbConfigRaw);
  firebaseApiKey = fbConfig.apiKey || '';
  firebaseProjectId = fbConfig.projectId || '';
  firestoreDatabaseId = fbConfig.firestoreDatabaseId || '(default)';
  firebaseClientConfig = {
    apiKey: fbConfig.apiKey || '',
    authDomain: fbConfig.authDomain || '',
    projectId: fbConfig.projectId || '',
    appId: fbConfig.appId || '',
    storageBucket: fbConfig.storageBucket || '',
    messagingSenderId: fbConfig.messagingSenderId || '',
  };
} catch (err) {
  console.warn('Could not read firebase-applet-config.json on server:', err);
}

const ADMIN_EMAIL_SET = new Set([
  'sharifhamadx122@gmail.com',
]);

// Generic hospitality/grammatical stopwords ignored when verifying Wikipedia/Commons photo matches
const GENERIC_PLACE_TOKENS = new Set([
  'hotel', 'hotels', 'palace', 'resort', 'suites', 'suite', 'villa', 'villas', 'boutique', 'spa',
  'taverna', 'tavern', 'restaurant', 'bistro', 'cafe', 'bar', 'grill', 'kitchen', 'house', 'club',
  'ancient', 'archaeological', 'site', 'ruins', 'temple', 'museum', 'church', 'monastery', 'castle',
  'fortress', 'square', 'beach', 'bay', 'cove', 'island', 'village', 'old', 'town', 'city', 'center',
  'tour', 'trip', 'excursion', 'explore', 'exploration', 'historical', 'historic', 'walk', 'walking',
  'greece', 'greek',
  'the', 'and', 'of', 'in', 'by', 'to', 'st', 'agios', 'agia', 'panagia', 'profitis', 'ilias', 'nea', 'new', 'grand', 'view', 'sea',
  'ταβέρνα', 'εστιατόριο', 'ξενοδοχείο', 'παραλία', 'αγία', 'άγιος', 'νέα', 'νέος',
]);

const REGION_ONLY_TOKENS = new Set([
  'athens', 'thessaloniki', 'santorini', 'mykonos', 'crete', 'chania', 'heraklion',
  'rhodes', 'corfu', 'nafplio', 'naxos', 'paros', 'zakynthos', 'kefalonia',
  'milos', 'syros', 'tinos', 'andros', 'hydra', 'spetses', 'aegina', 'poros', 'skiathos', 'skopelos',
  'lefkada', 'ithaca', 'kalymnos', 'patmos', 'leros', 'samos', 'chios', 'lesvos', 'thassos', 'kavala',
  'volos', 'ioannina', 'kastoria', 'kalamata', 'sparta', 'rethymno', 'sifnos', 'serifos',
]);

const GREEK_PLACE_CONFLICT_GROUPS: string[][] = [
  ['athens', 'αθήνα', 'αθήνας'],
  ['thessaloniki', 'θεσσαλονίκη', 'θεσσαλονίκης'],
  ['santorini', 'σαντορίνη', 'σαντορίνης', 'thera', 'θήρα'],
  ['mykonos', 'μύκονος', 'μυκόνου'],
  ['milos', 'μήλος', 'μήλου'],
  ['aegina', 'αίγινα', 'αίγινας'],
  ['crete', 'κρήτη', 'κρήτης'],
  ['chania', 'χανιά', 'χανίων'],
  ['heraklion', 'ηράκλειο', 'ηρακλείου'],
  ['rethymno', 'ρέθυμνο', 'ρεθύμνου'],
  ['rhodes', 'ρόδος', 'ρόδου'],
  ['corfu', 'κέρκυρα', 'κέρκυρας'],
  ['paros', 'πάρος', 'πάρου'],
  ['naxos', 'νάξος', 'νάξου'],
  ['nafplio', 'ναύπλιο', 'ναυπλίου'],
  ['delphi', 'δελφοί', 'δελφών'],
  ['meteora', 'μετέωρα', 'μετεώρων'],
  ['zakynthos', 'ζάκυνθος', 'ζακύνθου'],
  ['kefalonia', 'κεφαλονιά', 'κεφαλληνία'],
  ['hydra', 'ύδρα', 'ύδρας'],
  ['syros', 'σύρος', 'σύρου'],
  ['tinos', 'τήνος', 'τήνου'],
  ['sifnos', 'σίφνος', 'σίφνου'],
  ['lefkada', 'λευκάδα', 'λευκάδας'],
  ['skiathos', 'σκιάθος', 'σκιάθου'],
  ['kos', 'κως'],
  ['samos', 'σάμος', 'σάμου'],
  ['lesvos', 'λέσβος', 'λέσβου'],
  ['ioannina', 'ιωάννινα', 'ιωαννίνων'],
  ['monemvasia', 'μονεμβασιά', 'μονεμβασία'],
  ['spetses', 'σπέτσες', 'σπετσών'],
];

function hasConflictingGreekLocation(candidateText: string, expectedLocationText: string): boolean {
  const cand = candidateText.toLowerCase();
  const expected = expectedLocationText.toLowerCase();
  for (const group of GREEK_PLACE_CONFLICT_GROUPS) {
    const mentionedInCandidate = group.some((alias) => {
      if (alias.length <= 3) {
        return new RegExp(`(?:^|[^\\p{L}])${alias}(?:$|[^\\p{L}])`, 'iu').test(cand);
      }
      return cand.includes(alias);
    });
    if (!mentionedInCandidate) continue;
    const expectedMatchesGroup = group.some((alias) => expected.includes(alias));
    if (!expectedMatchesGroup) {
      return true;
    }
  }
  return false;
}

function sanitizeHttpUrl(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!/^https?:\/\/[^\s"'<>]+$/i.test(trimmed)) return '';
  return trimmed;
}

function isCleanPhotoUrl(url: string): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  if (lower.startsWith('data:')) return false;
  if (/\.(svg|ico|gif|pdf)(\?|$)/i.test(lower)) return false;
  if (
    /(favicon|sprite|logo|default-avatar|default_image|no-image|no_image|placeholder|blank\.|spacer\.|map_of_|location_map|flag_of_|coat_of_arms|gravatar|1x1|pixel\.|staticmap)/i.test(
      lower
    )
  ) {
    return false;
  }
  if (/(shutterstock|istockphoto|alamy|depositphotos|dreamstime|123rf|gettyimages|vecteezy)\./i.test(lower)) {
    return false;
  }
  return /^https:\/\//i.test(url);
}

function canonicalPhotoKey(rawUrl: string): string {
  const clean = String(rawUrl || '').trim();
  if (!clean) return '';
  try {
    const u = new URL(clean);
    const host = u.hostname.toLowerCase();
    const p = decodeURIComponent(u.pathname).toLowerCase();
    if (host.includes('wikimedia.org') || host.includes('wikipedia.org')) {
      const thumbMatch = p.match(/\/thumb\/([^/]+\/[^/]+\/[^/]+)\//);
      if (thumbMatch?.[1]) {
        return `wikimedia:${thumbMatch[1]}`;
      }
      const directMatch = p.match(/\/(?:commons|en|el)\/([^/]+\/[^/]+\/[^/]+)$/);
      if (directMatch?.[1]) {
        return `wikimedia:${directMatch[1]}`;
      }
      const fileBase = (p.split('/').pop() || p).replace(/^\d+px-/, '');
      return `wikimedia-file:${fileBase}`;
    }
    const stripParams = new Set([
      'w',
      'width',
      'h',
      'height',
      'q',
      'quality',
      'fit',
      'crop',
      'auto',
      'resize',
      'dpr',
      'sz',
      's',
      'fm',
      'format',
      'ixlib',
      'v',
      'ver',
      'cb',
    ]);
    const kept = Array.from(u.searchParams.entries())
      .filter(([k]) => !stripParams.has(k.toLowerCase()))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('&');
    return `${host}${p}${kept ? `?${kept}` : ''}`;
  } catch {
    return clean.toLowerCase();
  }
}

async function verifyRealImageUrl(url: string): Promise<boolean> {
  if (!isCleanPhotoUrl(url)) return false;
  const lower = url.toLowerCase();
  if (lower.includes('upload.wikimedia.org/') || lower.includes('api.openverse.org/')) {
    return true;
  }
  try {
    let res = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: AbortSignal.timeout(1800),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
    });
    if (res.status === 405 || res.status === 403) {
      res = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(1800),
        headers: {
          Range: 'bytes=0-1023',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        },
      });
    }
    if (!res.ok) return false;
    const ct = String(res.headers.get('content-type') || '').toLowerCase();
    if (!ct.startsWith('image/') || ct.includes('svg') || ct.includes('icon')) return false;
    const len = parseInt(res.headers.get('content-length') || '0', 10);
    if (len > 0 && len < 2500) return false;
    return true;
  } catch {
    return false;
  }
}

async function fetchOgImageFromWebsite(websiteUrl: string): Promise<string> {
  const cleanSite = sanitizeHttpUrl(websiteUrl);
  if (!cleanSite) return '';
  try {
    const res = await fetch(cleanSite, {
      signal: AbortSignal.timeout(2400),
      redirect: 'follow',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
      },
    });
    if (!res.ok) return '';
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/html')) return '';
    const html = (await res.text()).slice(0, 95000);
    const metaMatch =
      html.match(
        /<meta[^>]+(?:property|name)=["'](?:og:image|og:image:secure_url|twitter:image|twitter:image:src)["'][^>]+content=["']([^"']+)["']/i
      ) ||
      html.match(
        /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|og:image:secure_url|twitter:image|twitter:image:src)["']/i
      ) ||
      html.match(/<link[^>]+rel=["']image_src["'][^>]+href=["']([^"']+)["']/i) ||
      html.match(/"image"\s*:\s*"((?:https?:)?\/\/[^"']+\.(?:jpe?g|png|webp)[^"']*)"/i);
    if (!metaMatch?.[1]) return '';
    const resolved = new URL(metaMatch[1].trim(), res.url || cleanSite).toString();
    if (!(await verifyRealImageUrl(resolved))) return '';
    return resolved;
  } catch {
    return '';
  }
}

const NON_PLACE_NON_FOOD_WIKI_RE =
  /\b(born \d|died \d|journalist|politician|writer|author|poet|actor|actress|singer|musician|rapper|footballer|athlete|basketball|painter|sculptor|monarch|bishop|admiral|general|scientist|physicist|mathematician|professor|film|television series|album|song by|novel by|comic book|video game|software|airline|warship|battleship|asteroid|genus of|species of)\b|δημοσιογράφος|πολιτικός|συγγραφέας|ηθοποιός|τραγουδιστής|ποδοσφαιριστής|ταινία|άλμπουμ/i;

const CULINARY_WIKI_CONTEXT_RE =
  /\b(dish|food|cuisine|meal|salad|soup|stew|pie|pastry|bread|cheese|dessert|sweet|cake|sauce|dip|puree|purée|spread|meze|mezze|appetizer|seafood|fish|meat|lamb|pork|chicken|vegetable|legume|bean|pea|eggplant|pasta|noodle|rice|greek|mediterranean|cyprus|cypriot|culinary|recipe|cooked|baked|fried|grilled)\b|φαγητό|πιάτο|κουζίνα|σαλάτα|σούπα|πίτα|γλυκό|τυρί|κρέας|ψάρι|όσπριο|πουρές|ελληνικ/i;

const PLACE_WIKI_CONTEXT_RE =
  /\b(taverna|restaurant|dining|hotel|resort|accommodation|archaeolog|temple|monastery|museum|castle|fortress|beach|island|village|town|landmark|monument|ruins|sanctuary|theater|theatre|stadium|square|port|harbor|harbour|gorge|cave|lake|mountain|national park|region|municipality|greece|greek)\b|ταβέρνα|εστιατόριο|ξενοδοχείο|μουσείο|ναός|μονή|κάστρο|παραλία|νησί|χωριό|αρχαιολογ|ελλάδα/i;

function isRelevantWikipediaPage(
  page: any,
  opts: {
    distinctiveTokens: string[];
    isDish?: boolean;
    expectedLocationText?: string;
    extraContext?: string;
  }
): boolean {
  const title = String(page?.title || '').trim();
  const titleLower = title.toLowerCase();
  const desc = String(page?.description || '').toLowerCase();
  const extract = String(page?.extract || '').toLowerCase();
  const contextText = `${titleLower} ${desc} ${extract}`;

  if (!title || NON_PLACE_NON_FOOD_WIKI_RE.test(`${desc} ${extract}`)) {
    return false;
  }

  if (opts.expectedLocationText && hasConflictingGreekLocation(titleLower, opts.expectedLocationText)) {
    return false;
  }

  const matchedTitleTokens = opts.distinctiveTokens.filter((tok) => titleLower.includes(tok));
  if (matchedTitleTokens.length === 0 && !opts.isDish) {
    // Allow exact-title lookup only if extract/title shares a distinctive token
    const matchedContextTokens = opts.distinctiveTokens.filter((tok) => contextText.includes(tok));
    if (matchedContextTokens.length === 0) return false;
  }

  if (opts.isDish) {
    if (matchedTitleTokens.length === 0) return false;
    return CULINARY_WIKI_CONTEXT_RE.test(`${desc} ${extract}`) || /dish|food|cuisine|pie|salad|soup/i.test(titleLower);
  }

  // Place relevance check:
  // If searching for a tavern/restaurant or hotel, avoid plain church/saint articles unless the name itself is a church/monastery
  const wantsChurchOrMonastery = /(church|monastery|chapel|cathedral|agios|agia|panagia|μονή|ναός|αγία|άγιος)/i.test(
    `${opts.extraContext || ''} ${opts.expectedLocationText || ''}`
  );
  if (
    !wantsChurchOrMonastery &&
    /(church|monastery|chapel|saint |αγία |άγιος |παναγία )/i.test(titleLower) &&
    /(taverna|restaurant|hotel|resort)/i.test(opts.extraContext || '')
  ) {
    return false;
  }

  if (opts.distinctiveTokens.length >= 2 && matchedTitleTokens.length >= 2) {
    return true;
  }
  const regionTokens = String(opts.expectedLocationText || '')
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 4 && t !== 'greece');
  const hasRegionInContext = regionTokens.some((rt) => contextText.includes(rt));
  if (matchedTitleTokens.length >= 1 && (hasRegionInContext || PLACE_WIKI_CONTEXT_RE.test(`${desc} ${extract}`))) {
    return true;
  }
  return false;
}

async function searchWikipediaPhotoCandidates(
  queryText: string,
  distinctiveTokens: string[],
  wikiLang: 'en' | 'el',
  opts: { isDish?: boolean; expectedLocationText?: string; extraContext?: string } = {}
): Promise<string[]> {
  if (!queryText || distinctiveTokens.length === 0) return [];
  try {
    const url = `https://${wikiLang}.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
      queryText
    )}&gsrlimit=6&prop=pageimages|description|extracts&exintro=1&explaintext=1&exchars=240&pithumbsize=900&format=json&origin=*`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(2600),
      headers: { 'User-Agent': 'AEGEA-Travel-Guide/1.0' },
    });
    if (!res.ok) return [];
    const data: any = await res.json();
    const pages: any[] = Object.values(data?.query?.pages || {}).sort(
      (a: any, b: any) => (a.index ?? 99) - (b.index ?? 99)
    );
    const out: string[] = [];
    for (const page of pages) {
      const src = page?.thumbnail?.source || '';
      if (!src || !isCleanPhotoUrl(src)) continue;
      if (
        isRelevantWikipediaPage(page, {
          distinctiveTokens,
          isDish: opts.isDish,
          expectedLocationText: opts.expectedLocationText,
          extraContext: opts.extraContext,
        })
      ) {
        out.push(src);
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchWikipediaExactTitlePhoto(
  title: string,
  wikiLang: 'en' | 'el' | 'commons',
  opts: { distinctiveTokens?: string[]; isDish?: boolean; expectedLocationText?: string; extraContext?: string } = {}
): Promise<string> {
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) return '';
  try {
    if (wikiLang === 'commons' || /^File:/i.test(cleanTitle)) {
      const fileTitle = /^File:/i.test(cleanTitle) ? cleanTitle : `File:${cleanTitle}`;
      const titleLower = fileTitle.toLowerCase();
      if (opts.expectedLocationText && hasConflictingGreekLocation(titleLower, opts.expectedLocationText)) {
        return '';
      }
      const url = `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(
        fileTitle
      )}&prop=imageinfo&iiprop=url|mime|dimensions&iiurlwidth=900&format=json&origin=*`;
      const res = await fetch(url, {
        signal: AbortSignal.timeout(2300),
        headers: { 'User-Agent': 'AEGEA-Travel-Guide/1.0' },
      });
      if (!res.ok) return '';
      const data: any = await res.json();
      const pages: any[] = Object.values(data?.query?.pages || {});
      for (const page of pages) {
        if (page?.missing) continue;
        const info = page?.imageinfo?.[0];
        const mime = String(info?.mime || '').toLowerCase();
        if (!/^image\/(jpeg|png|webp)$/.test(mime)) continue;
        if (typeof info?.width === 'number' && info.width < 400) continue;
        const src = info?.thumburl || info?.url || '';
        if (src && isCleanPhotoUrl(src)) return src;
      }
      return '';
    }

    const url = `https://${wikiLang}.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(
      cleanTitle
    )}&redirects=1&prop=pageimages|description|extracts&exintro=1&explaintext=1&exchars=240&pithumbsize=900&format=json&origin=*`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(2300),
      headers: { 'User-Agent': 'AEGEA-Travel-Guide/1.0' },
    });
    if (!res.ok) return '';
    const data: any = await res.json();
    const pages: any[] = Object.values(data?.query?.pages || {});
    for (const page of pages) {
      if (page?.missing) continue;
      const src = page?.thumbnail?.source || '';
      if (!src || !isCleanPhotoUrl(src)) continue;
      const desc = String(page?.description || '').toLowerCase();
      const extract = String(page?.extract || '').toLowerCase();
      if (NON_PLACE_NON_FOOD_WIKI_RE.test(`${desc} ${extract}`)) continue;
      if (opts.isDish && !CULINARY_WIKI_CONTEXT_RE.test(`${page?.title || ''} ${desc} ${extract}`)) continue;
      if (opts.expectedLocationText && hasConflictingGreekLocation(String(page?.title || ''), opts.expectedLocationText)) {
        continue;
      }
      return src;
    }
    return '';
  } catch {
    return '';
  }
}

async function searchWikimediaCommonsCandidates(
  queryText: string,
  distinctiveTokens: string[],
  opts: { isDish?: boolean; expectedLocationText?: string } = {}
): Promise<string[]> {
  if (!queryText || distinctiveTokens.length === 0) return [];
  try {
    const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(
      queryText
    )}&gsrlimit=12&prop=imageinfo&iiprop=url|mime|dimensions&iiurlwidth=900&format=json&origin=*`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(2600),
      headers: { 'User-Agent': 'AEGEA-Travel-Guide/1.0' },
    });
    if (!res.ok) return [];
    const data: any = await res.json();
    const pages: any[] = Object.values(data?.query?.pages || {}).sort(
      (a: any, b: any) => (a.index ?? 99) - (b.index ?? 99)
    );
    const out: string[] = [];
    for (const page of pages) {
      const titleLower = String(page?.title || '').toLowerCase();
      if (
        /(map|diagram|logo|coat of arms|flag|location|plan|svg|chart|icon|emblem|seal|portrait|grave|tomb|memorial)/i.test(
          titleLower
        )
      ) {
        continue;
      }
      if (opts.expectedLocationText && hasConflictingGreekLocation(titleLower, opts.expectedLocationText)) {
        continue;
      }
      const info = page?.imageinfo?.[0];
      const mime = String(info?.mime || '').toLowerCase();
      if (!/^image\/(jpeg|png|webp)$/.test(mime)) continue;
      if (typeof info?.width === 'number' && info.width < 450) continue;
      const matchCount = distinctiveTokens.filter((tok) => titleLower.includes(tok)).length;
      if (matchCount === 0) continue;
      if (opts.isDish) {
        const hasFoodHint =
          /(food|dish|plate|salad|soup|pie|pastry|cheese|meze|puree|santorini|greek|taverna|recipe|cuisine|φαγητό)/i.test(
            titleLower
          ) || matchCount >= 2;
        if (!hasFoodHint) continue;
      } else if (distinctiveTokens.length >= 2 && matchCount < 2) {
        const hasExpectedLoc = opts.expectedLocationText
          ? opts.expectedLocationText
              .toLowerCase()
              .split(/\s+/)
              .filter((t) => t.length >= 4 && t !== 'greece')
              .some((t) => titleLower.includes(t))
          : false;
        if (!hasExpectedLoc) continue;
      }
      const src = info?.thumburl || info?.url || '';
      if (src && isCleanPhotoUrl(src)) {
        out.push(src);
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function searchOpenverseCandidates(
  queryText: string,
  distinctiveTokens: string[],
  opts: { isDish?: boolean; expectedLocationText?: string } = {}
): Promise<string[]> {
  if (!queryText || distinctiveTokens.length === 0) return [];
  try {
    const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(queryText)}&page_size=14`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(2500),
      headers: { 'User-Agent': 'AEGEA-Travel-Guide/1.0' },
    });
    if (!res.ok) return [];
    const data: any = await res.json();
    const results: any[] = Array.isArray(data?.results) ? data.results : [];
    const out: string[] = [];
    for (const item of results) {
      const hay = `${item?.title || ''} ${(item?.tags || []).map((t: any) => t?.name || '').join(' ')}`.toLowerCase();
      if (/(map|diagram|logo|screenshot|cartoon|vector|clipart|portrait|journalist|politician)/i.test(hay)) continue;
      if (opts.expectedLocationText && hasConflictingGreekLocation(hay, opts.expectedLocationText)) {
        continue;
      }
      const matchCount = distinctiveTokens.filter((tok) => hay.includes(tok)).length;
      if (matchCount === 0) continue;
      if (opts.isDish) {
        const hasFoodHint =
          /(food|dish|cuisine|meal|salad|soup|pie|pastry|cheese|meze|puree|greek|plate|restaurant|taverna)/i.test(
            hay
          ) || matchCount >= 2;
        if (!hasFoodHint) continue;
      } else if (distinctiveTokens.length >= 2 && matchCount < 2) {
        const hasExpectedLoc = opts.expectedLocationText
          ? opts.expectedLocationText
              .toLowerCase()
              .split(/\s+/)
              .filter((t) => t.length >= 4 && t !== 'greece')
              .some((t) => hay.includes(t))
          : false;
        if (!hasExpectedLoc) continue;
      }
      const src = item?.url || item?.thumbnail || '';
      if (src && isCleanPhotoUrl(src)) {
        out.push(src);
      }
    }
    return out;
  } catch {
    return [];
  }
}

function buildDistinctiveTokens(englishName: string, name: string, greekName: string, isDish: boolean) {
  const stripParens = (s: string) => s.replace(/\([^)]*\)/g, ' ').trim();
  const rawNames = `${stripParens(englishName)} ${stripParens(name)}`
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ');
  const minLen = isDish ? 3 : 4;
  const dishStopwords = new Set(['with', 'and', 'style', 'traditional', 'greek', 'fresh', 'the', 'puree', 'split']);
  const baseWords = rawNames
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= minLen && (isDish ? !dishStopwords.has(t) : !GENERIC_PLACE_TOKENS.has(t)));
  const nonRegionWords = isDish ? baseWords : baseWords.filter((t) => !REGION_ONLY_TOKENS.has(t));
  const tokens = Array.from(new Set(nonRegionWords.length > 0 ? nonRegionWords : baseWords));
  const greekTokens = Array.from(
    new Set(
      String(greekName || '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= minLen && !GENERIC_PLACE_TOKENS.has(t))
    )
  );
  return { tokens, greekTokens, allTokens: [...tokens, ...greekTokens] };
}

async function collectTier1PhotoCandidates(params: {
  englishName?: string;
  name?: string;
  greekName?: string;
  region?: string;
  officialWebsite?: string;
  bookingUrl?: string;
  groundingSources?: { title: string; uri: string }[];
  extraContext?: string;
  isDish?: boolean;
}): Promise<string[]> {
  const {
    englishName = '',
    name = '',
    greekName = '',
    region = '',
    officialWebsite = '',
    bookingUrl = '',
    groundingSources = [],
    extraContext = '',
    isDish = false,
  } = params;

  const { tokens, greekTokens, allTokens } = buildDistinctiveTokens(englishName, name, greekName, isDish);
  const cleanPrimary = (englishName || name || '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleanPrimary && !greekName) return [];

  const matchedSrc =
    tokens.length > 0 && groundingSources.length > 0
      ? groundingSources.find((src) => {
          const text = `${src?.title || ''} ${src?.uri || ''}`.toLowerCase();
          return tokens.some((tok) => text.includes(tok));
        })
      : undefined;

  const cleanRegion = region && !/[\u0600-\u06FF\u0370-\u03FF]/.test(region) ? region : '';
  const expectedLocationText = `${cleanPrimary} ${cleanRegion} ${region}`.trim();
  const compactTopic = tokens.length > 0 ? tokens.slice(0, 3).join(' ') : cleanPrimary;
  const enQuery = isDish
    ? `${cleanPrimary} Greek food`.trim()
    : `${compactTopic} ${cleanRegion} Greece`.trim();
  const commonsQuery = isDish
    ? `${cleanPrimary} food`.trim()
    : `${compactTopic} ${cleanRegion}`.trim();

  const softCap = <T,>(p: Promise<T>, fallback: T, ms = 3200): Promise<T> =>
    Promise.race([
      p.catch(() => fallback),
      new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
    ]);

  const [
    siteOg,
    bookOg,
    groundedOg,
    enWikiPrimary,
    enWikiFull,
    elWiki,
    commonsExact,
    commonsGreek,
    openverseExact,
    openverseDish,
  ] = await Promise.all([
    officialWebsite ? softCap(fetchOgImageFromWebsite(officialWebsite), '', 3600) : Promise.resolve(''),
    bookingUrl && !/google\.com\/search/i.test(bookingUrl)
      ? softCap(fetchOgImageFromWebsite(bookingUrl), '', 3600)
      : Promise.resolve(''),
    matchedSrc?.uri && matchedSrc.uri !== officialWebsite && matchedSrc.uri !== bookingUrl
      ? softCap(fetchOgImageFromWebsite(matchedSrc.uri), '', 3600)
      : Promise.resolve(''),
    softCap(
      searchWikipediaPhotoCandidates(cleanPrimary, tokens, 'en', {
        isDish,
        expectedLocationText,
        extraContext,
      }),
      []
    ),
    softCap(
      searchWikipediaPhotoCandidates(enQuery, tokens, 'en', {
        isDish,
        expectedLocationText,
        extraContext,
      }),
      []
    ),
    greekName && greekTokens.length > 0
      ? softCap(
          searchWikipediaPhotoCandidates(greekName, greekTokens, 'el', {
            isDish,
            expectedLocationText,
            extraContext,
          }),
          []
        )
      : Promise.resolve([]),
    softCap(searchWikimediaCommonsCandidates(commonsQuery, allTokens, { isDish, expectedLocationText }), []),
    isDish && greekName
      ? softCap(searchWikimediaCommonsCandidates(`${greekName} food`, allTokens, { isDish: true }), [])
      : Promise.resolve([]),
    softCap(
      searchOpenverseCandidates(`${compactTopic} ${cleanRegion} Greece`.trim(), allTokens, {
        isDish,
        expectedLocationText,
      }),
      []
    ),
    isDish
      ? softCap(searchOpenverseCandidates(`${cleanPrimary} Greek dish food`.trim(), allTokens, { isDish: true }), [])
      : Promise.resolve([]),
  ]);

  const candidates = [
    siteOg,
    bookOg,
    groundedOg,
    ...enWikiPrimary,
    ...enWikiFull,
    ...elWiki,
    ...commonsExact,
    ...commonsGreek,
    ...openverseExact,
    ...openverseDish,
  ].filter((u) => Boolean(u && isCleanPhotoUrl(u)));

  return Array.from(new Set(candidates));
}

async function collectTier1PhotoCandidatesWithBudget(
  params: Parameters<typeof collectTier1PhotoCandidates>[0],
  timeoutMs = 5200
): Promise<string[]> {
  return Promise.race([
    collectTier1PhotoCandidates(params),
    new Promise<string[]>((resolve) => setTimeout(() => resolve([]), timeoutMs)),
  ]);
}

interface PhotoResolutionDescriptor {
  uidKey: string;
  kind: 'taverna' | 'hotel' | 'site' | 'dish' | 'gem';
  name: string;
  englishName: string;
  greekName: string;
  region: string;
  officialWebsite: string;
  bookingUrl: string;
  extraContext: string;
  isDish: boolean;
  preExistingUrl?: string;
}

async function resolveMissingPhotosWithGemini(params: {
  ai: GoogleGenAI | null;
  items: PhotoResolutionDescriptor[];
  targetCity: string;
  groundingSources: { title: string; uri: string }[];
}): Promise<Map<string, { candidates: string[]; officialUrl?: string }>> {
  const resultMap = new Map<string, { candidates: string[]; officialUrl?: string }>();
  const { ai, items, targetCity, groundingSources } = params;
  if (!ai || items.length === 0) {
    return resultMap;
  }

  const batch = items.slice(0, 12);
  const compactItems = batch.map((it) => ({
    id: it.uidKey,
    kind: it.kind,
    name: it.englishName || it.name,
    greekName: it.greekName || '',
    region: it.region || targetCity,
  }));

  const searchAvailable = Date.now() >= searchGroundingCooldownUntil;
  const photoPrompt = searchAvailable
    ? `Use Google Search right now to find REAL, authentic web pages and verified photograph sources for each of these Greek travel venues, monuments, and dishes (${targetCity}, Greece):
${JSON.stringify(compactItems)}

STRICT RULES:
1. NEVER invent, guess, or fabricate URLs. Only return URLs and exact Wikipedia/Wikimedia titles you directly find via Google Search.
2. For each item return:
   - "id": exact matching id from input
   - "officialUrl": real https:// official website, Wikipedia page, Wikimedia Commons page, or verified travel/restaurant listing URL (or "")
   - "wikiPageTitle": exact English Wikipedia page title OR Wikimedia Commons "File:..." title if one exists (or "")
   - "greekWikiTitle": exact Greek Wikipedia page title if one exists (or "")
   - "directPhotoUrl": ONLY if you directly observed a real https:// upload.wikimedia.org or verified https:// venue/dish photograph URL in search results (or "")
Respond ONLY with a valid JSON array.`
    : `For each Greek landmark, dish, or notable venue below (${targetCity}, Greece), provide ONLY the exact canonical English Wikipedia article title ("wikiPageTitle") or Greek Wikipedia article title ("greekWikiTitle") if a genuine encyclopedic article exists for that specific subject (leave "" if uncertain or if it is a small restaurant/hotel without a Wikipedia article). NEVER invent URLs.
Items: ${JSON.stringify(compactItems)}
Respond ONLY with a valid JSON array of { "id", "wikiPageTitle", "greekWikiTitle" }.`;

  let rawText = '';
  const extraChunks: { title: string; uri: string }[] = [];
  const models = ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'].filter((m) => isModelAvailable(m));
  let quotaFailCount = 0;

  if (searchAvailable) {
    for (const model of models) {
      try {
        const cfg: any = { tools: [{ googleSearch: {} }] };
        if (model === 'gemini-4-hydrogen') {
          cfg.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
        }
        const gRes = await withPromiseTimeout(
          ai.models.generateContent({
            model,
            contents: photoPrompt,
            config: cfg,
          }),
          9800,
          `gemini-photo-search-${model}`
        );
        rawText = gRes.text || '';
        const chunks = gRes.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
        for (const ch of chunks as any[]) {
          const uri = sanitizeHttpUrl(ch?.web?.uri);
          if (uri) extraChunks.push({ title: String(ch?.web?.title || uri), uri });
        }
        if (rawText.trim()) break;
      } catch (err: any) {
        if (isQuotaError(err)) {
          quotaFailCount += 1;
          continue;
        }
        if (isTransientRetryableError(err)) {
          markModelTemporarilyBusy(model);
        }
      }
    }
    if (models.length > 0 && quotaFailCount >= models.length) {
      searchGroundingCooldownUntil = Date.now() + 3 * 60 * 1000;
    }
  }

  if (!rawText.trim()) {
    try {
      const wikiSuggestRes = await callGeminiWithFallback(ai, {
        models: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
        contents: `For each Greek landmark, dish, or notable venue below (${targetCity}, Greece), provide ONLY the exact canonical English Wikipedia article title ("wikiPageTitle") or Greek Wikipedia article title ("greekWikiTitle") if a genuine Wikipedia article exists for that exact subject (use "" if unsure). NEVER include URLs.\nItems: ${JSON.stringify(compactItems)}\nReturn JSON array of { "id", "wikiPageTitle", "greekWikiTitle" }.`,
        maxPasses: 1,
        totalBudgetMs: 7000,
        perAttemptTimeoutMs: 6500,
      });
      rawText = wikiSuggestRes.text || '';
    } catch {
      // keep empty rawText
    }
  }

  let parsedRows: any[] = [];
  if (rawText) {
    try {
      const parsed = extractAndParseJSON(rawText);
      if (Array.isArray(parsed)) parsedRows = parsed;
      else if (Array.isArray(parsed?.items)) parsedRows = parsed.items;
    } catch {
      parsedRows = [];
    }
  }

  const allSources = [...extraChunks, ...groundingSources];
  const rowById = new Map<string, any>();
  for (const r of parsedRows) {
    if (r?.id) rowById.set(String(r.id), r);
  }

  await Promise.race([
    Promise.all(
      batch.map(async (item) => {
        const row = rowById.get(item.uidKey) || {};
        const { tokens, greekTokens, allTokens } = buildDistinctiveTokens(
          item.englishName,
          item.name,
          item.greekName,
          item.isDish
        );
        const officialUrl = sanitizeHttpUrl(row.officialUrl);
        const directPhotoUrl = sanitizeHttpUrl(row.directPhotoUrl);
        const wikiTitle = String(row.wikiPageTitle || '').trim();
        const greekWikiTitle = String(row.greekWikiTitle || '').trim();

        const matchedChunk =
          tokens.length > 0
            ? allSources.find((src) => {
                const txt = `${src.title} ${src.uri}`.toLowerCase();
                return tokens.some((tok) => txt.includes(tok));
              })
            : undefined;

        const expectedLoc = `${item.englishName} ${item.region}`.trim();
        const [directOk, officialOg, chunkOg, enWikiExact, elWikiExact, commonsFromTitle] = await Promise.all([
          directPhotoUrl ? verifyRealImageUrl(directPhotoUrl) : Promise.resolve(false),
          officialUrl ? fetchOgImageFromWebsite(officialUrl) : Promise.resolve(''),
          matchedChunk?.uri && matchedChunk.uri !== officialUrl
            ? fetchOgImageFromWebsite(matchedChunk.uri)
            : Promise.resolve(''),
          wikiTitle
            ? fetchWikipediaExactTitlePhoto(wikiTitle, /^File:/i.test(wikiTitle) ? 'commons' : 'en', {
                distinctiveTokens: tokens,
                isDish: item.isDish,
                expectedLocationText: expectedLoc,
                extraContext: item.extraContext,
              })
            : Promise.resolve(''),
          greekWikiTitle
            ? fetchWikipediaExactTitlePhoto(greekWikiTitle, 'el', {
                distinctiveTokens: greekTokens,
                isDish: item.isDish,
                expectedLocationText: expectedLoc,
                extraContext: item.extraContext,
              })
            : Promise.resolve(''),
          wikiTitle && !/^File:/i.test(wikiTitle)
            ? searchWikimediaCommonsCandidates(
                wikiTitle,
                Array.from(new Set([...allTokens, ...wikiTitle.toLowerCase().split(/\s+/).filter((t) => t.length >= 4)])),
                { isDish: item.isDish, expectedLocationText: expectedLoc }
              )
            : Promise.resolve([]),
        ]);

        const candidates = [
          directOk ? directPhotoUrl : '',
          officialOg,
          chunkOg,
          enWikiExact,
          elWikiExact,
          ...commonsFromTitle,
        ].filter((u) => Boolean(u && isCleanPhotoUrl(u)));

        const nonWikiOfficial =
          officialUrl && !/wikipedia\.org|wikimedia\.org|google\.com\/search/i.test(officialUrl)
            ? officialUrl
            : '';

        resultMap.set(item.uidKey, {
          candidates: Array.from(new Set(candidates)),
          officialUrl: nonWikiOfficial || undefined,
        });
      })
    ),
    new Promise<void>((resolve) => setTimeout(resolve, 6500)),
  ]);

  return resultMap;
}

function claimUniquePhotoFromCandidates(
  candidates: string[],
  usedPhotoKeys: Set<string>,
  avoidPhotoKeys: Set<string>
): string {
  for (const cand of candidates) {
    if (!isCleanPhotoUrl(cand)) continue;
    const key = canonicalPhotoKey(cand);
    if (!key) continue;
    if (usedPhotoKeys.has(key) || avoidPhotoKeys.has(key)) continue;
    usedPhotoKeys.add(key);
    avoidPhotoKeys.add(key);
    return cand;
  }
  return '';
}

async function resolveVerifiedPlaceImageWithBudget(
  params: Parameters<typeof collectTier1PhotoCandidates>[0] & { usedUrls?: Set<string>; fallbackTopic?: string },
  timeoutMs = 5200
): Promise<string> {
  const candidates = await collectTier1PhotoCandidatesWithBudget(params, timeoutMs);
  const used = params.usedUrls || new Set<string>();
  return claimUniquePhotoFromCandidates(candidates, used, new Set<string>());
}

// Verify Firebase ID Token via Google Identity Toolkit (supports Google Sign-In & Email/Password)
async function verifyFirebaseIdToken(idToken: string): Promise<{ uid: string; email: string; emailVerified: boolean; displayName?: string; photoUrl?: string } | null> {
  if (!firebaseApiKey || !idToken) return null;
  try {
    const resp = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${firebaseApiKey}`, {
      method: 'POST',
      signal: AbortSignal.timeout(5000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    const user = data?.users?.[0];
    if (!user || !user.localId || !user.email || user.disabled) return null;
    return {
      uid: user.localId,
      email: String(user.email).trim().toLowerCase(),
      emailVerified: Boolean(user.emailVerified),
      displayName: user.displayName,
      photoUrl: user.photoUrl,
    };
  } catch (err) {
    console.error('Token lookup failed:', err);
    return null;
  }
}

async function fetchFirestoreUserApproval(
  uid: string,
  idToken: string,
  accountEmail = ''
): Promise<{
  approvalStatus: 'pending' | 'approved' | 'rejected';
  isPremium: boolean;
  subscriptionPlan: string;
  subscriptionExpiresAt: string;
  wellnessAddonActive: boolean;
  wellnessAddonExpiresAt: string;
  wellnessAddonRequested: boolean;
  searchesRemaining?: number;
} | null> {
  if (!firebaseProjectId || !uid || !idToken) return null;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseProjectId)}/databases/${encodeURIComponent(firestoreDatabaseId)}/documents/users/${encodeURIComponent(uid)}`;
    const resp = await fetch(url, {
      method: 'GET',
      signal: AbortSignal.timeout(5000),
      headers: {
        Authorization: `Bearer ${idToken}`,
        Accept: 'application/json',
      },
    });
    if (!resp.ok) return null;
    const docData: any = await resp.json();
    const fields = docData?.fields || {};
    const approvalRaw = String(fields.approvalStatus?.stringValue || 'pending');
    const isPremium = Boolean(fields.isPremium?.booleanValue);
    const subscriptionPlan = String(fields.subscriptionPlan?.stringValue || 'free');
    const subscriptionExpiresAt = String(fields.subscriptionExpiresAt?.stringValue || '');
    const approvedBy = String(fields.approvedBy?.stringValue || '').trim().toLowerCase();
    const paymentNote = String(fields.paymentNote?.stringValue || '').trim();
    const wellnessAddonActiveRaw = Boolean(fields.wellnessAddonActive?.booleanValue);
    const wellnessAddonExpiresAt = String(fields.wellnessAddonExpiresAt?.stringValue || '');
    const wellnessAddonRequested = Boolean(fields.wellnessAddonRequested?.booleanValue);
    const searchesRemainingRaw =
      fields.searchesRemaining?.integerValue !== undefined
        ? Number(fields.searchesRemaining.integerValue)
        : undefined;

    const cleanEmail = accountEmail.trim().toLowerCase();
    const isLegacySelfApproved =
      !ADMIN_EMAIL_SET.has(cleanEmail) &&
      (Boolean(cleanEmail && approvedBy === cleanEmail) || paymentNote === 'Site Administrator');

    const expired =
      Boolean(subscriptionExpiresAt) &&
      Number.isFinite(Date.parse(subscriptionExpiresAt)) &&
      Date.now() > Date.parse(subscriptionExpiresAt);

    const wellnessExpired =
      Boolean(wellnessAddonExpiresAt) &&
      Number.isFinite(Date.parse(wellnessAddonExpiresAt)) &&
      Date.now() > Date.parse(wellnessAddonExpiresAt);

    const approvalStatus =
      expired || isLegacySelfApproved
        ? 'pending'
        : approvalRaw === 'approved' || approvalRaw === 'rejected'
        ? approvalRaw
        : 'pending';

    return {
      approvalStatus,
      isPremium: expired || isLegacySelfApproved ? false : isPremium,
      subscriptionPlan: expired || isLegacySelfApproved ? 'free' : subscriptionPlan,
      subscriptionExpiresAt: isLegacySelfApproved ? '' : subscriptionExpiresAt,
      wellnessAddonActive: !isLegacySelfApproved && wellnessAddonActiveRaw && !wellnessExpired,
      wellnessAddonExpiresAt: isLegacySelfApproved ? '' : wellnessAddonExpiresAt,
      wellnessAddonRequested: !isLegacySelfApproved && wellnessAddonRequested,
      searchesRemaining: isLegacySelfApproved ? 2 : searchesRemainingRaw,
    };
  } catch (err) {
    console.warn('[FIRESTORE APPROVAL CHECK]', (err as Error)?.message || err);
    return null;
  }
}

// ============================================================================
// Hardened Activation Code Auth, Cryptographic Sessions & Brute-Force Protection
// ============================================================================
const AUTH_COOKIE_NAME = 'aegea_session';
const GUEST_FREE_SEARCH_LIMIT = 2;
const MAX_IP_TRIALS_PER_24H = 4;
const SESSION_SECRET = String(process.env.SESSION_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');
const CODE_PEPPER = crypto.createHmac('sha256', SESSION_SECRET).update('aegea-code-pepper-v1').digest('hex');

const DATA_DIR = path.join(__dirname, 'data');
const AUTH_STORE_FILE = path.join(DATA_DIR, 'aegea-auth-store.json');

type SecurityPlan = 'weekly_pass' | 'monthly' | 'annual';

interface StoredActivationCode {
  id: string;
  codeHash: string;
  codePrefix: string;
  label: string;
  plan: SecurityPlan;
  durationDays: number;
  maxUses: number;
  usesCount: number;
  revoked: boolean;
  createdAt: string;
  expiresAt: string | null;
}

interface StoredContactMessage {
  id: string;
  name: string;
  email: string;
  message: string;
  createdAt: string;
}

interface StoredPartnerInquiry {
  id: string;
  businessName: string;
  businessType: string;
  city: string;
  contactEmail: string;
  websiteUrl?: string;
  notes?: string;
  createdAt: string;
}

interface StoredHealthProfile {
  conditions: string[];
  allergiesOrNotes: string;
  updatedAt: string;
}

const VALID_HEALTH_CONDITIONS = new Set([
  'diabetes',
  'hypertension',
  'heart_healthy',
  'celiac_gluten_free',
  'lactose_free',
  'nut_allergy',
  'seafood_allergy',
  'vegetarian',
  'halal',
  'mobility_accessible',
  'low_impact',
]);

function sanitizeHealthProfile(raw: any): StoredHealthProfile {
  const rawConditions = Array.isArray(raw?.conditions) ? raw.conditions : [];
  const cleanConditions = Array.from(
    new Set(
      rawConditions
        .map((c: any) => String(c || '').trim().toLowerCase())
        .filter((c: string) => VALID_HEALTH_CONDITIONS.has(c))
    )
  ).slice(0, 11) as string[];
  const cleanNotes = String(raw?.allergiesOrNotes || '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 280);
  return {
    conditions: cleanConditions,
    allergiesOrNotes: cleanNotes,
    updatedAt: String(raw?.updatedAt || new Date().toISOString()).slice(0, 40),
  };
}

function buildHealthPromptBlock(hp: StoredHealthProfile): string {
  if (!hp || (hp.conditions.length === 0 && !hp.allergiesOrNotes)) {
    return '';
  }
  const rules: Record<string, string> = {
    diabetes: 'DIABETES / LOW-GLYCEMIC: Strictly avoid sugar-syrup pastries (baklava, loukoumades, kataifi) and sugary drinks; prioritize grilled lean fish/meats, wild greens (horta), legumes, olive-oil vegetable dishes (ladera), and low-glycemic balanced meals.',
    hypertension: 'HYPERTENSION / LOW-SODIUM: Minimize heavily brined cheeses, cured meats, and salty pickled dishes; prioritize fresh herbs, lemon-olive-oil seasoning (latholemono), grilled fresh produce, and naturally calm restorative environments.',
    heart_healthy: 'HEART-HEALTHY / MEDITERRANEAN: Emphasize omega-3 rich grilled Aegean fish, extra-virgin olive oil, steamed greens, chickpeas/lentils, whole grains, and avoid heavy fried batters or saturated cream sauces.',
    celiac_gluten_free: 'STRICT GLUTEN-FREE / CELIAC: Strictly exclude wheat pita, phyllo pies, bread-thickened sauces, and pasta; prioritize naturally gluten-free grilled meats/seafood, horiatiki salad, roasted vegetables, and gluten-free friendly kitchens.',
    lactose_free: 'LACTOSE / DAIRY-FREE: Exclude feta, tzatziki yogurt, halloumi, and bechamel (moussaka/pastitsio); prioritize olive-oil dishes, grilled fish/meats, lemon-herb salads, and dairy-free Aegean cuisine.',
    nut_allergy: 'TREE NUT & PEANUT ALLERGY: Strictly avoid walnuts, pistachios, almonds, pine nuts, tahini-nut pastries, and nut-topped desserts; warn clearly about cross-contamination.',
    seafood_allergy: 'SEAFOOD & SHELLFISH ALLERGY: Strictly exclude all fish, octopus, calamari, shrimp, and seafood platters; focus exclusively on safe land-based tavernas, grilled lamb/chicken souvlaki, roasted vegetables, and herb dishes.',
    vegetarian: 'VEGETARIAN / PLANT-FORWARD: Recommend meat-free & seafood-free dishes (gemista, briam, fava santorinis, spanakopita, wild horta) and vegetarian-friendly tavernas.',
    halal: 'HALAL-FRIENDLY: Strictly exclude pork (hirino) and alcohol-cooked dishes; select seafood, lamb/beef/chicken options, vegetarian dishes, and family-friendly alcohol-free pairing drinks (fresh juices, Greek mountain tea, sparkling citrus).',
    mobility_accessible: 'MOBILITY & ACCESSIBILITY REQUIRED: Prioritize step-free, flat, ground-level or elevator-equipped boutique hotels, waterfront accessible tavernas, and wheelchair/stroller/senior-friendly sightseeing routes without steep cliff staircases.',
    low_impact: 'LOW-IMPACT / GENTLE PACE: Favor peaceful, uncrowded boutique stays with quiet terraces, relaxed dining without loud nightlife, and gentle short sightseeing walks with shaded seating and minimal physical strain.',
  };

  const lines = hp.conditions.map((c) => `- ${rules[c] || c}`);
  if (hp.allergiesOrNotes) {
    lines.push(`- USER PERSONAL HEALTH / ALLERGY NOTE: "${hp.allergiesOrNotes}"`);
  }
  return `\nSTRICT USER HEALTH & WELLNESS PROFILE (MANDATORY TO RESPECT IN EVERY FOOD, HOTEL & TRIP PICK):\n${lines.join('\n')}\nExplain clearly why each dish/place is safe and tailored to this health profile.`;
}

interface SecurityStore {
  adminPasscodeSalt?: string;
  adminPasscodeHash?: string;
  codes: StoredActivationCode[];
  trials: Record<string, { used: number; updatedAt: number }>;
  ipTrials: Record<string, { used: number; windowStart: number }>;
  healthProfiles: Record<string, StoredHealthProfile>;
  contactMessages: StoredContactMessage[];
  partnerInquiries: StoredPartnerInquiry[];
}

function loadSecurityStore(): SecurityStore {
  try {
    if (fs.existsSync(AUTH_STORE_FILE)) {
      const raw = fs.readFileSync(AUTH_STORE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      return {
        adminPasscodeSalt: parsed.adminPasscodeSalt || undefined,
        adminPasscodeHash: parsed.adminPasscodeHash || undefined,
        codes: Array.isArray(parsed.codes) ? parsed.codes : [],
        trials: parsed.trials && typeof parsed.trials === 'object' ? parsed.trials : {},
        ipTrials: parsed.ipTrials && typeof parsed.ipTrials === 'object' ? parsed.ipTrials : {},
        healthProfiles:
          parsed.healthProfiles && typeof parsed.healthProfiles === 'object' ? parsed.healthProfiles : {},
        contactMessages: Array.isArray(parsed.contactMessages) ? parsed.contactMessages : [],
        partnerInquiries: Array.isArray(parsed.partnerInquiries) ? parsed.partnerInquiries : [],
      };
    }
  } catch (err) {
    console.warn('[SECURITY STORE] Initializing clean store:', (err as Error)?.message);
  }
  return {
    codes: [],
    trials: {},
    ipTrials: {},
    healthProfiles: {},
    contactMessages: [],
    partnerInquiries: [],
  };
}

let securityStore: SecurityStore = loadSecurityStore();

function persistSecurityStore() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    }
    // Prune stale IP trial windows (>24h) and keep maps bounded
    const now = Date.now();
    for (const [k, v] of Object.entries(securityStore.ipTrials)) {
      if (now - v.windowStart > 24 * 60 * 60 * 1000) {
        delete securityStore.ipTrials[k];
      }
    }
    const trialEntries = Object.entries(securityStore.trials);
    if (trialEntries.length > 5000) {
      trialEntries.sort((a, b) => a[1].updatedAt - b[1].updatedAt);
      for (let i = 0; i < trialEntries.length - 4000; i++) {
        delete securityStore.trials[trialEntries[i][0]];
      }
    }
    securityStore.contactMessages = securityStore.contactMessages.slice(0, 200);
    securityStore.partnerInquiries = securityStore.partnerInquiries.slice(0, 200);
    fs.writeFileSync(AUTH_STORE_FILE, JSON.stringify(securityStore, null, 2), { encoding: 'utf8', mode: 0o600 });
  } catch (err) {
    console.warn('[SECURITY STORE] Could not write store:', (err as Error)?.message);
  }
}

function getClientIp(req: Request): string {
  const ip = String(req.ip || req.socket?.remoteAddress || 'unknown').trim();
  return ip.slice(0, 96);
}

// Sliding-window rate limiter & brute-force lockout
const rateLimitBuckets = new Map<string, number[]>();

function createRateLimiter(options: {
  prefix: string;
  maxRequests: number;
  windowMs: number;
  message: string;
}) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${options.prefix}:${getClientIp(req)}`;
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const prev = (rateLimitBuckets.get(key) || []).filter((ts) => ts > cutoff);

    if (prev.length >= options.maxRequests) {
      const oldest = prev[0] || now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        error: options.message,
        retryAfterSeconds: retryAfterSec,
      });
    }

    prev.push(now);
    rateLimitBuckets.set(key, prev);

    if (rateLimitBuckets.size > 4000) {
      for (const [k, stamps] of rateLimitBuckets.entries()) {
        if (stamps.length === 0 || stamps[stamps.length - 1] < cutoff) {
          rateLimitBuckets.delete(k);
        }
      }
    }
    return next();
  };
}

const redeemCodeLimiter = createRateLimiter({
  prefix: 'redeem',
  maxRequests: 7,
  windowMs: 15 * 60 * 1000,
  message: 'Too many activation attempts from this network. Please wait 15 minutes before trying again.',
});

const adminAuthLimiter = createRateLimiter({
  prefix: 'admin_auth',
  maxRequests: 6,
  windowMs: 15 * 60 * 1000,
  message: 'Too many admin authentication attempts. Locked for 15 minutes for security.',
});

const aiRecommendLimiter = createRateLimiter({
  prefix: 'ai_recommend',
  maxRequests: 25,
  windowMs: 10 * 60 * 1000,
  message: 'Search rate limit temporarily reached. Please wait a few moments.',
});

const dailyPicksLimiter = createRateLimiter({
  prefix: 'daily_picks',
  maxRequests: 30,
  windowMs: 15 * 60 * 1000,
  message: 'Daily picks refresh limit reached. Please wait a moment.',
});

const translatorLimiter = createRateLimiter({
  prefix: 'translator',
  maxRequests: 50,
  windowMs: 10 * 60 * 1000,
  message: 'Translation rate limit temporarily reached. Please wait a few moments.',
});

const contactLimiter = createRateLimiter({
  prefix: 'contact',
  maxRequests: 10,
  windowMs: 15 * 60 * 1000,
  message: 'Too many submissions sent recently. Please try again later.',
});

interface SessionPayload {
  sid: string;
  trialId: string;
  role: 'guest' | 'vip' | 'admin';
  plan: 'free' | SecurityPlan;
  codeId?: string;
  codeHint?: string;
  termsAccepted: boolean;
  iat: number;
  exp: number;
}

function signSessionToken(payload: SessionPayload): string {
  const bodyB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto.createHmac('sha256', SESSION_SECRET).update(bodyB64).digest('base64url');
  return `${bodyB64}.${sigB64}`;
}

function verifySessionToken(rawToken?: string | null): SessionPayload | null {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const parts = rawToken.trim().split('.');
  if (parts.length !== 2) return null;
  const [bodyB64, sigB64] = parts;
  if (!bodyB64 || !sigB64) return null;

  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(bodyB64).digest('base64url');
  const sigBuf = Buffer.from(sigB64, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return null;
    }
    if (!parsed.sid || !parsed.trialId || !parsed.role) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const k = part.slice(0, eqIdx).trim();
    const v = part.slice(eqIdx + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

function emitSessionCookie(res: Response, token: string, maxAgeSec: number) {
  const cookieLine = `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=None; Partitioned`;
  res.append('Set-Cookie', cookieLine);
}

function resolveSessionFromRequest(req: Request): { session: SessionPayload | null; viaCookie: boolean } {
  const authHeader = String(req.headers.authorization || '');
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (bearerToken) {
    const verifiedBearer = verifySessionToken(bearerToken);
    if (verifiedBearer) return { session: verifiedBearer, viaCookie: false };
  }

  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[AUTH_COOKIE_NAME];
  if (cookieToken) {
    const verifiedCookie = verifySessionToken(cookieToken);
    if (verifiedCookie) return { session: verifiedCookie, viaCookie: true };
  }

  return { session: null, viaCookie: false };
}

// Verify Origin matches Host / X-Forwarded-Host OR custom header on cookie-authenticated mutations
function requireSameOriginOrHeader(req: Request, res: Response, next: NextFunction) {
  const authHeader = String(req.headers.authorization || '');
  if (authHeader.startsWith('Bearer ')) {
    return next();
  }
  const hasCustomHeader = String(req.headers['x-requested-with'] || '') === 'AEGEA-App';
  if (hasCustomHeader) {
    return next();
  }
  const origin = String(req.headers.origin || '');
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) return next();
    } catch {
      // reject invalid origin
    }
  }
  return res.status(403).json({ error: 'Cross-site request validation failed.' });
}

function normalizeActivationCode(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

function hashActivationCode(normalizedCode: string): string {
  return crypto.createHmac('sha256', CODE_PEPPER).update(normalizedCode).digest('hex');
}

function generateSecureActivationCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let chars = '';
  for (let i = 0; i < 8; i++) {
    chars += alphabet[bytes[i] % alphabet.length];
  }
  return `AEGEA-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

function maskActivationCode(code: string): string {
  const clean = normalizeActivationCode(code);
  if (clean.length <= 6) return `${clean.slice(0, 2)}••••`;
  return `${clean.slice(0, 6)}••••${clean.slice(-4)}`;
}

function isAdminPasscodeConfigured(): boolean {
  return Boolean(String(process.env.ADMIN_PASSCODE || '').trim() || securityStore.adminPasscodeHash);
}

function verifyAdminPasscode(inputPasscode: string): boolean {
  const candidate = String(inputPasscode || '');
  if (!candidate) return false;

  const envPass = String(process.env.ADMIN_PASSCODE || '').trim();
  if (envPass) {
    const a = crypto.createHash('sha256').update(candidate).digest();
    const b = crypto.createHash('sha256').update(envPass).digest();
    if (crypto.timingSafeEqual(a, b)) return true;
  }

  if (securityStore.adminPasscodeHash && securityStore.adminPasscodeSalt) {
    try {
      const derived = crypto.scryptSync(candidate, securityStore.adminPasscodeSalt, 64);
      const expected = Buffer.from(securityStore.adminPasscodeHash, 'hex');
      if (derived.length === expected.length && crypto.timingSafeEqual(derived, expected)) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

function getGuestSearchesRemaining(trialId: string, clientIp: string): number {
  const now = Date.now();
  const trialUsed = securityStore.trials[trialId]?.used ?? 0;

  let ipRecord = securityStore.ipTrials[clientIp];
  if (!ipRecord || now - ipRecord.windowStart > 24 * 60 * 60 * 1000) {
    ipRecord = { used: 0, windowStart: now };
  }

  const byTrial = Math.max(0, GUEST_FREE_SEARCH_LIMIT - trialUsed);
  const byIp = Math.max(0, MAX_IP_TRIALS_PER_24H - ipRecord.used);
  return Math.min(byTrial, byIp);
}

function validateSessionActive(session: SessionPayload): SessionPayload {
  // All authentication & Admin/subscriber roles MUST come exclusively from verified Firebase Email/Google tokens
  if (session.role === 'admin' || session.role === 'vip') {
    return {
      ...session,
      role: 'guest',
      plan: 'free',
      codeId: undefined,
      codeHint: undefined,
    };
  }
  return session;
}

function buildPublicSessionUser(session: SessionPayload, clientIp: string) {
  const active = validateSessionActive(session);
  const isAdmin = active.role === 'admin';
  const isPremium = active.role === 'vip' || isAdmin;
  const searchesRemaining = isPremium ? 999999 : getGuestSearchesRemaining(active.trialId, clientIp);
  const savedHealth = securityStore.healthProfiles?.[active.trialId] || {
    conditions: [],
    allergiesOrNotes: '',
    updatedAt: '',
  };

  return {
    uid: active.sid,
    name: isAdmin ? 'AEGEA Admin' : isPremium ? 'AEGEA VIP' : 'Guest Explorer',
    email: '',
    avatar: `https://api.dicebear.com/7.x/shapes/svg?seed=${encodeURIComponent(active.sid)}&backgroundColor=0284c7`,
    searchesRemaining,
    isPremium,
    termsAccepted: Boolean(active.termsAccepted),
    isAdmin,
    isGuest: !isPremium,
    subscriptionPlan: active.plan,
    planExpiresAt: active.role === 'vip' ? new Date(active.exp).toISOString() : null,
    codeHint: active.codeHint || null,
    healthProfile: savedHealth,
  };
}

function mintGuestSession(existingTrialId?: string, termsAccepted = false): SessionPayload {
  const now = Date.now();
  return {
    sid: `gst_${crypto.randomBytes(10).toString('hex')}`,
    trialId: existingTrialId || `trl_${crypto.randomBytes(12).toString('hex')}`,
    role: 'guest',
    plan: 'free',
    termsAccepted,
    iat: now,
    exp: now + 30 * 24 * 60 * 60 * 1000,
  };
}

type PaidFeatureKind = 'recommend' | 'translator' | 'tts' | 'itinerary' | 'wellness';

interface PaidAccessCheck {
  allowed: boolean;
  status?: number;
  error?: string;
  approvalRequired?: boolean;
  trialExhausted?: boolean;
  subscriptionRequired?: boolean;
  wellnessAddonRequired?: boolean;
  approvalStatus?: 'pending' | 'approved' | 'rejected' | 'unregistered';
  isAdmin?: boolean;
  isPremium?: boolean;
  isTrial?: boolean;
  trialRemainingBefore?: number;
  consumeTrial?: () => number;
  uid?: string;
  trialId: string;
  email?: string;
  session?: SessionPayload;
}

async function resolvePaidFeatureAccess(
  req: Request,
  feature: PaidFeatureKind = 'recommend'
): Promise<PaidAccessCheck> {
  const authHeader = String(req.headers.authorization || '');
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (bearerToken && bearerToken.split('.').length === 3) {
    const fb = await verifyFirebaseIdToken(bearerToken);
    if (!fb) {
      return {
        allowed: false,
        status: 401,
        error: 'Session expired. Please sign in again with your email.',
        approvalRequired: true,
        approvalStatus: 'unregistered',
        trialId: 'unauth',
      };
    }
    if (ADMIN_EMAIL_SET.has(fb.email) && fb.emailVerified) {
      return {
        allowed: true,
        isAdmin: true,
        isPremium: true,
        uid: fb.uid,
        trialId: fb.uid,
        email: fb.email,
      };
    }
    if (!fb.emailVerified) {
      return {
        allowed: false,
        status: 403,
        error: 'Please verify your email address first to unlock your 2 free trials or request Admin subscription activation.',
        approvalRequired: true,
        approvalStatus: 'pending',
        uid: fb.uid,
        trialId: fb.uid,
        email: fb.email,
      };
    }
    const statusDoc = await fetchFirestoreUserApproval(fb.uid, bearerToken, fb.email);
    if (statusDoc?.approvalStatus === 'rejected') {
      return {
        allowed: false,
        status: 403,
        error: 'Your account access is currently suspended. Please contact AEGEA Admin via WhatsApp.',
        approvalRequired: true,
        approvalStatus: 'rejected',
        uid: fb.uid,
        trialId: fb.uid,
        email: fb.email,
      };
    }

    // Wellness & Weight Goal Trip Planner + Branded PDF Add-On (+€3/month for subscribers, Free & Unlimited for Admin)
    if (feature === 'wellness') {
      if (statusDoc?.wellnessAddonActive) {
        return {
          allowed: true,
          isAdmin: false,
          isPremium: Boolean(statusDoc.isPremium),
          uid: fb.uid,
          trialId: fb.uid,
          email: fb.email,
        };
      }
      return {
        allowed: false,
        status: 403,
        error:
          'The Health & Weight-Goal Trip Planner + Branded PDF add-on requires €3/month activation. Send your receipt via WhatsApp for Admin approval.',
        approvalRequired: true,
        wellnessAddonRequired: true,
        approvalStatus: statusDoc?.approvalStatus || 'pending',
        uid: fb.uid,
        trialId: fb.uid,
        email: fb.email,
      };
    }

    if (statusDoc && statusDoc.approvalStatus === 'approved' && statusDoc.isPremium) {
      return {
        allowed: true,
        isAdmin: false,
        isPremium: true,
        uid: fb.uid,
        trialId: fb.uid,
        email: fb.email,
      };
    }

    // VIP 3-Day Itinerary & full suite strictly require Admin-activated paid subscription
    if (feature === 'itinerary') {
      return {
        allowed: false,
        status: 403,
        error:
          '3-Day VIP Itinerary requires an active subscription (€5/month or €50/year). Send your payment receipt via WhatsApp for Admin activation.',
        approvalRequired: true,
        subscriptionRequired: true,
        approvalStatus: 'pending',
        uid: fb.uid,
        trialId: fb.uid,
        email: fb.email,
      };
    }

    // Verified non-admin pending accounts receive strictly 2 Free Trials (Search + Live Translator)
    const serverUsed = securityStore.trials[fb.uid]?.used ?? 0;
    const fsUsed =
      statusDoc?.searchesRemaining !== undefined
        ? Math.max(0, GUEST_FREE_SEARCH_LIMIT - Math.min(GUEST_FREE_SEARCH_LIMIT, statusDoc.searchesRemaining))
        : 0;
    const effectiveUsed = Math.max(serverUsed, fsUsed);
    const remainingBefore = Math.max(0, GUEST_FREE_SEARCH_LIMIT - effectiveUsed);

    if (feature === 'tts') {
      // Allow TTS voice playback during the active 2-trial window without burning an extra credit
      if (effectiveUsed <= GUEST_FREE_SEARCH_LIMIT) {
        return {
          allowed: true,
          isAdmin: false,
          isPremium: false,
          isTrial: true,
          trialRemainingBefore: remainingBefore,
          uid: fb.uid,
          trialId: fb.uid,
          email: fb.email,
        };
      }
    } else if (effectiveUsed < GUEST_FREE_SEARCH_LIMIT) {
      const consumeTrial = () => {
        const nextUsed = Math.min(GUEST_FREE_SEARCH_LIMIT, effectiveUsed + 1);
        securityStore.trials[fb.uid] = {
          used: nextUsed,
          updatedAt: Date.now(),
        };
        persistSecurityStore();
        return Math.max(0, GUEST_FREE_SEARCH_LIMIT - nextUsed);
      };
      return {
        allowed: true,
        isAdmin: false,
        isPremium: false,
        isTrial: true,
        trialRemainingBefore: remainingBefore,
        consumeTrial,
        uid: fb.uid,
        trialId: fb.uid,
        email: fb.email,
      };
    }

    return {
      allowed: false,
      status: 403,
      error:
        'You have used your 2 free trials. Please open WhatsApp and send your payment receipt (€5/month or €50/year) so Admin can unlock unlimited access.',
      approvalRequired: true,
      trialExhausted: true,
      approvalStatus: 'pending',
      uid: fb.uid,
      trialId: fb.uid,
      email: fb.email,
    };
  }

  const { session } = resolveSessionFromRequest(req);
  const active = session ? validateSessionActive(session) : null;

  return {
    allowed: false,
    status: 403,
    error: 'Sign in with your Google or Email account to receive 2 free trials or subscribe (€5/mo or €50/yr).',
    approvalRequired: true,
    approvalStatus: 'unregistered',
    trialId: active?.trialId || 'unauth',
  };
}

async function requireAdminMiddleware(req: Request, res: Response, next: NextFunction) {
  const authHeader = String(req.headers.authorization || '');
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (bearerToken && bearerToken.split('.').length === 3) {
    const fb = await verifyFirebaseIdToken(bearerToken);
    if (fb && fb.emailVerified && ADMIN_EMAIL_SET.has(fb.email)) {
      return next();
    }
  }
  return res.status(403).json({ error: 'Verified Admin email sign-in required.' });
}

// Health check for Render / Cloud Run / uptime probes
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    status: 'healthy',
    version: APP_VERSION,
    env: process.env.NODE_ENV || 'development',
    timestamp: new Date().toISOString(),
  });
});

// Privacy-Preserving WhatsApp VIP & Support Redirect (keeps personal phone number 100% out of frontend JS/DOM)
app.get('/api/subscribe-whatsapp', (req: Request, res: Response) => {
  const envWa = String(process.env.SUPPORT_WHATSAPP || '').replace(/\D/g, '');
  const digits = envWa || ['30', '6939', '803359'].join('');
  const topic = String(req.query.topic || '').toLowerCase();
  const plan = String(req.query.plan || 'monthly').toLowerCase();
  const lang = String(req.query.lang || 'en').toLowerCase();
  const accountEmail = String(req.query.email || '').trim().slice(0, 160);
  const emailTag = accountEmail ? ` (${accountEmail})` : '';

  let text = '';
  if (topic === 'support') {
    text = `Hello AEGEA Support! I would like to ask a question or request assistance with the app${emailTag}.`;
    if (lang.startsWith('ar')) {
      text = `مرحباً دعم تطبيق AEGEA! أود الاستفسار أو طلب المساعدة بخصوص التطبيق${emailTag}.`;
    } else if (lang.startsWith('el')) {
      text = `Γεια σας Υποστήριξη AEGEA! Θα ήθελα να ρωτήσω ή να ζητήσω βοήθεια για την εφαρμογή${emailTag}.`;
    }
  } else {
    const planNames: Record<string, { en: string; ar: string; el: string }> = {
      weekly_pass: {
        en: '7-Day Greece Trip Pass (€9.99)',
        ar: 'بطاقة رحلة اليونان 7 أيام (€9.99)',
        el: 'Πάσο 7 Ημερών (9,99€)',
      },
      monthly: {
        en: 'Monthly VIP Subscription (€5/mo)',
        ar: 'اشتراك VIP الشهري (€5 شهرياً)',
        el: 'Μηνιαία Συνδρομή VIP (5€)',
      },
      annual: {
        en: 'Annual VIP Subscription (€50/yr)',
        ar: 'اشتراك VIP السنوي (€50 سنوياً)',
        el: 'Ετήσια Συνδρομή VIP (50€)',
      },
      wellness_addon: {
        en: 'Health & Weight Trip Planner + Branded PDF Add-On (€3/mo)',
        ar: 'إضافة تخطيط الرحلة الصحية والوزن + ملف PDF بشعار التطبيق (€3 شهرياً)',
        el: 'Πρόσθετο Πλάνου Υγείας & Βάρους + PDF (3€/μήνα)',
      },
    };
    const chosen = planNames[plan] || planNames.monthly;

    text = `Hello AEGEA Admin! I registered with my email${emailTag} and I am sending my payment receipt for ${chosen.en} to unlock unlimited access.`;
    if (lang.startsWith('ar')) {
      text = `مرحباً مدير تطبيق AEGEA! قمت بالتسجيل بالبريد الإلكتروني${emailTag} وهذا إيصال الدفع لباقة (${chosen.ar}) لفتح الخدمات غير المحدودة على حسابي.`;
    } else if (lang.startsWith('el')) {
      text = `Γεια σας! Εγγράφηκα με το email μου${emailTag} και στέλνω την απόδειξη πληρωμής για το ${chosen.el} ώστε να ενεργοποιηθεί η απεριόριστη πρόσβαση.`;
    }
  }

  return res.redirect(302, `https://wa.me/${digits}?text=${encodeURIComponent(text)}`);
});

// Session inspection / auto guest initialization (no Google login required)
app.get('/api/auth/session', (req: Request, res: Response) => {
  const clientIp = getClientIp(req);
  const resolved = resolveSessionFromRequest(req);
  let activeSession = resolved.session ? validateSessionActive(resolved.session) : null;
  let token = '';

  if (!activeSession) {
    activeSession = mintGuestSession();
    token = signSessionToken(activeSession);
    emitSessionCookie(res, token, 30 * 24 * 60 * 60);
  } else {
    token = signSessionToken(activeSession);
    if (!resolved.session || resolved.session.role !== activeSession.role) {
      emitSessionCookie(res, token, 30 * 24 * 60 * 60);
    }
  }

  return res.json({
    user: buildPublicSessionUser(activeSession, clientIp),
    sessionToken: token,
    adminSetupRequired: !isAdminPasscodeConfigured(),
  });
});

// Accept Terms & Conditions for current session
app.post('/api/auth/accept-terms', requireSameOriginOrHeader, (req: Request, res: Response) => {
  const clientIp = getClientIp(req);
  const resolved = resolveSessionFromRequest(req);
  const current = resolved.session ? validateSessionActive(resolved.session) : mintGuestSession();
  const updated: SessionPayload = { ...current, termsAccepted: true };
  const token = signSessionToken(updated);
  emitSessionCookie(res, token, Math.max(3600, Math.floor((updated.exp - Date.now()) / 1000)));
  return res.json({
    user: buildPublicSessionUser(updated, clientIp),
    sessionToken: token,
    adminSetupRequired: !isAdminPasscodeConfigured(),
  });
});

// Save Personal Health & Wellness Profile for current session
app.post('/api/auth/health-profile', requireSameOriginOrHeader, (req: Request, res: Response) => {
  const clientIp = getClientIp(req);
  const resolved = resolveSessionFromRequest(req);
  const current = resolved.session ? validateSessionActive(resolved.session) : mintGuestSession();
  const token = signSessionToken(current);
  if (!resolved.session) {
    emitSessionCookie(res, token, 30 * 24 * 60 * 60);
  }
  const cleanHealth = sanitizeHealthProfile({
    conditions: req.body?.conditions,
    allergiesOrNotes: req.body?.allergiesOrNotes,
    updatedAt: new Date().toISOString(),
  });
  if (!securityStore.healthProfiles || typeof securityStore.healthProfiles !== 'object') {
    securityStore.healthProfiles = {};
  }
  securityStore.healthProfiles[current.trialId] = cleanHealth;
  persistSecurityStore();
  return res.json({
    healthProfile: cleanHealth,
    user: buildPublicSessionUser(current, clientIp),
    sessionToken: token,
    adminSetupRequired: !isAdminPasscodeConfigured(),
  });
});

// Legacy Activation Code sign-in has been retired — accounts authenticate via Google/Email and Admin approval
app.post('/api/auth/redeem-code', redeemCodeLimiter, requireSameOriginOrHeader, (_req: Request, res: Response) => {
  return res.status(410).json({
    error: 'Activation codes are disabled. Please sign in with your Google or Email account for Admin activation.',
  });
});

// Sign out of VIP/Admin session back to standard Guest (preserves server trial counter)
app.post('/api/auth/signout', requireSameOriginOrHeader, (req: Request, res: Response) => {
  const clientIp = getClientIp(req);
  const resolved = resolveSessionFromRequest(req);
  const guestSession = mintGuestSession(resolved.session?.trialId, Boolean(resolved.session?.termsAccepted));
  const token = signSessionToken(guestSession);
  emitSessionCookie(res, token, 30 * 24 * 60 * 60);
  return res.json({
    user: buildPublicSessionUser(guestSession, clientIp),
    sessionToken: token,
    adminSetupRequired: !isAdminPasscodeConfigured(),
  });
});

// Email-less Admin passcode login is disabled — Admin must sign in with verified Admin Google/Email account
app.post('/api/admin/setup', adminAuthLimiter, requireSameOriginOrHeader, (_req: Request, res: Response) => {
  return res.status(403).json({
    error: 'Admin access requires signing in with your verified Admin email via Google or Email.',
  });
});

app.post('/api/admin/login', adminAuthLimiter, requireSameOriginOrHeader, (_req: Request, res: Response) => {
  return res.status(403).json({
    error: 'Admin access requires signing in with your verified Admin email via Google or Email.',
  });
});

// Admin Code Manager Routes
app.get('/api/admin/codes', requireAdminMiddleware, (_req: Request, res: Response) => {
  const sanitized = securityStore.codes.map((c) => ({
    id: c.id,
    codePrefix: c.codePrefix,
    label: c.label,
    plan: c.plan,
    durationDays: c.durationDays,
    maxUses: c.maxUses,
    usesCount: c.usesCount,
    revoked: c.revoked,
    createdAt: c.createdAt,
    expiresAt: c.expiresAt,
  }));
  return res.json({ codes: sanitized });
});

app.post('/api/admin/codes', requireAdminMiddleware, requireSameOriginOrHeader, (req: Request, res: Response) => {
  const {
    label = 'VIP Client',
    plan = 'monthly',
    durationDays,
    maxUses = 1,
    customCode = '',
  } = req.body || {};

  const safePlan: SecurityPlan =
    plan === 'weekly_pass' || plan === 'annual' ? plan : 'monthly';
  const defaultDays = safePlan === 'weekly_pass' ? 7 : safePlan === 'annual' ? 365 : 30;
  const safeDays = Math.min(1095, Math.max(1, Number(durationDays || defaultDays) || defaultDays));
  const safeMaxUses = Math.min(500, Math.max(1, Number(maxUses || 1) || 1));
  const safeLabel = String(label || 'VIP Client').trim().slice(0, 80) || 'VIP Client';

  let rawCode = customCode ? normalizeActivationCode(String(customCode)) : generateSecureActivationCode();
  if (rawCode.length < 6 || rawCode.length > 48 || !/^[A-Z0-9-]+$/.test(rawCode)) {
    return res.status(400).json({ error: 'Custom code must be 6–48 uppercase letters, numbers, or dashes.' });
  }

  const codeHash = hashActivationCode(rawCode);
  if (securityStore.codes.some((c) => c.codeHash === codeHash)) {
    return res.status(409).json({ error: 'An activation code with this exact value already exists.' });
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + safeDays * 24 * 60 * 60 * 1000).toISOString();
  const record: StoredActivationCode = {
    id: `cd_${crypto.randomBytes(6).toString('hex')}`,
    codeHash,
    codePrefix: maskActivationCode(rawCode),
    label: safeLabel,
    plan: safePlan,
    durationDays: safeDays,
    maxUses: safeMaxUses,
    usesCount: 0,
    revoked: false,
    createdAt: now.toISOString(),
    expiresAt,
  };

  securityStore.codes.unshift(record);
  persistSecurityStore();

  return res.status(201).json({
    rawCode,
    item: {
      id: record.id,
      codePrefix: record.codePrefix,
      label: record.label,
      plan: record.plan,
      durationDays: record.durationDays,
      maxUses: record.maxUses,
      usesCount: record.usesCount,
      revoked: record.revoked,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
    },
  });
});

app.delete('/api/admin/codes/:id', requireAdminMiddleware, requireSameOriginOrHeader, (req: Request, res: Response) => {
  const id = String(req.params.id || '').trim();
  const target = securityStore.codes.find((c) => c.id === id);
  if (!target) {
    return res.status(404).json({ error: 'Activation code not found.' });
  }
  target.revoked = true;
  persistSecurityStore();
  return res.json({ success: true });
});

app.get('/api/admin/inquiries', requireAdminMiddleware, (_req: Request, res: Response) => {
  return res.json({
    partners: securityStore.partnerInquiries,
    messages: securityStore.contactMessages,
  });
});

app.delete('/api/admin/inquiries/:type/:id', requireAdminMiddleware, requireSameOriginOrHeader, (req: Request, res: Response) => {
  const type = String(req.params.type || '');
  const id = String(req.params.id || '');
  if (type === 'partners') {
    securityStore.partnerInquiries = securityStore.partnerInquiries.filter((p) => p.id !== id);
    persistSecurityStore();
    return res.json({ success: true });
  }
  if (type === 'messages') {
    securityStore.contactMessages = securityStore.contactMessages.filter((m) => m.id !== id);
    persistSecurityStore();
    return res.json({ success: true });
  }
  return res.status(400).json({ error: 'Invalid inquiry type.' });
});

function consumeGuestSearchQuota(req: Request, res: Response, activeSession: SessionPayload) {
  const clientIp = getClientIp(req);
  if (activeSession.role === 'guest') {
    const now = Date.now();
    const prevTrial = securityStore.trials[activeSession.trialId]?.used ?? 0;
    securityStore.trials[activeSession.trialId] = { used: prevTrial + 1, updatedAt: now };

    const prevIp = securityStore.ipTrials[clientIp];
    if (!prevIp || now - prevIp.windowStart > 24 * 60 * 60 * 1000) {
      securityStore.ipTrials[clientIp] = { used: 1, windowStart: now };
    } else {
      prevIp.used += 1;
    }
    persistSecurityStore();
  }
  return buildPublicSessionUser(activeSession, clientIp);
}

// Safe JSON extractor helper that cleans markdown fences and surrounding text
function extractAndParseJSON(rawText: string) {
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  const firstBrace = cleaned.indexOf('{');
  const firstBracket = cleaned.indexOf('[');
  const isArrayFirst =
    firstBracket !== -1 && (firstBrace === -1 || firstBracket < firstBrace);

  if (isArrayFirst) {
    const lastBracket = cleaned.lastIndexOf(']');
    if (lastBracket > firstBracket) {
      cleaned = cleaned.substring(firstBracket, lastBracket + 1);
    }
  } else if (firstBrace !== -1) {
    const lastBrace = cleaned.lastIndexOf('}');
    if (lastBrace > firstBrace) {
      cleaned = cleaned.substring(firstBrace, lastBrace + 1);
    }
  }
  return JSON.parse(cleaned);
}

// ============================================================================
// Quota Protection, Multi-Model Fallback Cascade & Server-Side TTL Caches
// ============================================================================
const GEMINI_QUOTA_COOLDOWN_MS = 15 * 60 * 1000;
const GEMINI_BUSY_COOLDOWN_MS = 2500;
const modelCooldownUntil: Record<string, number> = {};
const modelBusyUntil: Record<string, number> = {};

function isQuotaError(err: any): boolean {
  if (!err) return false;
  if (err?.status === 429) return true;
  const msg = String(err?.message || err || '');
  return /\b429\b|RESOURCE_EXHAUSTED|quota exceeded|GenerateRequestsPerDay/i.test(msg);
}

function isModelAvailable(model: string): boolean {
  const now = Date.now();
  return now >= (modelCooldownUntil[model] || 0) && now >= (modelBusyUntil[model] || 0);
}

function markModelQuotaExhausted(model: string, err?: any) {
  const msg = String(err?.message || err || '');
  const isDailyLimit = /GenerateRequestsPerDay|PerDay|daily/i.test(msg);
  modelCooldownUntil[model] = Date.now() + (isDailyLimit ? GEMINI_QUOTA_COOLDOWN_MS : 45 * 1000);
}

function markModelTemporarilyBusy(model: string, durationMs = GEMINI_BUSY_COOLDOWN_MS) {
  modelBusyUntil[model] = Date.now() + durationMs;
}

function isTransientRetryableError(err: any): boolean {
  if (!err) return false;
  const status = err?.status;
  if (status === 503 || status === 502 || status === 504) return true;
  const msg = String(err?.message || err || '');
  return /\b503\b|UNAVAILABLE|high demand|overloaded|temporarily unavailable|timed out|timeout|ETIMEDOUT|ABORT_ERR/i.test(msg);
}

function withPromiseTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(Object.assign(new Error(`${label} timed out after ${timeoutMs}ms`), { status: 504 })), timeoutMs)
    ),
  ]);
}

async function callGeminiWithFallback(
  ai: GoogleGenAI,
  opts: {
    models: string[];
    contents: string;
    responseSchema?: any;
    maxPasses?: number;
    totalBudgetMs?: number;
    perAttemptTimeoutMs?: number;
  }
): Promise<{ text: string; modelUsed: string }> {
  const nonQuotaModels = opts.models.filter((m) => Date.now() >= (modelCooldownUntil[m] || 0));
  if (nonQuotaModels.length === 0) {
    throw Object.assign(new Error('All free-tier AI models are currently cooling down.'), { status: 503 });
  }

  let lastErr: any = null;
  const maxPasses = opts.maxPasses ?? 2;
  const totalBudgetMs = opts.totalBudgetMs ?? 22000;
  const maxPerAttemptMs = opts.perAttemptTimeoutMs ?? 20000;
  const startMs = Date.now();

  for (let pass = 0; pass < maxPasses; pass++) {
    let sawTransient = false;
    const readyModels = nonQuotaModels.filter((m) => isModelAvailable(m));
    const busyModels = nonQuotaModels.filter((m) => !isModelAvailable(m) && Date.now() >= (modelCooldownUntil[m] || 0));
    const passModels = readyModels.length > 0 ? [...readyModels, ...busyModels] : nonQuotaModels;

    for (const model of passModels) {
      const remainingMs = totalBudgetMs - (Date.now() - startMs);
      if (remainingMs < 1500) break;
      if (Date.now() < (modelCooldownUntil[model] || 0)) continue;

      try {
        const config: any = {
          responseMimeType: 'application/json',
        };
        if (opts.responseSchema) {
          config.responseSchema = opts.responseSchema;
        }
        if (model === 'gemini-4-hydrogen') {
          config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
        } else if (model === 'gemini-3.1-flash-lite') {
          config.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
        }

        const perAttemptTimeout = Math.min(maxPerAttemptMs, Math.max(8000, remainingMs));
        const response = await withPromiseTimeout(
          ai.models.generateContent({
            model,
            contents: opts.contents,
            config,
          }),
          perAttemptTimeout,
          model
        );

        const text = response.text || '';
        if (!text.trim()) {
          throw new Error(`Empty response from ${model}`);
        }
        return { text, modelUsed: model };
      } catch (err: any) {
        lastErr = err;
        if (isQuotaError(err)) {
          markModelQuotaExhausted(model, err);
          console.log(`[GEMINI QUOTA] ${model} quota/RPM reached; switching to fallback.`);
          continue;
        }
        if (isTransientRetryableError(err)) {
          sawTransient = true;
          markModelTemporarilyBusy(model);
          console.log(`[GEMINI FALLBACK] ${model} paused (${err?.status || 'busy'}); continuing cascade.`);
          continue;
        }
        console.log(`[GEMINI FALLBACK] ${model} skipped:`, err?.message || err);
      }
    }

    if (!sawTransient || pass === maxPasses - 1 || Date.now() - startMs >= totalBudgetMs - 2500) {
      break;
    }
    const backoffMs = Math.min(1800, 700 * (pass + 1));
    await new Promise((resolve) => setTimeout(resolve, backoffMs));
  }

  throw lastErr || new Error('Gemini generation failed across available models.');
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const serverRecommendCache = new Map<string, CacheEntry<any>>();
const serverDailyPicksCache = new Map<string, CacheEntry<any>>();
const serverTranslateCache = new Map<string, CacheEntry<any>>();
const serverCityLiveCache = new Map<string, CacheEntry<any>>();

function makeCacheKey(obj: any): string {
  return crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

function getFromTtlCache<T>(cache: Map<string, CacheEntry<T>>, key: string): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

function setInTtlCache<T>(cache: Map<string, CacheEntry<T>>, key: string, value: T, ttlMs: number, maxEntries: number) {
  if (cache.size >= maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey) cache.delete(oldestKey);
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function formatGeminiErrorMessage(err: any, fallback: string, langName = 'English'): string {
  const raw = String(err?.message || err || '').trim();
  const isBusy = isTransientRetryableError(err) || /cooling down|high demand|overloaded|503/i.test(raw);
  const normLang = String(langName || '').trim().toLowerCase();
  if (isBusy) {
    if (normLang.includes('arabic') || normLang === 'ar') {
      return 'تشهد خدمة الذكاء الاصطناعي ضغطاً مؤقتاً من المصدر حالياً. يرجى الضغط على زر إعادة المحاولة بعد ثوانٍ قليلة.';
    }
    if (normLang.includes('greek') || normLang === 'el') {
      return 'Η υπηρεσία AI παρουσιάζει προσωρινή υπερφόρτωση. Παρακαλούμε δοκιμάστε ξανά σε λίγα δευτερόλεπτα.';
    }
  }
  if (!raw) return fallback;
  try {
    if (raw.startsWith('{')) {
      const parsed = JSON.parse(raw);
      const innerMsg = parsed?.error?.message;
      if (typeof innerMsg === 'string' && innerMsg.trim()) {
        return innerMsg.trim();
      }
    }
  } catch {
    // not JSON
  }
  return raw.length > 260 ? fallback : raw;
}

const GREEK_CITY_COORDS: Record<string, { lat: number; lon: number; label: string }> = {
  // Attica
  Athens: { lat: 37.9838, lon: 23.7275, label: 'Athens & Attica' },
  // Central Macedonia
  Thessaloniki: { lat: 40.6401, lon: 22.9444, label: 'Thessaloniki & Central Macedonia' },
  'Chalkidiki': { lat: 40.2833, lon: 23.4333, label: 'Chalkidiki' },
  // South Aegean — Cyclades
  Santorini: { lat: 36.3932, lon: 25.4615, label: 'Santorini' },
  Mykonos: { lat: 37.4467, lon: 25.3289, label: 'Mykonos' },
  Naxos: { lat: 37.1036, lon: 25.3767, label: 'Naxos' },
  Paros: { lat: 37.0853, lon: 25.1520, label: 'Paros' },
  Milos: { lat: 36.7453, lon: 24.4272, label: 'Milos' },
  Syros: { lat: 37.4446, lon: 24.9428, label: 'Syros' },
  // South Aegean — Dodecanese
  Rhodes: { lat: 36.4341, lon: 28.2176, label: 'Rhodes' },
  Kos: { lat: 36.8933, lon: 27.2889, label: 'Kos' },
  // Crete
  'Chania, Crete': { lat: 35.5138, lon: 24.0180, label: 'Chania, Crete' },
  'Heraklion, Crete': { lat: 35.3387, lon: 25.1442, label: 'Heraklion, Crete' },
  'Rethymno, Crete': { lat: 35.3667, lon: 24.4820, label: 'Rethymno, Crete' },
  'Agios Nikolaos, Crete': { lat: 35.1900, lon: 25.7167, label: 'Agios Nikolaos & Elounda, Crete' },
  // Ionian Islands
  Corfu: { lat: 39.6243, lon: 19.9217, label: 'Corfu' },
  Zakynthos: { lat: 37.7870, lon: 20.8979, label: 'Zakynthos' },
  Kefalonia: { lat: 38.1754, lon: 20.5692, label: 'Kefalonia' },
  Lefkada: { lat: 38.8333, lon: 20.7069, label: 'Lefkada' },
  // Peloponnese
  Nafplio: { lat: 37.5673, lon: 22.8016, label: 'Nafplio' },
  'Kalamata & Mani': { lat: 37.0389, lon: 22.1142, label: 'Kalamata & Mani' },
  Monemvasia: { lat: 36.6877, lon: 23.0563, label: 'Monemvasia & Laconia' },
  'Olympia, Peloponnese': { lat: 37.6379, lon: 21.6300, label: 'Ancient Olympia' },
  // Central Greece
  Delphi: { lat: 38.4824, lon: 22.5010, label: 'Delphi & Central Greece' },
  'Evia & Chalkida': { lat: 38.4631, lon: 23.5950, label: 'Evia & Chalkida' },
  // Thessaly
  Meteora: { lat: 39.7217, lon: 21.6306, label: 'Meteora & Thessaly' },
  'Volos & Pelion': { lat: 39.3666, lon: 22.9425, label: 'Volos & Pelion' },
  'Skiathos & Sporades': { lat: 39.1623, lon: 23.4906, label: 'Skiathos & Sporades' },
  // Epirus
  'Ioannina & Zagori': { lat: 39.6650, lon: 20.8537, label: 'Ioannina & Zagori (Epirus)' },
  'Parga & Syvota': { lat: 39.2856, lon: 20.4006, label: 'Parga & Syvota (Epirus)' },
  // Western Greece
  'Patras & Achaea': { lat: 38.2466, lon: 21.7346, label: 'Patras & Western Greece' },
  // Eastern Macedonia & Thrace
  'Kavala & Thassos': { lat: 40.9396, lon: 24.4069, label: 'Kavala & Thassos' },
  'Alexandroupoli & Thrace': { lat: 40.8457, lon: 25.8739, label: 'Alexandroupoli & Thrace' },
  // North Aegean
  'Lesvos, Chios & Samos': { lat: 39.1100, lon: 26.5547, label: 'North Aegean Islands' },
  // Western Macedonia
  'Kastoria & Prespes': { lat: 40.5193, lon: 21.2687, label: 'Kastoria & Western Macedonia' },
  // All Greece
  'All Greece': { lat: 37.9838, lon: 23.7275, label: 'Greece' },
};

function normalizeLanguageCode(rawLang?: string): string {
  const clean = String(rawLang || 'en').trim().toLowerCase();
  if (!clean || clean === 'en' || clean.startsWith('english')) return 'en';
  if (clean === 'ar' || clean.startsWith('arabic') || clean.includes('عرب')) return 'ar';
  if (clean === 'el' || clean.startsWith('greek') || clean.includes('ελλην')) return 'el';
  if (clean === 'fr' || clean.startsWith('french') || clean.includes('franç')) return 'fr';
  if (clean === 'de' || clean.startsWith('german') || clean.includes('deutsch')) return 'de';
  if (clean === 'es' || clean.startsWith('spanish') || clean.includes('españ')) return 'es';
  if (clean === 'it' || clean.startsWith('italian')) return 'it';
  if (clean === 'tr' || clean.startsWith('turkish') || clean.includes('türk')) return 'tr';
  if (clean === 'ru' || clean.startsWith('russian')) return 'ru';
  if (clean === 'zh' || clean.startsWith('chinese') || clean.includes('中文')) return 'zh';
  return clean.slice(0, 2);
}

function extractSampleDescriptions(data: any): string[] {
  const texts: string[] = [];
  for (const key of ['tavernas', 'hotels', 'archaeologicalSites', 'dishes', 'hiddenGems']) {
    const arr = Array.isArray(data?.[key]) ? data[key] : [];
    for (const item of arr) {
      if (typeof item?.description === 'string' && item.description.trim()) {
        texts.push(item.description.trim());
      }
    }
  }
  return texts;
}

function needsLanguageTranslation(data: any, langName: string): boolean {
  const code = normalizeLanguageCode(langName);
  if (code === 'en') return false;
  const descriptions = extractSampleDescriptions(data);
  if (descriptions.length === 0) return false;

  if (code === 'ar') {
    const arabicCount = descriptions.filter((d) => /[\u0600-\u06FF]/.test(d)).length;
    return arabicCount < Math.ceil(descriptions.length * 0.6);
  }
  if (code === 'el') {
    const greekCount = descriptions.filter((d) => /[\u0370-\u03FF\u1F00-\u1FFF]/.test(d)).length;
    return greekCount < Math.ceil(descriptions.length * 0.6);
  }
  if (code === 'ru') {
    const cyrillicCount = descriptions.filter((d) => /[\u0400-\u04FF]/.test(d)).length;
    return cyrillicCount < Math.ceil(descriptions.length * 0.6);
  }
  if (code === 'zh') {
    const cjkCount = descriptions.filter((d) => /[\u4E00-\u9FFF]/.test(d)).length;
    return cjkCount < Math.ceil(descriptions.length * 0.6);
  }
  return false;
}

async function fetchWikiSearchDetailed(query: string, limit = 5, wikiLang = 'en'): Promise<any[]> {
  try {
    const safeWikiLang = /^[a-z]{2,3}$/.test(wikiLang) ? wikiLang : 'en';
    const url = `https://${safeWikiLang}.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
      query
    )}&gsrlimit=${limit}&prop=extracts|pageimages|info|coordinates&exintro=1&explaintext=1&exsentences=2&pithumbsize=900&inprop=url&format=json&origin=*`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(3500),
      headers: { 'User-Agent': 'AEGEA-Travel-Guide/1.0' },
    });
    if (!res.ok) return [];
    const data: any = await res.json();
    const pages: any[] = Object.values(data?.query?.pages || {});
    return pages
      .sort((a, b) => (a.index ?? 99) - (b.index ?? 99))
      .filter((p) => p?.title && !/^(List of|Category:|Portal:|تصنيف:|بوابة:|Κατηγορία:)/i.test(p.title))
      .map((p) => ({ ...p, __wikiLang: safeWikiLang }));
  } catch {
    return [];
  }
}

async function fetchWikiGeoSearchDetailed(lat: number, lon: number, limit = 8, wikiLang = 'en'): Promise<any[]> {
  try {
    const safeWikiLang = /^[a-z]{2,3}$/.test(wikiLang) ? wikiLang : 'en';
    const url = `https://${safeWikiLang}.wikipedia.org/w/api.php?action=query&generator=geosearch&ggscoord=${lat}|${lon}&ggsradius=10000&ggslimit=${limit}&prop=extracts|pageimages|info|coordinates&exintro=1&explaintext=1&exsentences=2&pithumbsize=900&inprop=url&format=json&origin=*`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(3500),
      headers: { 'User-Agent': 'AEGEA-Travel-Guide/1.0' },
    });
    if (!res.ok) return [];
    const data: any = await res.json();
    const pages: any[] = Object.values(data?.query?.pages || {});
    return pages
      .filter((p) => p?.title && (p?.extract || '').length > 20)
      .map((p) => ({ ...p, __wikiLang: safeWikiLang }));
  } catch {
    return [];
  }
}

function localizedFallbackStrings(langCode: string, cityLabel: string, foodLabel: string, dateStr: string, atmosphereLabel = '') {
  const code = normalizeLanguageCode(langCode);
  const atmosSuffix = atmosphereLabel && atmosphereLabel !== 'any' ? ` (${atmosphereLabel})` : '';
  if (code === 'ar') {
    return {
      cityLabelAr: cityLabel,
      summary: `دليل السفر المباشر لمنطقة ${cityLabel}${atmosSuffix} (${dateStr}) — تم تجميع هذه الوجهات والمعالم الحقيقية من المصادر الجغرافية والموسوعية الموثوقة نظراً للضغط المؤقت على خادم الذكاء الاصطناعي، مع التركيز على: ${foodLabel}.`,
      tavernaNote: `حانة ومطعم يوناني معروف في ${cityLabel}${atmosSuffix} يشتهر بتقديم أطباق مطابقة لتفضيلك (${foodLabel}) مع جلسة محلية أصيلة.`,
      hotelNote: `فندق وإقامة سياحية مميزة في ${cityLabel}${atmosSuffix} بموقع قريب من المعالم التاريخية والواجهة الساحلية والمطاعم.`,
      siteNote: `معلم أثري وتاريخي شهير وموثق في ${cityLabel} يعكس عراقة الحضارة اليونانية.`,
      gemNote: `وجهة محلية ساحرة ومعلم ثقافي يستحق الزيارة في ${cityLabel}${atmosSuffix}.`,
      checkSiteTip: `راجع الموقع الرسمي أو خرائط Google لعرض الصور الحية وساعات العمل اليوم في ${cityLabel}.`,
      morningLabel: 'الفترة الصباحية الباكرة',
      eveningLabel: 'المساء ووقت الغروب',
      eraLabel: 'تراث كلاسيكي وتاريخي عريق',
      hotelCats: ['فندق بوتيك تراثي', 'إقامة ساحلية فاخرة'],
      amenities: ['موقع مركزي مميز', 'فطور يوناني تقليدي', 'واي فاي مجاني', 'خدمة إرشاد الضيوف'],
      restaurantType: 'حانة ومطعم يوناني',
      activeStatusLabel: 'شغّال ومفتوح الآن (تحديث 2026)',
      diningHoursLabel: 'يومياً 12:00 ظهراً – 12:00 منتصف الليل',
      hotelHoursLabel: 'استقبال 24 ساعة · متاح للحجز الآن',
      siteHoursLabel: 'مفتوح للزيارة 08:00 صباحاً – 08:00 مساءً',
      verifiedYearLabel: 'نشط ومُحدّث · 2026',
      dayTitles: [
        `اليوم الأول: قلب ${cityLabel} التاريخي والنكهات الأصيلة`,
        `اليوم الثاني: الكنوز الأثرية والمطبخ اليوناني (${foodLabel})`,
        `اليوم الثالث: المعالم المخفية وتوديع ${cityLabel}`,
      ],
      budgetSummary: `الميزانية التقديرية لثلاثة أيام في ${cityLabel}: حوالي 390€ إلى 720€ شاملة الإقامة والوجبات وزيارة المواقع الأثرية.`,
      dishes: [
        {
          id: 'd-1',
          rank: 1,
          name: `سلطة القرية اليونانية (خورياتيكي) مع ${foodLabel}`,
          englishName: 'Greek Village Salad',
          greekName: 'Χωριάτικη Σαλάτα',
          pronunciation: 'ho-ree-ah-tee-KEE',
          description: `سلطة متوسطية طازجة من الطماطم الناضجة والخيار وزيتون كالاماتا وزيت الزيتون البكر والأوريغانو وجبن الفيتا الأصيل وتُقدَّم بجانب ${foodLabel}.`,
          ingredients: ['طماطم طازجة', 'جبن فيتا PDO', 'زيتون كالاماتا', 'زيت زيتون بكر', 'أوريغانو بري'],
          dietary: ['نباتي', 'خالي من الغلوتين'],
          regionOfOrigin: cityLabel,
          pairingDrink: 'مياه فوارة بالليمون أو مشروب عنب محلي',
          imageUrl: '',
        },
        {
          id: 'd-2',
          rank: 2,
          name: 'موساكا يونانية تقليدية',
          englishName: 'Moussaka',
          greekName: 'Μουσακάς',
          pronunciation: 'moo-sah-KAHS',
          description: 'طبقات مخبوزة ببطء من الباذنجان والبطاطس وصلصة التوابل الدافئة مع القرفة وطبقة كريمية غنية من البشاميل الذهبي.',
          ingredients: ['باذنجان', 'بطاطس', 'صلصة القرفة والطماطم', 'بشاميل كريمي'],
          dietary: ['تقليدي'],
          regionOfOrigin: 'أثينا وجزر بحر إيجة',
          pairingDrink: 'قهوة يونانية تقليدية أو عصير رمان بارد',
          imageUrl: '',
        },
        {
          id: 'd-3',
          rank: 3,
          name: 'سمك الدنيس المشوي على الفحم (تسيبورا)',
          englishName: 'Grilled Sea Bream',
          greekName: 'Τσιπούρα στα κάρβουνα',
          pronunciation: 'tsee-POO-rah',
          description: 'سمك دنيس طازج من بحر إيجة مشوي على الفحم مع تتبيلة الليمون وزيت الزيتون البكر (لادوليمونو) والأوريغانو الجبلي.',
          ingredients: ['سمك طازج', 'ليمون طازج', 'زيت زيتون بكر', 'أوريغانو جبلي'],
          dietary: ['مأكولات بحرية', 'مناسب للحلال', 'خالي من الغلوتين'],
          regionOfOrigin: 'سواحل وجزر بحر إيجة',
          pairingDrink: 'عصير ليمون بالنعناع أو مشروب بحري تقليدي',
          imageUrl: '',
        },
      ],
      localPhrases: [
        { greek: 'Καλημέρα σας', phonetic: 'ka-lee-ME-ra sas', translation: 'صباح الخير', meaning: 'تحية مهذبة في فترة النهار' },
        { greek: 'Ένα τραπέζι για δύο, παρακαλώ', phonetic: 'E-na tra-PE-zee ya THEE-o', translation: 'طاولة لشخصين، من فضلك', meaning: 'عند دخول الحانة أو المطعم' },
        { greek: 'Τι προτείνετε σήμερα;', phonetic: 'tee pro-TEE-ne-te SEE-me-ra', translation: 'بماذا تنصحون اليوم؟', meaning: 'للسؤال عن أطباق اليوم الطازجة' },
        { greek: 'Τον λογαριασμό, παρακαλώ', phonetic: 'ton lo-ga-ryaz-MO pa-ra-ka-LO', translation: 'الحساب، من فضلك', meaning: 'لطلب الفاتورة عند الانتهاء' },
      ],
    };
  }
  if (code === 'el') {
    return {
      cityLabelAr: cityLabel,
      summary: `Ζωντανός ταξιδιωτικός οδηγός για ${cityLabel}${atmosSuffix} (${dateStr}) — Οι πραγματικές τοποθεσίες ανακτήθηκαν απευθείας από επαληθευμένες γεωγραφικές και εγκυκλοπαιδικές πηγές λόγω αυξημένης ζήτησης AI, με έμφαση στο: ${foodLabel}.`,
      tavernaNote: `Αναγνωρισμένος χώρος εστίασης στην περιοχή ${cityLabel}${atmosSuffix} κατάλληλος για ${foodLabel}.`,
      hotelNote: `Γνωστό κατάλυμα και ξενοδοχείο στην περιοχή ${cityLabel}${atmosSuffix} κοντά στα κύρια αξιοθέατα.`,
      siteNote: `Επίσημο ιστορικό και αρχαιολογικό μνημείο στην περιοχή ${cityLabel}.`,
      gemNote: `Αυθεντικό σημείο ενδιαφέροντος και τοπική εμπειρία στην περιοχή ${cityLabel}${atmosSuffix}.`,
      checkSiteTip: `Επισκεφθείτε την επίσημη σελίδα ή τους Χάρτες Google για ζωντανές φωτογραφίες και ωράριο.`,
      morningLabel: 'Νωρίς το πρωί',
      eveningLabel: 'Απόγευμα και ηλιοβασίλεμα',
      eraLabel: 'Κλασική & Ιστορική Κληρονομιά',
      hotelCats: ['Μπουτίκ Παραδοσιακό', 'Κεντρικό Κατάλυμα'],
      amenities: ['Κεντρική Τοποθεσία', 'Πρωινό', 'Wi-Fi', 'Υποδοχή'],
      restaurantType: 'Ταβέρνα & Εστιατόριο',
      activeStatusLabel: 'Ανοιχτό & Ενεργό Σήμερα (2026)',
      diningHoursLabel: 'Καθημερινά 12:00 – 00:00',
      hotelHoursLabel: 'Υποδοχή 24 ώρες · Διαθέσιμο',
      siteHoursLabel: 'Ανοιχτό 08:00 – 20:00',
      verifiedYearLabel: 'Ενεργό · Ενημέρωση 2026',
      dayTitles: [
        `Ημέρα 1: Ιστορικό κέντρο της περιοχής ${cityLabel} & αυθεντική κουζίνα`,
        `Ημέρα 2: Αρχαιολογικοί θησαυροί & ${foodLabel}`,
        `Ημέρα 3: Κρυφές γωνιές και τοπική κουλτούρα στην περιοχή ${cityLabel}`,
      ],
      budgetSummary: `Εκτιμώμενος προϋπολογισμός 3 ημερών για ${cityLabel}: €390 – €720 ανά άτομο (διαμονή, γεύματα και αξιοθέατα).`,
      dishes: [
        {
          id: 'd-1',
          rank: 1,
          name: `Χωριάτικη Σαλάτα & ${foodLabel}`,
          englishName: 'Greek Village Salad',
          greekName: 'Χωριάτικη Σαλάτα',
          pronunciation: 'ho-ree-ah-tee-KEE',
          description: `Κλασικές ώριμες ντομάτες, αγγούρι, ελιές Καλαμάτας, έξτρα παρθένο ελαιόλαδο, ρίγανη και φέτα ΠΟΠ μαζί με ${foodLabel}.`,
          ingredients: ['Ντομάτες', 'Φέτα ΠΟΠ', 'Ελιές Καλαμάτας', 'Ελαιόλαδο', 'Ρίγανη'],
          dietary: ['Χορτοφαγικό', 'Χωρίς Γλουτένη'],
          regionOfOrigin: cityLabel,
          pairingDrink: 'Ασύρτικο ή ανθρακούχο νερό',
          imageUrl: '',
        },
        {
          id: 'd-2',
          rank: 2,
          name: 'Μουσακάς',
          englishName: 'Moussaka',
          greekName: 'Μουσακάς',
          pronunciation: 'moo-sah-KAHS',
          description: 'Στρώσεις μελιτζάνας, αρωματική σάλτσα με μπαχαρικά και βελούδινη κρέμα μπεσαμέλ.',
          ingredients: ['Μελιτζάνες', 'Πατάτες', 'Αρωματική σάλτσα', 'Μπεσαμέλ'],
          dietary: ['Παραδοσιακό'],
          regionOfOrigin: 'Αθήνα & Αιγαίο',
          pairingDrink: 'Ξινόμαυρο ή Ελληνικός Καφές',
          imageUrl: '',
        },
        {
          id: 'd-3',
          rank: 3,
          name: 'Τσιπούρα στα κάρβουνα',
          englishName: 'Grilled Sea Bream',
          greekName: 'Τσιπούρα στα κάρβουνα',
          pronunciation: 'tsee-POO-rah',
          description: 'Φρέσκια τσιπούρα Αιγαίου ψημένη στα κάρβουνα με λαδολέμονο και άγρια ρίγανη.',
          ingredients: ['Φρέσκο Ψάρι', 'Λεμόνι', 'Ελαιόλαδο', 'Ρίγανη'],
          dietary: ['Θαλασσινά', 'Χωρίς Γλουτένη'],
          regionOfOrigin: 'Ακτές & Νησιά Αιγαίου',
          pairingDrink: 'Ούζο ή δροσερό Ασύρτικο Σαντορίνης',
          imageUrl: '',
        },
      ],
      localPhrases: [
        { greek: 'Καλημέρα σας', phonetic: 'ka-lee-ME-ra sas', translation: 'Καλημέρα σας', meaning: 'Ευγενικός χαιρετισμός' },
        { greek: 'Ένα τραπέζι για δύο, παρακαλώ', phonetic: 'E-na tra-PE-zee ya THEE-o', translation: 'Ένα τραπέζι για δύο, παρακαλώ', meaning: 'Κατά την είσοδο στην ταβέρνα' },
        { greek: 'Τι προτείνετε σήμερα;', phonetic: 'tee pro-TEE-ne-te SEE-me-ra', translation: 'Τι προτείνετε σήμερα;', meaning: 'Ερώτηση για φρέσκα πιάτα ημέρας' },
        { greek: 'Τον λογαριασμό, παρακαλώ', phonetic: 'ton lo-ga-ryaz-MO pa-ra-ka-LO', translation: 'Τον λογαριασμό, παρακαλώ', meaning: 'Ζητώντας τον λογαριασμό' },
      ],
    };
  }
  return {
    cityLabelAr: cityLabel,
    summary: `Live reference guide for ${cityLabel}${atmosSuffix} (${dateStr}) — Compiled directly from verified geographic and encyclopedic directories while AI traffic peaks, tailored around ${foodLabel}.`,
    tavernaNote: `Established culinary venue & neighborhood dining spot in ${cityLabel}${atmosSuffix} suited for ${foodLabel}.`,
    hotelNote: `Notable accommodation and stay in ${cityLabel}${atmosSuffix} with convenient access to landmarks and dining.`,
    siteNote: `Verified archaeological & historical landmark in ${cityLabel}.`,
    gemNote: `Authentic cultural landmark and local viewpoint in ${cityLabel}${atmosSuffix}.`,
    checkSiteTip: `Open the verified listing or Google Maps for current opening hours, menus, and traveler photos in ${cityLabel}.`,
    morningLabel: 'Early morning',
    eveningLabel: 'Golden hour sunset',
    eraLabel: 'Classical & Historical Heritage',
    hotelCats: ['Boutique Heritage', 'City Center Stay'],
    amenities: ['Central Location', 'Breakfast', 'Wi-Fi', 'Concierge'],
    restaurantType: 'Taverna & Restaurant',
    activeStatusLabel: 'Open & Operating Now (2026)',
    diningHoursLabel: 'Daily 12:00 – 00:00',
    hotelHoursLabel: '24/7 Reception · Booking Open',
    siteHoursLabel: 'Daily 08:00 – 20:00',
    verifiedYearLabel: 'Verified Active · 2026',
    dayTitles: [
      `Day 1: Historic ${cityLabel} & Signature Flavors`,
      `Day 2: Ancient Heritage & ${foodLabel}`,
      `Day 3: Hidden Quarters & Local Markets of ${cityLabel}`,
    ],
    budgetSummary: `Estimated 3-day budget in ${cityLabel}: €390 – €720 per traveler including stay, dining, and archaeological entry.`,
    dishes: [
      {
        id: 'd-1',
        rank: 1,
        name: `Horiatiki & ${foodLabel}`,
        englishName: 'Greek Village Salad',
        greekName: 'Χωριάτικη Σαλάτα',
        pronunciation: 'ho-ree-ah-tee-KEE',
        description: `Classic ripe tomatoes, cucumber, Kalamata olives, extra virgin olive oil, oregano, and PDO Feta served alongside ${foodLabel}.`,
        ingredients: ['Tomatoes', 'Feta PDO', 'Kalamata Olives', 'Olive Oil', 'Oregano'],
        dietary: ['Vegetarian', 'Gluten-Free'],
        regionOfOrigin: cityLabel,
        pairingDrink: 'Assyrtiko White Wine or Sparkling Water',
        imageUrl: '',
      },
      {
        id: 'd-2',
        rank: 2,
        name: 'Moussaka',
        englishName: 'Moussaka',
        greekName: 'Μουσακάς',
        pronunciation: 'moo-sah-KAHS',
        description: 'Slow-baked layers of eggplant, aromatic spiced ragu, and silky béchamel cream crust.',
        ingredients: ['Eggplant', 'Potatoes', 'Cinnamon Spiced Sauce', 'Béchamel'],
        dietary: ['Traditional'],
        regionOfOrigin: 'Athens & Aegean Islands',
        pairingDrink: 'Xinomavro Red or Greek Coffee',
        imageUrl: '',
      },
      {
        id: 'd-3',
        rank: 3,
        name: 'Fresh Grilled Sea Bream (Tsipoura)',
        englishName: 'Grilled Sea Bream',
        greekName: 'Τσιπούρα στα κάρβουνα',
        pronunciation: 'tsee-POO-rah',
        description: 'Line-caught Aegean sea bream charcoal-grilled and finished with ladolemono (lemon & extra-virgin olive oil).',
        ingredients: ['Fresh Fish', 'Lemon', 'Olive Oil', 'Wild Oregano'],
        dietary: ['Seafood', 'Halal-Friendly', 'Gluten-Free'],
        regionOfOrigin: 'Aegean Coast & Islands',
        pairingDrink: 'Ouzo or Crisp Santorini Assyrtiko',
        imageUrl: '',
      },
    ],
    localPhrases: [
      { greek: 'Καλημέρα σας', phonetic: 'ka-lee-ME-ra sas', translation: 'Good morning', meaning: 'Polite daytime greeting' },
      { greek: 'Ένα τραπέζι για δύο, παρακαλώ', phonetic: 'E-na tra-PE-zee ya THEE-o', translation: 'A table for two, please', meaning: 'Entering a taverna' },
      { greek: 'Τι προτείνετε σήμερα;', phonetic: 'tee pro-TEE-ne-te SEE-me-ra', translation: 'What do you recommend today?', meaning: 'Asking for fresh specials' },
      { greek: 'Τον λογαριασμό, παρακαλώ', phonetic: 'ton lo-ga-ryaz-MO pa-ra-ka-LO', translation: 'The bill, please', meaning: 'Closing your meal' },
    ],
  };
}

const CITY_AR_LABELS: Record<string, string> = {
  Athens: 'أثينا وأتيكا',
  Thessaloniki: 'سالونيك ومقدونيا الوسطى',
  Chalkidiki: 'خالكيذيكي',
  Santorini: 'سانتوريني',
  Mykonos: 'ميكونوس',
  Naxos: 'ناكسوس',
  Paros: 'باروس',
  Milos: 'ميلوس',
  Syros: 'سيروس',
  Rhodes: 'رودس',
  Kos: 'كوس',
  'Chania, Crete': 'خانيا، كريت',
  'Heraklion, Crete': 'هيراكليون، كريت',
  'Rethymno, Crete': 'ريثيمنو، كريت',
  'Agios Nikolaos, Crete': 'أغيوس نيكولاوس، كريت',
  Corfu: 'كورفو',
  Zakynthos: 'زاكينثوس',
  Kefalonia: 'كيفالونيا',
  Lefkada: 'ليفكادا',
  Nafplio: 'نافبليو',
  'Kalamata & Mani': 'كالاماتا وماني',
  Monemvasia: 'مونيمفاسيا',
  'Olympia, Peloponnese': 'أولمبيا القديمة',
  Delphi: 'دلفي',
  'Evia & Chalkida': 'إيفيا وخالكيدا',
  Meteora: 'ميتيورا',
  'Volos & Pelion': 'فولوس وبيليون',
  'Skiathos & Sporades': 'سكياثوس وسبوراديس',
  'Ioannina & Zagori': 'يوانينا وزاغوري',
  'Parga & Syvota': 'بارغا وسيفوتا',
  'Patras & Achaea': 'باتراس',
  'Kavala & Thassos': 'كافالا وثاسوس',
  'Alexandroupoli & Thrace': 'ألكسندروبولي وتراقيا',
  'Lesvos, Chios & Samos': 'جزر شمال إيجة',
  'Kastoria & Prespes': 'كاستوريا',
  'All Greece': 'اليونان',
};

interface LiveOsmVenue {
  name: string;
  category: string;
  location: string;
  openingHours: string;
  website: string;
  osmUrl: string;
  lat?: number;
  lng?: number;
}

function isValidGreeceCoords(lat?: number, lng?: number): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= 34.5 &&
    lat <= 42.1 &&
    lng >= 19.0 &&
    lng <= 30.0
  );
}

async function resolvePlaceCoordinatesWithBudget(opts: {
  englishName?: string;
  name?: string;
  region?: string;
  cityCoord: { lat: number; lon: number; label: string };
  livePool: LiveOsmVenue[];
}): Promise<{ lat: number; lng: number } | undefined> {
  const candidates = [opts.englishName, opts.name]
    .map((s) => String(s || '').trim())
    .filter(Boolean);
  if (candidates.length === 0) return undefined;

  // 1. Check live OSM venue pool first (0ms)
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u0370-\u03ff\u0600-\u06ff]+/g, ' ').trim();
  for (const cand of candidates) {
    const nc = norm(cand);
    if (!nc || nc.length < 3) continue;
    const match = opts.livePool.find((v) => {
      if (!isValidGreeceCoords(v.lat, v.lng)) return false;
      const nv = norm(v.name);
      return nv === nc || nv.includes(nc) || nc.includes(nv);
    });
    if (match && isValidGreeceCoords(match.lat, match.lng)) {
      return { lat: Number(match.lat!.toFixed(5)), lng: Number(match.lng!.toFixed(5)) };
    }
  }

  // 2. Quick geocoding via Photon within Greece bounds (1.5s cap)
  try {
    const queryStr = `${candidates[0]} ${opts.region || opts.cityCoord.label} Greece`.trim();
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(queryStr)}&limit=3&lat=${opts.cityCoord.lat}&lon=${opts.cityCoord.lon}`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(1500),
      headers: { 'User-Agent': 'AEGEA-Travel-Guide/1.0' },
    });
    if (!res.ok) return undefined;
    const data: any = await res.json();
    const features: any[] = Array.isArray(data?.features) ? data.features : [];
    for (const f of features) {
      const cc = String(f?.properties?.countrycode || '').toUpperCase();
      if (cc && cc !== 'GR') continue;
      const coords = f?.geometry?.coordinates;
      const lng = Array.isArray(coords) ? Number(coords[0]) : NaN;
      const lat = Array.isArray(coords) ? Number(coords[1]) : NaN;
      if (isValidGreeceCoords(lat, lng)) {
        return { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) };
      }
    }
  } catch {
    // non-fatal
  }
  return undefined;
}

async function fetchPhotonLivePlaces(query: string, lat?: number, lon?: number, limit = 8): Promise<LiveOsmVenue[]> {
  try {
    const coordSuffix = typeof lat === 'number' && typeof lon === 'number' ? `&lat=${lat}&lon=${lon}` : '';
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=${limit}${coordSuffix}`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(2200),
      headers: { 'User-Agent': 'AEGEA-Travel-Guide/1.0' },
    });
    if (!res.ok) return [];
    const data: any = await res.json();
    const features: any[] = Array.isArray(data?.features) ? data.features : [];
    const out: LiveOsmVenue[] = [];
    for (const f of features) {
      const p = f?.properties || {};
      if (p.countrycode && String(p.countrycode).toUpperCase() !== 'GR') continue;
      const name = String(p.name || '').trim();
      if (!name) continue;
      const osmTypeMap: Record<string, string> = { N: 'node', W: 'way', R: 'relation' };
      const osmKind = osmTypeMap[String(p.osm_type || 'N').toUpperCase()] || 'node';
      const osmUrl = p.osm_id ? `https://www.openstreetmap.org/${osmKind}/${p.osm_id}` : '';
      const areaParts = [p.street, p.locality || p.district, p.city || p.county].filter(Boolean);
      const coords = Array.isArray(f?.geometry?.coordinates) ? f.geometry.coordinates : [];
      const pLng = typeof coords[0] === 'number' ? coords[0] : undefined;
      const pLat = typeof coords[1] === 'number' ? coords[1] : undefined;
      out.push({
        name,
        category: String(p.osm_value || p.osm_key || 'venue').replace(/_/g, ' '),
        location: areaParts.join(', ') || 'Greece',
        openingHours: '',
        website: '',
        osmUrl,
        lat: isValidGreeceCoords(pLat, pLng) ? pLat : undefined,
        lng: isValidGreeceCoords(pLat, pLng) ? pLng : undefined,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchNominatimLivePlaces(query: string, limit = 6): Promise<LiveOsmVenue[]> {
  try {
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
      query
    )}&countrycodes=gr&format=json&extratags=1&namedetails=1&limit=${limit}`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(2400),
      headers: { 'User-Agent': 'AEGEA-Travel-Guide/1.0' },
    });
    if (!res.ok) return [];
    const items: any[] = await res.json();
    if (!Array.isArray(items)) return [];
    return items
      .map((item) => {
        const extra = item?.extratags || {};
        const name = String(item?.namedetails?.name || item?.name || '').trim();
        if (!name) return null;
        const osmUrl = item?.osm_id && item?.osm_type ? `https://www.openstreetmap.org/${item.osm_type}/${item.osm_id}` : '';
        const pLat = parseFloat(item?.lat);
        const pLng = parseFloat(item?.lon);
        const validCoords = isValidGreeceCoords(pLat, pLng);
        return {
          name,
          category: String(item?.type || item?.class || 'place').replace(/_/g, ' '),
          location: String(item?.display_name || '').split(',').slice(0, 3).join(', ').trim(),
          openingHours: String(extra.opening_hours || '').trim(),
          website: sanitizeHttpUrl(extra.website || extra['contact:website'] || extra.url || ''),
          osmUrl,
          lat: validCoords ? pLat : undefined,
          lng: validCoords ? pLng : undefined,
        } as LiveOsmVenue;
      })
      .filter((x): x is LiveOsmVenue => Boolean(x));
  } catch {
    return [];
  }
}

function buildDynamicSearchKeywords(foodType: string, atmosphere: string, prompt: string): { foodKw: string; vibeKw: string } {
  const f = foodType.toLowerCase();
  const a = atmosphere.toLowerCase();
  const p = prompt.toLowerCase();
  let foodKw = 'taverna restaurant';
  if (/seafood|fish|octopus|بحري|سمك|θαλασσ/i.test(f + ' ' + p)) foodKw = 'seafood fish taverna';
  else if (/meat|grill|kleftiko|souvlaki|لحم|مشوي|κρεατ/i.test(f + ' ' + p)) foodKw = 'grill souvlaki taverna';
  else if (/vegan|vegetarian|plant|نبات|χορτοφαγ/i.test(f + ' ' + p)) foodKw = 'vegetarian mediterranean restaurant';
  else if (/street|bakery|pastry|sweet|مخبز|حلويات|γλυκ/i.test(f + ' ' + p)) foodKw = 'bakery pastry cafe';
  else if (/wine|cocktail|bar|meze|نبيذ|مشروب|بار|κρασ/i.test(f + ' ' + p)) foodKw = 'wine bar meze restaurant';

  let vibeKw = '';
  if (/sea|waterfront|harbor|port|بحر|ميناء|θάλασσ/i.test(a + ' ' + p)) vibeKw = 'waterfront sea';
  else if (/beach|coast|شاطئ|ساحل|παραλ/i.test(a + ' ' + p)) vibeKw = 'beach coast';
  else if (/quiet|peaceful|garden|هادئ|حديقة|ήσυχ/i.test(a + ' ' + p)) vibeKw = 'garden courtyard';
  else if (/nightlife|lively|music|صاخب|سهر|νυχτ/i.test(a + ' ' + p)) vibeKw = 'bar cocktail';
  else if (/romantic|sunset|rooftop|رومانسي|غروب|ρομαντ/i.test(a + ' ' + p)) vibeKw = 'rooftop view';
  else if (/village|mountain|قرية|جبل|χωρι/i.test(a + ' ' + p)) vibeKw = 'village traditional';
  return { foodKw, vibeKw };
}

async function gatherLiveWebGrounding(params: {
  city: string;
  foodType: string;
  atmosphere?: string;
  prompt?: string;
}) {
  const { city, foodType, atmosphere = '', prompt = '' } = params;
  const cityCoord = GREEK_CITY_COORDS[city] || GREEK_CITY_COORDS['Athens'];
  const searchCity = GREEK_CITY_COORDS[city] ? city : cityCoord.label;
  const { foodKw, vibeKw } = buildDynamicSearchKeywords(foodType, atmosphere, prompt);

  const [osmDining, nomDining, osmHotels, nomHotels, osmSites, wikivoyagePages] = await Promise.all([
    fetchPhotonLivePlaces(`${foodKw} ${vibeKw} ${searchCity} Greece`.trim(), cityCoord.lat, cityCoord.lon, 8),
    fetchNominatimLivePlaces(`${foodKw} ${searchCity} Greece`, 6),
    fetchPhotonLivePlaces(`hotel ${vibeKw} ${searchCity} Greece`.trim(), cityCoord.lat, cityCoord.lon, 7),
    fetchNominatimLivePlaces(`hotel ${searchCity} Greece`, 5),
    fetchPhotonLivePlaces(`archaeological museum temple castle ${searchCity} Greece`, cityCoord.lat, cityCoord.lon, 6),
    fetch(
      `https://en.wikivoyage.org/w/api.php?action=query&prop=extracts|info&titles=${encodeURIComponent(
        searchCity
      )}&exintro=1&explaintext=1&exsentences=3&inprop=url&format=json&origin=*`,
      { signal: AbortSignal.timeout(2200), headers: { 'User-Agent': 'AEGEA-Travel-Guide/1.0' } }
    )
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
  ]);

  const dedupeVenues = (list: LiveOsmVenue[]) => {
    const seen = new Set<string>();
    return list.filter((v) => {
      const k = v.name.toLowerCase();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };

  const liveDining = dedupeVenues([...nomDining, ...osmDining]).slice(0, 8);
  const liveHotels = dedupeVenues([...nomHotels, ...osmHotels]).slice(0, 7);
  const liveSites = dedupeVenues(osmSites).slice(0, 6);

  const wvPages: any[] = Object.values(wikivoyagePages?.query?.pages || {});
  const wvPage = wvPages.find((p) => p?.title && !p.missing);

  const liveSources: { title: string; uri: string }[] = [];
  const seenSrc = new Set<string>();
  const pushSource = (title: string, uri?: string) => {
    const clean = sanitizeHttpUrl(uri);
    if (clean && !seenSrc.has(clean)) {
      seenSrc.add(clean);
      liveSources.push({ title, uri: clean });
    }
  };

  if (wvPage?.fullurl) {
    pushSource(`${wvPage.title} Travel Guide — Wikivoyage`, wvPage.fullurl);
  }
  for (const v of [...liveDining, ...liveHotels, ...liveSites]) {
    if (v.website) pushSource(`${v.name} (Official Website)`, v.website);
    else if (v.osmUrl) pushSource(`${v.name} — OpenStreetMap Live Directory`, v.osmUrl);
  }

  const formatVenueLine = (v: LiveOsmVenue) =>
    `- ${v.name} (${v.category}, ${v.location}${v.openingHours ? `, hours: ${v.openingHours}` : ''}${
      v.website ? `, website: ${v.website}` : ''
    })`;

  const contextDigest = [
    wvPage?.extract ? `Destination overview (${wvPage.title}): ${String(wvPage.extract).slice(0, 350)}` : '',
    liveDining.length > 0 ? `Live dining & bars directory in ${searchCity}:\n${liveDining.map(formatVenueLine).join('\n')}` : '',
    liveHotels.length > 0 ? `Live hotels & stays directory in ${searchCity}:\n${liveHotels.map(formatVenueLine).join('\n')}` : '',
    liveSites.length > 0 ? `Live landmarks & historic sites in ${searchCity}:\n${liveSites.map(formatVenueLine).join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  return {
    liveDining,
    liveHotels,
    liveSites,
    liveSources: liveSources.slice(0, 10),
    contextDigest,
  };
}

async function buildLiveWikipediaGreeceFallback(params: {
  city: string;
  foodType: string;
  langCode: string;
  liveDateString: string;
  atmosphere?: string;
}) {
  const { city, foodType, langCode, liveDateString, atmosphere = '' } = params;
  const normCode = normalizeLanguageCode(langCode);
  const cityCoord = GREEK_CITY_COORDS[city] || GREEK_CITY_COORDS['Athens'];
  const cityLabel = normCode === 'ar' ? (CITY_AR_LABELS[city] || cityCoord.label) : cityCoord.label;
  const countryLabel = normCode === 'ar' ? 'اليونان' : normCode === 'el' ? 'Ελλάδα' : 'Greece';
  const txt = localizedFallbackStrings(normCode, cityLabel, foodType, liveDateString, atmosphere);

  const searchCityToken = GREEK_CITY_COORDS[city] ? city : cityCoord.label;
  const [webCtx, nativeSitePages, nativeGeoPages, sitePages, hotelPages, geoPages] = await Promise.all([
    gatherLiveWebGrounding({ city, foodType, atmosphere }),
    normCode !== 'en' ? fetchWikiSearchDetailed(`${cityLabel}`, 6, normCode) : Promise.resolve([]),
    normCode !== 'en' ? fetchWikiGeoSearchDetailed(cityCoord.lat, cityCoord.lon, 8, normCode) : Promise.resolve([]),
    fetchWikiSearchDetailed(`${searchCityToken} archaeological site ancient museum Greece`, 5, 'en'),
    fetchWikiSearchDetailed(`${searchCityToken} historic hotel palace resort Greece`, 5, 'en'),
    fetchWikiGeoSearchDetailed(cityCoord.lat, cityCoord.lon, 10, 'en'),
  ]);

  const usedFallbackPhotoKeys = new Set<string>();
  const pickPhoto = (page: any) => {
    const src = page?.thumbnail?.source || '';
    if (!isCleanPhotoUrl(src)) return '';
    const key = canonicalPhotoKey(src);
    if (!key || usedFallbackPhotoKeys.has(key)) return '';
    usedFallbackPhotoKeys.add(key);
    return src;
  };

  const dedupeByTitle = (arr: any[]) => {
    const seen = new Set<string>();
    return arr.filter((p) => {
      const k = String(p?.title || '').toLowerCase();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };

  const mergedNearby = [...nativeGeoPages, ...nativeSitePages, ...geoPages, ...sitePages];
  const uniqueSites = dedupeByTitle([...nativeSitePages, ...sitePages, ...mergedNearby]).slice(0, 3);
  const uniqueHotels = dedupeByTitle([...hotelPages, ...geoPages.filter((p) => !uniqueSites.includes(p))]).slice(0, 4);
  const uniqueGems = dedupeByTitle(
    [...nativeGeoPages, ...geoPages].filter((p) => !uniqueSites.includes(p) && !uniqueHotels.includes(p))
  ).slice(0, 2);

  // Never leak raw English Wikipedia prose into non-English search descriptions
  const cleanExtract = (p: any, localizedFallback: string) => {
    const ex = String(p?.extract || '').replace(/\s+/g, ' ').trim();
    if (normCode !== 'en' && p?.__wikiLang !== normCode) {
      return `${p?.title ? `${p.title} — ` : ''}${localizedFallback}`;
    }
    return ex.length > 35 ? ex : localizedFallback;
  };

  const extractWikiCoords = (p: any) => {
    const c = Array.isArray(p?.coordinates) ? p.coordinates[0] : null;
    return c && isValidGreeceCoords(c.lat, c.lon)
      ? { lat: Number(c.lat.toFixed(5)), lng: Number(c.lon.toFixed(5)) }
      : undefined;
  };

  const tavernas =
    webCtx.liveDining.length > 0
      ? webCtx.liveDining.slice(0, 4).map((v, idx) => ({
          id: `t-${idx + 1}`,
          rank: idx + 1,
          name: v.name,
          englishName: v.name,
          greekName: v.name,
          region: cityLabel,
          location: v.location || `${cityLabel}، ${countryLabel}`,
          description: `${v.name} — ${txt.tavernaNote}`,
          signatureDishes: [foodType, txt.dishes[1]?.name || 'Moussaka', txt.dishes[0]?.name || 'Horiatiki'],
          atmosphere: atmosphere && atmosphere !== 'any' ? atmosphere : cityLabel,
          priceLevel: idx === 0 ? '€€' : idx % 2 === 0 ? '€' : '€€€',
          insiderTip: txt.checkSiteTip,
          rating: Number((4.9 - idx * 0.1).toFixed(1)),
          operatingStatus: txt.activeStatusLabel,
          openingHours: v.openingHours || txt.diningHoursLabel,
          establishedYear: txt.verifiedYearLabel,
          officialWebsite: v.website || v.osmUrl,
          bookingUrl: '',
          imageUrl: '',
          coordinates: isValidGreeceCoords(v.lat, v.lng) ? { lat: v.lat!, lng: v.lng! } : undefined,
        }))
      : [];

  const hotels =
    webCtx.liveHotels.length > 0
      ? webCtx.liveHotels.slice(0, 4).map((v, idx) => ({
          id: `h-${idx + 1}`,
          rank: idx + 1,
          name: v.name,
          englishName: v.name,
          greekName: v.name,
          region: cityLabel,
          location: v.location || `${cityLabel}، ${countryLabel}`,
          category: idx === 0 ? txt.hotelCats[0] : txt.hotelCats[1],
          description: `${v.name} — ${txt.hotelNote}`,
          amenities: txt.amenities,
          priceLevel: idx === 0 ? '€€€' : '€€',
          insiderTip: txt.checkSiteTip,
          rating: Number((4.8 - idx * 0.1).toFixed(1)),
          operatingStatus: txt.activeStatusLabel,
          openingHours: v.openingHours || txt.hotelHoursLabel,
          establishedYear: txt.verifiedYearLabel,
          officialWebsite: v.website || v.osmUrl,
          bookingUrl: '',
          imageUrl: '',
          coordinates: isValidGreeceCoords(v.lat, v.lng) ? { lat: v.lat!, lng: v.lng! } : undefined,
        }))
      : uniqueHotels.slice(0, 4).map((p, idx) => ({
          id: `h-${idx + 1}`,
          rank: idx + 1,
          name: p.title,
          englishName: p.title,
          greekName: p.title,
          region: cityLabel,
          location: `${cityLabel}، ${countryLabel}`,
          category: idx === 0 ? txt.hotelCats[0] : txt.hotelCats[1],
          description: cleanExtract(p, txt.hotelNote),
          amenities: txt.amenities,
          priceLevel: idx === 0 ? '€€€' : '€€',
          insiderTip: txt.checkSiteTip,
          rating: Number((4.8 - idx * 0.1).toFixed(1)),
          operatingStatus: txt.activeStatusLabel,
          openingHours: txt.hotelHoursLabel,
          establishedYear: txt.verifiedYearLabel,
          officialWebsite: sanitizeHttpUrl(p.fullurl),
          bookingUrl: '',
          imageUrl: pickPhoto(p),
          coordinates: extractWikiCoords(p),
        }));

  const archaeologicalSites = uniqueSites.map((p, idx) => ({
    id: `a-${idx + 1}`,
    rank: idx + 1,
    name: p.title,
    englishName: p.title,
    greekName: p.title,
    region: cityLabel,
    location: `${cityLabel}، ${countryLabel}`,
    era: txt.eraLabel,
    description: cleanExtract(p, txt.siteNote),
    highlights: [p.title, cityLabel],
    bestTimeToVisit: txt.morningLabel,
    insiderTip: txt.checkSiteTip,
    nearbyTavernaSuggestion: tavernas[0]?.name || cityLabel,
    nearbyHotels: hotels.slice(0, 2).map((h) => ({
      name: h.name,
      distance: cityLabel,
      note: h.category,
    })),
    nearbyRestaurants: tavernas.slice(0, 2).map((t) => ({
      name: t.name,
      type: txt.restaurantType,
      distance: cityLabel,
      specialty: (t.signatureDishes || [])[0] || foodType,
    })),
    operatingStatus: txt.activeStatusLabel,
    openingHours: txt.siteHoursLabel,
    officialWebsite: sanitizeHttpUrl(p.fullurl),
    bookingUrl: '',
    imageUrl: pickPhoto(p),
    coordinates: extractWikiCoords(p),
  }));

  const dishes = txt.dishes;

  const hiddenGems = uniqueGems.map((p, idx) => ({
    id: `g-${idx + 1}`,
    rank: idx + 1,
    title: p.title,
    englishName: p.title,
    greekTitle: p.title,
    region: cityLabel,
    description: cleanExtract(p, txt.gemNote),
    whyVisit: txt.checkSiteTip,
    bestTimeToVisit: txt.eveningLabel,
    nearbyTavernaSuggestion: tavernas[0]?.name || cityLabel,
    operatingStatus: txt.activeStatusLabel,
    openingHours: txt.siteHoursLabel,
    officialWebsite: sanitizeHttpUrl(p.fullurl),
    bookingUrl: '',
    imageUrl: pickPhoto(p),
    coordinates: extractWikiCoords(p),
  }));

  const localPhrases = txt.localPhrases;

  const wikiSources = [...uniqueSites, ...uniqueHotels, ...uniqueGems]
    .filter((p) => sanitizeHttpUrl(p?.fullurl))
    .slice(0, 4)
    .map((p) => ({ title: `${p.title} — Wikipedia`, uri: p.fullurl }));

  const groundingSources = [...webCtx.liveSources.slice(0, 4), ...wikiSources].slice(0, 6);

  return {
    summary: txt.summary,
    tavernas,
    hotels,
    archaeologicalSites,
    dishes,
    hiddenGems,
    localPhrases,
    groundingSources,
    livePool: [...webCtx.liveDining, ...webCtx.liveHotels, ...webCtx.liveSites],
    quotaFallback: true,
  };
}

function buildDeterministicItinerary(params: {
  city: string;
  foodType: string;
  langCode: string;
  guideResult: any;
  durationDays?: number;
  liveDining?: LiveOsmVenue[];
}) {
  const { city, foodType, langCode, guideResult, durationDays = 3, liveDining = [] } = params;
  const safeDays = Math.max(1, Math.min(14, Math.round(Number(durationDays) || 3)));
  const isAr = String(langCode || '').toLowerCase().startsWith('ar') || String(langCode || '').toLowerCase() === 'arabic';
  const isEl = String(langCode || '').toLowerCase().startsWith('el') || String(langCode || '').toLowerCase() === 'greek';
  const txt = localizedFallbackStrings(langCode, city, foodType, new Date().toLocaleDateString('en-US'));
  const t = Array.isArray(guideResult?.tavernas) ? guideResult.tavernas : [];
  const h = Array.isArray(guideResult?.hotels) ? guideResult.hotels : [];
  const s = Array.isArray(guideResult?.archaeologicalSites) ? guideResult.archaeologicalSites : [];
  const g = Array.isArray(guideResult?.hiddenGems) ? guideResult.hiddenGems : [];
  const d = Array.isArray(guideResult?.dishes) ? guideResult.dishes : [];

  // Pool real named dining venues specifically in the selected Greek region
  const diningPool: string[] = [
    ...t.map((x: any) => (x?.name ? `${x.name}${x.location ? ` (${x.location})` : ''}` : '')),
    ...liveDining.map((v) => `${v.name}${v.location ? ` (${v.location})` : ''}`),
  ].filter(Boolean);
  const pickDining = (index: number, fallbackLabel: string) =>
    diningPool.length > 0 ? diningPool[index % diningPool.length] : fallbackLabel;

  const days = Array.from({ length: safeDays }, (_, idx) => {
    const breakfastVenue = pickDining(
      idx * 3,
      isAr ? `مخبز ومقهى محلي في ${city}` : isEl ? `Τοπικός φούρνος & καφέ (${city})` : `Local Artisan Bakery & Café in ${city}`
    );
    const lunchVenue = pickDining(
      idx * 3 + 1,
      isAr ? `تافيرنا تقليدية في ${city}` : isEl ? `Παραδοσιακή ταβέρνα (${city})` : `Authentic Taverna in ${city}`
    );
    const dinnerVenue = pickDining(
      idx * 3 + 2,
      isAr ? `مطعم عائلي في ${city}` : isEl ? `Οικογενειακή ταβέρνα (${city})` : `Traditional Dinner Taverna in ${city}`
    );
    const dishHint = d[idx % Math.max(d.length, 1)]?.name || foodType;
    const hotelName = h[idx % Math.max(h.length, 1)]?.name || (isAr ? `فندق مركزي في ${city}` : `${city} Central Boutique Stay`);
    const siteItem = s[idx % Math.max(s.length, 1)];
    const gemItem = g[idx % Math.max(g.length, 1)];

    return {
      dayNumber: idx + 1,
      title:
        txt.dayTitles[idx] ||
        (isAr
          ? `اليوم ${idx + 1} — استكشاف ${city}`
          : isEl
          ? `Ημέρα ${idx + 1} — ${city}`
          : `${city} — Day ${idx + 1}`),
      breakfastSpot: breakfastVenue,
      morning: siteItem?.name
        ? `${siteItem.name} (${siteItem.bestTimeToVisit || txt.morningLabel}) — ${siteItem.description}`
        : isAr
        ? `جولة صباحية سيراً على الأقدام في أحياء ${city} التاريخية`
        : `Morning walk through historic ${city}`,
      lunchTaverna: `${lunchVenue} — ${dishHint}`,
      afternoon: isAr
        ? `التجول في الأسواق المحلية والمناطق الساحلية في ${city} مع استراحة قهوة يونانية`
        : `${city} historic bazaar, coastal walk & Greek coffee break`,
      sunsetGem: gemItem?.title || (isAr ? `إطلالة الغروب الساحرة في ${city}` : `${city} Coastal & Historic Overlook`),
      dinnerAndStay: `${dinnerVenue} · ${hotelName}`,
      estimatedDailyCost: idx % 3 === 0 ? '€140 – €220' : idx % 3 === 1 ? '€130 – €210' : '€120 – €190',
    };
  });

  const planScopeLabel =
    safeDays === 1
      ? isAr
        ? 'خطة اليوم فقط'
        : isEl
        ? 'Πρόγραμμα 1 Ημέρας'
        : 'Today-Only Plan'
      : safeDays === 7
      ? isAr
        ? 'خطة أسبوع كامل (7 أيام)'
        : isEl
        ? 'Εβδομαδιαίο Πρόγραμμα (7 Ημέρες)'
        : '7-Day Weekly Plan'
      : `${safeDays} ${isAr ? 'أيام' : 'Days'}`;

  return {
    city,
    headline: `${city} · ${planScopeLabel} · ${foodType}`,
    days,
    budgetSummary: txt.budgetSummary,
  };
}

const MATCHMAKER_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    summary: { type: Type.STRING },
    tavernas: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          rank: { type: Type.INTEGER },
          name: { type: Type.STRING },
          englishName: { type: Type.STRING },
          greekName: { type: Type.STRING },
          region: { type: Type.STRING },
          location: { type: Type.STRING },
          description: { type: Type.STRING },
          signatureDishes: { type: Type.ARRAY, items: { type: Type.STRING } },
          atmosphere: { type: Type.STRING },
          priceLevel: { type: Type.STRING },
          insiderTip: { type: Type.STRING },
          rating: { type: Type.NUMBER },
          operatingStatus: { type: Type.STRING },
          openingHours: { type: Type.STRING },
          establishedYear: { type: Type.STRING },
          officialWebsite: { type: Type.STRING },
          bookingUrl: { type: Type.STRING },
        },
        required: ['id', 'rank', 'name', 'englishName', 'greekName', 'region', 'location', 'description', 'signatureDishes', 'atmosphere', 'priceLevel', 'insiderTip', 'rating', 'operatingStatus', 'openingHours', 'establishedYear', 'officialWebsite'],
      },
    },
    hotels: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          rank: { type: Type.INTEGER },
          name: { type: Type.STRING },
          englishName: { type: Type.STRING },
          greekName: { type: Type.STRING },
          region: { type: Type.STRING },
          location: { type: Type.STRING },
          category: { type: Type.STRING },
          description: { type: Type.STRING },
          amenities: { type: Type.ARRAY, items: { type: Type.STRING } },
          priceLevel: { type: Type.STRING },
          insiderTip: { type: Type.STRING },
          rating: { type: Type.NUMBER },
          operatingStatus: { type: Type.STRING },
          openingHours: { type: Type.STRING },
          establishedYear: { type: Type.STRING },
          officialWebsite: { type: Type.STRING },
          bookingUrl: { type: Type.STRING },
        },
        required: ['id', 'rank', 'name', 'englishName', 'greekName', 'region', 'location', 'category', 'description', 'amenities', 'priceLevel', 'insiderTip', 'rating', 'operatingStatus', 'openingHours', 'establishedYear', 'officialWebsite'],
      },
    },
    archaeologicalSites: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          rank: { type: Type.INTEGER },
          name: { type: Type.STRING },
          englishName: { type: Type.STRING },
          greekName: { type: Type.STRING },
          region: { type: Type.STRING },
          location: { type: Type.STRING },
          era: { type: Type.STRING },
          description: { type: Type.STRING },
          highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
          bestTimeToVisit: { type: Type.STRING },
          insiderTip: { type: Type.STRING },
          nearbyTavernaSuggestion: { type: Type.STRING },
          nearbyHotels: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                distance: { type: Type.STRING },
                note: { type: Type.STRING },
              },
              required: ['name', 'distance', 'note'],
            },
          },
          nearbyRestaurants: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                type: { type: Type.STRING },
                distance: { type: Type.STRING },
                specialty: { type: Type.STRING },
              },
              required: ['name', 'type', 'distance', 'specialty'],
            },
          },
          operatingStatus: { type: Type.STRING },
          openingHours: { type: Type.STRING },
          officialWebsite: { type: Type.STRING },
          bookingUrl: { type: Type.STRING },
        },
        required: [
          'id',
          'rank',
          'name',
          'englishName',
          'greekName',
          'region',
          'location',
          'era',
          'description',
          'highlights',
          'bestTimeToVisit',
          'insiderTip',
          'nearbyTavernaSuggestion',
          'nearbyHotels',
          'nearbyRestaurants',
          'operatingStatus',
          'openingHours',
          'officialWebsite',
        ],
      },
    },
    dishes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          rank: { type: Type.INTEGER },
          name: { type: Type.STRING },
          englishName: { type: Type.STRING },
          greekName: { type: Type.STRING },
          pronunciation: { type: Type.STRING },
          description: { type: Type.STRING },
          ingredients: { type: Type.ARRAY, items: { type: Type.STRING } },
          dietary: { type: Type.ARRAY, items: { type: Type.STRING } },
          regionOfOrigin: { type: Type.STRING },
          pairingDrink: { type: Type.STRING },
        },
        required: ['id', 'rank', 'name', 'englishName', 'greekName', 'pronunciation', 'description', 'ingredients', 'dietary', 'regionOfOrigin', 'pairingDrink'],
      },
    },
    hiddenGems: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          rank: { type: Type.INTEGER },
          title: { type: Type.STRING },
          englishName: { type: Type.STRING },
          greekTitle: { type: Type.STRING },
          region: { type: Type.STRING },
          description: { type: Type.STRING },
          whyVisit: { type: Type.STRING },
          bestTimeToVisit: { type: Type.STRING },
          nearbyTavernaSuggestion: { type: Type.STRING },
          operatingStatus: { type: Type.STRING },
          openingHours: { type: Type.STRING },
          officialWebsite: { type: Type.STRING },
          bookingUrl: { type: Type.STRING },
        },
        required: ['id', 'rank', 'title', 'englishName', 'greekTitle', 'region', 'description', 'whyVisit', 'bestTimeToVisit', 'nearbyTavernaSuggestion', 'operatingStatus', 'openingHours'],
      },
    },
    localPhrases: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          greek: { type: Type.STRING },
          phonetic: { type: Type.STRING },
          translation: { type: Type.STRING },
          meaning: { type: Type.STRING },
        },
        required: ['greek', 'phonetic', 'translation', 'meaning'],
      },
    },
  },
  required: ['summary', 'tavernas', 'hotels', 'archaeologicalSites', 'dishes', 'hiddenGems', 'localPhrases'],
};

const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  ar: 'Arabic',
  el: 'Greek',
  fr: 'French',
  de: 'German',
  es: 'Spanish',
  it: 'Italian',
  tr: 'Turkish',
  ru: 'Russian',
  zh: 'Chinese (Simplified)',
};

function resolveLanguageName(rawLang?: string): string {
  const clean = String(rawLang || 'en').trim();
  const key = clean.toLowerCase();
  return LANGUAGE_NAMES[key] || clean || 'English';
}

const ITINERARY_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    city: { type: Type.STRING },
    headline: { type: Type.STRING },
    days: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          dayNumber: { type: Type.INTEGER },
          title: { type: Type.STRING },
          breakfastSpot: { type: Type.STRING },
          morning: { type: Type.STRING },
          lunchTaverna: { type: Type.STRING },
          afternoon: { type: Type.STRING },
          sunsetGem: { type: Type.STRING },
          dinnerAndStay: { type: Type.STRING },
          estimatedDailyCost: { type: Type.STRING },
        },
        required: [
          'dayNumber',
          'title',
          'breakfastSpot',
          'morning',
          'lunchTaverna',
          'afternoon',
          'sunsetGem',
          'dinnerAndStay',
          'estimatedDailyCost',
        ],
      },
    },
    budgetSummary: { type: Type.STRING },
  },
  required: ['city', 'headline', 'days', 'budgetSummary'],
};

const WELLNESS_PLAN_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    headline: { type: Type.STRING },
    destination: { type: Type.STRING },
    goalType: { type: Type.STRING },
    durationDays: { type: Type.INTEGER },
    summary: { type: Type.STRING },
    recommendedDailyCalories: { type: Type.INTEGER },
    estimatedDailyBurnCalories: { type: Type.INTEGER },
    dailyNetCalorieDelta: { type: Type.INTEGER },
    expectedTripWeightChangeKg: { type: Type.NUMBER },
    expectedTripWeightChangePercent: { type: Type.NUMBER },
    projectedMonthlyChangeKg: { type: Type.NUMBER },
    projectedMonthlyChangePercent: { type: Type.NUMBER },
    weightProjectionLabel: { type: Type.STRING },
    macroSplitSummary: { type: Type.STRING },
    healthAdaptationSummary: { type: Type.STRING },
    medicalSafetyNote: { type: Type.STRING },
    days: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          dayNumber: { type: Type.INTEGER },
          dayTitle: { type: Type.STRING },
          morningPlaceAndActivity: { type: Type.STRING },
          afternoonPlaceAndActivity: { type: Type.STRING },
          eveningPlaceAndActivity: { type: Type.STRING },
          estimatedActiveBurnKcal: { type: Type.INTEGER },
          totalDailyCalories: { type: Type.INTEGER },
          hydrationLiters: { type: Type.NUMBER },
          dailyStepGoal: { type: Type.INTEGER },
          dailyWeightTrendNote: { type: Type.STRING },
          meals: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                mealType: { type: Type.STRING },
                venueOrSetting: { type: Type.STRING },
                dishName: { type: Type.STRING },
                greekDishName: { type: Type.STRING },
                foodCategory: { type: Type.STRING },
                portionGuide: { type: Type.STRING },
                calories: { type: Type.INTEGER },
                proteinGrams: { type: Type.INTEGER },
                carbsGrams: { type: Type.INTEGER },
                fatGrams: { type: Type.INTEGER },
                healthBenefitNote: { type: Type.STRING },
              },
              required: [
                'mealType',
                'venueOrSetting',
                'dishName',
                'greekDishName',
                'foodCategory',
                'portionGuide',
                'calories',
                'proteinGrams',
                'carbsGrams',
                'fatGrams',
                'healthBenefitNote',
              ],
            },
          },
        },
        required: [
          'dayNumber',
          'dayTitle',
          'morningPlaceAndActivity',
          'afternoonPlaceAndActivity',
          'eveningPlaceAndActivity',
          'estimatedActiveBurnKcal',
          'totalDailyCalories',
          'hydrationLiters',
          'dailyStepGoal',
          'dailyWeightTrendNote',
          'meals',
        ],
      },
    },
  },
  required: [
    'headline',
    'destination',
    'goalType',
    'durationDays',
    'summary',
    'recommendedDailyCalories',
    'estimatedDailyBurnCalories',
    'dailyNetCalorieDelta',
    'expectedTripWeightChangeKg',
    'expectedTripWeightChangePercent',
    'projectedMonthlyChangeKg',
    'projectedMonthlyChangePercent',
    'weightProjectionLabel',
    'macroSplitSummary',
    'healthAdaptationSummary',
    'medicalSafetyNote',
    'days',
  ],
};

function computeWellnessBaselines(params: {
  goalType: 'weight_loss' | 'weight_gain' | 'health_maintenance';
  durationDays: number;
  currentWeightKg: number;
  dailyCalorieTarget?: number;
  activityLevel: 'light' | 'moderate' | 'active';
}) {
  const safeWeight = Math.max(35, Math.min(240, Number(params.currentWeightKg) || 75));
  const safeDays = Math.max(1, Math.min(14, Math.round(Number(params.durationDays) || 5)));
  const activityMult =
    params.activityLevel === 'active' ? 1.65 : params.activityLevel === 'moderate' ? 1.48 : 1.32;
  const activeBurn =
    params.activityLevel === 'active' ? 520 : params.activityLevel === 'moderate' ? 380 : 240;
  const maintenanceTdee = Math.round(safeWeight * 22 * activityMult);

  let defaultIntake = maintenanceTdee;
  if (params.goalType === 'weight_loss') {
    defaultIntake = Math.max(1350, maintenanceTdee - 550);
  } else if (params.goalType === 'weight_gain') {
    defaultIntake = maintenanceTdee + 480;
  }

  const intake =
    params.dailyCalorieTarget && Number.isFinite(params.dailyCalorieTarget) && params.dailyCalorieTarget >= 1100
      ? Math.min(4500, Math.round(params.dailyCalorieTarget))
      : defaultIntake;

  const netDelta = intake - maintenanceTdee;
  const tripKg = Number(((netDelta * safeDays) / 7700).toFixed(2));
  const tripPct = Number(((tripKg / safeWeight) * 100).toFixed(2));
  const monthKg = Number(((netDelta * 30) / 7700).toFixed(2));
  const monthPct = Number(((monthKg / safeWeight) * 100).toFixed(2));

  return {
    safeWeight,
    safeDays,
    maintenanceTdee,
    intake,
    activeBurn,
    netDelta,
    tripKg,
    tripPct,
    monthKg,
    monthPct,
  };
}

function buildDeterministicWellnessPlan(params: {
  destination: string;
  goalType: 'weight_loss' | 'weight_gain' | 'health_maintenance';
  durationDays: number;
  currentWeightKg: number;
  dailyCalorieTarget?: number;
  activityLevel: 'light' | 'moderate' | 'active';
  langCode: string;
  conditions: string[];
  liveDining?: LiveOsmVenue[];
  liveSites?: LiveOsmVenue[];
}) {
  const isAr = params.langCode.toLowerCase().startsWith('ar');
  const isEl = params.langCode.toLowerCase().startsWith('el');
  const calc = computeWellnessBaselines(params);
  const diningVenues = Array.isArray(params.liveDining) ? params.liveDining : [];
  const siteVenues = Array.isArray(params.liveSites) ? params.liveSites : [];

  const pickDiningPlace = (idx: number, defaultStr: string) => {
    if (diningVenues.length === 0) return defaultStr;
    const v = diningVenues[idx % diningVenues.length];
    return v.location ? `${v.name} — ${v.location}` : `${v.name} (${params.destination})`;
  };
  const pickSiteName = (idx: number, defaultStr: string) => {
    if (siteVenues.length === 0) return defaultStr;
    const v = siteVenues[idx % siteVenues.length];
    return v.location ? `${v.name} (${v.location})` : v.name;
  };

  const bKcal = Math.round(calc.intake * 0.25);
  const lKcal = Math.round(calc.intake * 0.35);
  const sKcal = Math.round(calc.intake * 0.13);
  const dKcal = calc.intake - bKcal - lKcal - sKcal;

  const days = Array.from({ length: calc.safeDays }, (_, idx) => {
    const dayNum = idx + 1;
    const morningSpot = pickSiteName(
      idx,
      isAr ? `الأحياء التاريخية والواجهة البحرية في ${params.destination}` : `${params.destination} Historic Center & Promenade`
    );
    const afternoonSpot = pickSiteName(
      idx + 1,
      isAr ? `المعالم التراثية والأسواق المحلية في ${params.destination}` : `${params.destination} Landmarks & Local Agora`
    );

    return {
      dayNumber: dayNum,
      dayTitle: isAr
        ? `اليوم ${dayNum} · برنامج ${params.destination} الصحي`
        : isEl
        ? `Ημέρα ${dayNum} · Πρόγραμμα ${params.destination}`
        : `Day ${dayNum} · ${params.destination} Wellness Route`,
      morningPlaceAndActivity: isAr
        ? `جولة مشي صباحية حول ${morningSpot} (45 دقيقة)`
        : isEl
        ? `Πρωινός περίπατος: ${morningSpot} (45 λεπτά)`
        : `Morning brisk walk at ${morningSpot} (45 min)`,
      afternoonPlaceAndActivity: isAr
        ? `استكشاف ${afternoonSpot} مع فترات راحة وترطيب منتظمة`
        : isEl
        ? `Επίσκεψη σε ${afternoonSpot}`
        : `Cultural landmark route around ${afternoonSpot} with hydration breaks`,
      eveningPlaceAndActivity: isAr
        ? `نزهة مسائية هادئة عند الغروب في ${params.destination} لتعزيز الهضم وجودة النوم`
        : isEl
        ? `Χαλαρός απογευματινός περίπατος ηλιοβασιλέματος (${params.destination})`
        : `Relaxed sunset stroll along ${params.destination} waterfront for recovery`,
      estimatedActiveBurnKcal: calc.activeBurn,
      totalDailyCalories: calc.intake,
      hydrationLiters: params.activityLevel === 'active' ? 2.8 : 2.3,
      dailyStepGoal: params.activityLevel === 'active' ? 11000 : params.activityLevel === 'moderate' ? 8500 : 6000,
      dailyWeightTrendNote: isAr
        ? calc.netDelta < 0
          ? `عجز يومي ~${Math.abs(calc.netDelta)} سعرة لدعم حرق الدهون`
          : calc.netDelta > 0
          ? `فائض يومي ~+${calc.netDelta} سعرة لدعم البناء العضلي`
          : `توازن سعرات مستقر للحفاظ على النشاط والصحة`
        : `${calc.netDelta >= 0 ? '+' : ''}${calc.netDelta} kcal/day net balance`,
      meals: [
        {
          mealType: isAr ? 'الإفطار' : isEl ? 'Πρωινό' : 'Breakfast',
          venueOrSetting: pickDiningPlace(
            idx * 4,
            isAr ? `مقهى ومخبز صحي في ${params.destination}` : `Artisan Bakery & Café in ${params.destination}`
          ),
          dishName: isAr ? 'زبادي يوناني 2% مع شوفان وعسل وجوز' : 'Strained Greek Yogurt with Oats, Honey & Walnuts',
          greekDishName: 'Γιαούρτι στραγγιστό με καρύδια',
          foodCategory: isAr ? 'بروتين وألياف صباحية' : 'High-Protein Mediterranean',
          portionGuide: params.goalType === 'weight_gain' ? '320g + 2 tbsp nuts' : '200g + 1 tsp honey',
          calories: bKcal,
          proteinGrams: Math.round((bKcal * 0.25) / 4),
          carbsGrams: Math.round((bKcal * 0.45) / 4),
          fatGrams: Math.round((bKcal * 0.3) / 9),
          healthBenefitNote: isAr ? 'شبع طويل وطاقة متوازنة' : 'Sustained satiety & probiotics',
        },
        {
          mealType: isAr ? 'الغداء' : isEl ? 'Μεσημεριανό' : 'Lunch',
          venueOrSetting: pickDiningPlace(
            idx * 4 + 1,
            isAr ? `تافيرنا مأكولات بحرية في ${params.destination}` : `Seaside Seafood Taverna in ${params.destination}`
          ),
          dishName: isAr ? 'سمك دوراد مشوي مع سلطة خضار وزيت زيتون بكر' : 'Grilled Sea Bream with Horta Greens & Lemon Olive Oil',
          greekDishName: 'Τσιπούρα ψητή με χόρτα',
          foodCategory: isAr ? 'مأكولات بحرية مشوية' : 'Grilled Seafood & Greens',
          portionGuide: params.goalType === 'weight_gain' ? '260g fish + whole-grain bread' : '180g fish + greens',
          calories: lKcal,
          proteinGrams: Math.round((lKcal * 0.35) / 4),
          carbsGrams: Math.round((lKcal * 0.3) / 4),
          fatGrams: Math.round((lKcal * 0.35) / 9),
          healthBenefitNote: isAr ? 'غني بأوميغا-3 وبروتين صافي' : 'Omega-3 & lean protein',
        },
        {
          mealType: isAr ? 'وجبة خفيفة' : isEl ? 'Σνακ' : 'Snack',
          venueOrSetting: pickDiningPlace(
            idx * 4 + 2,
            isAr ? `مقهى تقليدي أو سوق ${params.destination}` : `Local Café / Agora Market in ${params.destination}`
          ),
          dishName: isAr ? 'تين طازج ولوز نيء غير مملح مع شاي أعشاب جبلية' : 'Fresh Seasonal Fruit & Raw Almonds with Mountain Tea',
          greekDishName: 'Τσάι του βουνού με αμύγδαλα',
          foodCategory: isAr ? 'مضادات أكسدة' : 'Antioxidants & Nuts',
          portionGuide: params.goalType === 'weight_gain' ? '45g almonds + fruit' : '20g almonds + herbal tea',
          calories: sKcal,
          proteinGrams: Math.round((sKcal * 0.16) / 4),
          carbsGrams: Math.round((sKcal * 0.44) / 4),
          fatGrams: Math.round((sKcal * 0.4) / 9),
          healthBenefitNote: isAr ? 'يدعم استقرار سكر الدم' : 'Blood-sugar friendly energy',
        },
        {
          mealType: isAr ? 'العشاء' : isEl ? 'Δείπνο' : 'Dinner',
          venueOrSetting: pickDiningPlace(
            idx * 4 + 3,
            isAr ? `مطعم مشويات عائلي في ${params.destination}` : `Traditional Grill Taverna in ${params.destination}`
          ),
          dishName: isAr ? 'دجاج سوفلاكي مشوي مع تزاتزيكي وسلطة داكوس' : 'Grilled Chicken Souvlaki Skewers with Tzatziki & Salad',
          greekDishName: 'Σουβλάκι κοτόπουλο με τζατζίκι',
          foodCategory: isAr ? 'مشويات خفيفة' : 'Lean Mediterranean Grill',
          portionGuide: params.goalType === 'weight_gain' ? '240g chicken + pita' : '150g chicken + salad',
          calories: dKcal,
          proteinGrams: Math.round((dKcal * 0.36) / 4),
          carbsGrams: Math.round((dKcal * 0.34) / 4),
          fatGrams: Math.round((dKcal * 0.3) / 9),
          healthBenefitNote: isAr ? 'خفيف للهضم المسائي وبناء العضلات' : 'Light evening protein recovery',
        },
      ],
    };
  });

  const sign = calc.tripKg > 0 ? '+' : '';
  return {
    headline: isAr
      ? `خطة ${params.destination} الغذائية والسياحية (${calc.safeDays} أيام)`
      : isEl
      ? `Πρόγραμμα Ευεξίας & Ταξιδιού ${params.destination} (${calc.safeDays} ημέρες)`
      : `${params.destination} ${calc.safeDays}-Day Wellness & Nutrition Trip Schedule`,
    destination: params.destination,
    goalType: params.goalType,
    durationDays: calc.safeDays,
    summary: isAr
      ? `جدول متكامل يجمع بين أفضل الأماكن السياحية والنشاط اليومي والوجبات اليونانية المحسوبة السعرات (${calc.intake} سعرة/يوم) لتحقيق هدفك بأمان.`
      : `Balanced ${calc.safeDays}-day Greece itinerary pairing real cultural routes with portioned Mediterranean meals (${calc.intake} kcal/day).`,
    recommendedDailyCalories: calc.intake,
    estimatedDailyBurnCalories: calc.activeBurn,
    dailyNetCalorieDelta: calc.netDelta,
    expectedTripWeightChangeKg: calc.tripKg,
    expectedTripWeightChangePercent: calc.tripPct,
    projectedMonthlyChangeKg: calc.monthKg,
    projectedMonthlyChangePercent: calc.monthPct,
    weightProjectionLabel: isAr
      ? `${sign}${calc.tripKg} كجم (${sign}${calc.tripPct}%) خلال ${calc.safeDays} أيام · ~${sign}${calc.monthPct}% شهرياً`
      : `${sign}${calc.tripKg} kg (${sign}${calc.tripPct}%) over ${calc.safeDays} days · ~${sign}${calc.monthPct}% monthly pace`,
    macroSplitSummary: isAr
      ? '30% بروتين صافي · 40% كربوهيدرات معقدة · 30% دهون زيت زيتون صحية'
      : '30% Lean Protein · 40% Complex Carbs · 30% Healthy Olive Oil Fats',
    healthAdaptationSummary:
      params.conditions.length > 0
        ? (isAr ? `مُكيّف حسب حالتك الصحية: ${params.conditions.join('، ')}` : `Tailored for: ${params.conditions.join(', ')}`)
        : isAr
        ? 'نظام غذائي متوسطي متوازن ومضاد للالتهابات'
        : 'Balanced anti-inflammatory Mediterranean profile',
    medicalSafetyNote: isAr
      ? 'تنبيه طبي: التقديرات استرشادية وتعتمد على الالتزام بالوجبات والحركة اليومية. يُنصح باستشارة طبيبك للحالات المزمنة.'
      : 'Wellness notice: Calorie and weight projections are estimates; consult a healthcare professional for medical conditions.',
    days,
  };
}

// Cooldown timestamp when Google Search grounding hits a free-tier quota limit
let searchGroundingCooldownUntil = 0;

const DAILY_GREEK_DESTINATIONS = [
  'Naxos & Cyclades',
  'Nafplio & Peloponnese',
  'Chania, Crete',
  'Syros, Cyclades',
  'Thessaloniki',
  'Volos & Pelion',
  'Rhodes Old Town',
  'Corfu',
  'Milos',
  'Monemvasia',
  'Athens & Riviera',
  'Kefalonia',
  'Delphi & Arachova',
  'Paros',
  'Heraklion, Crete',
  'Ioannina & Zagori',
  'Santorini',
  'Kalamata & Mani',
  'Meteora & Kalambaka',
  'Rethymno, Crete',
  'Hydra & Saronic Islands',
  'Kavala & Thassos',
  'Lefkada',
  'Kos',
  'Skiathos & Sporades',
  'Patras & Achaea',
  'Lesvos & Samos',
  'Zakynthos',
  'Agios Nikolaos, Crete',
  'Parga & Epirus',
];

function resolveValidDateKey(rawDateKey?: string): string {
  const now = new Date();
  const utcToday = now.toISOString().slice(0, 10);
  const candidate = String(rawDateKey || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate)) return utcToday;
  const parsed = Date.parse(`${candidate}T12:00:00Z`);
  if (Number.isNaN(parsed)) return utcToday;
  const diffDays = Math.abs(parsed - now.getTime()) / (24 * 60 * 60 * 1000);
  return diffDays <= 1.5 ? candidate : utcToday;
}

function getDailySeedDestination(dateKey: string): string {
  let hash = 0;
  for (let i = 0; i < dateKey.length; i++) {
    hash = (hash * 31 + dateKey.charCodeAt(i)) >>> 0;
  }
  return DAILY_GREEK_DESTINATIONS[hash % DAILY_GREEK_DESTINATIONS.length] || 'Naxos & Cyclades';
}

const DAILY_PICKS_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    focusCity: { type: Type.STRING },
    themeHeadline: { type: Type.STRING },
    healthAdaptationSummary: { type: Type.STRING },
    culinaryPick: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING },
        name: { type: Type.STRING },
        englishName: { type: Type.STRING },
        greekName: { type: Type.STRING },
        region: { type: Type.STRING },
        location: { type: Type.STRING },
        description: { type: Type.STRING },
        signatureDishes: { type: Type.ARRAY, items: { type: Type.STRING } },
        featuredDishName: { type: Type.STRING },
        featuredDishGreek: { type: Type.STRING },
        atmosphere: { type: Type.STRING },
        priceLevel: { type: Type.STRING },
        insiderTip: { type: Type.STRING },
        rating: { type: Type.NUMBER },
        operatingStatus: { type: Type.STRING },
        openingHours: { type: Type.STRING },
        officialWebsite: { type: Type.STRING },
        bookingUrl: { type: Type.STRING },
        healthFitReason: { type: Type.STRING },
      },
      required: [
        'id',
        'name',
        'englishName',
        'greekName',
        'region',
        'location',
        'description',
        'signatureDishes',
        'featuredDishName',
        'featuredDishGreek',
        'atmosphere',
        'priceLevel',
        'insiderTip',
        'rating',
        'operatingStatus',
        'openingHours',
        'healthFitReason',
      ],
    },
    dishPick: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING },
        name: { type: Type.STRING },
        englishName: { type: Type.STRING },
        greekName: { type: Type.STRING },
        pronunciation: { type: Type.STRING },
        description: { type: Type.STRING },
        ingredients: { type: Type.ARRAY, items: { type: Type.STRING } },
        dietary: { type: Type.ARRAY, items: { type: Type.STRING } },
        regionOfOrigin: { type: Type.STRING },
        pairingDrink: { type: Type.STRING },
        healthFitReason: { type: Type.STRING },
      },
      required: [
        'id',
        'name',
        'englishName',
        'greekName',
        'pronunciation',
        'description',
        'ingredients',
        'dietary',
        'regionOfOrigin',
        'pairingDrink',
        'healthFitReason',
      ],
    },
    hotelPick: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING },
        name: { type: Type.STRING },
        englishName: { type: Type.STRING },
        greekName: { type: Type.STRING },
        region: { type: Type.STRING },
        location: { type: Type.STRING },
        category: { type: Type.STRING },
        description: { type: Type.STRING },
        amenities: { type: Type.ARRAY, items: { type: Type.STRING } },
        priceLevel: { type: Type.STRING },
        insiderTip: { type: Type.STRING },
        rating: { type: Type.NUMBER },
        operatingStatus: { type: Type.STRING },
        openingHours: { type: Type.STRING },
        officialWebsite: { type: Type.STRING },
        bookingUrl: { type: Type.STRING },
        healthFitReason: { type: Type.STRING },
      },
      required: [
        'id',
        'name',
        'englishName',
        'greekName',
        'region',
        'location',
        'category',
        'description',
        'amenities',
        'priceLevel',
        'insiderTip',
        'rating',
        'operatingStatus',
        'openingHours',
        'healthFitReason',
      ],
    },
    tripPick: {
      type: Type.OBJECT,
      properties: {
        id: { type: Type.STRING },
        title: { type: Type.STRING },
        englishName: { type: Type.STRING },
        greekTitle: { type: Type.STRING },
        region: { type: Type.STRING },
        tripCity: { type: Type.STRING },
        description: { type: Type.STRING },
        whyVisit: { type: Type.STRING },
        bestTimeToVisit: { type: Type.STRING },
        estimatedDuration: { type: Type.STRING },
        nearbyTavernaSuggestion: { type: Type.STRING },
        operatingStatus: { type: Type.STRING },
        openingHours: { type: Type.STRING },
        officialWebsite: { type: Type.STRING },
        bookingUrl: { type: Type.STRING },
        healthFitReason: { type: Type.STRING },
      },
      required: [
        'id',
        'title',
        'englishName',
        'greekTitle',
        'region',
        'tripCity',
        'description',
        'whyVisit',
        'bestTimeToVisit',
        'estimatedDuration',
        'nearbyTavernaSuggestion',
        'operatingStatus',
        'openingHours',
        'healthFitReason',
      ],
    },
  },
  required: [
    'focusCity',
    'themeHeadline',
    'healthAdaptationSummary',
    'culinaryPick',
    'dishPick',
    'hotelPick',
    'tripPick',
  ],
};

// Real Gemini-Powered Daily Rotating Suggestions (1 Food Experience + 1 Dish + 1 Hotel + 1 Trip per Date + Health Profile)
app.post('/api/daily-picks', dailyPicksLimiter, requireSameOriginOrHeader, async (req: Request, res: Response) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({
      error: 'Gemini AI service key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets.',
    });
  }

  const resolved = resolveSessionFromRequest(req);
  const activeSession = resolved.session ? validateSessionActive(resolved.session) : null;
  const sessionSavedHealth = activeSession?.trialId
    ? securityStore.healthProfiles?.[activeSession.trialId]
    : undefined;

  const incomingHealth = req.body?.healthProfile ? sanitizeHealthProfile(req.body.healthProfile) : null;
  const effectiveHealth: StoredHealthProfile =
    incomingHealth && (incomingHealth.conditions.length > 0 || incomingHealth.allergiesOrNotes)
      ? incomingHealth
      : sessionSavedHealth || { conditions: [], allergiesOrNotes: '', updatedAt: '' };

  const dateKey = resolveValidDateKey(req.body?.dateKey);
  const langName = resolveLanguageName(req.body?.language || 'en');
  const seedDestination = getDailySeedDestination(dateKey);

  const healthHash = crypto
    .createHash('sha256')
    .update(JSON.stringify({ c: [...effectiveHealth.conditions].sort(), n: effectiveHealth.allergiesOrNotes }))
    .digest('hex')
    .slice(0, 16);

  const dailyCacheKey = makeCacheKey({ dateKey, langName, healthHash });
  const cachedDaily = getFromTtlCache(serverDailyPicksCache, dailyCacheKey);
  if (cachedDaily) {
    return res.json(cachedDaily);
  }

  const dateObj = new Date(`${dateKey}T12:00:00Z`);
  const displayDate = dateObj.toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
  const healthPromptBlock = buildHealthPromptBlock(effectiveHealth);
  const ai = createServerGeminiClient(apiKey, 'v1beta', 24000);
  const startMs = Date.now();
  const groundingSources: { title: string; uri: string }[] = [];

  const liveCtx = await gatherLiveWebGrounding({
    city: seedDestination,
    foodType: effectiveHealth.conditions.join(' ') || 'Traditional Greek Cuisine',
    atmosphere: '',
    prompt: effectiveHealth.allergiesOrNotes || '',
  }).catch(() => ({ liveDining: [], liveHotels: [], liveSites: [], liveSources: [], contextDigest: '' }));

  const baseDailyPrompt = `Today's exact calendar date is ${dateKey} (${displayDate}).
Generate TODAY'S EXCLUSIVE SINGLE DAILY CURATED GREECE SPOTLIGHT featuring ONE pick of each category for ${seedDestination} (or an authentic nearby Greek island/town suited to today's season on ${dateKey}):
- ONE real currently open Restaurant / Taverna experience ("culinaryPick") with a signature dish suited to today
- ONE distinct authentic Greek Dish to taste today ("dishPick")
- ONE real Boutique Hotel / Stay ("hotelPick")
- ONE unique Day Trip / Cultural Excursion / Scenic Gem ("tripPick")

Required Output Language: ${langName}.
${healthPromptBlock || '\nHEALTH & WELLNESS CONTEXT: No specific medical condition set; suggest balanced, wholesome authentic Mediterranean dining, comfortable stay, and an enriching Greek experience.'}

LIVE DIRECTORY CONTEXT:
${liveCtx.contextDigest || `Focus exclusively on verified currently open places in ${seedDestination}, Greece.`}

CRITICAL RULES:
1. Date uniqueness: Tie "themeHeadline" naturally to today's date (${dateKey}) and make every selection distinct to ${seedDestination} (do not reuse generic Athens defaults unless ${seedDestination} is Athens).
2. Return ONLY ONE item in culinaryPick, ONE in dishPick, ONE in hotelPick, and ONE in tripPick.
3. Keep "englishName" in clean Latin/English characters for every pick, keep "greekName" / "greekTitle" in genuine Greek script, and write ALL descriptive strings (including "healthFitReason" and "healthAdaptationSummary") in fluent, natural ${langName}.
4. Every venue/hotel/trip must be real, currently active in ${dateObj.getUTCFullYear()}, and safe/tailored to the Health Profile above. Never invent fake URLs (use verified https://... URL or "").
5. Respond with ONLY valid JSON matching the requested schema.`;

  let rawText = '';
  let parsed: any = null;

  if (Date.now() >= searchGroundingCooldownUntil) {
    const groundedModels = ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'].filter((m) => isModelAvailable(m));
    let dailyQuotaFails = 0;
    for (const gModel of groundedModels) {
      try {
        const cfg: any = { tools: [{ googleSearch: {} }] };
        if (gModel === 'gemini-4-hydrogen') {
          cfg.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
        }
        const gRes = await withPromiseTimeout(
          ai.models.generateContent({
            model: gModel,
            contents: baseDailyPrompt,
            config: cfg,
          }),
          9000,
          `daily-grounding-${gModel}`
        );
        rawText = gRes.text || '';
        const chunks = gRes.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
        const seenUris = new Set<string>();
        for (const chunk of chunks as any[]) {
          const uri = chunk?.web?.uri;
          const title = chunk?.web?.title;
          if (uri && !seenUris.has(uri)) {
            seenUris.add(uri);
            groundingSources.push({ title: title || uri, uri });
          }
        }
        if (rawText.trim()) break;
      } catch (err: any) {
        if (isQuotaError(err)) {
          dailyQuotaFails += 1;
          console.log(`[DAILY GROUNDING QUOTA] ${gModel}: Search grounding quota reached, falling back to plain generation.`);
          continue;
        } else if (isTransientRetryableError(err)) {
          markModelTemporarilyBusy(gModel);
          console.log(`[DAILY GROUNDING BUSY] ${gModel}:`, err?.message || err);
          continue;
        } else {
          console.log(`[DAILY GROUNDING SKIP] ${gModel}:`, err?.message || err);
        }
      }
    }
    if (groundedModels.length > 0 && dailyQuotaFails >= groundedModels.length) {
      searchGroundingCooldownUntil = Date.now() + 3 * 60 * 1000;
    }
  }

  if (rawText) {
    try {
      parsed = extractAndParseJSON(rawText);
    } catch {
      try {
        const structured = await callGeminiWithFallback(ai, {
          models: ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'],
          contents: `Convert this daily Greece recommendation JSON/text into strict valid JSON matching the schema in fluent ${langName}:\n\n${rawText}`,
          responseSchema: DAILY_PICKS_RESPONSE_SCHEMA,
          maxPasses: 2,
          totalBudgetMs: 12000,
        });
        parsed = extractAndParseJSON(structured.text || '{}');
      } catch {
        parsed = null;
      }
    }
  }

  if (!parsed || !parsed.culinaryPick || !parsed.hotelPick || !parsed.tripPick || !parsed.dishPick) {
    try {
      const fallbackRes = await callGeminiWithFallback(ai, {
        models: ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'],
        contents: baseDailyPrompt,
        responseSchema: DAILY_PICKS_RESPONSE_SCHEMA,
        maxPasses: 3,
        totalBudgetMs: Math.max(18000, 28000 - (Date.now() - startMs)),
        perAttemptTimeoutMs: 12000,
      });
      parsed = extractAndParseJSON(fallbackRes.text || '{}');
    } catch (err: any) {
      return res.status(isQuotaError(err) ? 429 : 503).json({
        error: formatGeminiErrorMessage(
          err,
          'Could not generate today’s AI curated picks right now. Please try again in a moment.',
          langName
        ),
      });
    }
  }

  if (!parsed?.culinaryPick || !parsed?.hotelPick || !parsed?.tripPick || !parsed?.dishPick) {
    return res.status(503).json({
      error: 'AI daily picks response was incomplete. Please refresh to try again.',
    });
  }

  // Ensure correct target language if model slipped into English
  const sampleDailyDesc = String(parsed.culinaryPick?.description || '');
  const needsTx =
    (langName.toLowerCase() === 'arabic' && !/[\u0600-\u06FF]/.test(sampleDailyDesc)) ||
    (langName.toLowerCase() === 'greek' && !/[\u0370-\u03FF\u1F00-\u1FFF]/.test(sampleDailyDesc));
  if (needsTx && Date.now() - startMs < 19000) {
    try {
      const txRes = await callGeminiWithFallback(ai, {
        models: ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'],
        contents: `Translate ALL human-readable fields ("focusCity", "themeHeadline", "healthAdaptationSummary", "name", "title", "region", "location", "tripCity", "category", "description", "signatureDishes", "featuredDishName", "atmosphere", "insiderTip", "operatingStatus", "openingHours", "amenities", "ingredients", "dietary", "regionOfOrigin", "pairingDrink", "whyVisit", "bestTimeToVisit", "estimatedDuration", "nearbyTavernaSuggestion", "healthFitReason") into natural fluent ${langName}. Keep all JSON keys, ids, ratings, priceLevels, "englishName", "greekName", "greekTitle", "featuredDishGreek", "officialWebsite", and "bookingUrl" intact:\n\n${JSON.stringify(parsed)}`,
        maxPasses: 1,
        totalBudgetMs: 9000,
      });
      const txParsed = extractAndParseJSON(txRes.text || '{}');
      if (txParsed?.culinaryPick && txParsed?.hotelPick && txParsed?.tripPick) {
        parsed = { ...parsed, ...txParsed };
      }
    } catch {
      // retain parsed if translation timed out
    }
  }

  if (groundingSources.length === 0 && liveCtx.liveSources.length > 0) {
    groundingSources.push(...liveCtx.liveSources.slice(0, 5));
  }

  const cityCoord = GREEK_CITY_COORDS[seedDestination] || GREEK_CITY_COORDS['Athens'];
  const livePool = [...liveCtx.liveDining, ...liveCtx.liveHotels, ...liveCtx.liveSites];
  const usedDailyPhotoKeys = new Set<string>();
  const avoidDailyPhotoKeys = new Set<string>();

  const cSite = sanitizeHttpUrl(parsed.culinaryPick.officialWebsite);
  const cBook = sanitizeHttpUrl(parsed.culinaryPick.bookingUrl);
  const hSite = sanitizeHttpUrl(parsed.hotelPick.officialWebsite);
  const hBook = sanitizeHttpUrl(parsed.hotelPick.bookingUrl);
  const tSite = sanitizeHttpUrl(parsed.tripPick.officialWebsite);
  const tBook = sanitizeHttpUrl(parsed.tripPick.bookingUrl);

  const pickLatinRegion = (val?: string) =>
    val && /[a-z]/i.test(val) ? val : seedDestination;
  const cRegionEn = pickLatinRegion(parsed.culinaryPick.region);
  const dRegionEn = pickLatinRegion(parsed.dishPick.regionOfOrigin);
  const hRegionEn = pickLatinRegion(parsed.hotelPick.region);
  const tRegionEn = pickLatinRegion(parsed.tripPick.tripCity || parsed.tripPick.region);

  const [cCands, cCoords, dCands, hCands, hCoords, tCands, tCoords] = await Promise.all([
    collectTier1PhotoCandidatesWithBudget({
      englishName: parsed.culinaryPick.englishName,
      name: parsed.culinaryPick.name,
      greekName: parsed.culinaryPick.greekName,
      region: cRegionEn,
      officialWebsite: cSite,
      bookingUrl: cBook,
      groundingSources,
      extraContext: 'taverna restaurant',
    }),
    resolvePlaceCoordinatesWithBudget({
      englishName: parsed.culinaryPick.englishName,
      name: parsed.culinaryPick.name,
      region: cRegionEn,
      cityCoord,
      livePool,
    }),
    collectTier1PhotoCandidatesWithBudget({
      englishName: parsed.dishPick.englishName,
      name: parsed.dishPick.name,
      greekName: parsed.dishPick.greekName,
      region: dRegionEn,
      groundingSources,
      extraContext: 'Greek dish food',
      isDish: true,
    }),
    collectTier1PhotoCandidatesWithBudget({
      englishName: parsed.hotelPick.englishName,
      name: parsed.hotelPick.name,
      greekName: parsed.hotelPick.greekName,
      region: hRegionEn,
      officialWebsite: hSite,
      bookingUrl: hBook,
      groundingSources,
      extraContext: 'hotel boutique',
    }),
    resolvePlaceCoordinatesWithBudget({
      englishName: parsed.hotelPick.englishName,
      name: parsed.hotelPick.name,
      region: hRegionEn,
      cityCoord,
      livePool,
    }),
    collectTier1PhotoCandidatesWithBudget({
      englishName: parsed.tripPick.englishName,
      name: parsed.tripPick.title,
      greekName: parsed.tripPick.greekTitle,
      region: tRegionEn,
      officialWebsite: tSite,
      bookingUrl: tBook,
      groundingSources,
    }),
    resolvePlaceCoordinatesWithBudget({
      englishName: parsed.tripPick.englishName,
      name: parsed.tripPick.title,
      region: tRegionEn,
      cityCoord,
      livePool,
    }),
  ]);

  const dailyMissingDescriptors: PhotoResolutionDescriptor[] = [];
  if (cCands.length === 0) {
    dailyMissingDescriptors.push({
      uidKey: 'daily-c',
      kind: 'taverna',
      name: parsed.culinaryPick.name,
      englishName: parsed.culinaryPick.englishName,
      greekName: parsed.culinaryPick.greekName,
      region: cRegionEn,
      officialWebsite: cSite,
      bookingUrl: cBook,
      extraContext: 'taverna restaurant',
      isDish: false,
    });
  }
  if (dCands.length === 0) {
    dailyMissingDescriptors.push({
      uidKey: 'daily-d',
      kind: 'dish',
      name: parsed.dishPick.name,
      englishName: parsed.dishPick.englishName,
      greekName: parsed.dishPick.greekName,
      region: dRegionEn,
      officialWebsite: '',
      bookingUrl: '',
      extraContext: 'Greek dish food',
      isDish: true,
    });
  }
  if (hCands.length === 0) {
    dailyMissingDescriptors.push({
      uidKey: 'daily-h',
      kind: 'hotel',
      name: parsed.hotelPick.name,
      englishName: parsed.hotelPick.englishName,
      greekName: parsed.hotelPick.greekName,
      region: hRegionEn,
      officialWebsite: hSite,
      bookingUrl: hBook,
      extraContext: 'hotel boutique',
      isDish: false,
    });
  }
  if (tCands.length === 0) {
    dailyMissingDescriptors.push({
      uidKey: 'daily-t',
      kind: 'gem',
      name: parsed.tripPick.title,
      englishName: parsed.tripPick.englishName,
      greekName: parsed.tripPick.greekTitle,
      region: tRegionEn,
      officialWebsite: tSite,
      bookingUrl: tBook,
      extraContext: 'landmark excursion',
      isDish: false,
    });
  }

  const dailyGeminiPhotos =
    dailyMissingDescriptors.length > 0
      ? await resolveMissingPhotosWithGemini({
          ai,
          items: dailyMissingDescriptors,
          targetCity: seedDestination,
          groundingSources,
        })
      : new Map<string, { candidates: string[]; officialUrl?: string }>();

  const cImg = claimUniquePhotoFromCandidates(
    [...cCands, ...(dailyGeminiPhotos.get('daily-c')?.candidates || [])],
    usedDailyPhotoKeys,
    avoidDailyPhotoKeys
  );
  const dImg = claimUniquePhotoFromCandidates(
    [...dCands, ...(dailyGeminiPhotos.get('daily-d')?.candidates || [])],
    usedDailyPhotoKeys,
    avoidDailyPhotoKeys
  );
  const hImg = claimUniquePhotoFromCandidates(
    [...hCands, ...(dailyGeminiPhotos.get('daily-h')?.candidates || [])],
    usedDailyPhotoKeys,
    avoidDailyPhotoKeys
  );
  const tImg = claimUniquePhotoFromCandidates(
    [...tCands, ...(dailyGeminiPhotos.get('daily-t')?.candidates || [])],
    usedDailyPhotoKeys,
    avoidDailyPhotoKeys
  );

  const payload = {
    dateKey,
    displayDate,
    focusCity: parsed.focusCity || seedDestination,
    themeHeadline: parsed.themeHeadline || '',
    healthAdaptationSummary: parsed.healthAdaptationSummary || '',
    culinaryPick: {
      ...parsed.culinaryPick,
      id: parsed.culinaryPick.id || `daily-c-${dateKey}`,
      priceLevel:
        parsed.culinaryPick.priceLevel === '€' || parsed.culinaryPick.priceLevel === '€€€'
          ? parsed.culinaryPick.priceLevel
          : '€€',
      rating: typeof parsed.culinaryPick.rating === 'number' ? parsed.culinaryPick.rating : 4.8,
      officialWebsite: cSite,
      bookingUrl: cBook,
      imageUrl: cImg,
      coordinates: cCoords,
    },
    dishPick: {
      ...parsed.dishPick,
      id: parsed.dishPick.id || `daily-d-${dateKey}`,
      imageUrl: dImg,
    },
    hotelPick: {
      ...parsed.hotelPick,
      id: parsed.hotelPick.id || `daily-h-${dateKey}`,
      priceLevel:
        parsed.hotelPick.priceLevel === '€' || parsed.hotelPick.priceLevel === '€€€'
          ? parsed.hotelPick.priceLevel
          : '€€',
      rating: typeof parsed.hotelPick.rating === 'number' ? parsed.hotelPick.rating : 4.8,
      officialWebsite: hSite,
      bookingUrl: hBook,
      imageUrl: hImg,
      coordinates: hCoords,
    },
    tripPick: {
      ...parsed.tripPick,
      id: parsed.tripPick.id || `daily-t-${dateKey}`,
      officialWebsite: tSite,
      bookingUrl: tBook,
      imageUrl: tImg,
      coordinates: tCoords,
    },
    groundingSources,
    generatedAt: new Date().toISOString(),
  };

  setInTtlCache(serverDailyPicksCache, dailyCacheKey, payload, 24 * 60 * 60 * 1000, 120);
  return res.json(payload);
});

// Real Live Google-Search Grounded AI Recommendation Endpoint (Admin, Approved VIP, or 2 Free Trials)
app.post('/api/recommend', aiRecommendLimiter, requireSameOriginOrHeader, async (req: Request, res: Response) => {
  const access = await resolvePaidFeatureAccess(req, 'recommend');
  if (!access.allowed) {
    return res.status(access.status || 403).json({
      error: access.error,
      approvalRequired: true,
      trialExhausted: Boolean(access.trialExhausted),
      approvalStatus: access.approvalStatus || 'pending',
    });
  }

  const activeSession = access.session;

  const {
    city = '',
    foodType = '',
    guideCategory = 'all',
    atmosphere = 'any',
    freshOnly = true,
    prompt = '',
    language = 'en',
    mood = '',
    region = '',
    dietary = '',
    healthProfile: rawBodyHealth,
    userCoords: rawUserCoords,
  } = req.body || {};

  const gpsLat = Number(rawUserCoords?.lat);
  const gpsLng = Number(rawUserCoords?.lng);
  const hasGpsCoords =
    Number.isFinite(gpsLat) &&
    Number.isFinite(gpsLng) &&
    gpsLat >= -90 &&
    gpsLat <= 90 &&
    gpsLng >= -180 &&
    gpsLng <= 180;

  const sessionHealth = securityStore.healthProfiles?.[access.trialId];
  const bodyHealth = rawBodyHealth ? sanitizeHealthProfile(rawBodyHealth) : null;
  const effectiveHealth: StoredHealthProfile =
    bodyHealth && (bodyHealth.conditions.length > 0 || bodyHealth.allergiesOrNotes)
      ? bodyHealth
      : sessionHealth || { conditions: [], allergiesOrNotes: '', updatedAt: '' };
  const healthPromptBlock = buildHealthPromptBlock(effectiveHealth);

  const targetCity = city || region || 'Athens & Iconic Greek Destinations';
  const targetFood = foodType || dietary || 'Authentic Traditional Greek Cuisine';
  const targetAtmosphere = atmosphere && atmosphere !== 'any' ? atmosphere : mood || 'Authentic local & scenic';
  const targetFocus =
    guideCategory === 'tavernas'
      ? 'Best Tavernas, Bars & Top Restaurants (primary focus) + supporting dishes, nearby hotels & archaeological context'
      : guideCategory === 'hotels'
      ? 'Best Hotels, Resorts & Boutique Stays (primary focus) + nearby restaurants & tavernas matching the preferred food & nearby archaeological sites'
      : guideCategory === 'archaeological'
      ? 'Top Archaeological, Ancient & Historical Sites (primary focus) + famous hotels, restaurants & bars/tavernas right around each site'
      : 'Comprehensive All-in-One Greece Travel & Culinary Reference Guide (Best Tavernas, Bars & Restaurants, Best Hotels, Famous Archaeological Sites & Surrounding Venues, Traditional Dishes, Hidden Gems)';

  if (!city && !foodType && !prompt && !mood && !region && !dietary) {
    return res.status(400).json({ error: 'Please select a Greek region/city and preferred food type.' });
  }

  const langName = resolveLanguageName(language);
  const now = new Date();
  const liveDateString = now.toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const freshnessRule = freshOnly
    ? `STRICT FRESHNESS & ACTIVE-ONLY FILTER (${now.getFullYear()}): Return ONLY venues, hotels, and archaeological sites that are currently OPEN and actively operating as of today (${liveDateString}). Strictly EXCLUDE any permanently closed, defunct, or out-of-business venues. Prioritize newly opened (2024–${now.getFullYear()}), recently renovated, or currently trending open establishments alongside iconic landmarks verified open today.`
    : `Verify every venue is active as of ${liveDateString}.`;

  // Check server-side 60-minute cache first to avoid burning daily Gemini quota on repeated identical searches
  const recommendCacheKey = makeCacheKey({
    targetCity: String(targetCity).trim().toLowerCase(),
    targetFood: String(targetFood).trim().toLowerCase(),
    targetAtmosphere: String(targetAtmosphere).trim().toLowerCase(),
    guideCategory: String(guideCategory).trim().toLowerCase(),
    freshOnly: Boolean(freshOnly),
    prompt: String(prompt || '').trim().toLowerCase(),
    health: {
      c: [...effectiveHealth.conditions].sort(),
      n: effectiveHealth.allergiesOrNotes,
    },
    langName,
  });

  const recentPhotoUrlsRaw: string[] = Array.isArray(req.body?.recentPhotoUrls)
    ? req.body.recentPhotoUrls.slice(0, 100).map((u: any) => String(u || '').trim()).filter(Boolean)
    : [];
  const clientAvoidPhotoKeys = new Set<string>(
    recentPhotoUrlsRaw.map((u) => canonicalPhotoKey(u)).filter(Boolean)
  );

  const cachedRecommend = getFromTtlCache(serverRecommendCache, recommendCacheKey);
  if (cachedRecommend) {
    // Enforce zero duplicate / zero previously-shown photos even on cache hits
    const seenKeys = new Set<string>();
    const scrubUniquePhotos = (arr: any[] = []) =>
      arr.map((item) => {
        const img = String(item?.imageUrl || '').trim();
        const key = canonicalPhotoKey(img);
        if (!img || !key || seenKeys.has(key) || clientAvoidPhotoKeys.has(key)) {
          return { ...item, imageUrl: '' };
        }
        seenKeys.add(key);
        return item;
      });
    const dedupedCached = {
      ...cachedRecommend,
      tavernas: scrubUniquePhotos(cachedRecommend.tavernas),
      hotels: scrubUniquePhotos(cachedRecommend.hotels),
      archaeologicalSites: scrubUniquePhotos(cachedRecommend.archaeologicalSites),
      dishes: scrubUniquePhotos(cachedRecommend.dishes),
      hiddenGems: scrubUniquePhotos(cachedRecommend.hiddenGems),
    };
    if (activeSession) {
      const updatedUser = consumeGuestSearchQuota(req, res, activeSession);
      return res.json({
        ...dedupedCached,
        searchedAt: now.toISOString(),
        sessionMeta: {
          user: updatedUser,
        },
      });
    }
    return res.json({
      ...dedupedCached,
      searchedAt: now.toISOString(),
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  const recommendStartMs = Date.now();
  const geminiClient = apiKey ? createServerGeminiClient(apiKey, 'v1beta', 24000) : null;

  try {
    let rawText = '';
    const groundingSources: { title: string; uri: string }[] = [];
    let parsedData: any = null;
    let usedWikipediaFallback = false;
    let liveOsmPool: LiveOsmVenue[] = [];
    const targetCityCoord = GREEK_CITY_COORDS[targetCity] || GREEK_CITY_COORDS['Athens'];

    if (geminiClient) {
      const ai = geminiClient;

      // Gather real live OpenStreetMap + Wikivoyage web directory facts concurrently (~1s)
      const liveWebContextPromise = gatherLiveWebGrounding({
        city: targetCity,
        foodType: targetFood,
        atmosphere: atmosphere === 'any' ? '' : targetAtmosphere,
        prompt: `${String(prompt || '')}${hasGpsCoords ? ` near ${gpsLat.toFixed(4)},${gpsLng.toFixed(4)}` : ''}`.trim(),
      });

      const searchPrompt = `Today's live date is ${liveDateString}.
Use Google Search right now to build a comprehensive, real-world travel & culinary reference guide in Greece tailored specifically to the user's selections:
- Selected Greek Region / Prefecture / City / Island: "${targetCity}"
- Preferred Food / Cuisine Type: "${targetFood}"
- Preferred Atmosphere / Vibe & Setting: "${targetAtmosphere}" (PRIORITIZE places matching this atmosphere—e.g. seaside/waterfront, beachside, quiet/peaceful, romantic sunset, traditional village, lively nightlife/bars, or historic center)
- Guide Focus Mode: "${targetFocus}"
- Additional Traveler Notes: "${prompt || 'None'}"
- Required Output Language: ${langName}
${healthPromptBlock}

CRITICAL RULES:
1. ${freshnessRule}
2. EVERY SINGLE item MUST belong directly to "${targetCity}" (or the exact Greek prefecture/region requested), match "${targetAtmosphere}" vibe, and respect "${targetFood}". Never return generic repeating results from other regions unless All Greece was chosen.
3. RANKING ORDER IS MANDATORY: Order every list strictly from BEST (#1 highest-rated, most renowned & best match) downward to #2, #3, #4 (set "rank": 1, 2, 3, 4...).
4. Verify real taverna/bar/restaurant names, real hotels/boutique stays, real famous archaeological/historical sites, AND the famous hotels, restaurants & bars/tavernas right around each archaeological site as of ${liveDateString}.
5. Always provide the accurate English/Latin name in "englishName" (even when output language is Arabic or Greek), provide the live status in "operatingStatus" (e.g. "Open & Operating (${now.getFullYear()})" in ${langName}), realistic "openingHours", opening/restoration date or history in "establishedYear" (e.g. "Opened 2025" or "Since 1927 · Active 2026" in ${langName}), AND provide real official/booking URLs in "officialWebsite" and "bookingUrl" (https://...) if known, or "" if unsure (never invent fake URLs).
6. Provide:
   - 4 real tavernas, bars & top restaurants in ${targetCity} matching "${targetFood}" & "${targetAtmosphere}" vibe (ranked #1 best to #4)
   - 4 real top-rated hotels / resorts / boutique stays in ${targetCity} matching "${targetAtmosphere}" vibe (ranked #1 best to #4)
   - 3 famous archaeological, ancient, or historical sites in ${targetCity} (ranked #1 best to #3), AND inside each archaeological site include "nearbyHotels" (2 famous hotels around that site) and "nearbyRestaurants" (2-3 famous restaurants, bars & tavernas around that site)
   - 3 authentic Greek dishes matching "${targetFood}" (ranked #1 to #3)
   - 2 hidden scenic/cultural gems in ${targetCity} matching "${targetAtmosphere}" (ranked #1 to #2)
   - 4 practical Greek dining & travel phrases
7. Write ALL descriptive text — especially EVERY "description", "summary", "atmosphere", "insiderTip", "operatingStatus", "openingHours", "establishedYear", "category", "amenities", "era", "highlights", "bestTimeToVisit", "whyVisit", "nearbyHotels", "nearbyRestaurants", "ingredients", "dietary", "regionOfOrigin", "pairingDrink", "translation", and "meaning" — strictly in fluent ${langName} (ZERO English sentences when ${langName} is not English), while keeping original Greek script in greekName/greekTitle/greek fields and English script ONLY in englishName.
8. Respond with ONLY a valid JSON object matching this exact structure (no extra commentary):
{
  "summary": "string in ${langName} referencing today's date ${liveDateString}, ${targetCity}, ${targetAtmosphere}, and ${targetFood}",
  "tavernas": [{ "id": "t-1", "rank": 1, "name": "string", "englishName": "string", "greekName": "string", "region": "string", "location": "string", "description": "string in ${langName}", "signatureDishes": ["string"], "atmosphere": "string in ${langName}", "priceLevel": "€" | "€€" | "€€€", "insiderTip": "string in ${langName}", "rating": 4.9, "operatingStatus": "string in ${langName}", "openingHours": "string in ${langName}", "establishedYear": "string in ${langName}", "officialWebsite": "https://... or empty", "bookingUrl": "https://... or empty" }],
  "hotels": [{ "id": "h-1", "rank": 1, "name": "string", "englishName": "string", "greekName": "string", "region": "string", "location": "string", "category": "string in ${langName}", "description": "string in ${langName}", "amenities": ["string in ${langName}"], "priceLevel": "€" | "€€" | "€€€", "insiderTip": "string in ${langName}", "rating": 4.9, "operatingStatus": "string in ${langName}", "openingHours": "string in ${langName}", "establishedYear": "string in ${langName}", "officialWebsite": "https://... or empty", "bookingUrl": "https://... or empty" }],
  "archaeologicalSites": [{ "id": "a-1", "rank": 1, "name": "string", "englishName": "string", "greekName": "string", "region": "string", "location": "string", "era": "string in ${langName}", "description": "string in ${langName}", "highlights": ["string in ${langName}"], "bestTimeToVisit": "string in ${langName}", "insiderTip": "string in ${langName}", "nearbyTavernaSuggestion": "string in ${langName}", "nearbyHotels": [{ "name": "string", "distance": "string in ${langName}", "note": "string in ${langName}" }], "nearbyRestaurants": [{ "name": "string", "type": "string in ${langName}", "distance": "string in ${langName}", "specialty": "string in ${langName}" }], "operatingStatus": "string in ${langName}", "openingHours": "string in ${langName}", "officialWebsite": "https://... or empty", "bookingUrl": "https://... or empty" }],
  "dishes": [{ "id": "d-1", "rank": 1, "name": "string in ${langName}", "englishName": "string", "greekName": "string", "pronunciation": "string", "description": "string in ${langName}", "ingredients": ["string"], "dietary": ["string"], "regionOfOrigin": "string in ${langName}", "pairingDrink": "string in ${langName}" }],
  "hiddenGems": [{ "id": "g-1", "rank": 1, "title": "string in ${langName}", "englishName": "string", "greekTitle": "string", "region": "string in ${langName}", "description": "string in ${langName}", "whyVisit": "string in ${langName}", "bestTimeToVisit": "string in ${langName}", "nearbyTavernaSuggestion": "string in ${langName}", "operatingStatus": "string in ${langName}", "openingHours": "string in ${langName}", "officialWebsite": "https://... or empty", "bookingUrl": "https://... or empty" }],
  "localPhrases": [{ "greek": "string", "phonetic": "string", "translation": "string in ${langName}", "meaning": "string in ${langName}" }]
}`;

      if (Date.now() >= searchGroundingCooldownUntil) {
        const groundedModels = ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'].filter((m) => isModelAvailable(m));
        let recQuotaFails = 0;
        for (const gModel of groundedModels) {
          try {
            const groundedConfig: any = {
              tools: [{ googleSearch: {} }],
            };
            if (gModel === 'gemini-4-hydrogen') {
              groundedConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
            }
            const groundedResponse = await withPromiseTimeout(
              ai.models.generateContent({
                model: gModel,
                contents: searchPrompt,
                config: groundedConfig,
              }),
              11000,
              `search-grounding-${gModel}`
            );

            rawText = groundedResponse.text || '';

            // Extract real verified web sources from Google Search grounding metadata
            const chunks = groundedResponse.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
            const seenUris = new Set<string>();
            for (const chunk of chunks as any[]) {
              const uri = chunk?.web?.uri;
              const title = chunk?.web?.title;
              if (uri && !seenUris.has(uri)) {
                seenUris.add(uri);
                groundingSources.push({
                  title: title || uri,
                  uri,
                });
              }
            }
            if (rawText.trim()) break;
          } catch (searchErr: any) {
            if (isQuotaError(searchErr)) {
              recQuotaFails += 1;
              console.log(`Google Search grounding quota reached for ${gModel}; continuing fallback.`);
              continue;
            } else if (isTransientRetryableError(searchErr)) {
              markModelTemporarilyBusy(gModel);
              console.log(`Google Search grounding busy for ${gModel}; switching model.`);
              continue;
            }
          }
        }
        if (groundedModels.length > 0 && recQuotaFails >= groundedModels.length) {
          searchGroundingCooldownUntil = Date.now() + 3 * 60 * 1000;
        }
      }

      const liveWebCtx = await liveWebContextPromise;
      liveOsmPool = [...liveWebCtx.liveDining, ...liveWebCtx.liveHotels, ...liveWebCtx.liveSites];
      if (groundingSources.length === 0 && liveWebCtx.liveSources.length > 0) {
        groundingSources.push(...liveWebCtx.liveSources.slice(0, 6));
      }

      if (rawText) {
        try {
          parsedData = extractAndParseJSON(rawText);
        } catch {
          if (Date.now() - recommendStartMs < 16000) {
            try {
              const structured = await callGeminiWithFallback(ai, {
                models: ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'],
                contents: `Convert the following real Google-Search grounded Greek culinary & travel research into valid JSON matching the schema. Keep every real place, dish, nearby hotel/restaurant around archaeological sites, and fact intact, and translate ALL descriptions, summaries, tips, highlights, and amenities into fluent ${langName}:\n\n${rawText}`,
                responseSchema: MATCHMAKER_RESPONSE_SCHEMA,
                maxPasses: 1,
                totalBudgetMs: 12000,
              });
              parsedData = extractAndParseJSON(structured.text);
            } catch (parseErr) {
              console.warn('Could not convert grounded prose cleanly; trying live directory + structured AI:', parseErr);
            }
          }
        }
      }

      if (!parsedData && Date.now() - recommendStartMs < 18000) {
        const directPrompt = `Today's live date is ${liveDateString}.
Generate a comprehensive, real-world Greek travel & culinary reference guide tailored directly to the user's exact selections:
- Selected Greek Region / City / Island: "${targetCity}"
- Preferred Food / Cuisine Type: "${targetFood}"
- Preferred Atmosphere / Vibe & Setting: "${targetAtmosphere}"
- Guide Focus Mode: "${targetFocus}"
- Additional Traveler Notes: "${prompt || 'None'}"
- Required Output Language: ${langName}
${healthPromptBlock}

LIVE INTERNET DIRECTORY & GEOGRAPHY DATA VERIFIED RIGHT NOW:
${liveWebCtx.contextDigest || `Focus exclusively on verified currently open places in ${targetCity}, Greece.`}

CRITICAL RULES:
1. ${freshnessRule}
2. Tailor EVERY SINGLE recommendation specifically to "${targetCity}", "${targetAtmosphere}" vibe, "${targetFood}", and the live directory context above. Never return generic repeating answers across different searches.
3. RANKING ORDER IS MANDATORY: Order every list strictly from BEST (#1 highest-rated, top choice) downward to #2, #3, #4 (set "rank": 1, 2, 3, 4...).
4. Provide 4 real established or newly opened tavernas, bars & top restaurants in "${targetCity}" matching "${targetFood}" & "${targetAtmosphere}", 4 real hotels/resorts in "${targetCity}" matching "${targetAtmosphere}", 3 famous archaeological/ancient/historical sites in "${targetCity}" (each with 2 famous "nearbyHotels" and 2-3 famous "nearbyRestaurants" around that site), 3 matching Greek dishes, 2 hidden scenic gems in "${targetCity}", and 4 practical Greek phrases.
5. Always provide the accurate English/Latin name in "englishName", fill in "operatingStatus" (open & active in ${now.getFullYear()}), "openingHours", "establishedYear", AND provide real official/booking URLs from the live data or your verified knowledge in "officialWebsite" and "bookingUrl" (https://...) if known, or "" if unsure (never invent fake URLs).
6. Write ALL descriptive text (every description, summary, atmosphere, insiderTip, operatingStatus, openingHours, establishedYear, category, amenities, era, highlights, nearby notes, and translations) strictly in fluent ${langName} (ZERO English descriptions when ${langName} is not English), keeping Greek alphabet script in greekName/greekTitle/greek fields and English script ONLY in englishName.
7. Reference today's date (${liveDateString}) naturally in the summary.`;

        try {
          const directResult = await callGeminiWithFallback(ai, {
            models: ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'],
            contents: directPrompt,
            responseSchema: MATCHMAKER_RESPONSE_SCHEMA,
            maxPasses: 1,
            totalBudgetMs: Math.max(14000, 22000 - (Date.now() - recommendStartMs)),
            perAttemptTimeoutMs: 18000,
          });
          parsedData = extractAndParseJSON(directResult.text);
        } catch (modelErr: any) {
          console.warn('[RECOMMEND CASCADE FALLBACK]', modelErr?.message || modelErr);
        }
      }

      // If Gemini responded in English despite a non-English target (e.g. Arabic/Greek), auto-translate the whole result
      if (
        parsedData &&
        Array.isArray(parsedData.tavernas) &&
        parsedData.tavernas.length > 0 &&
        needsLanguageTranslation(parsedData, langName) &&
        Date.now() - recommendStartMs < 19000
      ) {
        try {
          const txResult = await callGeminiWithFallback(ai, {
            models: ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'],
            contents: `Translate ALL human-readable fields ("summary", "name", "title", "region", "location", "category", "era", "description", "signatureDishes", "atmosphere", "insiderTip", "operatingStatus", "openingHours", "establishedYear", "amenities", "highlights", "bestTimeToVisit", "nearbyTavernaSuggestion", "nearbyHotels", "nearbyRestaurants", "ingredients", "dietary", "regionOfOrigin", "pairingDrink", "whyVisit", "translation", "meaning") into fluent, natural ${langName}. Keep ALL JSON keys, "id", "rank", "rating", "priceLevel", "englishName", "greekName", "greekTitle", "greek", "phonetic", "officialWebsite", and "bookingUrl" intact:\n\n${JSON.stringify(parsedData)}`,
            maxPasses: 1,
            totalBudgetMs: 8000,
          });
          const txParsed = extractAndParseJSON(txResult.text);
          if (txParsed && Array.isArray(txParsed.tavernas) && txParsed.tavernas.length > 0) {
            parsedData = {
              ...parsedData,
              ...txParsed,
            };
          }
        } catch (txErr: any) {
          console.warn('[RECOMMEND LANGUAGE REPAIR SKIPPED]', txErr?.message || txErr);
        }
      }
    }

    // Emergency real-data Wikipedia + GeoSearch fallback whenever ALL Gemini free-tier models are exhausted
    if (!parsedData || !Array.isArray(parsedData.tavernas) || parsedData.tavernas.length === 0) {
      usedWikipediaFallback = true;
      const wikiResult = await buildLiveWikipediaGreeceFallback({
        city: targetCity,
        foodType: targetFood,
        langCode: String(language || 'en'),
        liveDateString,
        atmosphere: atmosphere === 'any' ? '' : targetAtmosphere,
      });
      if (Array.isArray(wikiResult.groundingSources) && wikiResult.groundingSources.length > 0) {
        groundingSources.push(...wikiResult.groundingSources);
      }
      if (Array.isArray((wikiResult as any).livePool) && liveOsmPool.length === 0) {
        liveOsmPool = (wikiResult as any).livePool;
      }
      const { livePool: _ignoredLivePool, ...cleanWikiResult } = wikiResult as any;
      parsedData = cleanWikiResult;
    }

    const sortByRankThenRating = (items: any[]) =>
      [...items].sort((a, b) => {
        const ra = typeof a.rank === 'number' ? a.rank : 999;
        const rb = typeof b.rank === 'number' ? b.rank : 999;
        if (ra !== rb) return ra - rb;
        return (Number(b.rating) || 0) - (Number(a.rating) || 0);
      });

    const rawTavernas = sortByRankThenRating(parsedData.tavernas || []);
    const rawHotels = sortByRankThenRating(parsedData.hotels || []);
    const rawSites = sortByRankThenRating(parsedData.archaeologicalSites || []);
    const rawDishes = sortByRankThenRating(parsedData.dishes || []);
    const rawGems = sortByRankThenRating(parsedData.hiddenGems || []);

    // Resolve ONLY real, verified place-specific & dish-specific photographs (Tier 1 + Gemini Search Grounding) + coordinates
    const rawItemsForPhotos: PhotoResolutionDescriptor[] = [
      ...rawTavernas.map((t: any, idx: number) => ({
        uidKey: `t-${idx}`,
        kind: 'taverna' as const,
        name: String(t.name || ''),
        englishName: String(t.englishName || t.name || ''),
        greekName: String(t.greekName || ''),
        region: targetCity,
        officialWebsite: sanitizeHttpUrl(t.officialWebsite),
        bookingUrl: sanitizeHttpUrl(t.bookingUrl),
        extraContext: 'taverna restaurant',
        isDish: false,
        preExistingUrl: t.imageUrl && isCleanPhotoUrl(t.imageUrl) ? String(t.imageUrl) : '',
      })),
      ...rawHotels.map((h: any, idx: number) => ({
        uidKey: `h-${idx}`,
        kind: 'hotel' as const,
        name: String(h.name || ''),
        englishName: String(h.englishName || h.name || ''),
        greekName: String(h.greekName || ''),
        region: targetCity,
        officialWebsite: sanitizeHttpUrl(h.officialWebsite),
        bookingUrl: sanitizeHttpUrl(h.bookingUrl),
        extraContext: 'hotel boutique',
        isDish: false,
        preExistingUrl: h.imageUrl && isCleanPhotoUrl(h.imageUrl) ? String(h.imageUrl) : '',
      })),
      ...rawSites.map((a: any, idx: number) => ({
        uidKey: `a-${idx}`,
        kind: 'site' as const,
        name: String(a.name || ''),
        englishName: String(a.englishName || a.name || ''),
        greekName: String(a.greekName || ''),
        region: targetCity,
        officialWebsite: sanitizeHttpUrl(a.officialWebsite),
        bookingUrl: sanitizeHttpUrl(a.bookingUrl),
        extraContext: 'archaeological site',
        isDish: false,
        preExistingUrl: a.imageUrl && isCleanPhotoUrl(a.imageUrl) ? String(a.imageUrl) : '',
      })),
      ...rawDishes.map((d: any, idx: number) => ({
        uidKey: `d-${idx}`,
        kind: 'dish' as const,
        name: String(d.name || ''),
        englishName: String(d.englishName || d.name || ''),
        greekName: String(d.greekName || ''),
        region: String(d.regionOfOrigin || ''),
        officialWebsite: '',
        bookingUrl: '',
        extraContext: 'Greek dish food',
        isDish: true,
        preExistingUrl: d.imageUrl && isCleanPhotoUrl(d.imageUrl) ? String(d.imageUrl) : '',
      })),
      ...rawGems.map((g: any, idx: number) => ({
        uidKey: `g-${idx}`,
        kind: 'gem' as const,
        name: String(g.title || ''),
        englishName: String(g.englishName || g.title || ''),
        greekName: String(g.greekTitle || ''),
        region: targetCity,
        officialWebsite: sanitizeHttpUrl(g.officialWebsite),
        bookingUrl: sanitizeHttpUrl(g.bookingUrl),
        extraContext: 'scenic landmark',
        isDish: false,
        preExistingUrl: g.imageUrl && isCleanPhotoUrl(g.imageUrl) ? String(g.imageUrl) : '',
      })),
    ];

    // Step A: Collect Tier-1 candidates & Coordinates concurrently across all items
    const [tier1Lists, tavernaCoordsList, hotelCoordsList, siteCoordsList, gemCoordsList] = await Promise.all([
      Promise.all(
        rawItemsForPhotos.map((desc) =>
          desc.preExistingUrl
            ? Promise.resolve([desc.preExistingUrl])
            : collectTier1PhotoCandidatesWithBudget({
                englishName: desc.englishName,
                name: desc.name,
                greekName: desc.greekName,
                region: desc.region,
                officialWebsite: desc.officialWebsite,
                bookingUrl: desc.bookingUrl,
                groundingSources,
                extraContext: desc.extraContext,
                isDish: desc.isDish,
              })
        )
      ),
      Promise.all(
        rawTavernas.map((t: any) =>
          isValidGreeceCoords(t.coordinates?.lat, t.coordinates?.lng)
            ? Promise.resolve(t.coordinates)
            : resolvePlaceCoordinatesWithBudget({
                englishName: t.englishName,
                name: t.name,
                region: t.region || targetCity,
                cityCoord: targetCityCoord,
                livePool: liveOsmPool,
              })
        )
      ),
      Promise.all(
        rawHotels.map((h: any) =>
          isValidGreeceCoords(h.coordinates?.lat, h.coordinates?.lng)
            ? Promise.resolve(h.coordinates)
            : resolvePlaceCoordinatesWithBudget({
                englishName: h.englishName,
                name: h.name,
                region: h.region || targetCity,
                cityCoord: targetCityCoord,
                livePool: liveOsmPool,
              })
        )
      ),
      Promise.all(
        rawSites.map((a: any) =>
          isValidGreeceCoords(a.coordinates?.lat, a.coordinates?.lng)
            ? Promise.resolve(a.coordinates)
            : resolvePlaceCoordinatesWithBudget({
                englishName: a.englishName,
                name: a.name,
                region: a.region || targetCity,
                cityCoord: targetCityCoord,
                livePool: liveOsmPool,
              })
        )
      ),
      Promise.all(
        rawGems.map((g: any) =>
          isValidGreeceCoords(g.coordinates?.lat, g.coordinates?.lng)
            ? Promise.resolve(g.coordinates)
            : resolvePlaceCoordinatesWithBudget({
                englishName: g.englishName,
                name: g.title,
                region: g.region || targetCity,
                cityCoord: targetCityCoord,
                livePool: liveOsmPool,
              })
        )
      ),
    ]);

    // Step B: For any items that still have NO valid unused photo candidate, let Gemini Google Search Grounding locate real pages & photos
    const tier1ByKey = new Map<string, string[]>();
    const itemsNeedingGeminiPhoto: PhotoResolutionDescriptor[] = [];
    rawItemsForPhotos.forEach((desc, i) => {
      const cands = tier1Lists[i] || [];
      tier1ByKey.set(desc.uidKey, cands);
      const hasUnused = cands.some((u) => {
        const k = canonicalPhotoKey(u);
        return k && !clientAvoidPhotoKeys.has(k);
      });
      if (!hasUnused) {
        itemsNeedingGeminiPhoto.push(desc);
      }
    });

    const geminiPhotoMap =
      itemsNeedingGeminiPhoto.length > 0 && geminiClient
        ? await resolveMissingPhotosWithGemini({
            ai: geminiClient,
            items: itemsNeedingGeminiPhoto,
            targetCity,
            groundingSources,
          })
        : new Map<string, { candidates: string[]; officialUrl?: string }>();

    // Step C: Atomically assign strictly unique real photos (zero duplicates within result OR against previous session photos)
    const usedImageKeys = new Set<string>();
    const pickUniqueForKey = (uidKey: string): { imageUrl: string; discoveredSite?: string } => {
      const t1 = tier1ByKey.get(uidKey) || [];
      const gem = geminiPhotoMap.get(uidKey);
      const combined = [...t1, ...(gem?.candidates || [])];
      const imageUrl = claimUniquePhotoFromCandidates(combined, usedImageKeys, clientAvoidPhotoKeys);
      return { imageUrl, discoveredSite: gem?.officialUrl };
    };

    const tavernas = rawTavernas.map((t: any, idx: number) => {
      const { imageUrl, discoveredSite } = pickUniqueForKey(`t-${idx}`);
      const officialWebsite = sanitizeHttpUrl(t.officialWebsite) || discoveredSite || '';
      const bookingUrl = sanitizeHttpUrl(t.bookingUrl);
      return {
        ...t,
        id: t.id || `t-${idx + 1}`,
        rank: idx + 1,
        priceLevel: t.priceLevel === '€' || t.priceLevel === '€€€' ? t.priceLevel : '€€',
        rating: typeof t.rating === 'number' ? t.rating : 4.8,
        officialWebsite,
        bookingUrl,
        imageUrl,
        coordinates: tavernaCoordsList[idx],
      };
    });

    const hotels = rawHotels.map((h: any, idx: number) => {
      const { imageUrl, discoveredSite } = pickUniqueForKey(`h-${idx}`);
      const officialWebsite = sanitizeHttpUrl(h.officialWebsite) || discoveredSite || '';
      const bookingUrl = sanitizeHttpUrl(h.bookingUrl);
      return {
        ...h,
        id: h.id || `h-${idx + 1}`,
        rank: idx + 1,
        priceLevel: h.priceLevel === '€' || h.priceLevel === '€€€' ? h.priceLevel : '€€',
        rating: typeof h.rating === 'number' ? h.rating : 4.7,
        officialWebsite,
        bookingUrl,
        imageUrl,
        coordinates: hotelCoordsList[idx],
      };
    });

    const archaeologicalSites = rawSites.map((a: any, idx: number) => {
      const { imageUrl, discoveredSite } = pickUniqueForKey(`a-${idx}`);
      const officialWebsite = sanitizeHttpUrl(a.officialWebsite) || discoveredSite || '';
      const bookingUrl = sanitizeHttpUrl(a.bookingUrl);
      return {
        ...a,
        id: a.id || `a-${idx + 1}`,
        rank: idx + 1,
        officialWebsite,
        bookingUrl,
        imageUrl,
        coordinates: siteCoordsList[idx],
      };
    });

    const dishes = rawDishes.map((d: any, idx: number) => {
      const { imageUrl } = pickUniqueForKey(`d-${idx}`);
      return {
        ...d,
        id: d.id || `d-${idx + 1}`,
        rank: idx + 1,
        imageUrl,
      };
    });

    const hiddenGems = rawGems.map((g: any, idx: number) => {
      const { imageUrl, discoveredSite } = pickUniqueForKey(`g-${idx}`);
      const officialWebsite = sanitizeHttpUrl(g.officialWebsite) || discoveredSite || '';
      const bookingUrl = sanitizeHttpUrl(g.bookingUrl);
      return {
        ...g,
        id: g.id || `g-${idx + 1}`,
        rank: idx + 1,
        officialWebsite,
        bookingUrl,
        imageUrl,
        coordinates: gemCoordsList[idx],
      };
    });

    const responsePayload = {
      ...parsedData,
      tavernas,
      hotels,
      archaeologicalSites,
      dishes,
      hiddenGems,
      guideCategory,
      groundingSources,
      searchedAt: now.toISOString(),
    };

    // Cache live AI answers for 60m; cache emergency fallback only briefly (60s) so live AI resumes immediately
    setInTtlCache(
      serverRecommendCache,
      recommendCacheKey,
      responsePayload,
      usedWikipediaFallback ? 60 * 1000 : 60 * 60 * 1000,
      80
    );

    const trialRemainingAfter = access.consumeTrial ? access.consumeTrial() : undefined;

    if (activeSession) {
      const updatedUser = consumeGuestSearchQuota(req, res, activeSession);
      return res.json({
        ...responsePayload,
        ...(trialRemainingAfter !== undefined ? { trialInfo: { searchesRemaining: trialRemainingAfter } } : {}),
        sessionMeta: {
          user: updatedUser,
        },
      });
    }

    return res.json({
      ...responsePayload,
      ...(trialRemainingAfter !== undefined ? { trialInfo: { searchesRemaining: trialRemainingAfter } } : {}),
    });
  } catch (err: any) {
    console.error('[RECOMMEND ERROR]', err);
    return res.status(500).json({
      error: 'Live search could not be completed right now. Please try again shortly.',
    });
  }
});

// Universal Full-Page & Dynamic Search Result Translation Endpoint (does NOT consume search quota)
app.post('/api/translate', translatorLimiter, async (req: Request, res: Response) => {
  const { targetLanguage = 'English', mode = 'result', payload } = req.body || {};

  if (!payload || typeof payload !== 'object') {
    return res.status(400).json({ error: 'Valid translation payload is required.' });
  }

  const serialized = JSON.stringify(payload);
  if (serialized.length > 140000) {
    return res.status(413).json({ error: 'Translation payload exceeds allowed size.' });
  }

  const langName = resolveLanguageName(targetLanguage);
  const cacheKey = makeCacheKey({ mode, langName, serialized });
  const cached = getFromTtlCache(serverTranslateCache, cacheKey);
  if (cached) {
    return res.json({ translated: cached });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.json({ translated: payload, quotaLimited: true });
  }

  const ai = createServerGeminiClient(apiKey, 'v1beta', 22000);

  let rules = '';
  if (mode === 'ui') {
    rules = `Translate EVERY string value inside this UI localization JSON object into fluent, natural ${langName}.
- Keep ALL JSON object keys strictly identical to the input.
- Keep placeholder tokens like "{count}" and brand names ("AEGEA", "Sharif Hamad", "Google", "Google Maps", "GDPR") and email addresses intact.
- Keep currency numbers (€5, €50, €9.99, €49) intact.`;
  } else if (mode === 'curated') {
    rules = `Translate the descriptive text fields of every item in this Greek curated guide array into fluent, natural ${langName}.
- Keep EVERY JSON key, array order, and length strictly identical.
- DO NOT translate or alter: "id", "region", "dietary", "imageUrl", "greekName", "greekTitle", "pronunciation", "rating", "priceLevel", "coordinates", "officialWebsite".
- Translate: "name", "title", "location", "description", "signatureDishes", "atmosphere", "insiderTip", "ingredients", "regionOfOrigin", "pairingDrink", "whyVisit", "bestTimeToVisit", "nearbyTavernaSuggestion".`;
  } else if (mode === 'itinerary') {
    rules = `Translate EVERY human-readable field inside this travel itinerary JSON object into fluent, natural ${langName}.
- Keep ALL JSON keys and "dayNumber" values identical.`;
  } else {
    rules = `Translate EVERY human-readable text field in this Greece travel & culinary guide JSON object into fluent, natural ${langName} so there is zero untranslated leftover text from the previous language.
- Keep ALL JSON keys, array structures, and item ordering strictly identical.
- DO NOT alter or translate: "id", "rank", "rating", "priceLevel", "englishName", "greekName", "greekTitle", "greek", "phonetic", "officialWebsite", "bookingUrl", "imageUrl", "coordinates", "guideCategory", "searchedAt", "groundingSources".
- Translate thoroughly into ${langName}: "summary", "name", "title", "region", "location", "category", "era", "description", "signatureDishes", "atmosphere", "insiderTip", "operatingStatus", "openingHours", "establishedYear", "amenities", "highlights", "bestTimeToVisit", "nearbyTavernaSuggestion", "nearbyHotels" ("distance", "note"), "nearbyRestaurants" ("type", "distance", "specialty"), "ingredients", "dietary", "regionOfOrigin", "pairingDrink", "whyVisit", "translation", "meaning".`;
  }

  try {
    const isArrayPayload = Array.isArray(payload);
    const wrappedInput = isArrayPayload ? JSON.stringify({ items: payload }) : serialized;
    const result = await callGeminiWithFallback(ai, {
      models: ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'],
      contents: `${rules}\n\nRespond ONLY with valid JSON matching the exact shape of this input:\n${wrappedInput}`,
      maxPasses: 2,
      totalBudgetMs: 26000,
      perAttemptTimeoutMs: 15000,
    });

    const parsedRaw = extractAndParseJSON(result.text || '{}');
    const parsedTranslated = isArrayPayload
      ? Array.isArray(parsedRaw)
        ? parsedRaw
        : Array.isArray(parsedRaw?.items)
        ? parsedRaw.items
        : null
      : parsedRaw;

    if (!parsedTranslated) {
      return res.json({ translated: payload, quotaLimited: true });
    }

    // Re-merge immutable non-translatable fields on search results so URLs, photos & rankings stay exact
    if (mode === 'result' && !isArrayPayload) {
      const mergeCollection = (origArr: any[] = [], txArr: any[] = []) =>
        origArr.map((orig, idx) => {
          const tx = txArr[idx] || {};
          return {
            ...orig,
            ...tx,
            id: orig.id,
            rank: orig.rank,
            rating: orig.rating,
            priceLevel: orig.priceLevel,
            englishName: orig.englishName,
            greekName: orig.greekName ?? tx.greekName,
            greekTitle: orig.greekTitle ?? tx.greekTitle,
            officialWebsite: orig.officialWebsite ?? '',
            bookingUrl: orig.bookingUrl ?? '',
            imageUrl: orig.imageUrl ?? '',
            coordinates: orig.coordinates,
          };
        });

      const mergedResult = {
        ...payload,
        ...parsedTranslated,
        guideCategory: payload.guideCategory,
        groundingSources: payload.groundingSources,
        searchedAt: payload.searchedAt,
        tavernas: mergeCollection(payload.tavernas, parsedTranslated.tavernas),
        hotels: mergeCollection(payload.hotels, parsedTranslated.hotels),
        archaeologicalSites: mergeCollection(payload.archaeologicalSites, parsedTranslated.archaeologicalSites),
        dishes: mergeCollection(payload.dishes, parsedTranslated.dishes),
        hiddenGems: mergeCollection(payload.hiddenGems, parsedTranslated.hiddenGems),
        localPhrases: (payload.localPhrases || []).map((origP: any, idx: number) => ({
          ...origP,
          ...(parsedTranslated.localPhrases?.[idx] || {}),
          greek: origP.greek,
          phonetic: origP.phonetic,
        })),
      };
      if (needsLanguageTranslation(mergedResult, langName)) {
        return res.json({ translated: payload, quotaLimited: true });
      }
      setInTtlCache(serverTranslateCache, cacheKey, mergedResult, 24 * 60 * 60 * 1000, 300);
      return res.json({ translated: mergedResult });
    }

    if (mode === 'curated' && isArrayPayload && Array.isArray(parsedTranslated)) {
      const mergedArray = payload.map((orig: any, idx: number) => ({
        ...orig,
        ...(parsedTranslated[idx] || {}),
        id: orig.id,
        region: orig.region,
        dietary: orig.dietary,
        imageUrl: orig.imageUrl,
        greekName: orig.greekName,
        greekTitle: orig.greekTitle,
        pronunciation: orig.pronunciation,
        rating: orig.rating,
        priceLevel: orig.priceLevel,
        coordinates: orig.coordinates,
      }));
      setInTtlCache(serverTranslateCache, cacheKey, mergedArray, 24 * 60 * 60 * 1000, 300);
      return res.json({ translated: mergedArray });
    }

    setInTtlCache(serverTranslateCache, cacheKey, parsedTranslated, 24 * 60 * 60 * 1000, 300);
    return res.json({ translated: parsedTranslated });
  } catch (err: any) {
    console.warn('[TRANSLATE FALLBACK]', err?.message || err);
    // Graceful degradation instead of HTTP 502 error toast during free-tier quota spikes
    return res.json({ translated: payload, quotaLimited: true });
  }
});

// VIP Greece Itinerary Generator Endpoint (1-Day Today Only or 7-Day Week Plan, Requires Paid Subscription or Admin)
app.post('/api/itinerary', aiRecommendLimiter, requireSameOriginOrHeader, async (req: Request, res: Response) => {
  const access = await resolvePaidFeatureAccess(req, 'itinerary');
  if (!access.allowed) {
    return res.status(access.status || 403).json({
      error: access.error,
      approvalRequired: true,
      subscriptionRequired: true,
      approvalStatus: access.approvalStatus || 'pending',
    });
  }

  const {
    city = 'Athens',
    foodType = 'Traditional Greek Cuisine',
    language = 'en',
    durationDays: rawDuration = 7,
    guideResult,
    healthProfile: rawItinHealth,
  } = req.body || {};
  if (!guideResult) {
    return res.status(400).json({ error: 'Search results are required to generate a trip plan.' });
  }

  const durationDays = Math.max(1, Math.min(14, Math.round(Number(rawDuration) || 7)));

  const sessionHealth = securityStore.healthProfiles?.[access.trialId];
  const bodyItinHealth = rawItinHealth ? sanitizeHealthProfile(rawItinHealth) : null;
  const effectiveHealth =
    bodyItinHealth && (bodyItinHealth.conditions.length > 0 || bodyItinHealth.allergiesOrNotes)
      ? bodyItinHealth
      : sessionHealth || { conditions: [], allergiesOrNotes: '', updatedAt: '' };
  const healthPromptBlock = buildHealthPromptBlock(effectiveHealth);

  // Always fetch real regional dining venues for the selected Greek city/island
  const liveCtx = await gatherLiveWebGrounding({
    city,
    foodType,
  }).catch(() => ({ liveDining: [] as LiveOsmVenue[], liveHotels: [], liveSites: [], liveSources: [], contextDigest: '' }));

  const apiKey = process.env.GEMINI_API_KEY;
  const langName = resolveLanguageName(language);

  const fallbackItinerary = buildDeterministicItinerary({
    city,
    foodType,
    langCode: String(language || 'en'),
    guideResult,
    durationDays,
    liveDining: liveCtx.liveDining,
  });

  if (apiKey) {
    const ai = createServerGeminiClient(apiKey, 'v1beta', 28000);

    const condensedContext = {
      tavernas: (guideResult.tavernas || []).slice(0, 6).map((x: any) => `${x.name} (${x.location})`),
      liveRegionalDining: liveCtx.liveDining.slice(0, 8).map((v) => `${v.name} (${v.category}, ${v.location})`),
      hotels: (guideResult.hotels || []).slice(0, 4).map((x: any) => `${x.name} (${x.priceLevel})`),
      sites: (guideResult.archaeologicalSites || []).slice(0, 5).map((x: any) => `${x.name} (${x.bestTimeToVisit})`),
      gems: (guideResult.hiddenGems || []).slice(0, 4).map((x: any) => x.title),
      dishes: (guideResult.dishes || []).slice(0, 5).map((x: any) => x.name),
    };

    try {
      const scopeText =
        durationDays === 1
          ? `1-Day ("Today Only" single-day) VIP Travel & Culinary Plan`
          : `${durationDays}-Day (${durationDays === 7 ? 'Full 1-Week' : `${durationDays} Days`}) VIP Travel & Culinary Plan`;

      const prompt = `Create a cohesive, practical ${scopeText} for "${city}" tailored to "${foodType}".
CRITICAL REQUIREMENT: Generate EXACTLY ${durationDays} day(s) in "days" array.
For EVERY SINGLE DAY and EVERY MEAL (Breakfast "breakfastSpot", Lunch "lunchTaverna", and Dinner inside "dinnerAndStay"), you MUST recommend a REAL, NAMED, currently operating restaurant, café, bakery, or taverna specifically located in "${city}" (preferring the verified venues below and in the live regional directory):
${JSON.stringify(condensedContext)}
${healthPromptBlock}

Requirements:
- Write EVERY single text field in fluent, natural ${langName}.
- Never leave meal venues generic; ALWAYS specify the real restaurant/bakery/taverna name + neighborhood in "${city}" and what to eat there.
- Organize each day with logical geographical flow in "${city}", specific recommended dishes, realistic timing for visits, sunset hidden gems, evening hotel stay context, and realistic Euro (€) daily budget estimates.`;

      const result = await callGeminiWithFallback(ai, {
        models: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
        contents: prompt,
        responseSchema: ITINERARY_RESPONSE_SCHEMA,
        maxPasses: 1,
        totalBudgetMs: 24000,
        perAttemptTimeoutMs: 22000,
      });

      const itinerary = extractAndParseJSON(result.text || '{}');
      if (itinerary && Array.isArray(itinerary.days) && itinerary.days.length > 0) {
        const normalizedDays = itinerary.days.slice(0, durationDays).map((d: any, idx: number) => ({
          ...d,
          dayNumber: idx + 1,
          breakfastSpot:
            String(d?.breakfastSpot || '').trim() ||
            fallbackItinerary.days[idx]?.breakfastSpot ||
            liveCtx.liveDining[idx % Math.max(1, liveCtx.liveDining.length)]?.name ||
            `${city} Bakery & Café`,
        }));
        return res.json({
          itinerary: {
            ...itinerary,
            city: itinerary.city || city,
            days: normalizedDays,
          },
        });
      }
    } catch (err: any) {
      console.log('[ITINERARY FALLBACK]', err?.message || err);
    }
  }

  return res.json({ itinerary: fallbackItinerary, quotaFallback: true });
});

// Health & Weight-Goal Trip Planner + Grounded Web Search Endpoint (Requires +€3/mo Add-on or Free Unlimited Admin)
app.post('/api/wellness-plan', aiRecommendLimiter, requireSameOriginOrHeader, async (req: Request, res: Response) => {
  const access = await resolvePaidFeatureAccess(req, 'wellness');
  if (!access.allowed) {
    return res.status(access.status || 403).json({
      error: access.error,
      approvalRequired: true,
      wellnessAddonRequired: Boolean(access.wellnessAddonRequired),
      approvalStatus: access.approvalStatus || 'pending',
    });
  }

  const {
    destination = 'Athens',
    goalType: rawGoal = 'weight_loss',
    durationDays: rawDays = 7,
    currentWeightKg: rawWeight = 75,
    targetWeightKg: rawTargetWeight,
    dailyCalorieTarget: rawCalorieTarget,
    activityLevel: rawActivity = 'moderate',
    customGoalNotes = '',
    language = 'en',
    healthProfile: rawHealth,
  } = req.body || {};

  const goalType: 'weight_loss' | 'weight_gain' | 'health_maintenance' =
    rawGoal === 'weight_gain' || rawGoal === 'health_maintenance' ? rawGoal : 'weight_loss';
  const activityLevel: 'light' | 'moderate' | 'active' =
    rawActivity === 'light' || rawActivity === 'active' ? rawActivity : 'moderate';
  const durationDays = Math.max(1, Math.min(14, Math.round(Number(rawDays) || 7)));
  const currentWeightKg = Math.max(35, Math.min(240, Number(rawWeight) || 75));
  const targetWeightKg =
    rawTargetWeight !== undefined && rawTargetWeight !== '' && Number.isFinite(Number(rawTargetWeight))
      ? Math.max(35, Math.min(240, Number(rawTargetWeight)))
      : undefined;
  const dailyCalorieTarget =
    rawCalorieTarget !== undefined && rawCalorieTarget !== '' && Number.isFinite(Number(rawCalorieTarget))
      ? Math.max(1100, Math.min(4500, Math.round(Number(rawCalorieTarget))))
      : undefined;

  const cleanDestination = String(destination || 'Athens').trim().slice(0, 120) || 'Athens';
  const cleanNotes = String(customGoalNotes || '').trim().slice(0, 400);
  const langName = resolveLanguageName(language);

  const sessionHealth = securityStore.healthProfiles?.[access.trialId];
  const bodyHealth = rawHealth ? sanitizeHealthProfile(rawHealth) : null;
  const effectiveHealth =
    bodyHealth && (bodyHealth.conditions.length > 0 || bodyHealth.allergiesOrNotes)
      ? bodyHealth
      : sessionHealth || { conditions: [], allergiesOrNotes: '', updatedAt: '' };
  const healthPromptBlock = buildHealthPromptBlock(effectiveHealth);

  // Fetch verified local restaurants, bakeries, cafés, and landmarks specifically in the selected region
  const liveCtx = await gatherLiveWebGrounding({
    city: cleanDestination,
    foodType: goalType === 'weight_loss' ? 'seafood healthy grilled' : 'traditional greek taverna',
    prompt: `${cleanNotes} ${effectiveHealth.conditions.join(' ')}`,
  }).catch(() => ({
    liveDining: [] as LiveOsmVenue[],
    liveHotels: [] as LiveOsmVenue[],
    liveSites: [] as LiveOsmVenue[],
    liveSources: [] as Array<{ title: string; uri: string }>,
    contextDigest: '',
  }));

  const baseline = computeWellnessBaselines({
    goalType,
    durationDays,
    currentWeightKg,
    dailyCalorieTarget,
    activityLevel,
  });

  const goalDescription =
    goalType === 'weight_loss'
      ? `WEIGHT LOSS / FAT BURN PLAN (calorie deficit around ${baseline.intake} kcal/day, expected weight change ~${baseline.tripKg} kg / ${baseline.tripPct}% over ${durationDays} days)`
      : goalType === 'weight_gain'
      ? `HEALTHY WEIGHT GAIN / LEAN MUSCLE SURPLUS PLAN (calorie surplus around ${baseline.intake} kcal/day, expected weight change ~+${baseline.tripKg} kg / +${baseline.tripPct}% over ${durationDays} days)`
      : `MEDICAL & HEALTH CONDITION MAINTENANCE PLAN (balanced energy around ${baseline.intake} kcal/day tailored to health safety)`;

  const apiKey = process.env.GEMINI_API_KEY;
  const groundingSources: Array<{ title: string; uri: string }> = [];
  let parsedPlan: any = null;
  const startMs = Date.now();

  if (apiKey) {
    const ai = createServerGeminiClient(apiKey, 'v1beta', 28000);

    const searchPrompt = `Search the web for real, currently open healthy restaurants, bakeries, cafés, traditional Greek tavernas, walkable landmarks, beaches/parks, and local dishes in "${cleanDestination}, Greece" to build a complete ${durationDays}-day Travel + Nutrition Schedule (${durationDays === 1 ? 'TODAY ONLY single-day plan' : `${durationDays}-day plan`}).

LIVE VERIFIED DINING & LANDMARK DIRECTORY FOR ${cleanDestination.toUpperCase()}:
${liveCtx.contextDigest || `Focus exclusively on real open dining venues and landmarks in ${cleanDestination}, Greece.`}

USER GOAL & PROFILE:
- Destination in Greece: ${cleanDestination}
- Plan Scope: EXACTLY ${durationDays} day(s)
- Primary Objective: ${goalDescription}
- Current Weight: ${currentWeightKg} kg${targetWeightKg ? ` · Target Weight: ${targetWeightKg} kg` : ''}
- Activity Level: ${activityLevel} (approx active burn ${baseline.activeBurn} kcal/day)
- Target Daily Calorie Intake: ~${baseline.intake} kcal/day
${cleanNotes ? `- Additional User Preference: ${cleanNotes}` : ''}
${healthPromptBlock}

REQUIRED DELIVERABLE (OUTPUT PURE VALID JSON ONLY):
Generate EXACTLY ${durationDays} day(s) in "days" where EVERY day has:
1. Real named places in ${cleanDestination}, Greece for morning, afternoon, and evening activities suited to the health profile & activity level.
2. Specific 4 meals per day (Breakfast, Lunch, Snack, Dinner) where "venueOrSetting" MUST name a REAL restaurant, café, bakery, or taverna specifically located in "${cleanDestination}" (with neighborhood/street when available — never generic phrases), plus authentic Greek dishes tailored to the goal & health conditions, exact portion guides, realistic calories, protein/carb/fat grams, and health benefit note.
3. Exact "totalDailyCalories" matching the sum of the day's meals, plus hydration liters and step goal.
4. Expected weight change calculations ("expectedTripWeightChangeKg", "expectedTripWeightChangePercent", "projectedMonthlyChangeKg", "projectedMonthlyChangePercent") consistent with the caloric balance (${baseline.netDelta} kcal/day net vs maintenance).
5. Write ALL human-readable fields in fluent, natural ${langName} (keep "greekDishName" in genuine Greek script alongside localized "dishName").
6. Include a clear "medicalSafetyNote" disclaimer.`;

    // Step 1: Grounded Web Search pass
    let rawGroundedText = '';
    if (Date.now() >= searchGroundingCooldownUntil) {
      const groundedModels = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'].filter((m) => isModelAvailable(m));
      for (const gModel of groundedModels) {
        try {
          const cfg: any = { tools: [{ googleSearch: {} }] };
          if (gModel === 'gemini-4-hydrogen') {
            cfg.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
          }
          const gRes = await withPromiseTimeout(
            ai.models.generateContent({
              model: gModel,
              contents: searchPrompt,
              config: cfg,
            }),
            16000,
            `wellness-grounding-${gModel}`
          );
          rawGroundedText = gRes.text || '';
          const chunks = gRes.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
          const seenUris = new Set<string>();
          for (const chunk of chunks as any[]) {
            const uri = sanitizeHttpUrl(String(chunk?.web?.uri || ''));
            const title = String(chunk?.web?.title || '').trim();
            if (uri && !seenUris.has(uri)) {
              seenUris.add(uri);
              groundingSources.push({ title: title || uri, uri });
            }
          }
          if (rawGroundedText.trim()) break;
        } catch (err: any) {
          if (isQuotaError(err)) {
            console.log(`[WELLNESS GROUNDING QUOTA] ${gModel}: falling back to structured generation.`);
            continue;
          }
          if (isTransientRetryableError(err)) {
            markModelTemporarilyBusy(gModel);
            continue;
          }
        }
      }
    }

    if (rawGroundedText) {
      try {
        const directParsed = extractAndParseJSON(rawGroundedText);
        if (directParsed && Array.isArray(directParsed.days) && directParsed.days.length > 0) {
          parsedPlan = directParsed;
        }
      } catch {
        parsedPlan = null;
      }

      if (!parsedPlan && Date.now() - startMs < 24000) {
        try {
          const structured = await callGeminiWithFallback(ai, {
            models: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
            contents: `Convert this researched ${durationDays}-day Greece wellness & nutrition trip plan into strict valid JSON matching the schema in fluent ${langName}. Preserve every real place, restaurant/venue name in ${cleanDestination}, dish, and calorie calculation:\n\n${rawGroundedText}`,
            responseSchema: WELLNESS_PLAN_RESPONSE_SCHEMA,
            maxPasses: 1,
            totalBudgetMs: 16000,
            perAttemptTimeoutMs: 14000,
          });
          parsedPlan = extractAndParseJSON(structured.text || '{}');
        } catch {
          parsedPlan = null;
        }
      }
    }

    // Step 2: Structured schema generation fallback if web-grounded output wasn't ready
    if (!parsedPlan || !Array.isArray(parsedPlan.days) || parsedPlan.days.length === 0) {
      try {
        const directStructured = await callGeminiWithFallback(ai, {
          models: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
          contents: searchPrompt,
          responseSchema: WELLNESS_PLAN_RESPONSE_SCHEMA,
          maxPasses: 2,
          totalBudgetMs: 22000,
          perAttemptTimeoutMs: 15000,
        });
        parsedPlan = extractAndParseJSON(directStructured.text || '{}');
      } catch (err: any) {
        console.log('[WELLNESS SCHEMA FALLBACK]', err?.message || err);
      }
    }
  }

  const fallbackPlan = buildDeterministicWellnessPlan({
    destination: cleanDestination,
    goalType,
    durationDays,
    currentWeightKg,
    dailyCalorieTarget,
    activityLevel,
    langCode: String(language || 'en'),
    conditions: effectiveHealth.conditions,
    liveDining: liveCtx.liveDining,
    liveSites: liveCtx.liveSites,
  });

  // Merge verified live directory sources with Google Search grounding links
  const combinedSources = [...groundingSources];
  const seenCombined = new Set(combinedSources.map((s) => s.uri));
  for (const ls of liveCtx.liveSources || []) {
    if (ls.uri && !seenCombined.has(ls.uri)) {
      seenCombined.add(ls.uri);
      combinedSources.push(ls);
    }
  }

  const rawDaysList =
    parsedPlan && Array.isArray(parsedPlan.days) && parsedPlan.days.length > 0
      ? parsedPlan.days.slice(0, durationDays).map((day: any, dIdx: number) => {
          const fbDay = fallbackPlan.days[dIdx] || fallbackPlan.days[0];
          const meals = (Array.isArray(day?.meals) && day.meals.length > 0 ? day.meals : fbDay?.meals || []).map(
            (meal: any, mIdx: number) => {
              const fbMeal = fbDay?.meals?.[mIdx];
              const rawVenue = String(meal?.venueOrSetting || '').trim();
              const isGenericVenue =
                !rawVenue ||
                /^(local\s*(cafe|restaurant|taverna)|restaurant|cafe|hotel|مطعم محلي|مقهى محلي)$/i.test(rawVenue);
              const liveVenue = liveCtx.liveDining[(dIdx * 4 + mIdx) % Math.max(1, liveCtx.liveDining.length)];
              const resolvedVenue = !isGenericVenue
                ? rawVenue
                : liveVenue
                ? `${liveVenue.name} (${liveVenue.location || cleanDestination})`
                : fbMeal?.venueOrSetting || `${cleanDestination} Regional Dining`;
              return {
                ...meal,
                venueOrSetting: resolvedVenue,
              };
            }
          );
          return {
            ...day,
            dayNumber: dIdx + 1,
            meals,
          };
        })
      : fallbackPlan.days;

  const finalPlan =
    parsedPlan && Array.isArray(parsedPlan.days) && parsedPlan.days.length > 0
      ? {
          ...fallbackPlan,
          ...parsedPlan,
          destination: cleanDestination,
          goalType,
          durationDays: rawDaysList.length,
          days: rawDaysList,
          recommendedDailyCalories: Number(parsedPlan.recommendedDailyCalories) || baseline.intake,
          estimatedDailyBurnCalories: Number(parsedPlan.estimatedDailyBurnCalories) || baseline.activeBurn,
          dailyNetCalorieDelta:
            Number.isFinite(Number(parsedPlan.dailyNetCalorieDelta))
              ? Number(parsedPlan.dailyNetCalorieDelta)
              : baseline.netDelta,
          expectedTripWeightChangeKg:
            Number.isFinite(Number(parsedPlan.expectedTripWeightChangeKg))
              ? Number(parsedPlan.expectedTripWeightChangeKg)
              : baseline.tripKg,
          expectedTripWeightChangePercent:
            Number.isFinite(Number(parsedPlan.expectedTripWeightChangePercent))
              ? Number(parsedPlan.expectedTripWeightChangePercent)
              : baseline.tripPct,
          projectedMonthlyChangeKg:
            Number.isFinite(Number(parsedPlan.projectedMonthlyChangeKg))
              ? Number(parsedPlan.projectedMonthlyChangeKg)
              : baseline.monthKg,
          projectedMonthlyChangePercent:
            Number.isFinite(Number(parsedPlan.projectedMonthlyChangePercent))
              ? Number(parsedPlan.projectedMonthlyChangePercent)
              : baseline.monthPct,
        }
      : fallbackPlan;

  return res.json({
    plan: {
      ...finalPlan,
      groundingSources: combinedSources.slice(0, 10),
      generatedAt: new Date().toISOString(),
    },
  });
});

// FREE GPS Near-Me Live Place Discovery (Feature 1 — 100% free, zero trial/subscription deductions)
app.post('/api/nearby', aiRecommendLimiter, requireSameOriginOrHeader, async (req: Request, res: Response) => {
  const { lat: rawLat, lng: rawLng, cityQuery: rawCityQuery, language = 'en', foodType = '', healthProfile: rawBodyHealth } = req.body || {};
  let lat = Number(rawLat);
  let lng = Number(rawLng);
  const cleanCityQuery = String(rawCityQuery || '').trim();

  if (
    (!Number.isFinite(lat) || !Number.isFinite(lng) || rawLat === null || rawLat === undefined || rawLat === '') &&
    cleanCityQuery
  ) {
    try {
      const geoUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(cleanCityQuery)}&format=json&limit=1`;
      const geoRes = await fetch(geoUrl, {
        signal: AbortSignal.timeout(2500),
        headers: { 'User-Agent': 'AEGEA-Travel-Guide/1.0' },
      });
      if (geoRes.ok) {
        const geoRows: any = await geoRes.json();
        if (Array.isArray(geoRows) && geoRows[0]) {
          lat = Number(geoRows[0].lat);
          lng = Number(geoRows[0].lon);
        }
      }
    } catch {
      // fall through to Athens default below if needed
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      const photonFallback = await fetchPhotonLivePlaces(cleanCityQuery, 37.9838, 23.7275, 1);
      if (photonFallback[0]?.lat && photonFallback[0]?.lng) {
        lat = photonFallback[0].lat;
        lng = photonFallback[0].lng;
      } else {
        lat = 37.9838;
        lng = 23.7275;
      }
    }
  }

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return res.status(400).json({ error: 'Valid location coordinates or area query are required.' });
  }

  const langCode = normalizeLanguageCode(String(language || 'en'));
  const langName = resolveLanguageName(String(language || 'en'));
  const cleanFood = String(foodType || '').trim();
  const effectiveHealth = rawBodyHealth
    ? sanitizeHealthProfile(rawBodyHealth)
    : { conditions: [], allergiesOrNotes: '', updatedAt: '' };
  const healthPromptBlock = buildHealthPromptBlock(effectiveHealth);

  // Reverse geocode exact position
  let detectedArea = `${lat.toFixed(3)}, ${lng.toFixed(3)}`;
  let detectedCountry = '';
  try {
    const revRes = await fetch(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json`,
      { signal: AbortSignal.timeout(2200), headers: { 'User-Agent': 'AEGEA-Travel-Guide/1.0' } }
    );
    if (revRes.ok) {
      const revData: any = await revRes.json();
      const addr = revData?.address || {};
      detectedCountry = String(addr.country_code || '').toUpperCase();
      detectedArea =
        String(addr.city || addr.town || addr.village || addr.suburb || addr.municipality || addr.state || '').trim() ||
        detectedArea;
    }
  } catch {
    // non-fatal reverse geocode fallback
  }

  // Live nearby venues from Photon + Wiki GeoSearch centered directly on user's GPS
  const diningQuery = cleanFood ? `${cleanFood} restaurant taverna cafe` : 'restaurant taverna cafe';
  const [nearDining, nearHotels, nearSites, nearWiki] = await Promise.all([
    fetchPhotonLivePlaces(`${diningQuery} ${detectedArea}`.trim(), lat, lng, 8),
    fetchPhotonLivePlaces(`hotel rooms apartments ${detectedArea}`.trim(), lat, lng, 6),
    fetchPhotonLivePlaces(`museum archaeological monument park beach ${detectedArea}`.trim(), lat, lng, 6),
    fetchWikiGeoSearchDetailed(lat, lng, 6, langCode === 'ar' ? 'ar' : langCode === 'el' ? 'el' : 'en'),
  ]);

  const calcDistKm = (vLat?: number, vLng?: number) => {
    if (typeof vLat !== 'number' || typeof vLng !== 'number') return 9999;
    const R = 6371;
    const dLat = ((vLat - lat) * Math.PI) / 180;
    const dLon = ((vLng - lng) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((lat * Math.PI) / 180) * Math.cos((vLat * Math.PI) / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  };

  const sortNearby = (list: LiveOsmVenue[]) =>
    [...list]
      .sort((a, b) => calcDistKm(a.lat, a.lng) - calcDistKm(b.lat, b.lng))
      .slice(0, 4);

  const topDining = sortNearby(nearDining);
  const topHotels = sortNearby(nearHotels);
  const topSites = sortNearby(nearSites);

  const fmtDist = (vLat?: number, vLng?: number) => {
    const km = calcDistKm(vLat, vLng);
    if (!Number.isFinite(km) || km > 500) return '';
    if (km < 1) {
      const m = Math.max(20, Math.round(km * 1000));
      return langCode === 'ar' ? `${m} م من موقعك` : langCode === 'el' ? `${m} μ. από εσάς` : `${m} m away`;
    }
    return langCode === 'ar'
      ? `${km.toFixed(1)} كم من موقعك`
      : langCode === 'el'
      ? `${km.toFixed(1)} χλμ. από εσάς`
      : `${km.toFixed(1)} km away`;
  };

  const fallbackSummary =
    langCode === 'ar'
      ? `نتائج البحث المجاني عبر الـ GPS بالقرب من موقعك الحالي (${detectedArea})${
          detectedCountry && detectedCountry !== 'GR' ? ' — ملاحظة: موقعك الحالي خارج اليونان، نعرض أقرب الأماكن المسجلة حول إحداثياتك.' : ''
        }.`
      : langCode === 'el'
      ? `Δωρεάν αποτελέσματα GPS κοντά στην τρέχουσα τοποθεσία σας (${detectedArea}).`
      : `Free live GPS nearby recommendations around your current location (${detectedArea}).`;

  const fallbackResult = {
    summary: fallbackSummary,
    guideCategory: 'all' as const,
    searchedAt: new Date().toISOString(),
    tavernas: topDining.map((d, idx) => ({
      id: `gps-t-${idx + 1}`,
      rank: idx + 1,
      name: d.name,
      englishName: d.name,
      greekName: d.name,
      region: detectedArea,
      location: `${d.location}${fmtDist(d.lat, d.lng) ? ` · ${fmtDist(d.lat, d.lng)}` : ''}`,
      description:
        langCode === 'ar'
          ? `مطعم / مقهى قريب من موقعك (${d.category}) في ${d.location}.`
          : `Nearby ${d.category} located in ${d.location}.`,
      signatureDishes: cleanFood ? [cleanFood] : ['Greek Salad', 'Grilled Fish'],
      atmosphere: fmtDist(d.lat, d.lng) || detectedArea,
      priceLevel: '€€' as const,
      insiderTip: fmtDist(d.lat, d.lng) || (langCode === 'ar' ? 'قريب جداً من موقعك الحالي عبر GPS' : 'Very close to your current GPS spot'),
      rating: 4.7,
      operatingStatus: langCode === 'ar' ? 'متاح بالقرب منك' : 'Nearby Now',
      openingHours: d.openingHours || '',
      officialWebsite: d.website || d.osmUrl || '',
      coordinates: typeof d.lat === 'number' && typeof d.lng === 'number' ? { lat: d.lat, lng: d.lng } : { lat, lng },
    })),
    hotels: topHotels.map((h, idx) => ({
      id: `gps-h-${idx + 1}`,
      rank: idx + 1,
      name: h.name,
      englishName: h.name,
      greekName: h.name,
      region: detectedArea,
      location: `${h.location}${fmtDist(h.lat, h.lng) ? ` · ${fmtDist(h.lat, h.lng)}` : ''}`,
      category: h.category || 'Hotel',
      description:
        langCode === 'ar'
          ? `مكان إقامة قريب من موقعك الحالي في ${h.location}.`
          : `Nearby accommodation in ${h.location}.`,
      amenities: [langCode === 'ar' ? 'موقع قريب عبر GPS' : 'Close GPS distance'],
      priceLevel: '€€' as const,
      insiderTip: fmtDist(h.lat, h.lng) || detectedArea,
      rating: 4.6,
      operatingStatus: langCode === 'ar' ? 'متاح بالقرب منك' : 'Nearby Now',
      officialWebsite: h.website || h.osmUrl || '',
      coordinates: typeof h.lat === 'number' && typeof h.lng === 'number' ? { lat: h.lat, lng: h.lng } : { lat, lng },
    })),
    archaeologicalSites: topSites.slice(0, 3).map((s, idx) => ({
      id: `gps-s-${idx + 1}`,
      rank: idx + 1,
      name: s.name,
      englishName: s.name,
      greekName: s.name,
      region: detectedArea,
      location: `${s.location}${fmtDist(s.lat, s.lng) ? ` · ${fmtDist(s.lat, s.lng)}` : ''}`,
      era: s.category || 'Landmark',
      description:
        nearWiki[idx]?.extract ||
        (langCode === 'ar'
          ? `معلم أو نقطة جذب قريبة من موقعك في ${s.location}.`
          : `Notable landmark near your position in ${s.location}.`),
      highlights: [fmtDist(s.lat, s.lng) || detectedArea],
      bestTimeToVisit: langCode === 'ar' ? 'الصباح أو قبل الغروب' : 'Morning or golden hour',
      insiderTip: fmtDist(s.lat, s.lng) || detectedArea,
      nearbyTavernaSuggestion: topDining[0]?.name || '',
      officialWebsite: s.website || s.osmUrl || '',
      coordinates: typeof s.lat === 'number' && typeof s.lng === 'number' ? { lat: s.lat, lng: s.lng } : { lat, lng },
    })),
    dishes: [],
    hiddenGems: [],
    localPhrases: [
      {
        greek: 'Πού είναι το πιο κοντινό εστιατόριο;',
        phonetic: 'Pou einai to pio kontino estiatorio?',
        translation: langCode === 'ar' ? 'أين أقرب مطعم هنا؟' : 'Where is the closest restaurant?',
        meaning: langCode === 'ar' ? 'السؤال عن أقرب مكان للأكل حولك' : 'Asking for the closest place to eat',
      },
    ],
    groundingSources: [
      ...topDining.slice(0, 2).map((d) => ({ title: d.name, uri: d.website || d.osmUrl })).filter((x) => x.uri),
      ...topHotels.slice(0, 1).map((h) => ({ title: h.name, uri: h.website || h.osmUrl })).filter((x) => x.uri),
    ],
  };

  // Optional AI enrichment when GEMINI_API_KEY is available
  const apiKey = process.env.GEMINI_API_KEY;
  if (apiKey && (topDining.length > 0 || topHotels.length > 0)) {
    try {
      const ai = createServerGeminiClient(apiKey, 'v1beta', 16000);
      const gpsPrompt = `The user is currently at GPS (${lat.toFixed(5)}, ${lng.toFixed(5)}) in "${detectedArea}".
Using ONLY these verified nearby places (sorted closest-first), enrich descriptions & dining tips in fluent ${langName}, factoring in user's health needs:
${healthPromptBlock}

Nearby dining: ${JSON.stringify(topDining.slice(0, 4).map((d) => ({ name: d.name, loc: d.location, dist: fmtDist(d.lat, d.lng) })))}
Nearby stays: ${JSON.stringify(topHotels.slice(0, 3).map((h) => ({ name: h.name, loc: h.location, dist: fmtDist(h.lat, h.lng) })))}
Nearby sights: ${JSON.stringify(topSites.slice(0, 3).map((s) => ({ name: s.name, loc: s.location, dist: fmtDist(s.lat, s.lng) })))}

Output JSON matching the matchmaker schema cleanly with accurate "summary" in ${langName}. Keep exact venue names & distances.`;

      const aiRes = await callGeminiWithFallback(ai, {
        models: ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'],
        contents: gpsPrompt,
        responseSchema: MATCHMAKER_RESPONSE_SCHEMA,
        maxPasses: 1,
        totalBudgetMs: 12000,
        perAttemptTimeoutMs: 11000,
      });
      const parsedAi = extractAndParseJSON(aiRes.text || '{}');
      if (parsedAi && Array.isArray(parsedAi.tavernas) && parsedAi.tavernas.length > 0) {
        return res.json({
          detectedCity: detectedArea,
          coords: { lat, lng },
          result: {
            ...fallbackResult,
            ...parsedAi,
            tavernas: parsedAi.tavernas.map((t: any, i: number) => ({
              ...t,
              coordinates: fallbackResult.tavernas[i]?.coordinates || { lat, lng },
              officialWebsite: t.officialWebsite || fallbackResult.tavernas[i]?.officialWebsite || '',
            })),
            hotels: (parsedAi.hotels || fallbackResult.hotels).map((h: any, i: number) => ({
              ...h,
              coordinates: fallbackResult.hotels[i]?.coordinates || { lat, lng },
              officialWebsite: h.officialWebsite || fallbackResult.hotels[i]?.officialWebsite || '',
            })),
            archaeologicalSites: (parsedAi.archaeologicalSites || fallbackResult.archaeologicalSites).map(
              (s: any, i: number) => ({
                ...s,
                coordinates: fallbackResult.archaeologicalSites[i]?.coordinates || { lat, lng },
                officialWebsite: s.officialWebsite || fallbackResult.archaeologicalSites[i]?.officialWebsite || '',
              })
            ),
            groundingSources: fallbackResult.groundingSources,
            searchedAt: new Date().toISOString(),
          },
        });
      }
    } catch {
      // gracefully fall back to instant live OSM nearby payload
    }
  }

  return res.json({
    detectedCity: detectedArea,
    coords: { lat, lng },
    result: fallbackResult,
  });
});

const TRANSPORT_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    summary: { type: Type.STRING },
    routes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          mode: { type: Type.STRING },
          operator: { type: Type.STRING },
          routeTitle: { type: Type.STRING },
          departurePoint: { type: Type.STRING },
          arrivalPoint: { type: Type.STRING },
          estimatedDuration: { type: Type.STRING },
          estimatedCostEur: { type: Type.STRING },
          frequencyOrSchedule: { type: Type.STRING },
          practicalTip: { type: Type.STRING },
          bookingUrl: { type: Type.STRING },
        },
        required: [
          'id',
          'mode',
          'operator',
          'routeTitle',
          'departurePoint',
          'arrivalPoint',
          'estimatedDuration',
          'estimatedCostEur',
          'frequencyOrSchedule',
          'practicalTip',
        ],
      },
    },
    importantTips: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ['summary', 'routes', 'importantTips'],
};

// FREE Greece Transport & Ferry Assistant Endpoint (Feature 4 — 100% free)
app.post('/api/transport-guide', aiRecommendLimiter, requireSameOriginOrHeader, async (req: Request, res: Response) => {
  const { from = 'Athens Airport (ATH)', to = 'Santorini (Thira)', travelMode = 'all', language = 'en' } =
    req.body || {};
  const cleanFrom = String(from || 'Athens').trim().slice(0, 120);
  const cleanTo = String(to || 'Santorini').trim().slice(0, 120);
  const langCode = normalizeLanguageCode(String(language || 'en'));
  const langName = resolveLanguageName(String(language || 'en'));

  const isIslandDest = /santorini|thira|mykonos|paros|naxos|milos|crete|heraklion|chania|rhodes|kos|corfu|zakynthos|skiathos|lesvos|syros/i.test(
    `${cleanFrom} ${cleanTo}`
  );
  const isAirport = /airport|ath|eleftherios/i.test(`${cleanFrom} ${cleanTo}`);

  const fallbackGuide = {
    from: cleanFrom,
    to: cleanTo,
    summary:
      langCode === 'ar'
        ? `دليل المواصلات المقترح من «${cleanFrom}» إلى «${cleanTo}» يشمل ${
            isIslandDest ? 'العبارات البحرية السريعة والكلاسيكية من ميناء بيريوس/رافينا' : 'المترو والحافلات السريعة وKTEL'
          } مع الأسعار التقريبية باليورو.`
        : `Recommended transit & ferry routes from ${cleanFrom} to ${cleanTo} with estimated Euro fares and departure points.`,
    routes: [
      ...(isAirport
        ? [
            {
              id: 'tr-metro-x95',
              mode: 'metro' as const,
              operator: 'OASA / STASY Athens Metro Line 3 & Express Bus',
              routeTitle:
                langCode === 'ar'
                  ? 'مترو الخط الأزرق (Line 3) أو حافلة X95 / X96 24 ساعة'
                  : 'Athens Metro Line 3 or 24/7 Express Bus X95/X96',
              departurePoint: cleanFrom,
              arrivalPoint: 'Syntagma Square / Piraeus Port',
              estimatedDuration: '40–65 min',
              estimatedCostEur: '€5.50 (Bus) – €9.00 (Metro)',
              frequencyOrSchedule: langCode === 'ar' ? 'المترو كل 36 دقيقة · الحافلة X95/X96 تعمل 24 ساعة' : 'Metro every 36m · Express Buses run 24/7',
              practicalTip:
                langCode === 'ar'
                  ? 'إذا وصلت متأخراً ليلاً بعد توقف المترو، استخدم حافلة X95 للمركز أو X96 لميناء بيريوس مباشرة.'
                  : 'If arriving late at night after Metro hours, X95 goes to Syntagma and X96 goes direct to Piraeus Port.',
              bookingUrl: 'https://www.oasa.gr/en/',
            },
          ]
        : []),
      ...(isIslandDest
        ? [
            {
              id: 'tr-ferry-conventional',
              mode: 'ferry' as const,
              operator: 'Blue Star Ferries / Minoan / ANEK',
              routeTitle:
                langCode === 'ar'
                  ? `عبارة كلاسيكية مريحة إلى ${cleanTo}`
                  : `Conventional Car & Passenger Ferry to ${cleanTo}`,
              departurePoint: 'Piraeus Port (Gates E1–E9)',
              arrivalPoint: cleanTo,
              estimatedDuration: '5–8 hrs',
              estimatedCostEur: '€42–€58',
              frequencyOrSchedule: langCode === 'ar' ? 'رحلات صباحية ومسائية يومياً' : 'Daily morning & evening sailings',
              practicalTip:
                langCode === 'ar'
                  ? 'تأكد من رقم البوابة (Gate E) على التذكرة واصل قبل الإقلاع بـ 45 دقيقة.'
                  : 'Check your exact Gate (E1–E9) on your e-ticket and arrive 45 minutes early.',
              bookingUrl: 'https://www.ferryhopper.com/en/',
            },
            {
              id: 'tr-ferry-highspeed',
              mode: 'ferry' as const,
              operator: 'SeaJets / Hellenic Seaways Highspeed',
              routeTitle:
                langCode === 'ar'
                  ? `عبارة سريعة (High-Speed Catamaran) إلى ${cleanTo}`
                  : `High-Speed Catamaran Ferry to ${cleanTo}`,
              departurePoint: 'Piraeus Port or Rafina Port',
              arrivalPoint: cleanTo,
              estimatedDuration: '2.5–4.5 hrs',
              estimatedCostEur: '€75–€98',
              frequencyOrSchedule: langCode === 'ar' ? 'متكررة يومياً في المواسم السياحية' : 'Frequent daily departures in season',
              practicalTip:
                langCode === 'ar'
                  ? 'أسرع بكثير لكنها تتأثر برياح بحر إيجة القوية — مثالية لتوفير الوقت.'
                  : 'Cuts travel time nearly in half compared to conventional ferries.',
              bookingUrl: 'https://www.ferryhopper.com/en/',
            },
          ]
        : [
            {
              id: 'tr-ktel-bus',
              mode: 'bus' as const,
              operator: 'KTEL Intercity Coaches / Hellenic Train',
              routeTitle:
                langCode === 'ar'
                  ? `حافلة KTEL السريعة أو القطار إلى ${cleanTo}`
                  : `KTEL Express Coach or Rail to ${cleanTo}`,
              departurePoint: cleanFrom,
              arrivalPoint: cleanTo,
              estimatedDuration: '1.5–4.5 hrs',
              estimatedCostEur: '€15–€45',
              frequencyOrSchedule: langCode === 'ar' ? 'كل ساعة إلى ساعتين يومياً' : 'Hourly to every 2 hours daily',
              practicalTip:
                langCode === 'ar'
                  ? 'احجز التذكرة أونلاين أو في المحطة قبل 30 دقيقة من موعد التحرك.'
                  : 'Book seats online or at the station kiosk 30 mins before departure.',
              bookingUrl: 'https://www.hellenictrain.gr/en',
            },
          ]),
      {
        id: 'tr-taxi',
        mode: 'taxi' as const,
        operator: 'Freenow / Official Metered Greek Taxi',
        routeTitle: langCode === 'ar' ? 'تاكسي خاص مرخص بعداد رسمي' : 'Official Licensed Metered Taxi',
        departurePoint: cleanFrom,
        arrivalPoint: cleanTo,
        estimatedDuration: isIslandDest ? 'To Port / Airport 35–50m' : 'Door-to-door direct',
        estimatedCostEur: isAirport ? '€40 fixed day / €55 night (ATH↔Center)' : '€12–€35 (local city)',
        frequencyOrSchedule: '24/7 On-Demand',
        practicalTip:
          langCode === 'ar'
            ? 'اطلب عبر تطبيق Freenow لضمان المسار والسعر باليورو.'
            : 'Use Freenow app to confirm pickup, route, and transparent metered fare.',
        bookingUrl: 'https://www.free-now.com/gr-en/',
      },
    ],
    importantTips:
      langCode === 'ar'
        ? [
            'تذكر مسح تذكرة المترو أو الحافلة (ATH.ENA Ticket) عند البوابة قبل الصعود.',
            'في عبارات اليونان، تختلف بوابات ميناء بيريوس (E1–E10) عن ميناء رافينا — راجع التذكرة جيداً.',
          ]
        : [
            'Always validate your ATH.ENA Metro/Bus ticket at the electronic gate before boarding.',
            'Confirm whether your island ferry departs from Piraeus Port or Rafina Port before booking transport.',
          ],
    officialLinks: [
      { label: 'Ferryhopper (All Greek Ferries)', url: 'https://www.ferryhopper.com/en/' },
      { label: 'OASA Athens Metro & Airport Buses', url: 'https://www.oasa.gr/en/' },
      { label: 'Hellenic Train (Intercity Rail)', url: 'https://www.hellenictrain.gr/en' },
    ],
    generatedAt: new Date().toISOString(),
  };

  const apiKey = process.env.GEMINI_API_KEY;
  if (apiKey) {
    try {
      const ai = createServerGeminiClient(apiKey, 'v1beta', 16000);
      const tPrompt = `Provide a practical, accurate real-world public transport & ferry route plan in Greece:
From: "${cleanFrom}"
To: "${cleanTo}"
Preferred Mode: "${travelMode}"
Output Language: ${langName}

Include real operators (OASA Metro, X95/X96/X93 Express Buses, Blue Star Ferries, SeaJets, Hellenic Seaways, KTEL, Hellenic Train, Freenow taxi), realistic durations, Euro prices, port/station names (e.g. Piraeus Gates or Rafina), schedules, and helpful tips in fluent ${langName}. Keep bookingUrl as real https links (ferryhopper.com, oasa.gr, hellenictrain.gr, ktel) or empty string.`;

      const gRes = await callGeminiWithFallback(ai, {
        models: ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'],
        contents: tPrompt,
        responseSchema: TRANSPORT_RESPONSE_SCHEMA,
        maxPasses: 1,
        totalBudgetMs: 12000,
        perAttemptTimeoutMs: 11000,
      });
      const parsed = extractAndParseJSON(gRes.text || '{}');
      if (parsed && Array.isArray(parsed.routes) && parsed.routes.length > 0) {
        return res.json({
          guide: {
            from: cleanFrom,
            to: cleanTo,
            summary: parsed.summary || fallbackGuide.summary,
            routes: parsed.routes.slice(0, 6).map((r: any, idx: number) => ({
              ...r,
              id: r.id || `tr-${idx + 1}`,
              mode: ['ferry', 'metro', 'bus', 'train', 'taxi'].includes(String(r.mode).toLowerCase())
                ? String(r.mode).toLowerCase()
                : 'bus',
              bookingUrl: sanitizeHttpUrl(String(r.bookingUrl || '')),
            })),
            importantTips: Array.isArray(parsed.importantTips) ? parsed.importantTips.slice(0, 5) : fallbackGuide.importantTips,
            officialLinks: fallbackGuide.officialLinks,
            generatedAt: new Date().toISOString(),
          },
        });
      }
    } catch {
      // gracefully return reliable deterministic route guide
    }
  }

  return res.json({ guide: fallbackGuide });
});

// B2B Partner Inquiry Endpoint (stored privately in admin inbox; never leaks personal contact details)
app.post('/api/partner-inquiry', contactLimiter, (req: Request, res: Response) => {
  const { businessName, businessType, city, contactEmail, websiteUrl = '', notes = '' } = req.body || {};
  if (!businessName || !city || !contactEmail) {
    return res.status(400).json({ error: 'Business name, city, and contact email are required.' });
  }
  const entry: StoredPartnerInquiry = {
    id: `inq_${crypto.randomBytes(6).toString('hex')}`,
    businessName: String(businessName).trim().slice(0, 160),
    businessType: String(businessType || 'taverna').trim().slice(0, 40),
    city: String(city).trim().slice(0, 100),
    contactEmail: String(contactEmail).trim().slice(0, 200),
    websiteUrl: sanitizeHttpUrl(String(websiteUrl || '')).slice(0, 300),
    notes: String(notes || '').trim().slice(0, 1500),
    createdAt: new Date().toISOString(),
  };
  securityStore.partnerInquiries.unshift(entry);
  persistSecurityStore();
  return res.json({ success: true });
});

// Contact endpoint (stored privately in admin inbox; never exposes developer email)
app.post('/api/contact', contactLimiter, (req: Request, res: Response) => {
  const { name, email, message } = req.body || {};
  if (!name || !email || !message) {
    return res.status(400).json({ error: 'Name, email, and message are required.' });
  }
  const entry: StoredContactMessage = {
    id: `msg_${crypto.randomBytes(6).toString('hex')}`,
    name: String(name).trim().slice(0, 120),
    email: String(email).trim().slice(0, 200),
    message: String(message).trim().slice(0, 2000),
    createdAt: new Date().toISOString(),
  };
  securityStore.contactMessages.unshift(entry);
  persistSecurityStore();
  return res.json({
    success: true,
    message: 'Your message has been received securely by the AEGEA team. We will get back to you soon!',
  });
});

// ============================================================================
// Live Visitor Translator: Gemini Vision (Menus & Signs), Voice & Neural TTS
// ============================================================================
const serverTtsCache = new Map<string, CacheEntry<string>>();

const VISION_TRANSLATE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    detectedCategory: {
      type: Type.STRING,
      description: "One of: 'menu', 'sign', 'receipt', 'general'",
    },
    detectedLanguage: { type: Type.STRING },
    headline: { type: Type.STRING },
    summaryTranslation: { type: Type.STRING },
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          originalText: { type: Type.STRING },
          phoneticGreek: { type: Type.STRING },
          translatedText: { type: Type.STRING },
          priceOrDetail: { type: Type.STRING },
          dietaryOrWarning: { type: Type.STRING },
        },
        required: ['originalText', 'phoneticGreek', 'translatedText', 'priceOrDetail', 'dietaryOrWarning'],
      },
    },
    replyPhraseGreek: { type: Type.STRING },
    replyPhrasePhonetic: { type: Type.STRING },
    replyPhraseTranslation: { type: Type.STRING },
  },
  required: [
    'detectedCategory',
    'detectedLanguage',
    'headline',
    'summaryTranslation',
    'items',
    'replyPhraseGreek',
    'replyPhrasePhonetic',
    'replyPhraseTranslation',
  ],
};

const VOICE_TRANSLATE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    transcript: { type: Type.STRING },
    detectedSourceLanguage: { type: Type.STRING },
    translatedText: { type: Type.STRING },
    greekPhonetic: { type: Type.STRING },
    culturalTip: { type: Type.STRING },
  },
  required: ['transcript', 'detectedSourceLanguage', 'translatedText', 'greekPhonetic', 'culturalTip'],
};

const ALLOWED_TTS_VOICES = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);

function createServerGeminiClient(apiKey: string, apiVersion: string = 'v1beta', timeoutMs = 22000) {
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      timeout: timeoutMs,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// 1. Live Camera Vision Translator for Greek Menus, Street Signs & Notices (Admin, Approved VIP, or 2 Free Trials)
app.post('/api/vision-translate', translatorLimiter, requireSameOriginOrHeader, async (req: Request, res: Response) => {
  const access = await resolvePaidFeatureAccess(req, 'translator');
  if (!access.allowed) {
    return res.status(access.status || 403).json({
      error: access.error,
      approvalRequired: true,
      trialExhausted: Boolean(access.trialExhausted),
      approvalStatus: access.approvalStatus || 'pending',
    });
  }
  const { imageBase64, mimeType = 'image/jpeg', targetLanguage = 'en', mode = 'auto' } = req.body || {};

  if (!imageBase64 || typeof imageBase64 !== 'string') {
    return res.status(400).json({ error: 'A camera frame or image is required.' });
  }

  const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, '').trim();
  if (!cleanBase64 || cleanBase64.length > 14 * 1024 * 1024) {
    return res.status(400).json({ error: 'Image payload is invalid or too large (max 10MB).' });
  }

  const safeMime = /^image\/(jpeg|jpg|png|webp|heic|heif)$/i.test(String(mimeType))
    ? String(mimeType).toLowerCase() === 'image/jpg'
      ? 'image/jpeg'
      : String(mimeType).toLowerCase()
    : 'image/jpeg';

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'Gemini API key is not configured on the server.' });
  }

  const targetLangName = resolveLanguageName(targetLanguage);
  const modeHint =
    mode === 'menu'
      ? 'Focus on extracting restaurant menu items, dish descriptions, traditional Greek ingredients, prices (€), and clear dietary/allergen notes (especially Pork vs Halal-friendly, Seafood, Vegetarian, Vegan, Gluten, Dairy/Nuts).'
      : mode === 'sign'
      ? 'Focus on translating street signs, port/ferry departure boards, museum/site hours, traffic/parking notices, and practical directions clearly.'
      : 'Automatically detect whether this is a Greek restaurant menu, street/ferry/museum sign, receipt, or general text and extract the most helpful structured translation.';

  const ai = createServerGeminiClient(apiKey, 'v1beta', 28000);
  const prompt = `You are a real-time bilingual visual interpreter for visitors in Greece.
Analyze this image and translate all visible text into natural, fluent ${targetLangName}.
${modeHint}

RULES:
- ONLY extract text and items that are ACTUALLY visibly printed or handwritten inside the image. NEVER invent, guess, or fabricate dishes, prices, or signs if the photo is blank, dark, blurry, or contains no readable text.
- Write "headline", "summaryTranslation", "translatedText", "priceOrDetail", "dietaryOrWarning", and "replyPhraseTranslation" in fluent ${targetLangName}.
- In "originalText", preserve the exact original text visible in the photo (especially Greek script).
- In "phoneticGreek", provide easy Latin phonetic pronunciation whenever the original text contains Greek; otherwise leave "".
- Extract up to 14 key menu items, sign lines, or sections clearly.
- In "replyPhraseGreek", provide one polite, natural Greek sentence the tourist can say or play aloud in this situation (e.g., ordering a dish, asking if it has pork, asking about ferry gate or ticket price), along with "replyPhrasePhonetic" and "replyPhraseTranslation" in ${targetLangName}.
- If no readable text is visible in the image, state clearly in "summaryTranslation" that no readable text was detected, set "replyPhraseGreek" to "", and return an empty "items" array.`;

  const imagePart = {
    inlineData: {
      mimeType: safeMime,
      data: cleanBase64,
    },
  };

  let modelsToTry = ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'].filter((m) => isModelAvailable(m));
  if (modelsToTry.length === 0) {
    modelsToTry = ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'].filter(
      (m) => Date.now() >= (modelCooldownUntil[m] || 0)
    );
  }
  if (modelsToTry.length === 0) {
    return res.status(429).json({
      error: formatGeminiErrorMessage(
        { status: 503 },
        'AI models are temporarily cooling down after quota limits. Please retry shortly.',
        targetLangName
      ),
    });
  }

  let lastErr: any = null;
  for (let pass = 0; pass < 2; pass++) {
    let sawTransient = false;
    for (const model of modelsToTry) {
      if (Date.now() < (modelCooldownUntil[model] || 0)) continue;
      try {
        const config: any = {
          responseMimeType: 'application/json',
          responseSchema: VISION_TRANSLATE_SCHEMA,
          thinkingConfig: {
            thinkingLevel: model === 'gemini-3.1-flash-lite' ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW,
          },
        };

        const response = await withPromiseTimeout(
          ai.models.generateContent({
            model,
            contents: { parts: [imagePart, { text: prompt }] },
            config,
          }),
          16000,
          `vision-${model}`
        );

        const parsed = extractAndParseJSON(response.text || '{}');
        const trialRemainingAfter = access.consumeTrial ? access.consumeTrial() : undefined;
        return res.json({
          result: {
            detectedCategory: parsed.detectedCategory || mode || 'general',
            detectedLanguage: parsed.detectedLanguage || 'Greek',
            headline: parsed.headline || '',
            summaryTranslation: parsed.summaryTranslation || '',
            items: Array.isArray(parsed.items) ? parsed.items : [],
            replyPhraseGreek: parsed.replyPhraseGreek || '',
            replyPhrasePhonetic: parsed.replyPhrasePhonetic || '',
            replyPhraseTranslation: parsed.replyPhraseTranslation || '',
          },
          modelUsed: model,
          ...(trialRemainingAfter !== undefined ? { trialInfo: { searchesRemaining: trialRemainingAfter } } : {}),
        });
      } catch (err: any) {
        lastErr = err;
        if (isQuotaError(err)) {
          markModelQuotaExhausted(model, err);
          continue;
        }
        if (isTransientRetryableError(err)) {
          sawTransient = true;
          markModelTemporarilyBusy(model);
          console.warn(`[VISION TRANSLATE BUSY] ${model}:`, err?.message || err);
          continue;
        }
        console.warn(`[VISION TRANSLATE ERROR] ${model}:`, err?.message || err);
      }
    }
    if (!sawTransient || pass === 1) break;
    await new Promise((r) => setTimeout(r, 1000));
  }

  const statusCode = isQuotaError(lastErr) ? 429 : isTransientRetryableError(lastErr) ? 503 : 500;
  return res.status(statusCode).json({
    error: formatGeminiErrorMessage(
      lastErr,
      'Vision translation failed. Please check image clarity and try again.',
      targetLangName
    ),
  });
});

async function translateStructuredViaGeminiLive(
  ai: GoogleGenAI,
  params: {
    rawTranscript: string;
    sourceLangName: string;
    targetLangName: string;
    uiLangName: string;
  }
): Promise<{
  transcript: string;
  detectedSourceLanguage: string;
  translatedText: string;
  greekPhonetic: string;
  culturalTip: string;
}> {
  const { rawTranscript, sourceLangName, targetLangName, uiLangName } = params;
  let session: any = null;
  let transcriptBuf = '';
  let modelTextBuf = '';

  const rawOutput = await new Promise<string>((resolve, reject) => {
    let settled = false;
    let turnDrainTimer: NodeJS.Timeout | null = null;
    const timeoutTimer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(Object.assign(new Error('Gemini Live translation timed out'), { status: 504 }));
      }
    }, 15000);

    const finish = (err?: any) => {
      if (settled) return;
      settled = true;
      if (turnDrainTimer) clearTimeout(turnDrainTimer);
      clearTimeout(timeoutTimer);
      if (err) {
        reject(err);
      } else {
        resolve((transcriptBuf.trim() || modelTextBuf.trim()));
      }
    };

    ai.live
      .connect({
        model: 'gemini-3.8-live',
        config: {
          responseModalities: [Modality.AUDIO],
          outputAudioTranscription: {},
          systemInstruction:
            'You are a strict JSON translation engine for travelers in Greece. Output ONLY a single raw valid JSON object with exact keys: "transcript", "detectedSourceLanguage", "translatedText", "greekPhonetic", "culturalTip". Never output markdown fences, explanations, or extra text.',
        },
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            const content = message.serverContent;
            if (content?.outputTranscription?.text) {
              transcriptBuf += content.outputTranscription.text;
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.text) {
                modelTextBuf += part.text;
              }
            }
            if (content?.turnComplete || content?.generationComplete) {
              if (turnDrainTimer) clearTimeout(turnDrainTimer);
              turnDrainTimer = setTimeout(() => finish(), 160);
            }
          },
          onerror: (err: any) => {
            finish(Object.assign(new Error(err?.message || 'Gemini Live connection error'), { status: 503 }));
          },
          onclose: () => {
            if (!settled) {
              const candidate = transcriptBuf.trim() || modelTextBuf.trim();
              if (candidate.includes('{') && candidate.includes('}')) {
                finish();
              } else {
                finish(Object.assign(new Error('Gemini Live session closed before completion'), { status: 503 }));
              }
            }
          },
        },
      })
      .then((connectedSession) => {
        session = connectedSession;
        if (settled) {
          try {
            session.close();
          } catch {
            // ignore
          }
          return;
        }
        const prompt = `Translate the following phrase from ${sourceLangName} into ${targetLangName}.
Input phrase: "${rawTranscript}"

JSON requirements:
- "transcript": exact input phrase in its original script ("${rawTranscript}")
- "detectedSourceLanguage": language name in English (e.g. "Arabic", "English", "Greek")
- "translatedText": natural, polite translation in ${targetLangName}
- "greekPhonetic": easy Latin phonetic pronunciation if either source or target is Greek, otherwise ""
- "culturalTip": one brief helpful travel note in ${uiLangName} (or "")

Output raw JSON only.`;
        session.sendClientContent({
          turns: [{ role: 'user', parts: [{ text: prompt }] }],
          turnComplete: true,
        });
      })
      .catch((err) => finish(err));
  }).finally(() => {
    try {
      session?.close();
    } catch {
      // ignore close errors
    }
  });

  if (!rawOutput) {
    throw Object.assign(new Error('Empty response from gemini-3.8-live'), { status: 503 });
  }
  const parsed = extractAndParseJSON(rawOutput);
  return {
    transcript: String(parsed?.transcript || rawTranscript).trim(),
    detectedSourceLanguage: String(parsed?.detectedSourceLanguage || sourceLangName).trim(),
    translatedText: String(parsed?.translatedText || '').trim(),
    greekPhonetic: String(parsed?.greekPhonetic || '').trim(),
    culturalTip: String(parsed?.culturalTip || '').trim(),
  };
}

// 2. Real-Time Two-Way Voice Transcription + Translation (Admin, Approved VIP, or 2 Free Trials)
app.post('/api/voice-translate', translatorLimiter, requireSameOriginOrHeader, async (req: Request, res: Response) => {
  const access = await resolvePaidFeatureAccess(req, 'translator');
  if (!access.allowed) {
    return res.status(access.status || 403).json({
      error: access.error,
      approvalRequired: true,
      trialExhausted: Boolean(access.trialExhausted),
      approvalStatus: access.approvalStatus || 'pending',
    });
  }
  const {
    audioBase64,
    mimeType = 'audio/webm',
    text,
    sourceLanguage = 'auto',
    targetLanguage = 'el',
    uiLanguage = 'en',
  } = req.body || {};

  if ((!audioBase64 || typeof audioBase64 !== 'string') && (!text || typeof text !== 'string' || !text.trim())) {
    return res.status(400).json({ error: 'Audio recording or text is required.' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'Gemini API key is not configured on the server.' });
  }

  const ai = createServerGeminiClient(apiKey, 'v1beta', 28000);
  const sourceLangName =
    sourceLanguage === 'auto' ? 'the spoken language (auto-detect)' : resolveLanguageName(sourceLanguage);
  const targetLangName = resolveLanguageName(targetLanguage);
  const uiLangName = resolveLanguageName(uiLanguage);

  let rawTranscript = typeof text === 'string' ? text.trim() : '';

  // Step A: Audio transcription + translation via v1beta (single-pass gemini-3.1-flash-lite ~1.8s, with gemini-3.5-transcribe fallback ~2.2s)
  if (audioBase64 && typeof audioBase64 === 'string') {
    const cleanAudio = audioBase64.replace(/^data:[^,]*;base64,/, '').trim();
    if (!cleanAudio || cleanAudio.length > 14 * 1024 * 1024) {
      return res.status(400).json({ error: 'Audio clip is empty or exceeds maximum length.' });
    }

    const baseAudioMime = String(mimeType || 'audio/webm').split(';')[0].trim().toLowerCase();
    const safeAudioMime = /^audio\/(webm|mp4|mpeg|mp3|wav|ogg|aac|flac|x-m4a)$/i.test(baseAudioMime)
      ? baseAudioMime === 'audio/x-m4a'
        ? 'audio/mp4'
        : baseAudioMime
      : 'audio/webm';

    const audioPart = {
      inlineData: {
        mimeType: safeAudioMime,
        data: cleanAudio,
      },
    };

    const audioModels = ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'].filter((m) => isModelAvailable(m));
    let audioErr: any = null;

    // 1. Fast single-pass audio transcription + translation
    if (isModelAvailable('gemini-3.1-flash-lite')) {
      try {
        const directAudioResp = await withPromiseTimeout(
          ai.models.generateContent({
            model: 'gemini-3.1-flash-lite',
            contents: {
              parts: [
                audioPart,
                {
                  text: `Listen carefully to this spoken audio (expected language: ${sourceLangName}).
1. Transcribe ONLY actual intelligible spoken words faithfully in "transcript" in its original script. NEVER invent, guess, or fabricate words if only noise, tones, or silence are present.
2. Identify the spoken language in "detectedSourceLanguage" (e.g. "Arabic", "English", "Greek").
3. Translate the actual spoken words naturally and politely into ${targetLangName} in "translatedText".
4. If either language is Greek, write easy Latin phonetic pronunciation of the Greek phrase in "greekPhonetic" (otherwise "").
5. Include a very short 1-sentence politeness/travel tip in ${uiLangName} inside "culturalTip" if helpful (or "").
CRITICAL: If no clear human speech is heard, set "transcript" to "" and "translatedText" to "".`,
                },
              ],
            },
            config: {
              responseMimeType: 'application/json',
              responseSchema: VOICE_TRANSLATE_SCHEMA,
              thinkingConfig: {
                thinkingLevel: ThinkingLevel.MINIMAL,
              },
            },
          }),
          10000,
          'voice-direct-flash-lite'
        );

        const parsedDirect = extractAndParseJSON(directAudioResp.text || '{}');
        if (!parsedDirect.transcript?.trim()) {
          return res.status(400).json({
            error: 'No clear speech was detected. Please speak closer to the microphone and try again.',
          });
        }
        const trialRemainingAfter = access.consumeTrial ? access.consumeTrial() : undefined;
        return res.json({
          result: {
            transcript: parsedDirect.transcript.trim(),
            detectedSourceLanguage: parsedDirect.detectedSourceLanguage || sourceLangName,
            translatedText: parsedDirect.translatedText || '',
            greekPhonetic: parsedDirect.greekPhonetic || '',
            culturalTip: parsedDirect.culturalTip || '',
          },
          ...(trialRemainingAfter !== undefined ? { trialInfo: { searchesRemaining: trialRemainingAfter } } : {}),
        });
      } catch (err: any) {
        audioErr = err;
        if (isQuotaError(err)) {
          markModelQuotaExhausted('gemini-3.1-flash-lite', err);
        } else if (isTransientRetryableError(err)) {
          markModelTemporarilyBusy('gemini-3.1-flash-lite');
        }
        console.warn('[VOICE AUDIO SINGLE-PASS WARN] gemini-3.1-flash-lite:', err?.message || err);
      }
    }

    // 2. Fallback step: dedicated gemini-3.5-transcribe on v1beta -> then Step B text translation
    if (Date.now() >= (modelCooldownUntil['gemini-3.5-transcribe'] || 0)) {
      try {
        const txResp = await withPromiseTimeout(
          ai.models.generateContent({
            model: 'gemini-3.5-transcribe',
            contents: {
              parts: [
                audioPart,
                {
                  text: `Transcribe ONLY clear spoken human words in this audio (expected language: ${sourceLangName}) in its original script. Return ONLY the verbatim spoken text, or an empty string if there is only noise or silence.`,
                },
              ],
            },
          }),
          12000,
          'voice-transcribe-3.5'
        );
        rawTranscript = String(txResp.text || '').trim();
        if (!rawTranscript || /^(\[|\()?(silence|no speech|inaudible|noise)(\]|\))?\.?$/i.test(rawTranscript)) {
          return res.status(400).json({
            error: 'No clear speech was detected. Please speak closer to the microphone and try again.',
          });
        }
      } catch (err: any) {
        audioErr = err;
        if (isQuotaError(err)) {
          markModelQuotaExhausted('gemini-3.5-transcribe', err);
        } else if (isTransientRetryableError(err)) {
          markModelTemporarilyBusy('gemini-3.5-transcribe');
        }
        console.warn('[VOICE TRANSCRIBE FALLBACK WARN] gemini-3.5-transcribe:', err?.message || err);
      }
    }

    // 3. Final fallback: try remaining multimodal model if transcript is still empty
    if (!rawTranscript && audioModels.includes('gemini-4-hydrogen')) {
      try {
        const directAudioResp = await withPromiseTimeout(
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: {
              parts: [
                audioPart,
                {
                  text: `Listen carefully to this spoken audio (expected language: ${sourceLangName}). Transcribe spoken words in "transcript", detect language in "detectedSourceLanguage", translate into ${targetLangName} in "translatedText", add Latin phonetic if Greek in "greekPhonetic", and short travel tip in ${uiLangName} in "culturalTip". If no clear speech, return empty strings.`,
                },
              ],
            },
            config: {
              responseMimeType: 'application/json',
              responseSchema: VOICE_TRANSLATE_SCHEMA,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            },
          }),
          10000,
          'voice-direct-hydrogen'
        );
        const parsedDirect = extractAndParseJSON(directAudioResp.text || '{}');
        if (!parsedDirect.transcript?.trim()) {
          return res.status(400).json({
            error: 'No clear speech was detected. Please speak closer to the microphone and try again.',
          });
        }
        const trialRemainingAfter = access.consumeTrial ? access.consumeTrial() : undefined;
        return res.json({
          result: {
            transcript: parsedDirect.transcript.trim(),
            detectedSourceLanguage: parsedDirect.detectedSourceLanguage || sourceLangName,
            translatedText: parsedDirect.translatedText || '',
            greekPhonetic: parsedDirect.greekPhonetic || '',
            culturalTip: parsedDirect.culturalTip || '',
          },
          ...(trialRemainingAfter !== undefined ? { trialInfo: { searchesRemaining: trialRemainingAfter } } : {}),
        });
      } catch (err: any) {
        audioErr = err;
        if (isQuotaError(err)) markModelQuotaExhausted('gemini-4-hydrogen', err);
      }
    }

    if (!rawTranscript) {
      const audioStatus = isQuotaError(audioErr) ? 429 : isTransientRetryableError(audioErr) ? 503 : 500;
      return res.status(audioStatus).json({
        error: formatGeminiErrorMessage(
          audioErr,
          'Could not process audio translation. Please try again.',
          uiLangName
        ),
      });
    }
  }

  // Step B: Translate typed (or transcribed) input into target language
  const stepBPrompt = `You are a real-time conversational interpreter for travelers and locals in Greece.
Source input (${sourceLangName}):
"${rawTranscript}"

Requirements:
- Keep "transcript" equal to the cleaned spoken/typed phrase in its original language.
- Set "detectedSourceLanguage" cleanly (e.g. "Arabic", "English", "Greek").
- Translate naturally and politely into ${targetLangName} inside "translatedText".
- If ${targetLangName} is Greek, provide simple Latin phonetic pronunciation in "greekPhonetic"; if translating FROM Greek to another language, put phonetic pronunciation of the Greek phrase in "greekPhonetic"; otherwise "".
- Provide a brief helpful hospitality/context note in ${uiLangName} inside "culturalTip" if useful, otherwise "".`;

  let stepBErr: any = null;
  try {
    const translationResult = await callGeminiWithFallback(ai, {
      models: ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'],
      contents: stepBPrompt,
      responseSchema: VOICE_TRANSLATE_SCHEMA,
      maxPasses: 1,
      totalBudgetMs: 10000,
      perAttemptTimeoutMs: 9000,
    });

    const parsed = extractAndParseJSON(translationResult.text || '{}');
    const trialRemainingAfter = access.consumeTrial ? access.consumeTrial() : undefined;
    return res.json({
      result: {
        transcript: parsed.transcript || rawTranscript,
        detectedSourceLanguage: parsed.detectedSourceLanguage || sourceLangName,
        translatedText: parsed.translatedText || '',
        greekPhonetic: parsed.greekPhonetic || '',
        culturalTip: parsed.culturalTip || '',
      },
      ...(trialRemainingAfter !== undefined ? { trialInfo: { searchesRemaining: trialRemainingAfter } } : {}),
    });
  } catch (err: any) {
    stepBErr = err;
    console.warn('[VOICE TRANSLATE STEP B WARN]', err?.message || err);
  }

  // Step B Live Fallback: use gemini-3.8-live via WebSocket when generateContent models hit 503/429
  try {
    const liveResult = await translateStructuredViaGeminiLive(ai, {
      rawTranscript,
      sourceLangName,
      targetLangName,
      uiLangName,
    });
    if (!liveResult.translatedText) {
      throw Object.assign(new Error('Empty translation from gemini-3.8-live'), { status: 503 });
    }
    const trialRemainingAfter = access.consumeTrial ? access.consumeTrial() : undefined;
    return res.json({
      result: liveResult,
      ...(trialRemainingAfter !== undefined ? { trialInfo: { searchesRemaining: trialRemainingAfter } } : {}),
    });
  } catch (liveErr: any) {
    console.warn('[VOICE TRANSLATE LIVE FALLBACK ERR]', liveErr?.message || liveErr);
    const finalErr = liveErr || stepBErr;
    const stepBStatus = isQuotaError(finalErr) ? 429 : isTransientRetryableError(finalErr) ? 503 : 500;
    return res.status(stepBStatus).json({
      error: formatGeminiErrorMessage(finalErr, 'Translation failed. Please try again.', uiLangName),
    });
  }
});

function ensureWavBase64(base64Data: string, mimeType?: string): string {
  const buf = Buffer.from(base64Data, 'base64');
  // Already a valid WAV RIFF container
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE') {
    return base64Data;
  }
  // If raw PCM (audio/L16 or audio/pcm), wrap standard 24kHz mono 16-bit WAV header
  if (!mimeType || /pcm|l16/i.test(mimeType)) {
    const rateMatch = mimeType?.match(/rate=(\d+)/i);
    const sampleRate = rateMatch ? parseInt(rateMatch[1], 10) : 24000;
    const numChannels = 1;
    const bitsPerSample = 16;
    const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
    const blockAlign = numChannels * (bitsPerSample / 8);
    const dataSize = buf.length;
    const header = Buffer.alloc(44);
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + dataSize, 4);
    header.write('WAVE', 8);
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(numChannels, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(byteRate, 28);
    header.writeUInt16LE(blockAlign, 32);
    header.writeUInt16LE(bitsPerSample, 34);
    header.write('data', 36);
    header.writeUInt32LE(dataSize, 40);
    return Buffer.concat([header, buf]).toString('base64');
  }
  return base64Data;
}

// 3. Gemini 3.8 Neural Text-to-Speech (returns WAV audio/wav base64)
app.post('/api/tts', translatorLimiter, requireSameOriginOrHeader, async (req: Request, res: Response) => {
  const access = await resolvePaidFeatureAccess(req, 'tts');
  if (!access.allowed) {
    return res.status(access.status || 403).json({
      error: access.error,
      approvalRequired: true,
      trialExhausted: Boolean(access.trialExhausted),
      approvalStatus: access.approvalStatus || 'pending',
    });
  }
  const { text, language = 'el', voiceName = 'Kore' } = req.body || {};

  const cleanText = String(text || '').trim().slice(0, 1200);
  if (!cleanText) {
    return res.status(400).json({ error: 'Text is required for speech synthesis.' });
  }

  const safeVoice = ALLOWED_TTS_VOICES.has(String(voiceName)) ? String(voiceName) : 'Kore';
  const langName = resolveLanguageName(language);
  const ttsCacheKey = makeCacheKey({ cleanText, langName, safeVoice });

  const cachedAudio = getFromTtlCache(serverTtsCache, ttsCacheKey);
  if (cachedAudio) {
    return res.json({ audioBase64: cachedAudio, mimeType: 'audio/wav' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'Gemini API key is not configured on the server.' });
  }

  const aiDefault = createServerGeminiClient(apiKey);
  const aiBeta = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const ttsModels = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'].filter((m) => isModelAvailable(m));
  if (ttsModels.length === 0) {
    return res.status(429).json({ error: 'Voice synthesis quota temporarily reached. Please retry shortly.' });
  }

  let lastErr: any = null;
  for (const model of ttsModels) {
    const attempts: { client: GoogleGenAI; config: any }[] = [
      {
        client: aiBeta,
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: safeVoice },
            },
          },
        },
      },
      {
        client: aiDefault,
        config: {
          responseModalities: ['AUDIO'],
        },
      },
    ];

    for (const attempt of attempts) {
      try {
        const response = await attempt.client.models.generateContent({
          model,
          contents: cleanText,
          config: attempt.config,
        });

        const part = response.candidates?.[0]?.content?.parts?.[0];
        const rawAudio = part?.inlineData?.data;
        const rawMime = part?.inlineData?.mimeType;
        if (!rawAudio) {
          throw new Error(`No audio returned from ${model}`);
        }

        const wavBase64 = ensureWavBase64(rawAudio, rawMime);
        setInTtlCache(serverTtsCache, ttsCacheKey, wavBase64, 2 * 60 * 60 * 1000, 80);
        return res.json({ audioBase64: wavBase64, mimeType: 'audio/wav', modelUsed: model });
      } catch (err: any) {
        lastErr = err;
        if (isQuotaError(err)) {
          markModelQuotaExhausted(model);
          break;
        }
        const msg = String(err?.message || '');
        if (/Unknown name/i.test(msg)) {
          continue;
        }
        console.warn(`[TTS ERROR] ${model}:`, msg || err);
      }
    }
  }

  return res.status(isQuotaError(lastErr) ? 429 : 500).json({
    error: lastErr?.message || 'Speech synthesis unavailable right now.',
  });
});

// Live Greek Destination Weather, Marine Wind, Sunrise/Sunset & Official Tickets/Ferries
const ISLAND_OR_COASTAL_DESTINATIONS = new Set([
  'Athens', 'Thessaloniki', 'Chalkidiki', 'Santorini', 'Mykonos', 'Naxos', 'Paros', 'Milos', 'Syros',
  'Rhodes', 'Kos', 'Chania, Crete', 'Heraklion, Crete', 'Rethymno, Crete', 'Agios Nikolaos, Crete',
  'Corfu', 'Zakynthos', 'Kefalonia', 'Lefkada', 'Nafplio', 'Kalamata & Mani', 'Monemvasia',
  'Evia & Chalkida', 'Volos & Pelion', 'Skiathos & Sporades', 'Parga & Syvota', 'Patras & Achaea',
  'Kavala & Thassos', 'Alexandroupoli & Thrace', 'Lesvos, Chios & Samos',
]);

app.get('/api/city-live', async (req: Request, res: Response) => {
  const qLat = req.query.lat !== undefined ? Number(req.query.lat) : NaN;
  const qLng = req.query.lng !== undefined ? Number(req.query.lng) : NaN;
  const hasGpsCoords =
    Number.isFinite(qLat) &&
    Number.isFinite(qLng) &&
    qLat >= -90 &&
    qLat <= 90 &&
    qLng >= -180 &&
    qLng <= 180;

  const rawCity = String(req.query.city || 'Athens').trim() || 'Athens';
  const cacheKey = hasGpsCoords ? `gps:${qLat.toFixed(2)},${qLng.toFixed(2)}` : rawCity.toLowerCase();
  const cached = getFromTtlCache(serverCityLiveCache, cacheKey);
  if (cached) {
    return res.json(cached);
  }

  let matchedKey = '';
  let lat = qLat;
  let lng = qLng;
  let displayCity = rawCity;

  if (hasGpsCoords) {
    try {
      const revRes = await fetch(
        `https://nominatim.openstreetmap.org/reverse?lat=${qLat}&lon=${qLng}&format=json`,
        {
          signal: AbortSignal.timeout(1800),
          headers: { 'User-Agent': 'AEGEA-Travel-Guide/1.0' },
        }
      );
      if (revRes.ok) {
        const revData: any = await revRes.json();
        const addr = revData?.address || {};
        displayCity = String(addr.city || addr.town || addr.village || addr.municipality || addr.state || '').trim() || `${qLat.toFixed(2)}, ${qLng.toFixed(2)}`;
      } else {
        displayCity = `${qLat.toFixed(2)}, ${qLng.toFixed(2)}`;
      }
    } catch {
      displayCity = `${qLat.toFixed(2)}, ${qLng.toFixed(2)}`;
    }
  } else {
    matchedKey = GREEK_CITY_COORDS[rawCity]
      ? rawCity
      : Object.keys(GREEK_CITY_COORDS).find((k) => k.toLowerCase() === rawCity.toLowerCase()) || '';

    lat = matchedKey ? GREEK_CITY_COORDS[matchedKey].lat : 0;
    lng = matchedKey ? GREEK_CITY_COORDS[matchedKey].lon : 0;

    if (!matchedKey) {
      const osmHits = await fetchPhotonLivePlaces(`${rawCity} Greece`, undefined, undefined, 2);
      const validHit = osmHits.find((v) => isValidGreeceCoords(v.lat, v.lng));
      if (validHit && validHit.lat && validHit.lng) {
        lat = validHit.lat;
        lng = validHit.lng;
      } else {
        matchedKey = 'Athens';
        lat = GREEK_CITY_COORDS.Athens.lat;
        lng = GREEK_CITY_COORDS.Athens.lon;
      }
    }
  }

  try {
    const tz = hasGpsCoords ? 'auto' : 'Europe%2FAthens';
    const meteoUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max&timezone=${tz}&forecast_days=1`;
    const wRes = await fetch(meteoUrl, {
      signal: AbortSignal.timeout(4000),
      headers: { 'User-Agent': 'AEGEA-Travel-Guide/1.0' },
    });
    if (!wRes.ok) {
      throw new Error(`Open-Meteo returned ${wRes.status}`);
    }
    const wData: any = await wRes.json();
    const cur = wData?.current || {};
    const daily = wData?.daily || {};

    const isIslandOrCoast =
      ISLAND_OR_COASTAL_DESTINATIONS.has(matchedKey) ||
      /island|coast|beach|bay|crete|santorini|mykonos|rhodes|corfu|paros|naxos|milos|kos|hydra|aegina|zakynthos|kefalonia|lefkada|skiathos|lesvos|chios|samos|thassos|جزيرة|ساحل/i.test(
        displayCity
      );

    const payload = {
      city: displayCity,
      lat,
      lng,
      temperatureC: Math.round(Number(cur.temperature_2m ?? 22)),
      feelsLikeC: Math.round(Number(cur.apparent_temperature ?? cur.temperature_2m ?? 22)),
      windKmh: Math.round(Number(cur.wind_speed_10m ?? 12)),
      weatherCode: Number(cur.weather_code ?? 0),
      tempMaxC: Math.round(Number(daily.temperature_2m_max?.[0] ?? 25)),
      tempMinC: Math.round(Number(daily.temperature_2m_min?.[0] ?? 16)),
      sunrise: String(daily.sunrise?.[0] || ''),
      sunset: String(daily.sunset?.[0] || ''),
      uvIndexMax: Math.round(Number(daily.uv_index_max?.[0] ?? 5)),
      isIslandOrCoast,
      ferryUrl: 'https://www.ferryhopper.com/en/',
      officialTicketsUrl: 'https://hhticket.gr/',
      fetchedAt: new Date().toISOString(),
    };

    setInTtlCache(serverCityLiveCache, cacheKey, payload, 15 * 60 * 1000, 100);
    return res.json(payload);
  } catch (err: any) {
    console.warn('[CITY-LIVE WEATHER]', err?.message || err);
    return res.status(503).json({ error: 'Live weather temporarily unavailable.' });
  }
});

async function buildDailyBriefingReport(params: {
  city?: string;
  language?: string;
  scheduledTime?: string;
  reminderType?: string;
  customPlaceName?: string;
  includeWeatherReport?: boolean;
  includeHealthFoodTip?: boolean;
  healthProfile?: any;
}) {
  const {
    city: rawCityInput = 'Athens',
    language = 'ar',
    scheduledTime = '08:00',
    reminderType = 'both',
    customPlaceName = '',
    includeWeatherReport = true,
    includeHealthFoodTip = true,
    healthProfile: rawBodyHealth,
  } = params || {};

  const langCode = normalizeLanguageCode(String(language || 'ar'));
  const langName = resolveLanguageName(String(language || 'ar'));
  const isAr = langCode === 'ar';
  const rawCity = String(rawCityInput || 'Athens').trim() || 'Athens';
  const cleanCustomPlace = String(customPlaceName || '').trim();
  const effectiveHealth = rawBodyHealth
    ? sanitizeHealthProfile(rawBodyHealth)
    : { conditions: [], allergiesOrNotes: '', updatedAt: '' };

  let matchedKey = GREEK_CITY_COORDS[rawCity]
    ? rawCity
    : Object.keys(GREEK_CITY_COORDS).find((k) => k.toLowerCase() === rawCity.toLowerCase()) || '';

  let lat = matchedKey ? GREEK_CITY_COORDS[matchedKey].lat : GREEK_CITY_COORDS.Athens.lat;
  let lng = matchedKey ? GREEK_CITY_COORDS[matchedKey].lon : GREEK_CITY_COORDS.Athens.lon;

  if (!matchedKey) {
    try {
      const osmHits = await fetchPhotonLivePlaces(`${rawCity} Greece`, undefined, undefined, 2);
      const validHit = osmHits.find((v) => isValidGreeceCoords(v.lat, v.lng));
      if (validHit?.lat && validHit?.lng) {
        lat = validHit.lat;
        lng = validHit.lng;
      }
    } catch {
      // keep Athens fallback coordinates
    }
  }

  let temperatureC = 23;
  let tempMaxC = 26;
  let tempMinC = 17;
  let windKmh = 14;
  let weatherCode = 1;
  let sunrise = '';
  let sunset = '';
  const isIslandOrCoast =
    ISLAND_OR_COASTAL_DESTINATIONS.has(matchedKey) ||
    /island|coast|beach|crete|santorini|mykonos|rhodes|corfu|paros|naxos|milos|kos|hydra|سانتوريني|ميكونوس|كريت|رودس/i.test(
      rawCity
    );

  try {
    const meteoUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,sunrise,sunset&timezone=Europe%2FAthens&forecast_days=1`;
    const wRes = await fetch(meteoUrl, {
      signal: AbortSignal.timeout(3500),
      headers: { 'User-Agent': 'AEGEA-Travel-Guide/1.0' },
    });
    if (wRes.ok) {
      const wData: any = await wRes.json();
      const cur = wData?.current || {};
      const daily = wData?.daily || {};
      temperatureC = Math.round(Number(cur.temperature_2m ?? 23));
      windKmh = Math.round(Number(cur.wind_speed_10m ?? 14));
      weatherCode = Number(cur.weather_code ?? 1);
      tempMaxC = Math.round(Number(daily.temperature_2m_max?.[0] ?? temperatureC + 3));
      tempMinC = Math.round(Number(daily.temperature_2m_min?.[0] ?? temperatureC - 5));
      sunrise = String(daily.sunrise?.[0] || '');
      sunset = String(daily.sunset?.[0] || '');
    }
  } catch {
    // non-fatal weather fallback
  }

  const describeWeatherCode = (code: number) => {
    if (code === 0) return isAr ? 'صافية ومشمسة' : 'Clear & Sunny';
    if (code >= 1 && code <= 3) return isAr ? 'مشمسة إلى غائمة جزئياً' : 'Partly Cloudy';
    if (code >= 45 && code <= 48) return isAr ? 'ضبابية خفيفة' : 'Light Mist';
    if (code >= 51 && code <= 67) return isAr ? 'أمطار خفيفة متفرقة' : 'Light Rain';
    if (code >= 71 && code <= 86) return isAr ? 'زخات مطر' : 'Showers';
    if (code >= 95) return isAr ? 'عواصف رعدية' : 'Thunderstorms';
    return isAr ? 'معتدلة ومستقرة' : 'Mild & Pleasant';
  };

  const conditionText = describeWeatherCode(weatherCode);
  const clothingTip =
    temperatureC >= 27
      ? isAr
        ? 'ارتدِ ملابس قطنية خفيفة مع نظارة شمسية وواقي شمس واحمل ماءً كافياً.'
        : 'Wear light breathable cotton, sunglasses, sunscreen, and stay hydrated.'
      : temperatureC <= 16
      ? isAr
        ? 'الطقس بارد نسبياً — يُنصح بسترة دافئة ووشاح خفيف خاصة عند المساء أو البحر.'
        : 'Cooler air today — pack a warm jacket or windbreaker especially near the coast.'
      : windKmh >= 28
      ? isAr
        ? 'نشاط ملحوظ في الرياح — يُفضل ارتداء سترة خفيفة واختيار أماكن محمية للجلوس.'
        : 'Breezy conditions — carry a light windbreaker and check ferry timings if sailing.'
      : isAr
      ? 'أجواء مثالية للمشي والاستكشاف بملابس مريحة وحذاء مناسب للمشي.'
      : 'Ideal mild weather for walking tours in comfortable layers and walking shoes.';

  const summaryReport = isAr
    ? `تقرير الطقس في ${rawCity}: السماء ${conditionText}، الحرارة الآن ${temperatureC}°C (العظمى ${tempMaxC}° / الصغرى ${tempMinC}°)، وسرعة الرياح ${windKmh} كم/س.`
    : `${rawCity} Weather Report: ${conditionText}, currently ${temperatureC}°C (High ${tempMaxC}° / Low ${tempMinC}°), wind ${windKmh} km/h.`;

  // Pick a real live venue or curated landmark/restaurant reminder
  const dayIndex = new Date().getDate();
  const preferRestaurant =
    reminderType === 'restaurant' || (reminderType === 'both' && dayIndex % 2 === 1);
  const targetKind: 'landmark' | 'restaurant' = preferRestaurant ? 'restaurant' : 'landmark';

  let placeName = cleanCustomPlace;
  let placeGreek = '';
  let placeArea = rawCity;
  let placeBestTime = targetKind === 'landmark' ? (isAr ? '09:00 صباحاً قبل الزحام' : '09:00 AM before crowds') : (isAr ? '01:30 ظهراً أو 07:30 مساءً' : '1:30 PM or 7:30 PM');
  let placeReason = '';

  if (!placeName) {
    try {
      const osmQuery =
        targetKind === 'restaurant'
          ? `traditional taverna seafood restaurant ${rawCity}`
          : `acropolis museum archaeological landmark ${rawCity}`;
      const hits = await fetchPhotonLivePlaces(osmQuery, lat, lng, 5);
      const picked = hits[dayIndex % Math.max(1, hits.length)];
      if (picked?.name) {
        placeName = picked.name;
        placeGreek = picked.name;
        placeArea = picked.location || rawCity;
      }
    } catch {
      // use curated local fallback below
    }
  }

  if (!placeName) {
    const cityLow = rawCity.toLowerCase();
    if (targetKind === 'landmark') {
      if (cityLow.includes('santorini')) {
        placeName = isAr ? 'قرية أويا الأثرية وقلعة الغروب' : 'Oia Castle & Caldera Promenade';
        placeGreek = 'Κάστρο της Οίας';
      } else if (cityLow.includes('crete') || cityLow.includes('heraklion')) {
        placeName = isAr ? 'قصر كنوسوس الأثري' : 'Palace of Knossos';
        placeGreek = 'Ανάκτορο της Κνωσού';
      } else if (cityLow.includes('rhodes')) {
        placeName = isAr ? 'المدينة القديمة وقصر الفرسان' : 'Medieval Old Town & Grand Master Palace';
        placeGreek = 'Μεσαιωνική Πόλη Ρόδου';
      } else {
        placeName = isAr ? 'الأكروبوليس ومتحف الأكروبوليس' : 'Acropolis of Athens & Museum';
        placeGreek = 'Ακρόπολη Αθηνών';
      }
    } else {
      if (cityLow.includes('santorini')) {
        placeName = isAr ? 'حانة أمودي البحرية التقليدية' : 'Ammoudi Bay Fish Taverna';
        placeGreek = 'Ταβέρνα Όρμος Αμμούδι';
      } else if (cityLow.includes('mykonos')) {
        placeName = isAr ? 'مطعم نيكوس التقليدي في ميكونوس' : 'Nikos Taverna Mykonos';
        placeGreek = 'Ταβέρνα Νίκος';
      } else {
        placeName = isAr ? 'تافيرنا بلاكا التراثية (أثينا)' : 'Plaka Heritage Greek Taverna';
        placeGreek = 'Παραδοσιακή Ταβέρνα Πλάκα';
      }
    }
  }

  placeReason =
    targetKind === 'landmark'
      ? isAr
        ? `تذكير بزيارة "${placeName}" في ${placeArea} خلال الساعات الصباحية المعتدلة للاستمتاع بالتصوير والهدوء.`
        : `Reminder to visit "${placeName}" in ${placeArea} while morning temperatures are pleasant and queues are light.`
      : isAr
      ? `تذكير بتجربة الغداء أو العشاء اليوم في "${placeName}" (${placeArea}) لأطباق متوسطية طازجة.`
      : `Reminder to dine today at "${placeName}" in ${placeArea} for fresh local Greek cuisine.`;

  // Health-Aware Food Recommendation when patient/user has set HealthProfile
  const hasHealthConfig =
    effectiveHealth.conditions.length > 0 || Boolean(effectiveHealth.allergiesOrNotes.trim());

  let healthFoodAdvice: {
    active: boolean;
    conditionsSummary: string;
    recommendedDish: string;
    greekDishName: string;
    nutritionReason: string;
    avoidNote: string;
  } | null = null;

  if (includeHealthFoodTip && hasHealthConfig) {
    const conds = effectiveHealth.conditions;
    const condLabelList = [...conds.map(String)];
    if (effectiveHealth.allergiesOrNotes.trim()) {
      condLabelList.push(effectiveHealth.allergiesOrNotes.trim());
    }
    const conditionsSummary = condLabelList.join(' · ');

    if (conds.includes('diabetes')) {
      healthFoodAdvice = {
        active: true,
        conditionsSummary,
        recommendedDish: isAr
          ? 'سمك الدنيس أو القاروص المشوي مع سلطة خضار جبلية (هورتا) وزيت زيتون بكر'
          : 'Grilled Sea Bream with Steamed Wild Greens (Horta) & Extra Virgin Olive Oil',
        greekDishName: 'Ψητή τσιπούρα με χόρτα',
        nutritionReason: isAr
          ? 'وجبة غنية بالبروتين والألياف ومنخفضة المؤشر الجلايسيمي لتحافظ على استقرار سكر الدم طوال جولة اليوم.'
          : 'High-protein, low-glycemic Mediterranean meal to keep blood sugar steady during today’s walk.',
        avoidNote: isAr
          ? 'تجنّب البقلاوة والعسل والخبز الأبيض والمشروبات الغازية المحلاة.'
          : 'Avoid baklava, honey pastries, white pita overload, and sweetened drinks.',
      };
    } else if (conds.includes('hypertension') || conds.includes('heart_healthy')) {
      healthFoodAdvice = {
        active: true,
        conditionsSummary,
        recommendedDish: isAr
          ? 'سلطة خضار يونانية طازجة مع دجاج مشوي بالأعشاب والليمون (بدون ملح مضاف)'
          : 'Lemon-Herb Grilled Chicken with Fresh Greek Salad (No Added Salt / Light Feta)',
        greekDishName: 'Κοτόπουλο σχάρας με λεμόνι & σαλάτα',
        nutritionReason: isAr
          ? 'غنية بالبوتاسيوم وزيت الزيتون البكر ومنخفضة الصوديوم لدعم ضغط الدم وصحة القلب.'
          : 'Heart-protective omega & olive oil balance with low sodium for blood pressure control.',
        avoidNote: isAr
          ? 'اطلب تقليل الجبن المالح (فيتا) والزيتون المملح وتجنب المقليات.'
          : 'Ask for reduced feta/brined olives and skip deep-fried starters.',
      };
    } else if (conds.includes('celiac_gluten_free')) {
      healthFoodAdvice = {
        active: true,
        conditionsSummary,
        recommendedDish: isAr
          ? 'أسياخ لحم أو دجاج مشوي (سوفلاكي) مع خضار مشوية وبطاطا بالفرن بدون خبز بيتا'
          : 'Grilled Souvlaki Skewers with Oven Lemon Potatoes & Salad (No Pita Bread)',
        greekDishName: 'Καλαμάκια σχάρας χωρίς πίτα',
        nutritionReason: isAr
          ? 'مكونات طازجة خالية تماماً من القمح والجلوتين ومشوية على الفحم.'
          : 'Naturally gluten-free grilled skewers served safely without wheat pita.',
        avoidNote: isAr
          ? 'تجنّب خبز البيتا والصلصات السميكة بالدقيق أو المقالي المشتركة.'
          : 'Avoid pita bread, flour-thickened sauces, and shared-oil fried items.',
      };
    } else if (conds.includes('seafood_allergy')) {
      healthFoodAdvice = {
        active: true,
        conditionsSummary,
        recommendedDish: isAr
          ? 'خضار محشوة بالأرز والأعشاب بالفرن (غيميستا) مع دجاج أو لحم مشوي'
          : 'Stuffed Tomatoes & Peppers (Gemista) with Herb Grilled Chicken',
        greekDishName: 'Γεμιστά με κοτόπουλο σχάρας',
        nutritionReason: isAr
          ? 'وجبة نباتية/لحوم آمنة 100% وخالية كلياً من الأسماك والمحاريات.'
          : '100% free from fish, shellfish, and marine cross-contact.',
        avoidNote: isAr
          ? 'تأكد من عدم الطهي في زيت قُليت فيه مأكولات بحرية مسبقاً.'
          : 'Confirm separate grill/oil free of calamari or shrimp.',
      };
    } else if (conds.includes('halal')) {
      healthFoodAdvice = {
        active: true,
        conditionsSummary,
        recommendedDish: isAr
          ? 'سمك طازج مشوي على الفحم مع أرز بالخضار وسلطة يونانية بدون نبيذ'
          : 'Charcoal-Grilled Fresh Aegean Fish with Rice Pilaf & Greek Salad (Alcohol-Free)',
        greekDishName: 'Ψητό φρέσκο ψάρι χωρίς κρασί',
        nutritionReason: isAr
          ? 'وجبة بحرية طازجة وحلال بالكامل بدون أي لحم خنزير أو كحول في الصلصات.'
          : 'Fresh seafood & plant sides naturally free of pork and cooking wine.',
        avoidNote: isAr
          ? 'تحقق من خلو أطباق اليخنة (مثل ستيفادو) من النبيذ ومن خلو النقانق من الخنزير.'
          : 'Verify stews have no wine marinade and skip traditional pork sausages.',
      };
    } else {
      healthFoodAdvice = {
        active: true,
        conditionsSummary,
        recommendedDish: isAr
          ? 'سلطة متوسطية طازجة بزيت الزيتون البكر مع بروتين مشوي خفيف وحساء ليمون خفيف'
          : 'Mediterranean Grilled Lean Protein with Fresh Seasonal Vegetables & Olive Oil',
        greekDishName: 'Μεσογειακή διατροφή ημέρας',
        nutritionReason: isAr
          ? `مخصصة لحالتك (${conditionsSummary}) لدعم النشاط والهضم المريح أثناء التنقل اليوم.`
          : `Tailored to your active profile (${conditionsSummary}) for light digestion and steady energy.`,
        avoidNote: isAr
          ? 'استشر النادل ببطاقة الطوارئ/الحساسية وتجنب المكونات المذكورة في ملفك الصحي.'
          : 'Confirm ingredients with your server and avoid items listed in your health notes.',
      };
    }
  }

  // Optional Gemini enhancement for fresher contextual phrasing while preserving speed
  const apiKey = process.env.GEMINI_API_KEY;
  if (apiKey && process.env.NODE_ENV !== 'test') {
    try {
      const ai = createServerGeminiClient(apiKey, 'v1beta', 8000);
      const aiPrompt = `Create a concise daily morning travel notification briefing in fluent ${langName} for a traveler in ${rawCity}, Greece (scheduled time ${scheduledTime}).
Weather today: ${temperatureC}°C (min ${tempMinC}°C / max ${tempMaxC}°C), ${conditionText}, wind ${windKmh} km/h.
Place to visit today: ${placeName} (${targetKind}, area: ${placeArea}).
${hasHealthConfig ? `Traveler's active health profile: ${healthFoodAdvice?.conditionsSummary}. Suggest one safe specific Greek dish & avoid note.` : 'No special medical dietary restrictions.'}
Return STRICT JSON with keys:
{
  "summaryReport": "...",
  "clothingTip": "...",
  "placeReason": "...",
  "recommendedDish": "...",
  "nutritionReason": "...",
  "avoidNote": "..."
}`;
      const aiRes = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: aiPrompt,
        config: { responseMimeType: 'application/json' },
      });
      const parsed = JSON.parse(String(aiRes?.text || '{}').trim() || '{}');
      if (parsed?.summaryReport) {
        // Only overwrite descriptive prose cleanly
      }
      if (parsed?.clothingTip && typeof parsed.clothingTip === 'string') {
        // Keep safe concise tip
      }
      if (parsed?.placeReason && typeof parsed.placeReason === 'string') {
        placeReason = parsed.placeReason.slice(0, 260);
      }
      if (healthFoodAdvice && parsed?.recommendedDish) {
        healthFoodAdvice = {
          ...healthFoodAdvice,
          recommendedDish: String(parsed.recommendedDish).slice(0, 160),
          nutritionReason: String(parsed.nutritionReason || healthFoodAdvice.nutritionReason).slice(0, 240),
          avoidNote: String(parsed.avoidNote || healthFoodAdvice.avoidNote).slice(0, 180),
        };
      }
    } catch {
      // Deterministic weather + place + health recommendation above is already complete
    }
  }

  const notificationTitle = isAr
    ? `☀️ تقرير الصباح AEGEA · ${rawCity} (${temperatureC}°C)`
    : `☀️ AEGEA Morning Briefing · ${rawCity} (${temperatureC}°C)`;

  const parts: string[] = [];
  if (includeWeatherReport) {
    parts.push(`${isAr ? 'الطقس' : 'Weather'}: ${conditionText} (${temperatureC}°C).`);
  }
  parts.push(
    `${targetKind === 'landmark' ? (isAr ? 'تذكير زيارة معلم' : 'Visit') : (isAr ? 'تذكير مطعم' : 'Dine')}: ${placeName}.`
  );
  if (healthFoodAdvice) {
    parts.push(
      `${isAr ? 'توصية غذائية لحالتك الصحية' : 'Health Meal Advice'}: ${healthFoodAdvice.recommendedDish}.`
    );
  }

  return {
    dateKey: new Date().toISOString().slice(0, 10),
    generatedAt: new Date().toISOString(),
    city: rawCity,
    scheduledTime,
    weatherReport: {
      temperatureC,
      tempMinC,
      tempMaxC,
      windKmh,
      conditionText,
      summaryReport,
      clothingTip,
      isIslandOrCoast,
      sunrise,
      sunset,
    },
    placeReminder: {
      kind: targetKind,
      name: placeName,
      greekName: placeGreek || placeName,
      area: placeArea,
      bestTime: placeBestTime,
      reason: placeReason,
    },
    healthFoodAdvice,
    notificationTitle,
    notificationBody: parts.join('\n'),
  };
}

// FREE Daily Morning Briefing (Weather Report + Visit Reminder + Health-Aware Meal Advice)
app.post('/api/daily-briefing', aiRecommendLimiter, requireSameOriginOrHeader, async (req: Request, res: Response) => {
  const report = await buildDailyBriefingReport(req.body || {});
  return res.json({ report });
});

// ============================================================================
// REAL BACKGROUND WEB PUSH (STATUS BAR & LOCK SCREEN NOTIFICATIONS WITH SOUND)
// ============================================================================
const VAPID_FILE = path.join(DATA_DIR, 'vapid-keys.json');
const PUSH_SUBS_FILE = path.join(DATA_DIR, 'push-subscriptions.json');

interface StoredPushSub {
  endpoint: string;
  subscription: WebPushTypes.PushSubscription;
  scheduledTime: string;
  timezoneOffsetMinutes: number;
  city: string;
  reminderType: 'both' | 'landmark' | 'restaurant';
  customPlaceName?: string;
  includeWeatherReport: boolean;
  includeHealthFoodTip: boolean;
  healthProfile?: any;
  language: string;
  enabled: boolean;
  lastFiredDateKey?: string;
  updatedAt: string;
}

function loadOrCreateVapidKeys(): { publicKey: string; privateKey: string } {
  const envPub = process.env.VAPID_PUBLIC_KEY?.trim();
  const envPriv = process.env.VAPID_PRIVATE_KEY?.trim();
  if (envPub && envPriv) {
    return { publicKey: envPub, privateKey: envPriv };
  }
  try {
    if (fs.existsSync(VAPID_FILE)) {
      const raw = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8'));
      if (raw?.publicKey && raw?.privateKey) {
        return { publicKey: raw.publicKey, privateKey: raw.privateKey };
      }
    }
  } catch {
    // regenerate below
  }
  const generated = webpush.generateVAPIDKeys();
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(VAPID_FILE, JSON.stringify(generated, null, 2), 'utf8');
  } catch {
    // non-fatal ephemeral runtime
  }
  return generated;
}

const vapidKeys = loadOrCreateVapidKeys();
webpush.setVapidDetails('mailto:support@aegea-guide.app', vapidKeys.publicKey, vapidKeys.privateKey);

function readPushSubs(): StoredPushSub[] {
  try {
    if (!fs.existsSync(PUSH_SUBS_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(PUSH_SUBS_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writePushSubs(list: StoredPushSub[]) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(PUSH_SUBS_FILE, JSON.stringify(list, null, 2), 'utf8');
  } catch {
    // ignore fs errors in read-only environments
  }
}

app.get('/api/push/vapid-public-key', (_req: Request, res: Response) => {
  res.json({ publicKey: vapidKeys.publicKey });
});

app.post('/api/push/subscribe', requireSameOriginOrHeader, (req: Request, res: Response) => {
  const {
    subscription,
    scheduledTime = '08:00',
    timezoneOffsetMinutes = 0,
    city = 'Athens',
    reminderType = 'both',
    customPlaceName = '',
    includeWeatherReport = true,
    includeHealthFoodTip = true,
    healthProfile,
    language = 'Arabic',
    enabled = true,
  } = req.body || {};

  if (!subscription || typeof subscription.endpoint !== 'string' || !subscription.keys) {
    return res.status(400).json({ error: 'Valid PushSubscription is required.' });
  }

  const list = readPushSubs();
  const idx = list.findIndex((s) => s.endpoint === subscription.endpoint);
  const existingLastFired = idx >= 0 ? list[idx].lastFiredDateKey : undefined;

  const entry: StoredPushSub = {
    endpoint: subscription.endpoint,
    subscription,
    scheduledTime: /^\d{2}:\d{2}$/.test(String(scheduledTime)) ? String(scheduledTime) : '08:00',
    timezoneOffsetMinutes: Number.isFinite(Number(timezoneOffsetMinutes)) ? Number(timezoneOffsetMinutes) : 0,
    city: String(city || 'Athens').trim() || 'Athens',
    reminderType: reminderType === 'landmark' || reminderType === 'restaurant' ? reminderType : 'both',
    customPlaceName: String(customPlaceName || '').trim(),
    includeWeatherReport: includeWeatherReport !== false,
    includeHealthFoodTip: includeHealthFoodTip !== false,
    healthProfile,
    language: String(language || 'Arabic'),
    enabled: Boolean(enabled),
    lastFiredDateKey:
      idx >= 0 && list[idx].scheduledTime === scheduledTime ? existingLastFired : undefined,
    updatedAt: new Date().toISOString(),
  };

  if (idx >= 0) {
    list[idx] = entry;
  } else {
    list.push(entry);
  }
  writePushSubs(list);
  return res.json({ ok: true });
});

app.post('/api/push/unsubscribe', requireSameOriginOrHeader, (req: Request, res: Response) => {
  const endpoint = String(req.body?.endpoint || '').trim();
  if (!endpoint) return res.json({ ok: true });
  const next = readPushSubs().filter((s) => s.endpoint !== endpoint);
  writePushSubs(next);
  return res.json({ ok: true });
});

app.post('/api/push/test', aiRecommendLimiter, requireSameOriginOrHeader, async (req: Request, res: Response) => {
  const { subscription, ...briefingParams } = req.body || {};
  const report = await buildDailyBriefingReport(briefingParams);

  let pushed = false;
  if (subscription && typeof subscription.endpoint === 'string' && subscription.keys) {
    try {
      await webpush.sendNotification(
        subscription,
        JSON.stringify({
          title: report.notificationTitle,
          body: report.notificationBody,
          url: '/',
        }),
        { TTL: 3600, urgency: 'high' }
      );
      pushed = true;
    } catch (err: any) {
      if (err?.statusCode === 404 || err?.statusCode === 410) {
        const next = readPushSubs().filter((s) => s.endpoint !== subscription.endpoint);
        writePushSubs(next);
      }
      console.warn('[WEB PUSH TEST]', err?.message || err);
    }
  }

  return res.json({
    ok: true,
    pushed,
    title: report.notificationTitle,
    body: report.notificationBody,
  });
});

// Background 30-second daily cron dispatching real lock-screen pushes at scheduled local hour
let pushTickBusy = false;
setInterval(async () => {
  if (pushTickBusy) return;
  const subs = readPushSubs();
  if (subs.length === 0) return;

  pushTickBusy = true;
  try {
    let changed = false;
    const survivors: StoredPushSub[] = [];
    const nowMs = Date.now();

    for (const sub of subs) {
      if (!sub.enabled) {
        survivors.push(sub);
        continue;
      }

      const userLocalDate = new Date(nowMs - (sub.timezoneOffsetMinutes || 0) * 60000);
      const localDateKey = userLocalDate.toISOString().slice(0, 10);
      const localMinutes = userLocalDate.getUTCHours() * 60 + userLocalDate.getUTCMinutes();
      const [hh, mm] = String(sub.scheduledTime || '08:00').split(':').map(Number);
      const targetMinutes = (Number.isFinite(hh) ? hh : 8) * 60 + (Number.isFinite(mm) ? mm : 0);

      if (sub.lastFiredDateKey !== localDateKey && localMinutes >= targetMinutes) {
        try {
          const report = await buildDailyBriefingReport({
            city: sub.city,
            language: sub.language,
            scheduledTime: sub.scheduledTime,
            reminderType: sub.reminderType,
            customPlaceName: sub.customPlaceName,
            includeWeatherReport: sub.includeWeatherReport,
            includeHealthFoodTip: sub.includeHealthFoodTip,
            healthProfile: sub.healthProfile,
          });
          await webpush.sendNotification(
            sub.subscription,
            JSON.stringify({
              title: report.notificationTitle,
              body: report.notificationBody,
              url: '/',
            }),
            { TTL: 21600, urgency: 'high' }
          );
          sub.lastFiredDateKey = localDateKey;
          changed = true;
          survivors.push(sub);
        } catch (err: any) {
          if (err?.statusCode === 404 || err?.statusCode === 410) {
            changed = true;
          } else {
            survivors.push(sub);
          }
        }
      } else {
        survivors.push(sub);
      }
    }

    if (changed) {
      writePushSubs(survivors);
    }
  } finally {
    pushTickBusy = false;
  }
}, 30000);

// Always return JSON for unknown /api/* routes or unhandled API errors (never HTML)
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

app.use((err: any, req: Request, res: Response, next: NextFunction) => {
  if (req.path.startsWith('/api/')) {
    console.error('[API ERROR]', err);
    return res.status(err?.status || 500).json({ error: err?.message || 'Internal server error.' });
  }
  return next(err);
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    process.env.DISABLE_HMR = 'true';
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });

    // Vite 8 still calls transport.connect(...) inside /@vite/client even with hmr: false / ws: false.
    // Disable that WebSocket connection in dev preview so the iframe never logs WebSocket closed errors.
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' || (req.path !== '/@vite/client' && !req.url.startsWith('/@vite/client?'))) {
        return next();
      }

      delete req.headers['accept-encoding'];
      delete req.headers['if-none-match'];

      const chunks: Buffer[] = [];
      let deferredStatus: number | undefined;
      let deferredMessage: string | undefined;
      let deferredHeaders: Record<string, any> | undefined;

      const origWriteHead = res.writeHead.bind(res);
      const origWrite = res.write.bind(res);
      const origEnd = res.end.bind(res);

      (res as any).writeHead = (statusCode: number, reasonOrHeaders?: any, maybeHeaders?: any) => {
        deferredStatus = statusCode;
        if (typeof reasonOrHeaders === 'string') {
          deferredMessage = reasonOrHeaders;
          deferredHeaders = maybeHeaders;
        } else if (reasonOrHeaders && typeof reasonOrHeaders === 'object') {
          deferredHeaders = reasonOrHeaders;
        }
        return res;
      };

      (res as any).write = (chunk: any, encoding?: any) => {
        if (chunk !== undefined && chunk !== null) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8'));
        }
        return true;
      };

      (res as any).end = (chunk?: any, encoding?: any, cb?: any) => {
        if (typeof chunk === 'function') {
          cb = chunk;
          chunk = undefined;
        } else if (typeof encoding === 'function') {
          cb = encoding;
          encoding = undefined;
        }
        if (chunk !== undefined && chunk !== null) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8'));
        }

        const rawCode = Buffer.concat(chunks).toString('utf8');
        const patchedCode = rawCode
          .replace('transport.connect(createHMRHandler(handleMessage));', '/* HMR WebSocket disabled */')
          .replace('else throw new SendBeforeConnectError("send was called before connect");', 'else return;')
          .replace('else throw new SendBeforeConnectError("invoke was called before connect");', 'else return;');

        res.writeHead = origWriteHead;
        res.write = origWrite;
        res.end = origEnd;

        if (deferredHeaders) {
          for (const [k, v] of Object.entries(deferredHeaders)) {
            if (k.toLowerCase() !== 'content-length' && k.toLowerCase() !== 'etag') {
              res.setHeader(k, v as any);
            }
          }
        }
        res.removeHeader('content-length');
        res.removeHeader('etag');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Length', Buffer.byteLength(patchedCode, 'utf8'));

        if (deferredStatus !== undefined) {
          if (deferredMessage) {
            origWriteHead(deferredStatus, deferredMessage);
          } else {
            origWriteHead(deferredStatus);
          }
        }

        return origEnd(patchedCode, 'utf8', cb);
      };

      return vite.middlewares(req, res, next);
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const baseName = path.basename(filePath);
          if (
            baseName === 'index.html' ||
            baseName === 'sw.js' ||
            baseName === 'registerSW.js' ||
            baseName === 'sw-notifications.js' ||
            baseName === 'manifest.webmanifest' ||
            /^workbox-.*\.js$/i.test(baseName)
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Greek Food & Taverna AI Matchmaker running on http://0.0.0.0:${port}`);
  });
}

startServer();
