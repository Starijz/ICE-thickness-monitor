/**
 * PointsAdminModal - Admin panel for managing Rink Configuration & Measurement Points
 * (Points X/Y, Reset to FMC-27, SheetNamePattern, per-rink Thresholds, Soft-Delete/Archive, Add Rink)
 * Fully localized (LV, EN, RU).
 */

import React, { useState, useEffect } from 'react';
import {
  X,
  Plus,
  Trash2,
  Edit2,
  Check,
  MapPin,
  RotateCcw,
  Sliders,
  Loader2,
  Archive,
} from 'lucide-react';
import { PointLocation, RinkConfig, ThicknessThresholds } from '../types';
import {
  POINT_PRESETS,
  DEFAULT_THRESHOLDS,
  getLocalizedPointName,
} from '../data/defaultPoints';
import { FMC_27_LAYOUT } from '../config/fmc27';
import { resolveSheetTitle } from '../services/googleSheets';
import { useLanguage } from '../i18n/LanguageContext';

interface PointsAdminModalProps {
  isOpen: boolean;
  onClose: () => void;
  points: PointLocation[];
  onSavePoints: (newPoints: PointLocation[]) => void;
  activeRink?: RinkConfig | null;
  allRinks?: RinkConfig[];
  onSelectRink?: (rinkId: string) => void;
  onSaveRink?: (updatedRink: RinkConfig) => Promise<void>;
  onAddRink?: (rinkName: string) => Promise<void>;
}

export const PointsAdminModal: React.FC<PointsAdminModalProps> = ({
  isOpen,
  onClose,
  points,
  onSavePoints,
  activeRink = null,
  allRinks = [],
  onSelectRink,
  onSaveRink,
  onAddRink,
}) => {
  const { t, lang } = useLanguage();
  const [activeTab, setActiveTab] = useState<'points' | 'rink'>('points');
  const [pointList, setPointList] = useState<PointLocation[]>([...points]);
  const [editingPoint, setEditingPoint] = useState<PointLocation | null>(null);
  const [isAdding, setIsAdding] = useState(false);

  // Rink metadata state
  const [rinkName, setRinkName] = useState('');
  const [sheetPattern, setSheetPattern] = useState('');
  const [thresholds, setThresholds] = useState<ThicknessThresholds>({ ...DEFAULT_THRESHOLDS });
  const [isActive, setIsActive] = useState(true);
  const [isSavingRink, setIsSavingRink] = useState(false);

  // Quick Add Rink inline form
  const [showNewRinkInput, setShowNewRinkInput] = useState(false);
  const [newRinkName, setNewRinkName] = useState('');
  const [isAddingRink, setIsAddingRink] = useState(false);

  // Point Form state
  const [formNumber, setFormNumber] = useState<number>(1);
  const [formName, setFormName] = useState<string>('');
  const [formX, setFormX] = useState<number>(30);
  const [formY, setFormY] = useState<number>(15);
  const [formZone, setFormZone] = useState<'defending' | 'neutral' | 'attacking'>('neutral');

  useEffect(() => {
    if (isOpen) {
      const sourcePoints = activeRink ? activeRink.points : points;
      setPointList([...sourcePoints]);
      setIsAdding(false);
      setEditingPoint(null);
      setShowNewRinkInput(false);
      if (activeRink) {
        setRinkName(activeRink.rinkName);
        setSheetPattern(activeRink.sheetNamePattern);
        setThresholds({ ...activeRink.thresholds });
        setIsActive(activeRink.isActive);
      } else {
        setActiveTab('points');
      }
    }
  }, [isOpen, points, activeRink]);

  if (!isOpen) return null;

  const currentYear = new Date().getFullYear().toString();
  const previewSheet = resolveSheetTitle(sheetPattern, currentYear, rinkName);

  const startAddPoint = () => {
    const nextNum = pointList.length > 0 ? Math.max(...pointList.map((p) => p.number)) + 1 : 1;
    setFormNumber(nextNum);
    setFormName(`point${nextNum}`);
    setFormX(30);
    setFormY(15);
    setFormZone('neutral');
    setIsAdding(true);
    setEditingPoint(null);
  };

  const startEditPoint = (p: PointLocation) => {
    setEditingPoint(p);
    setIsAdding(false);
    setFormNumber(p.number);
    setFormName(getLocalizedPointName(p, lang));
    setFormX(p.x);
    setFormY(p.y);
    setFormZone(p.zone || 'neutral');
  };

  const handleSaveForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (isAdding) {
      const newPt: PointLocation = {
        id: `p_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
        number: formNumber,
        name: formName || `point${formNumber}`,
        x: Math.round(Math.max(0.5, Math.min(59.5, formX)) * 10) / 10,
        y: Math.round(Math.max(0.5, Math.min(29.5, formY)) * 10) / 10,
        zone: formZone,
      };
      setPointList([...pointList, newPt]);
    } else if (editingPoint) {
      setPointList(
        pointList.map((p) =>
          p.id === editingPoint.id
            ? {
                ...p,
                number: formNumber,
                name: formName,
                x: Math.round(Math.max(0.5, Math.min(59.5, formX)) * 10) / 10,
                y: Math.round(Math.max(0.5, Math.min(29.5, formY)) * 10) / 10,
                zone: formZone,
              }
            : p
        )
      );
    }
    setIsAdding(false);
    setEditingPoint(null);
  };

  const handleDelete = (id: string) => {
    if (confirm(t.confirmDeleteSession)) {
      setPointList(pointList.filter((p) => p.id !== id));
    }
  };

  const handleLoadPreset = (presetPoints: PointLocation[]) => {
    setPointList(presetPoints.map((p) => ({ ...p })));
  };

  const handleResetToFmc27 = () => {
    setPointList(FMC_27_LAYOUT.map((p) => ({ ...p })));
  };

  const handleCreateRinkInline = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newRinkName.trim();
    if (!trimmed || !onAddRink) return;
    setIsAddingRink(true);
    try {
      await onAddRink(trimmed);
      setNewRinkName('');
      setShowNewRinkInput(false);
    } finally {
      setIsAddingRink(false);
    }
  };

  const handleSaveAll = async () => {
    const sorted = [...pointList].sort((a, b) => a.number - b.number);
    if (activeRink && onSaveRink) {
      setIsSavingRink(true);
      try {
        const updatedRink: RinkConfig = {
          ...activeRink,
          rinkName: rinkName.trim() || activeRink.rinkName,
          sheetNamePattern: sheetPattern.trim() || `{year}_${rinkName.trim() || activeRink.rinkName}`,
          points: sorted,
          thresholds,
          isActive,
        };
        await onSaveRink(updatedRink);
        onClose();
      } finally {
        setIsSavingRink(false);
      }
    } else {
      onSavePoints(sorted);
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-sm animate-fade-in">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white rounded-3xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 gap-3">
          <div className="min-w-0">
            <h3 className="text-lg font-bold flex items-center gap-2 truncate">
              <MapPin className="w-5 h-5 text-sky-600 shrink-0" />
              <span className="truncate">
                {activeRink ? `${activeRink.rinkName} — ` : ''}
                {t.pointsAdminTitle} ({pointList.length})
              </span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t.pointsAdminSubtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Rink Selector + Tabs (when activeRink is present) */}
        {activeRink && (
          <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            {/* Tabs */}
            <div className="flex items-center gap-1 bg-white dark:bg-slate-900 p-1 rounded-xl border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setActiveTab('points')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                  activeTab === 'points'
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>{t.configTabPoints}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('rink')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                  activeTab === 'rink'
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>{t.configTabRink}</span>
              </button>
            </div>

            {/* Rink switcher + Add Rink */}
            <div className="flex items-center gap-2">
              {allRinks.length > 0 && onSelectRink && (
                <select
                  value={activeRink.rinkId}
                  onChange={(e) => onSelectRink(e.target.value)}
                  className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100"
                >
                  {allRinks.map((r) => (
                    <option key={r.rinkId} value={r.rinkId}>
                      {r.rinkName} {!r.isActive ? `(${t.rinkArchivedLabel})` : ''}
                    </option>
                  ))}
                </select>
              )}

              {onAddRink && (
                <button
                  type="button"
                  onClick={() => setShowNewRinkInput((prev) => !prev)}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold bg-emerald-600/15 hover:bg-emerald-600/25 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t.addRink}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Inline Add Rink form */}
        {showNewRinkInput && onAddRink && (
          <form
            onSubmit={handleCreateRinkInline}
            className="px-4 py-3 bg-emerald-50 dark:bg-emerald-950/30 border-b border-emerald-200 dark:border-emerald-800/60 flex items-center gap-2"
          >
            <input
              type="text"
              required
              value={newRinkName}
              onChange={(e) => setNewRinkName(e.target.value)}
              placeholder={t.rinkNamePlaceholder}
              className="flex-1 px-3 py-1.5 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 text-xs"
            />
            <button
              type="submit"
              disabled={isAddingRink}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white"
            >
              {isAddingRink ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{t.addRink}</span>
            </button>
          </form>
        )}

        {/* TAB 1: POINTS */}
        {activeTab === 'points' && (
          <>
            {/* Presets & Add actions */}
            <div className="p-3 sm:p-4 bg-slate-50 dark:bg-slate-950/40 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleResetToFmc27}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-600/15 hover:bg-indigo-600/25 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 transition"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{t.resetToFmc27}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleLoadPreset(POINT_PRESETS[0].points)}
                  className="px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-sky-50 dark:hover:bg-sky-950/40 hover:text-sky-600 transition"
                >
                  {t.presetStandard24}
                </button>
                <button
                  type="button"
                  onClick={() => handleLoadPreset(POINT_PRESETS[1].points)}
                  className="px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-sky-50 dark:hover:bg-sky-950/40 hover:text-sky-600 transition"
                >
                  {t.presetFast12}
                </button>
              </div>

              <button
                type="button"
                onClick={startAddPoint}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-500 text-white shadow transition active:scale-95"
              >
                <Plus className="w-4 h-4" />
                {t.addPoint}
              </button>
            </div>

            {/* Modal content body */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5">
              {/* Add / Edit Form */}
              {(isAdding || editingPoint) && (
                <form
                  onSubmit={handleSaveForm}
                  className="mb-5 p-4 bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/60 rounded-2xl space-y-3"
                >
                  <div className="font-bold text-sm text-sky-900 dark:text-sky-300">
                    {isAdding
                      ? t.addPoint
                      : `№${editingPoint?.number} — ${getLocalizedPointName(editingPoint, lang)}`}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-600 dark:text-slate-400 block mb-1">
                        {t.pointNumber}
                      </label>
                      <input
                        type="number"
                        min="1"
                        required
                        value={formNumber}
                        onChange={(e) => setFormNumber(parseInt(e.target.value, 10) || 1)}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-bold"
                      />
                    </div>

                    <div className="col-span-2 sm:col-span-1">
                      <label className="text-xs font-bold text-slate-600 dark:text-slate-400 block mb-1">
                        {t.pointName}
                      </label>
                      <input
                        type="text"
                        required
                        value={formName}
                        onChange={(e) => setFormName(e.target.value)}
                        placeholder="point1"
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                      />
                    </div>

                    <div>
                      <label className="text-xs font-bold text-slate-600 dark:text-slate-400 block mb-1">
                        {t.pointX}
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        max="60"
                        required
                        value={formX}
                        onChange={(e) => setFormX(parseFloat(e.target.value) || 0)}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
                      />
                    </div>

                    <div>
                      <label className="text-xs font-bold text-slate-600 dark:text-slate-400 block mb-1">
                        {t.pointY}
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        max="30"
                        required
                        value={formY}
                        onChange={(e) => setFormY(parseFloat(e.target.value) || 0)}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setIsAdding(false);
                        setEditingPoint(null);
                      }}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800"
                    >
                      {t.cancel}
                    </button>
                    <button
                      type="submit"
                      className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-bold bg-sky-600 hover:bg-sky-500 text-white shadow"
                    >
                      <Check className="w-3.5 h-3.5" />
                      {t.apply}
                    </button>
                  </div>
                </form>
              )}

              {/* Points Table */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-100 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 uppercase tracking-wider font-bold">
                    <tr>
                      <th className="py-2.5 px-3">{t.pointNumber}</th>
                      <th className="py-2.5 px-3">{t.pointName}</th>
                      <th className="py-2.5 px-3">{t.pointX}</th>
                      <th className="py-2.5 px-3">{t.pointY}</th>
                      <th className="py-2.5 px-3 text-right">{t.actions}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {[...pointList]
                      .sort((a, b) => a.number - b.number)
                      .map((p) => (
                        <tr
                          key={p.id}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition"
                        >
                          <td className="py-2.5 px-3 font-bold text-sky-600 dark:text-sky-400">
                            №{p.number}
                          </td>
                          <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100">
                            {getLocalizedPointName(p, lang)}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-400">
                            {p.x.toFixed(1)} m
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-400">
                            {p.y.toFixed(1)} m
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => startEditPoint(p)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-sky-600 hover:bg-sky-50 dark:hover:bg-slate-800 transition"
                                title="Edit"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDelete(p.id)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-slate-800 transition"
                                title="Delete"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {/* TAB 2: RINK SETTINGS & THRESHOLDS */}
        {activeTab === 'rink' && activeRink && (
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                  {t.rinkNameLabel}
                </label>
                <input
                  type="text"
                  value={rinkName}
                  onChange={(e) => setRinkName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                  {t.sheetPatternLabel}
                </label>
                <input
                  type="text"
                  value={sheetPattern}
                  onChange={(e) => setSheetPattern(e.target.value)}
                  placeholder="{year}_Rink1"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  {t.sheetPatternPreview}: <strong className="font-mono text-sky-600 dark:text-sky-400">{previewSheet}</strong>
                </p>
              </div>
            </div>

            {/* Per-Rink Thresholds */}
            <div className="border-t border-slate-200 dark:border-slate-800 pt-4">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white mb-3">
                {t.thresholdsTitle}
              </h4>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="p-3 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/60 rounded-xl">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-rose-700 dark:text-rose-400 mb-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                    {t.criticallyThin} (&lt; X mm)
                  </div>
                  <input
                    type="number"
                    step="0.5"
                    value={thresholds.criticalMin}
                    onChange={(e) =>
                      setThresholds({
                        ...thresholds,
                        criticalMin: parseFloat(e.target.value) || 0,
                      })
                    }
                    className="w-full mt-1 px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900 text-sm font-mono font-bold"
                  />
                </div>

                <div className="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-xl">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-700 dark:text-amber-400 mb-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                    {t.belowNormal} (≤ X mm)
                  </div>
                  <input
                    type="number"
                    step="0.5"
                    value={thresholds.warningMin}
                    onChange={(e) =>
                      setThresholds({
                        ...thresholds,
                        warningMin: parseFloat(e.target.value) || 0,
                      })
                    }
                    className="w-full mt-1 px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 text-sm font-mono font-bold"
                  />
                </div>

                <div className="p-3 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 rounded-xl">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400 mb-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                    {t.optimal} (≤ X mm)
                  </div>
                  <input
                    type="number"
                    step="0.5"
                    value={thresholds.warningMax}
                    onChange={(e) =>
                      setThresholds({
                        ...thresholds,
                        warningMax: parseFloat(e.target.value) || 0,
                      })
                    }
                    className="w-full mt-1 px-3 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 text-sm font-mono font-bold"
                  />
                </div>

                <div className="p-3 bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900/60 rounded-xl">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-700 dark:text-indigo-400 mb-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-indigo-500" />
                    {t.criticallyThick} (&gt; X mm)
                  </div>
                  <input
                    type="number"
                    step="0.5"
                    value={thresholds.criticalMax}
                    onChange={(e) =>
                      setThresholds({
                        ...thresholds,
                        criticalMax: parseFloat(e.target.value) || 0,
                      })
                    }
                    className="w-full mt-1 px-3 py-1.5 rounded-lg border border-indigo-300 dark:border-indigo-800 bg-white dark:bg-slate-900 text-sm font-mono font-bold"
                  />
                </div>
              </div>
            </div>

            {/* Soft-delete / Archive toggle */}
            <div className="border-t border-slate-200 dark:border-slate-800 pt-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Archive className="w-4 h-4 text-slate-400" />
                <div>
                  <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    {isActive ? t.rinkActiveLabel : t.rinkArchivedLabel}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsActive((prev) => !prev)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition ${
                  isActive
                    ? 'bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800 hover:bg-rose-100'
                    : 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100'
                }`}
              >
                {isActive ? t.archiveRink : t.restoreRink}
              </button>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between">
          <span className="text-xs text-slate-500">
            {pointList.length} {t.points}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 transition"
            >
              {t.cancel}
            </button>
            <button
              type="button"
              disabled={isSavingRink}
              onClick={handleSaveAll}
              className="flex items-center gap-2 px-5 py-2 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white shadow-lg shadow-sky-600/30 transition active:scale-95"
            >
              {isSavingRink ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              {t.savePoints}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
