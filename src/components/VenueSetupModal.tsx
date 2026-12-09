/**
 * VenueSetupModal - Handles:
 * 1. Chief (Admin) first-time Venue setup ("Создать арену": OAuth -> create or pick spreadsheet -> ensure Config -> first rink FMC-27)
 * 2. Operator onboarding via /join?sheetId=...&clientId=... (OAuth -> read Config -> handle 403 -> pick rink)
 */

import React, { useState, useEffect } from 'react';
import {
  X,
  LogIn,
  FileSpreadsheet,
  Plus,
  Link as LinkIcon,
  AlertCircle,
  RefreshCw,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { RinkConfig, UserRole, Venue } from '../types';
import { DEFAULT_THRESHOLDS } from '../data/defaultPoints';
import { FMC_27_LAYOUT } from '../config/fmc27';
import {
  DEFAULT_GOOGLE_CLIENT_ID,
  PRIMARY_ADMIN_EMAIL,
  SheetsAccessError,
  clearCachedToken,
  createArenaSpreadsheet,
  ensureConfigSheet,
  extractSpreadsheetId,
  fetchUserEmail,
  getCachedToken,
  getCachedUserEmail,
  isPrimaryAdminEmail,
  readRinksFromConfig,
  requestGoogleAccessToken,
  upsertRinkInConfig,
} from '../services/googleSheets';
import { useLanguage } from '../i18n/LanguageContext';

export type VenueSetupMode = 'create_venue' | 'operator_join';

interface VenueSetupModalProps {
  isOpen: boolean;
  mode: VenueSetupMode;
  onClose: () => void;
  initialSheetId?: string;
  initialClientId?: string;
  initialVenueName?: string;
  canClose?: boolean;
  onComplete: (result: {
    venue: Venue;
    rinks: RinkConfig[];
    role: UserRole;
    initialRinkId?: string;
  }) => void;
}

export const VenueSetupModal: React.FC<VenueSetupModalProps> = ({
  isOpen,
  mode,
  onClose,
  initialSheetId = '',
  initialClientId = '',
  initialVenueName = '',
  canClose = false,
  onComplete,
}) => {
  const { t } = useLanguage();

  const [clientId, setClientId] = useState(
    () => initialClientId || DEFAULT_GOOGLE_CLIENT_ID || ''
  );
  const [venueName, setVenueName] = useState(() => initialVenueName || 'Ледовая арена');
  const [sheetSourceMode, setSheetSourceMode] = useState<'new' | 'existing'>(
    initialSheetId ? 'existing' : 'new'
  );
  const [existingSheetInput, setExistingSheetInput] = useState(initialSheetId);
  const [firstRinkName, setFirstRinkName] = useState('Rink1');

  const [accessToken, setAccessToken] = useState<string | null>(() => getCachedToken());
  const [userEmail, setUserEmail] = useState<string | null>(() => getCachedUserEmail());
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isAccessDenied403, setIsAccessDenied403] = useState(false);

  useEffect(() => {
    if (isOpen) {
      if (initialClientId) setClientId(initialClientId);
      else if (!clientId && DEFAULT_GOOGLE_CLIENT_ID) setClientId(DEFAULT_GOOGLE_CLIENT_ID);
      if (initialSheetId) {
        setExistingSheetInput(initialSheetId);
        setSheetSourceMode('existing');
      }
      if (initialVenueName) setVenueName(initialVenueName);
      setAccessToken(getCachedToken());
      setUserEmail(getCachedUserEmail());
      setErrorMsg(null);
      setIsAccessDenied403(false);
    }
  }, [isOpen, initialClientId, initialSheetId, initialVenueName]);

  // If operator already has a valid token when opening /join, auto-load Config
  useEffect(() => {
    if (isOpen && mode === 'operator_join' && accessToken && existingSheetInput) {
      loadOperatorConfig(accessToken);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, mode]);

  if (!isOpen) return null;

  const loadOperatorConfig = async (tokenToUse: string, emailHint?: string) => {
    const cleanSheetId = extractSpreadsheetId(existingSheetInput);
    if (!cleanSheetId) {
      setErrorMsg(t.spreadsheetIdHelp);
      return;
    }

    setIsLoading(true);
    setErrorMsg(null);
    setIsAccessDenied403(false);
    try {
      let currentEmail = emailHint || userEmail || getCachedUserEmail();
      if (!currentEmail) {
        try {
          currentEmail = await fetchUserEmail(tokenToUse);
          if (currentEmail) setUserEmail(currentEmail);
        } catch {
          // Ignore email fetch error
        }
      }

      const { venueTitle, rinks } = await readRinksFromConfig(cleanSheetId, tokenToUse);
      const activeRinks = rinks.filter((r) => r.isActive);

      const joinedVenue: Venue = {
        venueId: `venue_${cleanSheetId.slice(0, 12)}`,
        venueName: venueTitle || initialVenueName || 'Ледовая арена',
        spreadsheetId: cleanSheetId,
        clientId: clientId.trim(),
      };

      const resolvedRole: UserRole = currentEmail
        ? isPrimaryAdminEmail(currentEmail)
          ? 'admin'
          : 'operator'
        : 'operator';

      onComplete({
        venue: joinedVenue,
        rinks,
        role: resolvedRole,
        initialRinkId: activeRinks[0]?.rinkId,
      });
    } catch (err: any) {
      if (err instanceof SheetsAccessError && err.status === 403) {
        setIsAccessDenied403(true);
        setErrorMsg(t.operatorAccessDenied403);
      } else {
        setErrorMsg(err?.message || String(err));
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleOAuthSignIn = (forceAccountSelect = false) => {
    const cleanClientId = clientId.trim();
    if (!cleanClientId) {
      setErrorMsg(t.googleClientIdHelp);
      return;
    }

    setErrorMsg(null);
    setIsAccessDenied403(false);

    if (forceAccountSelect) {
      clearCachedToken();
      setAccessToken(null);
      setUserEmail(null);
    }

    requestGoogleAccessToken(
      cleanClientId,
      async (token, email) => {
        setAccessToken(token);
        if (email) setUserEmail(email);
        if (mode === 'operator_join') {
          await loadOperatorConfig(token, email);
        }
      },
      (err) => {
        setErrorMsg(err?.message || String(err));
      },
      forceAccountSelect
    );
  };

  const handleCreateVenueSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = accessToken || getCachedToken();
    if (!token) {
      setErrorMsg(t.googleLoginRequired);
      return;
    }

    const cleanArenaName = venueName.trim() || 'Ледовая арена';
    const cleanFirstRink = firstRinkName.trim() || 'Rink1';

    setIsLoading(true);
    setErrorMsg(null);
    setIsAccessDenied403(false);

    try {
      let targetSpreadsheetId = '';
      let resolvedTitle = cleanArenaName;

      if (sheetSourceMode === 'new') {
        const created = await createArenaSpreadsheet(cleanArenaName, token);
        targetSpreadsheetId = created.spreadsheetId;
        resolvedTitle = created.title;
      } else {
        targetSpreadsheetId = extractSpreadsheetId(existingSheetInput);
        if (!targetSpreadsheetId) {
          setErrorMsg(t.spreadsheetIdHelp);
          setIsLoading(false);
          return;
        }
        await ensureConfigSheet(targetSpreadsheetId, token);
      }

      const existing = await readRinksFromConfig(targetSpreadsheetId, token);
      let finalRinks = existing.rinks;

      if (finalRinks.length === 0) {
        const sanitizedPatternName = cleanFirstRink.replace(/\s+/g, '');
        const firstRink: RinkConfig = {
          rinkId: `rink_${Date.now()}`,
          rinkName: cleanFirstRink,
          sheetNamePattern: `{year}_${sanitizedPatternName || 'Rink1'}`,
          points: FMC_27_LAYOUT.map((p) => ({ ...p })),
          thresholds: { ...DEFAULT_THRESHOLDS },
          isActive: true,
        };
        await upsertRinkInConfig(targetSpreadsheetId, firstRink, token);
        finalRinks = [firstRink];
      }

      const venueObj: Venue = {
        venueId: `venue_${targetSpreadsheetId.slice(0, 12)}`,
        venueName: cleanArenaName || existing.venueTitle || resolvedTitle,
        spreadsheetId: targetSpreadsheetId,
        clientId: clientId.trim(),
      };

      let resolvedEmail = userEmail || getCachedUserEmail();
      if (!resolvedEmail) {
        try {
          resolvedEmail = await fetchUserEmail(token);
          if (resolvedEmail) setUserEmail(resolvedEmail);
        } catch {
          // Ignore email fetch error
        }
      }
      const resolvedRole: UserRole = resolvedEmail
        ? isPrimaryAdminEmail(resolvedEmail)
          ? 'admin'
          : 'operator'
        : 'admin';

      onComplete({
        venue: venueObj,
        rinks: finalRinks,
        role: resolvedRole,
        initialRinkId: finalRinks.find((r) => r.isActive)?.rinkId || finalRinks[0]?.rinkId,
      });
    } catch (err: any) {
      if (err instanceof SheetsAccessError && err.status === 403) {
        setIsAccessDenied403(true);
      }
      setErrorMsg(err?.message || String(err));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-sm animate-fade-in">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white rounded-3xl w-full max-w-lg max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-sky-600/15 text-sky-600 dark:text-sky-400 flex items-center justify-center">
              {mode === 'operator_join' ? (
                <UserCheck className="w-5 h-5" />
              ) : (
                <ShieldCheck className="w-5 h-5" />
              )}
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-bold">
                {mode === 'operator_join' ? t.operatorJoinTitle : t.createVenueTitle}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {mode === 'operator_join' ? t.operatorJoinSubtitle : t.createVenueSubtitle}
              </p>
            </div>
          </div>

          {canClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {/* Chief Admin Indicator */}
          <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs">
            <ShieldCheck className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <span className="text-slate-600 dark:text-slate-300 font-semibold">
              {t.chiefAdminLabel}:{' '}
              <span className="font-mono font-bold text-slate-900 dark:text-white">
                {PRIMARY_ADMIN_EMAIL}
              </span>
            </span>
          </div>

          {/* Operator Join View */}
          {mode === 'operator_join' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-xs">
                <div className="font-bold text-slate-500 uppercase tracking-wider mb-1">
                  Spreadsheet ID
                </div>
                <div className="font-mono break-all text-slate-800 dark:text-slate-200">
                  {existingSheetInput}
                </div>
              </div>

              {!clientId && (
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                    {t.googleClientIdLabel}
                  </label>
                  <input
                    type="text"
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value.trim())}
                    placeholder="xxxx-xxxx.apps.googleusercontent.com"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono"
                  />
                </div>
              )}

              {/* OAuth status / sign in */}
              <div className="p-4 rounded-2xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-sky-900 dark:text-sky-200">
                    Google OAuth 2.0
                  </span>
                  {accessToken && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300">
                      <CheckCircle2 className="w-3 h-3" />
                      {userEmail || t.authorizedAs}
                    </span>
                  )}
                </div>

                {!accessToken ? (
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() => handleOAuthSignIn(false)}
                    className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-500 text-white shadow-lg shadow-sky-600/25 transition"
                  >
                    {isLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <LogIn className="w-4 h-4" />
                    )}
                    <span>{t.signInGoogle}</span>
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isLoading}
                      onClick={() => loadOperatorConfig(accessToken)}
                      className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-500 text-white shadow transition"
                    >
                      {isLoading ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <RefreshCw className="w-4 h-4" />
                      )}
                      <span>{t.retryBtn}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleOAuthSignIn(true)}
                      className="px-3 py-2.5 rounded-xl text-xs font-semibold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 transition"
                    >
                      {t.switchGoogleAccount}
                    </button>
                  </div>
                )}
              </div>

              {/* 403 or general error box */}
              {(isAccessDenied403 || errorMsg) && (
                <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-xs text-rose-900 dark:text-rose-200 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                    <span className="font-semibold leading-relaxed">
                      {isAccessDenied403 ? t.operatorAccessDenied403 : errorMsg}
                    </span>
                  </div>

                  {accessToken && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isLoading}
                        onClick={() => loadOperatorConfig(accessToken)}
                        className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white transition"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                        <span>{t.retryBtn}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOAuthSignIn(true)}
                        className="px-3 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-100/50 transition"
                      >
                        {t.switchGoogleAccount}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Chief (Admin) Create Venue View */}
          {mode === 'create_venue' && (
            <form onSubmit={handleCreateVenueSubmit} className="space-y-4">
              {/* Step 1: OAuth */}
              <div className="p-4 rounded-2xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-sky-900 dark:text-sky-200">
                    1. Google OAuth 2.0
                  </span>
                  {accessToken ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300">
                      <CheckCircle2 className="w-3 h-3" />
                      {userEmail || t.authorizedAs}
                    </span>
                  ) : (
                    <span className="text-[11px] font-semibold text-slate-500">
                      {t.notAuthorized}
                    </span>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                    {t.googleClientIdLabel}
                  </label>
                  <input
                    type="text"
                    required
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value.trim())}
                    placeholder="xxxx-xxxx.apps.googleusercontent.com"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleOAuthSignIn(!!accessToken)}
                    className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-500 text-white shadow transition"
                  >
                    <LogIn className="w-4 h-4" />
                    <span>{accessToken ? t.switchGoogleAccount : t.signInGoogle}</span>
                  </button>
                </div>
              </div>

              {/* Step 2: Arena Name & Spreadsheet */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                  2. {t.arenaNameLabel}
                </label>
                <input
                  type="text"
                  required
                  value={venueName}
                  onChange={(e) => setVenueName(e.target.value)}
                  placeholder="Volvo Sporta Centrs"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                  3. Google Sheet
                </label>
                <div className="grid grid-cols-2 gap-2 mb-2.5">
                  <button
                    type="button"
                    onClick={() => setSheetSourceMode('new')}
                    className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition ${
                      sheetSourceMode === 'new'
                        ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t.createNewSpreadsheetBtn}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSheetSourceMode('existing')}
                    className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition ${
                      sheetSourceMode === 'existing'
                        ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <LinkIcon className="w-3.5 h-3.5" />
                    <span>{t.useExistingSpreadsheetBtn}</span>
                  </button>
                </div>

                {sheetSourceMode === 'existing' && (
                  <div>
                    <input
                      type="text"
                      required
                      value={existingSheetInput}
                      onChange={(e) => setExistingSheetInput(e.target.value.trim())}
                      placeholder="https://docs.google.com/spreadsheets/d/.../edit"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-sky-500"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">{t.spreadsheetIdHelp}</p>
                  </div>
                )}
              </div>

              {/* First Rink Name */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                  4. {t.firstRinkNameLabel} (FMC-27)
                </label>
                <input
                  type="text"
                  value={firstRinkName}
                  onChange={(e) => setFirstRinkName(e.target.value)}
                  placeholder="Rink1"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              {errorMsg && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="pt-2 flex items-center justify-end gap-2">
                {canClose && (
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                  >
                    {t.cancel}
                  </button>
                )}
                <button
                  type="submit"
                  disabled={isLoading || !accessToken}
                  className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white shadow-lg shadow-emerald-600/25 transition active:scale-95"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{t.creatingVenue}</span>
                    </>
                  ) : (
                    <>
                      <FileSpreadsheet className="w-4 h-4" />
                      <span>{t.createVenueAction}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
