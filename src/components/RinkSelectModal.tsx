/**
 * RinkSelectModal - Rink Selection Screen for Admin & Operators
 * Displays active rinks in the venue with point count and last local session info.
 * Admins can also add a new rink, restore archived rinks, or open the Invite modal.
 */

import React, { useState } from 'react';
import {
  X,
  CheckCircle2,
  Plus,
  RefreshCw,
  Share2,
  MapPin,
  FileSpreadsheet,
  Archive,
  RotateCcw,
  Layers,
  Loader2,
} from 'lucide-react';
import { MeasurementSession, RinkConfig, UserRole, Venue } from '../types';
import { resolveSheetTitle, formatSessionDateTime } from '../services/googleSheets';
import { useLanguage } from '../i18n/LanguageContext';

interface RinkSelectModalProps {
  isOpen: boolean;
  onClose: () => void;
  venue: Venue | null;
  rinks: RinkConfig[];
  activeRinkId: string | null;
  userRole: UserRole;
  sessions: MeasurementSession[];
  onSelectRink: (rinkId: string) => void;
  onAddRink?: (rinkName: string) => Promise<void>;
  onRestoreRink?: (rink: RinkConfig) => Promise<void>;
  onRefreshConfig?: () => Promise<void>;
  onOpenInvite?: () => void;
  canClose?: boolean;
}

export const RinkSelectModal: React.FC<RinkSelectModalProps> = ({
  isOpen,
  onClose,
  venue,
  rinks,
  activeRinkId,
  userRole,
  sessions,
  onSelectRink,
  onAddRink,
  onRestoreRink,
  onRefreshConfig,
  onOpenInvite,
  canClose = true,
}) => {
  const { t } = useLanguage();
  const [newRinkName, setNewRinkName] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  if (!isOpen) return null;

  const isAdmin = userRole === 'admin';
  const activeRinks = rinks.filter((r) => r.isActive);
  const archivedRinks = isAdmin ? rinks.filter((r) => !r.isActive) : [];
  const currentYear = new Date().getFullYear().toString();

  const getLastSessionForRink = (rink: RinkConfig): MeasurementSession | null => {
    const match = sessions.find(
      (s) =>
        (s.rinkId && s.rinkId === rink.rinkId) ||
        (!s.rinkId && s.rinkName && s.rinkName === rink.rinkName)
    );
    return match || null;
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newRinkName.trim();
    if (!trimmed || !onAddRink) return;
    setIsAdding(true);
    try {
      await onAddRink(trimmed);
      setNewRinkName('');
      setShowAddForm(false);
    } finally {
      setIsAdding(false);
    }
  };

  const handleRefresh = async () => {
    if (!onRefreshConfig) return;
    setIsRefreshing(true);
    try {
      await onRefreshConfig();
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-sm animate-fade-in">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white rounded-3xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2">
              <Layers className="w-5 h-5 text-sky-600" />
              <h3 className="text-lg font-bold">{t.selectRinkTitle}</h3>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-md uppercase ${
                  isAdmin
                    ? 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300'
                    : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                }`}
              >
                {isAdmin ? t.roleAdmin : t.roleOperator}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {venue?.venueName ? `${venue.venueName} • ` : ''}
              {t.selectRinkSubtitle}
            </p>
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

        {/* Action bar */}
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {onRefreshConfig && (
              <button
                type="button"
                onClick={handleRefresh}
                disabled={isRefreshing}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 transition disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                <span>{t.syncConfigBtn}</span>
              </button>
            )}
          </div>

          {isAdmin && (
            <div className="flex items-center gap-2">
              {onOpenInvite && (
                <button
                  type="button"
                  onClick={onOpenInvite}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 transition"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>{t.inviteBtn}</span>
                </button>
              )}

              {onAddRink && (
                <button
                  type="button"
                  onClick={() => setShowAddForm((prev) => !prev)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-500 text-white shadow transition active:scale-95"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t.addRink}</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Admin Add Rink Form */}
          {isAdmin && showAddForm && (
            <form
              onSubmit={handleAddSubmit}
              className="p-4 bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/60 rounded-2xl flex flex-col sm:flex-row items-stretch sm:items-end gap-3"
            >
              <div className="flex-1">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  {t.rinkNameLabel}
                </label>
                <input
                  type="text"
                  required
                  value={newRinkName}
                  onChange={(e) => setNewRinkName(e.target.value)}
                  placeholder={t.rinkNamePlaceholder}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="px-3 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={isAdding || !newRinkName.trim()}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white shadow"
                >
                  {isAdding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  <span>{t.addRink}</span>
                </button>
              </div>
            </form>
          )}

          {/* Active Rinks List */}
          {activeRinks.length === 0 ? (
            <div className="py-12 text-center text-slate-400 text-sm">
              {t.noActiveRinks}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {activeRinks.map((rink) => {
                const isSelected = rink.rinkId === activeRinkId;
                const targetSheet = resolveSheetTitle(
                  rink.sheetNamePattern,
                  currentYear,
                  rink.rinkName
                );
                const lastSess = getLastSessionForRink(rink);
                const lastVals = lastSess ? Object.values(lastSess.measurements) : [];
                const lastAvg =
                  lastVals.length > 0
                    ? (lastVals.reduce((a, b) => a + b, 0) / lastVals.length).toFixed(1)
                    : null;

                return (
                  <button
                    key={rink.rinkId}
                    type="button"
                    onClick={() => {
                      onSelectRink(rink.rinkId);
                      onClose();
                    }}
                    className={`text-left p-4 rounded-2xl border-2 transition group flex flex-col justify-between gap-3 ${
                      isSelected
                        ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/40 shadow-md'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/50 hover:border-sky-400 dark:hover:border-sky-500/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 w-full">
                      <div>
                        <h4 className="font-bold text-base text-slate-900 dark:text-white group-hover:text-sky-600 dark:group-hover:text-sky-400 transition">
                          {rink.rinkName}
                        </h4>
                        <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1">
                          <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-500" />
                          <span>{targetSheet}</span>
                        </div>
                      </div>

                      {isSelected && (
                        <CheckCircle2 className="w-5 h-5 text-sky-600 dark:text-sky-400 shrink-0" />
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 w-full">
                      <span className="flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-sky-500" />
                        <strong className="text-slate-700 dark:text-slate-200">
                          {rink.points.length}
                        </strong>{' '}
                        {t.points.toLowerCase()}
                      </span>

                      <span className="truncate max-w-[160px] text-[11px]">
                        {lastSess
                          ? `${formatSessionDateTime(lastSess.timestamp || lastSess.formattedDate).split(',')[0]}${
                              lastAvg ? ` • ${lastAvg} mm` : ''
                            }`
                          : t.noSessionsYetShort}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Archived Rinks (Admin only) */}
          {isAdmin && archivedRinks.length > 0 && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-1.5">
                <Archive className="w-3.5 h-3.5" />
                <span>{t.rinkArchivedLabel} ({archivedRinks.length})</span>
              </div>
              <div className="space-y-2">
                {archivedRinks.map((rink) => (
                  <div
                    key={rink.rinkId}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/40 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                        {rink.rinkName}
                      </div>
                      <div className="text-[11px] font-mono text-slate-400">
                        {rink.sheetNamePattern} • {rink.points.length} {t.points.toLowerCase()}
                      </div>
                    </div>
                    {onRestoreRink && (
                      <button
                        type="button"
                        onClick={() => onRestoreRink(rink)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-600/15 hover:bg-emerald-600/25 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 transition"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>{t.restoreRink}</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
