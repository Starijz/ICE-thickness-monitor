/**
 * Google Sheets API v4 Integration Service
 * Manages OAuth 2.0 (Google Identity Services token client),
 * spreadsheet year sheets (e.g. "2026"), header creation,
 * appending session rows, and offline queue synchronization.
 */

import { MeasurementSession, PointLocation, RinkConfig, ThicknessThresholds } from '../types';
import { DEFAULT_THRESHOLDS } from '../data/defaultPoints';
import { FMC_27_LAYOUT } from '../config/fmc27';
import { addToSyncQueue, getSyncQueue, removeFromSyncQueue, updateSyncQueueItem } from '../db/indexedDb';

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const GOOGLE_OAUTH_SCOPE =
  'https://www.googleapis.com/auth/spreadsheets openid email https://www.googleapis.com/auth/userinfo.email';
export const DEFAULT_GOOGLE_CLIENT_ID: string =
  (import.meta as any).env?.VITE_GOOGLE_CLIENT_ID || '';
export const PRIMARY_ADMIN_EMAIL = 'starijz@gmail.com';

export function isPrimaryAdminEmail(email?: string | null): boolean {
  return (email || '').trim().toLowerCase() === PRIMARY_ADMIN_EMAIL.toLowerCase();
}

export const CONFIG_SHEET_TITLE = 'Config';
const CONFIG_HEADER_ROW = [
  'RinkId',
  'RinkName',
  'SheetNamePattern',
  'PointsJson',
  'ThresholdsJson',
  'IsActive',
];

export class SheetsAccessError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'SheetsAccessError';
    this.status = status;
  }
}

export function resolveSheetTitle(
  pattern: string | undefined,
  year: string | number,
  fallbackRinkName?: string
): string {
  const yearStr = String(year || new Date().getFullYear());
  const cleanPattern = (pattern || '').trim();
  if (cleanPattern) {
    return cleanPattern.replace(/\{year\}/gi, yearStr);
  }
  const cleanRink = (fallbackRinkName || '').trim();
  return cleanRink ? `${yearStr}_${cleanRink}` : yearStr;
}

const SESSION_TOKEN_KEY = 'ice_gsi_token';
const SESSION_EXPIRY_KEY = 'ice_gsi_token_exp';
const SESSION_USER_EMAIL_KEY = 'ice_gsi_user_email';
const CONSENTED_CLIENT_KEY = 'ice_gsi_consented_client';

// In-memory token storage with localStorage + sessionStorage fallback
let inMemoryAccessToken: string | null = null;
let tokenExpiresAt: number = 0;
let inMemoryUserEmail: string | null = null;

/**
 * Extract clean Spreadsheet ID from raw ID or full Google Sheets URL
 */
export function extractSpreadsheetId(input: string): string {
  if (!input) return '';
  const trimmed = input.trim();
  // Match https://docs.google.com/spreadsheets/d/{SPREADSHEET_ID}/...
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/i);
  if (urlMatch && urlMatch[1]) {
    return urlMatch[1];
  }
  // Otherwise strip query params / hashes if any
  const clean = trimmed.split('?')[0].split('#')[0].replace(/\/+$/, '');
  return clean;
}

/**
 * Format date & time strictly as "DD.MM.YYYY, HH:mm:ss" (e.g. "30.09.2026, 15:11:49")
 * Unified across all devices, operating systems, and browser locales.
 */
export function formatSessionDateTime(input?: string | number | Date): string {
  if (!input) {
    return formatFromDateObj(new Date());
  }

  if (input instanceof Date) {
    return isNaN(input.getTime()) ? formatFromDateObj(new Date()) : formatFromDateObj(input);
  }

  if (typeof input === 'number') {
    const d = new Date(input);
    return isNaN(d.getTime()) ? formatFromDateObj(new Date()) : formatFromDateObj(d);
  }

  const str = String(input).trim();
  if (!str) {
    return formatFromDateObj(new Date());
  }

  // If already in DD.MM.YYYY, HH:mm:ss format, ensure proper 2-digit padding
  const ddmmyyyyMatch = str.match(
    /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:,\s*|\s+)(\d{1,2}):(\d{2})(?::(\d{2}))?$/
  );
  if (ddmmyyyyMatch) {
    const [, d, m, y, h, min, s] = ddmmyyyyMatch;
    const pad = (n: string | number) => String(n).padStart(2, '0');
    return `${pad(d)}.${pad(m)}.${y}, ${pad(h)}:${pad(min)}:${pad(s || '00')}`;
  }

  // Parse ISO strings or standard date strings (e.g., "10/23/2026, 12:04:50 PM")
  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    return formatFromDateObj(parsed);
  }

  return formatFromDateObj(new Date());
}

function formatFromDateObj(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const day = pad(d.getDate());
  const month = pad(d.getMonth() + 1);
  const year = d.getFullYear();
  const hours = pad(d.getHours());
  const minutes = pad(d.getMinutes());
  const seconds = pad(d.getSeconds());
  return `${day}.${month}.${year}, ${hours}:${minutes}:${seconds}`;
}

export function getCachedToken(): string | null {
  const now = Date.now();
  if (inMemoryAccessToken && now < tokenExpiresAt) {
    return inMemoryAccessToken;
  }

  // Fallback to localStorage (and sessionStorage) so tokens survive page reloads & build updates
  if (typeof window !== 'undefined') {
    try {
      const savedToken =
        localStorage.getItem(SESSION_TOKEN_KEY) || sessionStorage.getItem(SESSION_TOKEN_KEY);
      const savedExp =
        localStorage.getItem(SESSION_EXPIRY_KEY) || sessionStorage.getItem(SESSION_EXPIRY_KEY);
      if (savedToken && savedExp) {
        const exp = parseInt(savedExp, 10);
        if (now < exp) {
          inMemoryAccessToken = savedToken;
          tokenExpiresAt = exp;
          return savedToken;
        } else {
          localStorage.removeItem(SESSION_TOKEN_KEY);
          localStorage.removeItem(SESSION_EXPIRY_KEY);
          sessionStorage.removeItem(SESSION_TOKEN_KEY);
          sessionStorage.removeItem(SESSION_EXPIRY_KEY);
        }
      }
    } catch {
      // Ignore storage errors
    }
  }

  return null;
}

export function setCachedToken(token: string, expiresInSeconds: number = 3600) {
  inMemoryAccessToken = token;
  tokenExpiresAt = Date.now() + expiresInSeconds * 1000 - 60000; // 1 min buffer

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(SESSION_TOKEN_KEY, token);
      localStorage.setItem(SESSION_EXPIRY_KEY, tokenExpiresAt.toString());
      sessionStorage.setItem(SESSION_TOKEN_KEY, token);
      sessionStorage.setItem(SESSION_EXPIRY_KEY, tokenExpiresAt.toString());
    } catch {
      // Ignore storage errors
    }
  }
}

export function getCachedUserEmail(): string | null {
  if (inMemoryUserEmail) {
    return inMemoryUserEmail;
  }

  if (typeof window !== 'undefined') {
    try {
      const savedEmail =
        localStorage.getItem(SESSION_USER_EMAIL_KEY) ||
        sessionStorage.getItem(SESSION_USER_EMAIL_KEY);
      if (savedEmail) {
        inMemoryUserEmail = savedEmail;
        return savedEmail;
      }
    } catch {
      // Ignore
    }
  }

  return null;
}

export function setCachedUserEmail(email: string) {
  inMemoryUserEmail = email;
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(SESSION_USER_EMAIL_KEY, email);
      sessionStorage.setItem(SESSION_USER_EMAIL_KEY, email);
    } catch {
      // Ignore
    }
  }
}

/**
 * Checks if a token is cached but its user email is missing
 */
export function hasTokenMissingEmail(): boolean {
  const token = getCachedToken();
  const email = getCachedUserEmail();
  return !!token && !email;
}

/**
 * Fetch authenticated user profile email using multiple fallback Google endpoints:
 * 1. Google OAuth2 UserInfo (/oauth2/v3/userinfo)
 * 2. OpenID Connect UserInfo (/v1/userinfo)
 * 3. TokenInfo (/oauth2/v3/tokeninfo)
 */
export async function fetchUserEmail(accessToken: string): Promise<string | null> {
  const cached = getCachedUserEmail();
  if (cached) return cached;

  if (!accessToken) return null;

  // 1. Try Google OAuth2 UserInfo endpoint
  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (res.ok) {
      const data = await res.json();
      if (data.email) {
        setCachedUserEmail(data.email);
        return data.email;
      }
    }
  } catch (e) {
    console.warn('Could not fetch user email from Google UserInfo:', e);
  }

  // 2. Fallback to OpenID Connect userinfo endpoint
  try {
    const oidcRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (oidcRes.ok) {
      const oidcData = await oidcRes.json();
      if (oidcData.email) {
        setCachedUserEmail(oidcData.email);
        return oidcData.email;
      }
    }
  } catch {
    // Ignore
  }

  // 3. Fallback to Google tokeninfo endpoint (often contains email if user signed in with email scope)
  try {
    const tokenInfoRes = await fetch(
      `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(accessToken)}`
    );
    if (tokenInfoRes.ok) {
      const info = await tokenInfoRes.json();
      if (info.email) {
        setCachedUserEmail(info.email);
        return info.email;
      }
    }
  } catch (e) {
    console.warn('Could not fetch tokeninfo from Google:', e);
  }

  return null;
}

export function clearCachedToken() {
  inMemoryAccessToken = null;
  tokenExpiresAt = 0;
  inMemoryUserEmail = null;
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(SESSION_TOKEN_KEY);
      localStorage.removeItem(SESSION_EXPIRY_KEY);
      sessionStorage.removeItem(SESSION_TOKEN_KEY);
      sessionStorage.removeItem(SESSION_EXPIRY_KEY);
      localStorage.removeItem(SESSION_USER_EMAIL_KEY);
      sessionStorage.removeItem(SESSION_USER_EMAIL_KEY);
      localStorage.removeItem(CONSENTED_CLIENT_KEY);
      sessionStorage.removeItem(CONSENTED_CLIENT_KEY);
    } catch {
      // Ignore
    }
  }
}

/**
 * Initialize Google Identity Services (GSI) OAuth 2.0 Token Client.
 * When forceConsent is true or email is not yet stored, prompt='consent' is used
 * so Google prompts the user to grant access to their email address.
 */
export function requestGoogleAccessToken(
  clientId: string,
  onSuccess: (token: string, email?: string) => void,
  onError: (err: any) => void,
  forceConsent: boolean = false
) {
  if (typeof window === 'undefined' || !(window as any).google?.accounts?.oauth2) {
    onError(new Error('Google Identity Services script not loaded. Check internet connection.'));
    return;
  }

  const cleanClientId = (clientId || '').trim();
  if (!cleanClientId) {
    onError(new Error('Google Client ID is missing in Settings.'));
    return;
  }

  try {
    let previouslyConsented = false;
    try {
      // Only skip consent screen if client was already consented AND we already have the email
      previouslyConsented =
        !forceConsent &&
        !!getCachedUserEmail() &&
        localStorage.getItem(CONSENTED_CLIENT_KEY) === cleanClientId;
    } catch {
      // Ignore
    }

    const client = (window as any).google.accounts.oauth2.initTokenClient({
      client_id: cleanClientId,
      scope: GOOGLE_OAUTH_SCOPE,
      callback: async (tokenResponse: any) => {
        if (tokenResponse.error) {
          onError(new Error(`OAuth error: ${tokenResponse.error_description || tokenResponse.error}`));
          return;
        }
        if (tokenResponse.access_token) {
          const expiresIn = parseInt(tokenResponse.expires_in, 10) || 3600;
          setCachedToken(tokenResponse.access_token, expiresIn);
          try {
            localStorage.setItem(CONSENTED_CLIENT_KEY, cleanClientId);
          } catch {
            // Ignore
          }

          // Fetch authenticated email address
          const email = await fetchUserEmail(tokenResponse.access_token);
          onSuccess(tokenResponse.access_token, email || undefined);
        }
      },
    });

    client.requestAccessToken({ prompt: previouslyConsented ? '' : 'consent' });
  } catch (err) {
    console.error('Failed to initTokenClient:', err);
    onError(err);
  }
}

/**
 * Check if spreadsheet exists and fetch sheets list
 */
export async function getSpreadsheetDetails(rawSpreadsheetId: string, accessToken: string) {
  const spreadsheetId = extractSpreadsheetId(rawSpreadsheetId);
  if (!spreadsheetId) {
    throw new Error('Spreadsheet ID is empty');
  }

  const url = `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}?fields=properties.title,sheets.properties`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
  });

  if (!res.ok) {
    const errBody = await res.text();
    if (res.status === 404) {
      throw new SheetsAccessError(
        404,
        `Google Таблица не найдена (404). Проверьте ID: "${spreadsheetId}"`
      );
    }
    if (res.status === 403) {
      throw new SheetsAccessError(
        403,
        `Нет доступа к таблице (403). Убедитесь, что таблица доступна авторизованному Google-аккаунту.`
      );
    }
    if (res.status === 401) {
      clearCachedToken();
      throw new SheetsAccessError(
        401,
        `Токен Google авторизации истек (401). Требуется повторный вход.`
      );
    }
    throw new SheetsAccessError(res.status, `Google Sheets API error (${res.status}): ${errBody}`);
  }

  return await res.json();
}

/**
 * Create a brand new Google Spreadsheet for a Venue with a pre-configured Config sheet
 */
export async function createArenaSpreadsheet(
  venueName: string,
  accessToken: string
): Promise<{ spreadsheetId: string; title: string }> {
  const title = (venueName || 'Ice Arena').trim();
  const createRes = await fetch(SHEETS_API_BASE, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: { title },
      sheets: [
        {
          properties: {
            title: CONFIG_SHEET_TITLE,
            gridProperties: { frozenRowCount: 1 },
          },
        },
      ],
    }),
  });

  if (!createRes.ok) {
    const errText = await createRes.text();
    if (createRes.status === 401) clearCachedToken();
    throw new SheetsAccessError(createRes.status, `Не удалось создать таблицу (${createRes.status}): ${errText}`);
  }

  const created = await createRes.json();
  const spreadsheetId = created.spreadsheetId;

  // Write Config header row
  const headerRange = `'${CONFIG_SHEET_TITLE}'!A1:F1`;
  await fetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(
      headerRange
    )}?valueInputOption=RAW`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        majorDimension: 'ROWS',
        values: [CONFIG_HEADER_ROW],
      }),
    }
  );

  return { spreadsheetId, title };
}

/**
 * Ensure the 'Config' sheet exists in an existing spreadsheet and has the expected header row
 */
export async function ensureConfigSheet(rawSpreadsheetId: string, accessToken: string): Promise<void> {
  const spreadsheetId = extractSpreadsheetId(rawSpreadsheetId);
  const details = await getSpreadsheetDetails(spreadsheetId, accessToken);
  const existingSheets = details.sheets || [];
  const hasConfig = existingSheets.some(
    (s: any) => s.properties?.title === CONFIG_SHEET_TITLE
  );

  if (!hasConfig) {
    const addRes = await fetch(`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: {
                title: CONFIG_SHEET_TITLE,
                gridProperties: { frozenRowCount: 1 },
              },
            },
          },
        ],
      }),
    });
    if (!addRes.ok) {
      const errText = await addRes.text();
      if (addRes.status === 403) {
        throw new SheetsAccessError(403, 'Нет прав на создание листа Config');
      }
      if (!errText.includes('already exists')) {
        throw new SheetsAccessError(addRes.status, `Не удалось создать лист Config: ${errText}`);
      }
    }
  }

  // Verify/write row 1 header
  const checkRes = await fetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(
      `'${CONFIG_SHEET_TITLE}'!A1:F1`
    )}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  let needsHeader = true;
  if (checkRes.ok) {
    const data = await checkRes.json();
    const row = data.values?.[0] || [];
    if (String(row[0] || '').trim().toLowerCase() === 'rinkid') {
      needsHeader = false;
    }
  } else if (checkRes.status === 403) {
    throw new SheetsAccessError(403, 'Нет доступа к листу Config');
  }

  if (needsHeader) {
    const putRes = await fetch(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(
        `'${CONFIG_SHEET_TITLE}'!A1:F1`
      )}?valueInputOption=RAW`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          majorDimension: 'ROWS',
          values: [CONFIG_HEADER_ROW],
        }),
      }
    );
    if (!putRes.ok && putRes.status === 403) {
      throw new SheetsAccessError(403, 'Нет прав записи в лист Config');
    }
  }
}

function normalizePointsFromConfig(raw: any): PointLocation[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return FMC_27_LAYOUT.map((p) => ({ ...p }));
  }
  const fmcByNum = new Map<number, PointLocation>();
  FMC_27_LAYOUT.forEach((p) => fmcByNum.set(p.number, p));

  const parsed: PointLocation[] = [];
  raw.forEach((item: any, idx: number) => {
    const num = Number(item?.number ?? idx + 1);
    const x = Number(item?.x);
    const y = Number(item?.y);
    if (!Number.isFinite(num) || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const fmcMatch = fmcByNum.get(num);
    const zone: 'defending' | 'neutral' | 'attacking' =
      item?.zone === 'defending' || item?.zone === 'neutral' || item?.zone === 'attacking'
        ? item.zone
        : x < 22.86
        ? 'defending'
        : x > 37.14
        ? 'attacking'
        : 'neutral';

    parsed.push({
      id: typeof item?.id === 'string' && item.id ? item.id : `pt_${num}`,
      number: num,
      name:
        typeof item?.name === 'string' && item.name.trim()
          ? item.name.trim()
          : fmcMatch?.name || `Point ${num}`,
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
      zone,
    });
  });

  if (parsed.length === 0) {
    return FMC_27_LAYOUT.map((p) => ({ ...p }));
  }
  return parsed.sort((a, b) => a.number - b.number);
}

function normalizeThresholdsFromConfig(raw: any): ThicknessThresholds {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_THRESHOLDS };
  return {
    criticalMin: Number.isFinite(Number(raw.criticalMin))
      ? Number(raw.criticalMin)
      : DEFAULT_THRESHOLDS.criticalMin,
    warningMin: Number.isFinite(Number(raw.warningMin))
      ? Number(raw.warningMin)
      : DEFAULT_THRESHOLDS.warningMin,
    optimalMin: Number.isFinite(Number(raw.optimalMin))
      ? Number(raw.optimalMin)
      : DEFAULT_THRESHOLDS.optimalMin,
    warningMax: Number.isFinite(Number(raw.warningMax))
      ? Number(raw.warningMax)
      : DEFAULT_THRESHOLDS.warningMax,
    criticalMax: Number.isFinite(Number(raw.criticalMax))
      ? Number(raw.criticalMax)
      : DEFAULT_THRESHOLDS.criticalMax,
  };
}

/**
 * Read all rinks from the Config sheet (single source of truth).
 * Returns { venueTitle, rinks, hasConfigSheet }. Throws SheetsAccessError(403) if no access.
 */
export async function readRinksFromConfig(
  rawSpreadsheetId: string,
  accessToken: string
): Promise<{ venueTitle: string; rinks: RinkConfig[]; hasConfigSheet: boolean }> {
  const spreadsheetId = extractSpreadsheetId(rawSpreadsheetId);
  const details = await getSpreadsheetDetails(spreadsheetId, accessToken);
  const venueTitle = details.properties?.title || '';
  const hasConfigSheet = (details.sheets || []).some(
    (s: any) => s.properties?.title === CONFIG_SHEET_TITLE
  );

  if (!hasConfigSheet) {
    return { venueTitle, rinks: [], hasConfigSheet: false };
  }

  const range = `'${CONFIG_SHEET_TITLE}'!A2:F`;
  const url = `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(
    range
  )}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res.ok) {
    const errText = await res.text();
    if (res.status === 403) {
      throw new SheetsAccessError(403, 'Нет доступа к таблице (403)');
    }
    if (res.status === 401) {
      clearCachedToken();
      throw new SheetsAccessError(401, 'Токен истек (401)');
    }
    throw new SheetsAccessError(res.status, `Ошибка чтения Config (${res.status}): ${errText}`);
  }

  const data = await res.json();
  const rows: any[][] = data.values || [];
  const rinks: RinkConfig[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.length === 0) continue;
    const rinkId = String(row[0] || '').trim();
    const rinkName = String(row[1] || '').trim();
    if (!rinkId && !rinkName) continue;

    const effectiveId = rinkId || `rink_${i + 1}`;
    const effectiveName = rinkName || effectiveId;
    const sheetNamePattern = String(row[2] || '').trim() || `{year}_${effectiveName}`;

    let parsedPoints: PointLocation[] = FMC_27_LAYOUT.map((p) => ({ ...p }));
    if (row[3]) {
      try {
        parsedPoints = normalizePointsFromConfig(JSON.parse(String(row[3])));
      } catch {
        parsedPoints = FMC_27_LAYOUT.map((p) => ({ ...p }));
      }
    }

    let parsedThresholds: ThicknessThresholds = { ...DEFAULT_THRESHOLDS };
    if (row[4]) {
      try {
        parsedThresholds = normalizeThresholdsFromConfig(JSON.parse(String(row[4])));
      } catch {
        parsedThresholds = { ...DEFAULT_THRESHOLDS };
      }
    }

    const activeStr = String(row[5] ?? 'TRUE').trim().toLowerCase();
    const isActive = activeStr !== 'false' && activeStr !== '0' && activeStr !== 'no';

    rinks.push({
      rinkId: effectiveId,
      rinkName: effectiveName,
      sheetNamePattern,
      points: parsedPoints,
      thresholds: parsedThresholds,
      isActive,
    });
  }

  return { venueTitle, rinks, hasConfigSheet: true };
}

/**
 * Insert or update a Rink row in the Config sheet
 */
export async function upsertRinkInConfig(
  rawSpreadsheetId: string,
  rink: RinkConfig,
  accessToken: string
): Promise<void> {
  const spreadsheetId = extractSpreadsheetId(rawSpreadsheetId);
  await ensureConfigSheet(spreadsheetId, accessToken);

  const idsRes = await fetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(
      `'${CONFIG_SHEET_TITLE}'!A2:A`
    )}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  if (!idsRes.ok) {
    if (idsRes.status === 403) {
      throw new SheetsAccessError(403, 'Нет прав на чтение/запись Config (403)');
    }
    if (idsRes.status === 401) {
      clearCachedToken();
      throw new SheetsAccessError(401, 'Токен истек (401)');
    }
  }

  let existingRowNumber: number | null = null;
  if (idsRes.ok) {
    const idsData = await idsRes.json();
    const values: any[][] = idsData.values || [];
    for (let i = 0; i < values.length; i++) {
      if (String(values[i]?.[0] || '').trim() === rink.rinkId) {
        existingRowNumber = i + 2; // 1-indexed, row 1 is header
        break;
      }
    }
  }

  const serializedPoints = JSON.stringify(
    [...rink.points]
      .sort((a, b) => a.number - b.number)
      .map((p) => ({
        id: p.id,
        number: p.number,
        name: p.name,
        x: p.x,
        y: p.y,
        zone: p.zone,
      }))
  );
  const serializedThresholds = JSON.stringify(rink.thresholds);

  const rowValues = [
    rink.rinkId,
    rink.rinkName,
    rink.sheetNamePattern || `{year}_${rink.rinkName}`,
    serializedPoints,
    serializedThresholds,
    rink.isActive ? 'TRUE' : 'FALSE',
  ];

  if (existingRowNumber !== null) {
    const targetRange = `'${CONFIG_SHEET_TITLE}'!A${existingRowNumber}:F${existingRowNumber}`;
    const putRes = await fetch(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(
        targetRange
      )}?valueInputOption=RAW`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          majorDimension: 'ROWS',
          values: [rowValues],
        }),
      }
    );
    if (!putRes.ok) {
      const errText = await putRes.text();
      throw new SheetsAccessError(putRes.status, `Ошибка обновления Config (${putRes.status}): ${errText}`);
    }
  } else {
    const appendRes = await fetch(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(
        `'${CONFIG_SHEET_TITLE}'!A1`
      )}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          majorDimension: 'ROWS',
          values: [rowValues],
        }),
      }
    );
    if (!appendRes.ok) {
      const errText = await appendRes.text();
      throw new SheetsAccessError(
        appendRes.status,
        `Ошибка добавления площадки в Config (${appendRes.status}): ${errText}`
      );
    }
  }
}

/**
 * Test connection to spreadsheet
 */
export async function testSpreadsheetConnection(
  rawSpreadsheetId: string,
  accessToken: string
): Promise<{ success: boolean; title?: string; sheets?: string[]; error?: string }> {
  try {
    const data = await getSpreadsheetDetails(rawSpreadsheetId, accessToken);
    const title = data.properties?.title || 'Таблица';
    const sheets = (data.sheets || []).map((s: any) => s.properties?.title).filter(Boolean);
    return {
      success: true,
      title,
      sheets,
    };
  } catch (e: any) {
    return {
      success: false,
      error: e.message || String(e),
    };
  }
}

/**
 * Build standard header row:
 * ["Email", "Date", "Point 1", "Point 2", "Point 3", ...]
 * Email is column 1 (A), Date is column 2 (B), followed by measurement points
 */
export function buildHeaderRow(points: PointLocation[]): string[] {
  const sorted = [...points].sort((a, b) => a.number - b.number);
  const headers = ['Email', 'Date'];
  sorted.forEach((p) => {
    headers.push(`Point ${p.number}`);
  });
  return headers;
}

/**
 * Ensure sheet has header row. If row 1 is empty, write header.
 * If sheet has old header ('Date' in column A), automatically insert column A for 'Email'.
 */
export async function ensureHeaderRow(
  spreadsheetId: string,
  yearTitle: string,
  points: PointLocation[],
  accessToken: string,
  allSheets?: any[]
): Promise<void> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  // Numeric sheet titles MUST be quoted in single quotes, e.g. '2026'!1:1
  const readRange = `'${yearTitle}'!1:1`;
  const getUrl = `${SHEETS_API_BASE}/${encodeURIComponent(cleanId)}/values/${encodeURIComponent(readRange)}`;

  try {
    const res = await fetch(getUrl, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (res.ok) {
      const data = await res.json();
      if (data.values && data.values.length > 0 && data.values[0].length > 0) {
        const firstCol = String(data.values[0][0] || '').trim().toLowerCase();

        // If header already has Email as column A, nothing needs to be migrated
        if (firstCol === 'email') {
          return;
        }

        // If header starts with 'Date' (old schema), insert a new column A for 'Email'
        // so that existing data cleanly shifts to columns B, C, D... and A1 becomes 'Email'
        if (firstCol === 'date' || firstCol.startsWith('point')) {
          try {
            let sheetId: number | undefined;
            if (allSheets) {
              const found = allSheets.find((s: any) => s.properties?.title === yearTitle);
              sheetId = found?.properties?.sheetId;
            }
            if (sheetId === undefined) {
              const details = await getSpreadsheetDetails(cleanId, accessToken);
              const found = (details.sheets || []).find((s: any) => s.properties?.title === yearTitle);
              sheetId = found?.properties?.sheetId;
            }

            if (sheetId !== undefined) {
              // 1. Insert column at index 0
              const batchUpdateUrl = `${SHEETS_API_BASE}/${encodeURIComponent(cleanId)}:batchUpdate`;
              await fetch(batchUpdateUrl, {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${accessToken}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  requests: [
                    {
                      insertDimension: {
                        range: {
                          sheetId,
                          dimension: 'COLUMNS',
                          startIndex: 0,
                          endIndex: 1,
                        },
                        inheritFromBefore: false,
                      },
                    },
                  ],
                }),
              });

              // 2. Write 'Email' into cell A1
              const writeRange = `'${yearTitle}'!A1`;
              const putUrl = `${SHEETS_API_BASE}/${encodeURIComponent(cleanId)}/values/${encodeURIComponent(
                writeRange
              )}?valueInputOption=USER_ENTERED`;
              await fetch(putUrl, {
                method: 'PUT',
                headers: {
                  Authorization: `Bearer ${accessToken}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  majorDimension: 'ROWS',
                  values: [['Email']],
                }),
              });

              return;
            }
          } catch (migrateErr) {
            console.warn('Could not insert Email column into existing sheet:', migrateErr);
          }
        } else {
          return;
        }
      }
    }
  } catch (e) {
    console.warn('Could not read existing header row:', e);
  }

  // Row 1 is empty or missing, write header
  const headerRow = buildHeaderRow(points);
  const writeRange = `'${yearTitle}'!A1`;
  const putUrl = `${SHEETS_API_BASE}/${encodeURIComponent(cleanId)}/values/${encodeURIComponent(
    writeRange
  )}?valueInputOption=USER_ENTERED`;

  await fetch(putUrl, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      majorDimension: 'ROWS',
      values: [headerRow],
    }),
  });
}

/**
 * Create a new worksheet for the given year and format it with header row
 */
export async function createYearWorksheetWithHeader(
  rawSpreadsheetId: string,
  yearTitle: string,
  points: PointLocation[],
  accessToken: string
): Promise<number> {
  const spreadsheetId = extractSpreadsheetId(rawSpreadsheetId);

  // 1. Batch update: Add sheet
  const addSheetUrl = `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`;
  const addSheetBody = {
    requests: [
      {
        addSheet: {
          properties: {
            title: yearTitle,
            gridProperties: {
              frozenRowCount: 1,
            },
          },
        },
      },
    ],
  };

  const addRes = await fetch(addSheetUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(addSheetBody),
  });

  if (!addRes.ok) {
    const errText = await addRes.text();
    // If sheet already exists, ignore error and continue to header
    if (!errText.includes('already exists')) {
      throw new Error(`Не удалось создать лист "${yearTitle}": ${errText}`);
    }
  }

  let newSheetId = 0;
  try {
    const addResult = await addRes.json();
    newSheetId = addResult.replies?.[0]?.addSheet?.properties?.sheetId || 0;
  } catch {
    //
  }

  // 2. Write standard header row ("Email", "Date", "Point 1", "Point 2", ...)
  const headerRow = buildHeaderRow(points);
  const writeRange = `'${yearTitle}'!A1`;
  const putUrl = `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(
    writeRange
  )}?valueInputOption=USER_ENTERED`;

  const headerRes = await fetch(putUrl, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      majorDimension: 'ROWS',
      values: [headerRow],
    }),
  });

  if (!headerRes.ok) {
    const headerErr = await headerRes.text();
    console.warn(`Worksheet created, but header row failed: ${headerErr}`);
  }

  return newSheetId;
}

/**
 * Append session row to the sheet:
 * A: User Email with whose authorization data was sent
 * B: Timestamp (formatted Date & Time)
 * C..N: thickness value in mm for point1, point2...
 */
export async function appendSessionRow(
  rawSpreadsheetId: string,
  yearTitle: string,
  session: MeasurementSession,
  points: PointLocation[],
  accessToken: string
) {
  const spreadsheetId = extractSpreadsheetId(rawSpreadsheetId);
  const sortedPoints = [...points].sort((a, b) => a.number - b.number);
  const userEmail = session.userEmail || getCachedUserEmail() || '';
  const sessionDate = formatSessionDateTime(session.timestamp || session.formattedDate || new Date());

  const rowData: (string | number)[] = [
    userEmail,
    sessionDate,
  ];

  for (const pt of sortedPoints) {
    const val = session.measurements[pt.number];
    if (val !== undefined && val !== null && !isNaN(Number(val))) {
      rowData.push(Number(val));
    } else {
      rowData.push(''); // Empty cell if not measured
    }
  }

  // Quoted range for numeric sheet name e.g. '2026'!A1:append
  const targetRange = `'${yearTitle}'!A1`;
  const appendUrl = `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(
    targetRange
  )}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;

  const res = await fetch(appendUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      majorDimension: 'ROWS',
      values: [rowData],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    if (res.status === 401) {
      clearCachedToken();
    }
    throw new Error(`Ошибка записи в таблицу (${res.status}): ${errText}`);
  }

  return await res.json();
}

/**
 * Main Save Session function:
 * Checks current year worksheet, creates/verifies header, and appends row.
 * Handles offline fallback gracefully.
 */
export async function syncSessionToGoogleSheets(
  session: MeasurementSession,
  points: PointLocation[],
  rawSpreadsheetId: string,
  customToken?: string,
  targetSheetName?: string
): Promise<{ success: boolean; message: string; queuedLocally?: boolean; details?: any }> {
  const token = customToken || getCachedToken();
  const spreadsheetId = extractSpreadsheetId(rawSpreadsheetId);

  // If no spreadsheet ID or offline or no token, queue locally
  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;

  if (!spreadsheetId || !token || !isOnline) {
    if (!session.userEmail) {
      const cachedEmail = getCachedUserEmail();
      if (cachedEmail) session.userEmail = cachedEmail;
    }
    const reason = !isOnline
      ? 'Офлайн режим'
      : !token
      ? 'Требуется вход в Google'
      : 'Не задан ID таблицы';
    await addToSyncQueue(session, reason);
    return {
      success: false,
      queuedLocally: true,
      message: !isOnline
        ? 'Нет подключения к сети. Сессия сохранена в локальную очередь.'
        : !token
        ? 'Сессия сохранена локально. Нажмите «Синхронизировать с Google» для отправки.'
        : 'Сессия сохранена локально. Укажите ID Google Таблицы в настройках.',
    };
  }

  try {
    // Populate userEmail if not present in session
    if (!session.userEmail) {
      const email = getCachedUserEmail() || (await fetchUserEmail(token));
      if (email) {
        session.userEmail = email;
      }
    }

    const sessionYear = new Date(session.timestamp).getFullYear().toString();
    const targetSheetTitle =
      (session.targetSheetName || targetSheetName || '').trim() || sessionYear;
    const effectivePoints =
      session.pointsConfig && session.pointsConfig.length > 0 ? session.pointsConfig : points;

    // 1. Get sheets list
    const details = await getSpreadsheetDetails(spreadsheetId, token);
    const existingSheets = details.sheets || [];
    const targetSheetExists = existingSheets.some(
      (s: any) => s.properties?.title === targetSheetTitle
    );

    // 2. If worksheet does not exist, create it with standard header ('Email', 'Date', 'Point 1'...)
    if (!targetSheetExists) {
      await createYearWorksheetWithHeader(spreadsheetId, targetSheetTitle, effectivePoints, token);
    } else {
      // Make sure existing sheet has header row (migrating old format if needed)
      await ensureHeaderRow(spreadsheetId, targetSheetTitle, effectivePoints, token, existingSheets);
    }

    // 3. Append session data
    const appendResult = await appendSessionRow(
      spreadsheetId,
      targetSheetTitle,
      session,
      effectivePoints,
      token
    );

    const emailNote = session.userEmail ? ` [${session.userEmail}]` : '';

    return {
      success: true,
      message: `Данные успешно сохранены в Google Таблицу (Лист "${targetSheetTitle}"${emailNote})`,
      details: appendResult,
    };
  } catch (err: any) {
    console.error('Google Sheets sync error:', err);
    await addToSyncQueue(session, err.message || 'Ошибка сети');
    return {
      success: false,
      queuedLocally: true,
      message: `Ошибка отправки: ${err.message || err}. Сессия сохранена в локальную очередь.`,
    };
  }
}

/**
 * Process offline sync queue
 */
export async function processOfflineSyncQueue(
  points: PointLocation[],
  rawSpreadsheetId: string,
  customToken?: string
): Promise<{ processed: number; failed: number }> {
  const token = customToken || getCachedToken();
  const spreadsheetId = extractSpreadsheetId(rawSpreadsheetId);
  if (!token || !spreadsheetId || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return { processed: 0, failed: 0 };
  }

  const queue = await getSyncQueue();
  let processed = 0;
  let failed = 0;

  for (const item of queue) {
    try {
      const effectivePoints =
        item.session.pointsConfig && item.session.pointsConfig.length > 0
          ? item.session.pointsConfig
          : points;
      const res = await syncSessionToGoogleSheets(
        item.session,
        effectivePoints,
        spreadsheetId,
        token,
        item.session.targetSheetName
      );
      if (res.success) {
        await removeFromSyncQueue(item.id);
        processed++;
      } else {
        item.attempts += 1;
        item.lastAttempt = new Date().toISOString();
        item.error = res.message;
        await updateSyncQueueItem(item);
        failed++;
      }
    } catch (e: any) {
      item.attempts += 1;
      item.lastAttempt = new Date().toISOString();
      item.error = e.message;
      await updateSyncQueueItem(item);
      failed++;
    }
  }

  return { processed, failed };
}
