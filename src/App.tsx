/**
 * Ice Thickness Monitor PWA
 * Measurement & visualization of ice sheet thickness on 30x60m arena.
 * Bluetooth BLE digital caliper integration, Google Sheets API v4 synchronization,
 * and high-resolution PNG diagram export.
 * Fully localized in Latvian (LV), English (EN), and Russian (RU).
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Cloud,
  CloudOff,
  Download,
  History,
  MapPin,
  Save,
  Settings,
  Sparkles,
  Zap,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Globe,
  FileSpreadsheet,
  Menu,
  X,
  Share2,
  Layers,
  Sun,
} from 'lucide-react';

import {
  ArenaSettings,
  BleConnectionStatus,
  MeasurementSession,
  PointLocation,
  RinkConfig,
  SessionStatistics,
  UserRole,
  Venue,
} from './types';
import {
  DEFAULT_POINTS,
  DEFAULT_SETTINGS,
  DEFAULT_THRESHOLDS,
  getLocalizedArenaName,
} from './data/defaultPoints';
import { FMC_27_LAYOUT } from './config/fmc27';
import {
  initDatabase,
  getSettings,
  getInitialSettingsSync,
  saveSettings,
  getPoints,
  savePoints,
  getAllSessions,
  saveSession,
  deleteSession,
  getOfflineQueue,
  saveActiveDraft,
  getActiveDraft,
  getVenueSync,
  saveVenueSync,
  clearVenueSync,
  getUserRoleSync,
  setUserRoleSync,
  getActiveRinkIdSync,
  setActiveRinkIdSync,
  getCachedRinksSync,
  saveCachedRinksSync,
} from './db/indexedDb';
import { bleCaliper } from './services/bleCaliper';
import {
  DEFAULT_GOOGLE_CLIENT_ID,
  SheetsAccessError,
  syncSessionToGoogleSheets,
  processOfflineSyncQueue,
  getCachedToken,
  getCachedUserEmail,
  fetchUserEmail,
  formatSessionDateTime,
  extractSpreadsheetId,
  isPrimaryAdminEmail,
  resolveSheetTitle,
  readRinksFromConfig,
  upsertRinkInConfig,
} from './services/googleSheets';

import { HockeyRink } from './components/HockeyRink';
import { CaliperPanel } from './components/CaliperPanel';
import { SessionStats } from './components/SessionStats';
import { ManualInputModal } from './components/ManualInputModal';
import { SettingsModal } from './components/SettingsModal';
import { PointsAdminModal } from './components/PointsAdminModal';
import { ExportModal } from './components/ExportModal';
import { HistoryModal } from './components/HistoryModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { GemRedGuideModal } from './components/GemRedGuideModal';
import { VenueSetupModal, VenueSetupMode } from './components/VenueSetupModal';
import { RinkSelectModal } from './components/RinkSelectModal';
import { InviteModal } from './components/InviteModal';
import { useWakeLock } from './hooks/useWakeLock';
import { useLanguage } from './i18n/LanguageContext';
import { Language } from './i18n/translations';

// Audio feedback helper using Web Audio API
const playTone = (frequency = 880, durationMs = 120) => {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(frequency, ctx.currentTime);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + durationMs / 1000);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + durationMs / 1000);
  } catch (e) {
    // Ignore audio error if blocked by browser policy
  }
};

export default function App() {
  const { t, lang, setLang } = useLanguage();

  // --- Persistent State ---
  const [settings, setSettingsState] = useState<ArenaSettings>(() => getInitialSettingsSync());
  const [points, setPointsState] = useState<PointLocation[]>(DEFAULT_POINTS);
  const [sessions, setSessionsState] = useState<MeasurementSession[]>([]);

  // --- Venue, Role & Multi-Rink State ---
  const [venue, setVenueState] = useState<Venue | null>(() => getVenueSync());
  const [userRole, setUserRoleState] = useState<UserRole>(() => getUserRoleSync());
  const [rinks, setRinksState] = useState<RinkConfig[]>(() => getCachedRinksSync());
  const [activeRinkId, setActiveRinkIdState] = useState<string | null>(() => getActiveRinkIdSync());

  // --- Active Session State ---
  const [measurements, setMeasurements] = useState<Record<number, number>>({});
  const [activePointNumber, setActivePointNumber] = useState<number | null>(1);
  const [currentSessionId, setCurrentSessionId] = useState<string>(() => `sess_${Date.now()}`);

  // --- BLE Caliper State ---
  const [bleStatus, setBleStatus] = useState<BleConnectionStatus>('disconnected');
  const [bleStatusMessage, setBleStatusMessage] = useState<string>('');
  const [deviceName, setDeviceName] = useState<string | null>(null);
  const [isBleSupported, setIsBleSupported] = useState<boolean>(true);

  // --- Screen Wake Lock State ---
  const {
    isActive: isWakeLockActive,
    isSupported: isWakeLockSupported,
    requestWakeLock,
    releaseWakeLock,
  } = useWakeLock();

  // --- Preferences & Offline Sync ---
  const [autoAdvance, setAutoAdvance] = useState<boolean>(true);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [offlineQueueCount, setOfflineQueueCount] = useState<number>(0);
  const [hasGoogleToken, setHasGoogleToken] = useState<boolean>(() => !!getCachedToken());
  const [googleUserEmail, setGoogleUserEmail] = useState<string | null>(() => getCachedUserEmail());
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [notification, setNotification] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  // --- Modals State ---
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isPointsAdminOpen, setIsPointsAdminOpen] = useState(false);
  const [isManualInputOpen, setIsManualInputOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isGemRedGuideOpen, setIsGemRedGuideOpen] = useState(false);
  const [isVenueSetupOpen, setIsVenueSetupOpen] = useState(false);
  const [venueSetupMode, setVenueSetupMode] = useState<VenueSetupMode>('create_venue');
  const [joinParams, setJoinParams] = useState<{ sheetId: string; clientId: string }>({
    sheetId: '',
    clientId: '',
  });
  const [isRinkSelectOpen, setIsRinkSelectOpen] = useState(false);
  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [editRinkMode, setEditRinkMode] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  // --- Bluetooth HID (GemRed Caliper Keyboard Wedge) State ---
  const [hidBuffer, setHidBuffer] = useState<string>('');
  const [lastHidValue, setLastHidValue] = useState<number | null>(null);
  const hidBufferRef = useRef<string>('');
  const hidCommitTimerRef = useRef<any>(null);

  const isAdmin = userRole === 'admin';

  // Active rinks visible to current role
  const visibleRinks = useMemo(
    () => (isAdmin ? rinks : rinks.filter((r) => r.isActive)),
    [rinks, isAdmin]
  );

  // Active rink lookup
  const activeRink = useMemo(() => {
    if (visibleRinks.length === 0) return null;
    return (
      visibleRinks.find((r) => r.rinkId === activeRinkId) ||
      visibleRinks.find((r) => r.isActive) ||
      visibleRinks[0] ||
      null
    );
  }, [visibleRinks, activeRinkId]);

  // Effective points & thresholds derived from active rink (or legacy fallback)
  const effectivePoints = useMemo(
    () => (activeRink && activeRink.points.length > 0 ? activeRink.points : points),
    [activeRink, points]
  );

  const effectiveThresholds = useMemo(
    () => (activeRink ? activeRink.thresholds : settings.thresholds),
    [activeRink, settings.thresholds]
  );

  const effectiveSettings = useMemo<ArenaSettings>(
    () => ({
      ...settings,
      arenaName: venue?.venueName || settings.arenaName,
      spreadsheetId: venue?.spreadsheetId || settings.spreadsheetId,
      googleClientId: venue?.clientId || settings.googleClientId,
      thresholds: effectiveThresholds,
    }),
    [settings, venue, effectiveThresholds]
  );

  // Active point lookup
  const activePoint = useMemo(
    () =>
      effectivePoints.find((p) => Number(p.number) === Number(activePointNumber)) ||
      effectivePoints[0] ||
      null,
    [effectivePoints, activePointNumber]
  );

  // Show notification helper
  const notify = (type: 'success' | 'error' | 'info', message: string, duration = 4000) => {
    setNotification({ type, message });
    setTimeout(() => setNotification(null), duration);
  };

  // Sync user role strictly with authenticated Google email (starijz@gmail.com = admin, others = operator)
  const syncRoleWithEmail = useCallback((email: string | null) => {
    if (!email) return;
    const nextRole: UserRole = isPrimaryAdminEmail(email) ? 'admin' : 'operator';
    setUserRoleSync(nextRole);
    setUserRoleState(nextRole);
    if (nextRole === 'operator') {
      setEditRinkMode(false);
      setIsPointsAdminOpen(false);
      setIsInviteOpen(false);
    }
  }, []);

  const handleAuthChange = useCallback(
    (email: string | null) => {
      setHasGoogleToken(!!getCachedToken());
      setGoogleUserEmail(email);
      syncRoleWithEmail(email);
    },
    [syncRoleWithEmail]
  );

  // Sync offline queue to Google Sheets
  const triggerQueueSync = useCallback(async () => {
    const token = getCachedToken();
    const targetSheetId = effectiveSettings.spreadsheetId;
    if (!token || !targetSheetId) return;

    try {
      const res = await processOfflineSyncQueue(effectivePoints, targetSheetId, token);
      const queue = await getOfflineQueue();
      setOfflineQueueCount(queue.length);
      if (res.processed > 0) {
        const updated = await getAllSessions();
        setSessionsState(updated);
        notify('success', `${t.syncSuccess}: ${res.processed}`);
      }
    } catch (e) {
      console.warn('Sync queue attempt failed:', e);
    }
  }, [effectiveSettings.spreadsheetId, effectivePoints, t.syncSuccess]);

  // Refresh Rinks from Config sheet
  const refreshConfigFromSheets = useCallback(
    async (overrideVenue?: Venue, showToast = true) => {
      const targetVenue = overrideVenue || venue;
      const token = getCachedToken();
      if (!targetVenue?.spreadsheetId || !token) return;

      try {
        const { venueTitle, rinks: fetchedRinks } = await readRinksFromConfig(
          targetVenue.spreadsheetId,
          token
        );

        if (venueTitle && !targetVenue.venueName) {
          const updatedVenue = { ...targetVenue, venueName: venueTitle };
          setVenueState(updatedVenue);
          saveVenueSync(updatedVenue);
        }

        setRinksState(fetchedRinks);
        saveCachedRinksSync(fetchedRinks);

        const activeOnes = fetchedRinks.filter((r) => r.isActive);
        const currentRinkId = getActiveRinkIdSync();
        if (
          activeOnes.length > 0 &&
          (!currentRinkId || !activeOnes.some((r) => r.rinkId === currentRinkId))
        ) {
          const firstId = activeOnes[0].rinkId;
          setActiveRinkIdState(firstId);
          setActiveRinkIdSync(firstId);
        }

        if (showToast) {
          notify('success', t.configSynced);
        }
      } catch (err: any) {
        if (err instanceof SheetsAccessError && err.status === 403 && userRole === 'operator') {
          setJoinParams({
            sheetId: targetVenue.spreadsheetId,
            clientId: targetVenue.clientId || '',
          });
          setVenueSetupMode('operator_join');
          setIsVenueSetupOpen(true);
        } else if (showToast) {
          notify('error', err?.message || String(err));
        }
      }
    },
    [venue, userRole, t.configSynced]
  );

  // Switch Active Rink without re-auth
  const handleSelectRink = useCallback(
    async (rinkId: string) => {
      setActiveRinkIdState(rinkId);
      setActiveRinkIdSync(rinkId);
      setEditRinkMode(false);

      const targetRink = rinks.find((r) => r.rinkId === rinkId);
      if (targetRink && targetRink.points.length > 0) {
        setActivePointNumber(Number(targetRink.points[0].number));
      }

      const draft = await getActiveDraft(rinkId);
      setMeasurements(draft.measurements || {});
      setCurrentSessionId(`sess_${Date.now()}`);
    },
    [rinks]
  );

  // 1. Initial Load, /join URL parsing & Setup (runs strictly once on component mount)
  useEffect(() => {
    setIsBleSupported(bleCaliper.isSupported());

    async function loadData() {
      try {
        await initDatabase();
        const loadedSettings = await getSettings();
        if (loadedSettings) setSettingsState(loadedSettings);

        const loadedPoints = await getPoints();
        if (loadedPoints && loadedPoints.length > 0) {
          setPointsState(loadedPoints);
        }

        const loadedSessions = await getAllSessions();
        setSessionsState(loadedSessions);

        // Parse /join?sheetId=...&clientId=...
        const urlParams = new URLSearchParams(window.location.search);
        const joinSheetParam = extractSpreadsheetId(urlParams.get('sheetId') || '');
        const joinClientParam = (urlParams.get('clientId') || '').trim();
        const isJoinRoute =
          window.location.pathname === '/join' || !!joinSheetParam;

        if (isJoinRoute && joinSheetParam) {
          const resolvedClientId =
            joinClientParam || loadedSettings?.googleClientId || DEFAULT_GOOGLE_CLIENT_ID || '';
          const joinedVenue: Venue = {
            venueId: `venue_${joinSheetParam.slice(0, 12)}`,
            venueName: loadedSettings?.arenaName || 'Ледовая арена',
            spreadsheetId: joinSheetParam,
            clientId: resolvedClientId,
          };
          const cachedEmailForJoin = getCachedUserEmail();
          const initialJoinRole: UserRole = cachedEmailForJoin
            ? isPrimaryAdminEmail(cachedEmailForJoin)
              ? 'admin'
              : 'operator'
            : 'operator';
          saveVenueSync(joinedVenue);
          setVenueState(joinedVenue);
          setUserRoleSync(initialJoinRole);
          setUserRoleState(initialJoinRole);
          saveCachedRinksSync([]);
          setRinksState([]);
          setActiveRinkIdSync(null);
          setActiveRinkIdState(null);

          // Clean /join URL cleanly without reloading
          window.history.replaceState({}, '', '/');

          setJoinParams({ sheetId: joinSheetParam, clientId: resolvedClientId });
          setVenueSetupMode('operator_join');
          setIsVenueSetupOpen(true);
        } else {
          // Standard startup
          const existingVenue = getVenueSync();
          const savedRinkId = getActiveRinkIdSync();
          const cachedRinks = getCachedRinksSync();

          if (cachedRinks.length > 0) {
            setRinksState(cachedRinks);
          }

          const draft = await getActiveDraft(savedRinkId);
          if (draft && draft.measurements && Object.keys(draft.measurements).length > 0) {
            setMeasurements(draft.measurements);
            if (draft.sessionId) setCurrentSessionId(draft.sessionId);
          }

          if (!existingVenue) {
            setVenueSetupMode('create_venue');
            setIsVenueSetupOpen(true);
          } else {
            const token = getCachedToken();
            if (token && navigator.onLine) {
              readRinksFromConfig(existingVenue.spreadsheetId, token)
                .then(({ venueTitle, rinks: freshRinks }) => {
                  if (venueTitle && (!existingVenue.venueName || existingVenue.venueName === 'Ледовая арена')) {
                    const updated = { ...existingVenue, venueName: venueTitle };
                    saveVenueSync(updated);
                    setVenueState(updated);
                  }
                  setRinksState(freshRinks);
                  saveCachedRinksSync(freshRinks);
                  const activeOnes = freshRinks.filter((r) => r.isActive);
                  if (activeOnes.length > 0) {
                    if (!savedRinkId || !activeOnes.some((r) => r.rinkId === savedRinkId)) {
                      setActiveRinkIdState(activeOnes[0].rinkId);
                      setActiveRinkIdSync(activeOnes[0].rinkId);
                      if (activeOnes.length > 1) {
                        setIsRinkSelectOpen(true);
                      }
                    }
                  }
                })
                .catch((err) => {
                  if (
                    err instanceof SheetsAccessError &&
                    err.status === 403 &&
                    getUserRoleSync() === 'operator'
                  ) {
                    setJoinParams({
                      sheetId: existingVenue.spreadsheetId,
                      clientId: existingVenue.clientId || '',
                    });
                    setVenueSetupMode('operator_join');
                    setIsVenueSetupOpen(true);
                  }
                });
            }
          }
        }

        const queue = await getOfflineQueue();
        setOfflineQueueCount(queue.length);
        const token = getCachedToken();
        setHasGoogleToken(!!token);
        if (token) {
          const cachedEm = getCachedUserEmail();
          if (cachedEm) {
            setGoogleUserEmail(cachedEm);
            syncRoleWithEmail(cachedEm);
          } else {
            fetchUserEmail(token).then((em) => {
              if (em) {
                setGoogleUserEmail(em);
                syncRoleWithEmail(em);
              }
            });
          }
        }
      } catch (err) {
        console.error('Failed to initialize database:', err);
      }
    }

    loadData();
  }, []);

  // Online network reconnect sync listener
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      triggerQueueSync();
    };
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [triggerQueueSync]);

  // Helper to calculate next and prev point numbers by sorted order
  const nextNumberBySort = (
    currentNum: number | null,
    pointsList: PointLocation[]
  ): number => {
    if (!pointsList || pointsList.length === 0) return 1;
    const sorted = [...pointsList].sort((a, b) => Number(a.number) - Number(b.number));
    if (currentNum === null) return Number(sorted[0].number);
    const currentIndex = sorted.findIndex((p) => Number(p.number) === Number(currentNum));
    if (currentIndex >= 0 && currentIndex < sorted.length - 1) {
      return Number(sorted[currentIndex + 1].number);
    }
    return Number(sorted[0].number);
  };

  const prevNumberBySort = (
    currentNum: number | null,
    pointsList: PointLocation[]
  ): number => {
    if (!pointsList || pointsList.length === 0) return 1;
    const sorted = [...pointsList].sort((a, b) => Number(a.number) - Number(b.number));
    if (currentNum === null) return Number(sorted[0].number);
    const currentIndex = sorted.findIndex((p) => Number(p.number) === Number(currentNum));
    if (currentIndex > 0) {
      return Number(sorted[currentIndex - 1].number);
    }
    return Number(sorted[sorted.length - 1].number);
  };

  // Next and Prev point handlers
  const handleNextPoint = useCallback(() => {
    setActivePointNumber((prev) => nextNumberBySort(prev, effectivePoints));
  }, [effectivePoints]);

  const handlePrevPoint = useCallback(() => {
    setActivePointNumber((prev) => prevNumberBySort(prev, effectivePoints));
  }, [effectivePoints]);

  // Handle point selection & manual input modal opening
  const handleSelectPoint = useCallback((pointNum: number) => {
    setActivePointNumber(Number(pointNum));
  }, []);

  const handleOpenManualInput = useCallback((pointNum?: number) => {
    if (pointNum !== undefined && pointNum !== null) {
      setActivePointNumber(Number(pointNum));
    }
    setIsManualInputOpen(true);
  }, []);

  // Apply measurement to point
  const applyMeasurement = useCallback(
    (pointNum: number, value: number, shouldAdvance = false) => {
      const numKey = Number(pointNum);
      const roundedVal = Math.round(value * 100) / 100;

      setMeasurements((prev) => {
        const next = { ...prev, [numKey]: roundedVal };
        saveActiveDraft(next, currentSessionId, activeRink?.rinkId);
        return next;
      });

      if (soundEnabled) {
        playTone(1050, 140);
      }

      if (shouldAdvance) {
        setActivePointNumber((prev) =>
          nextNumberBySort(prev !== null ? prev : numKey, effectivePoints)
        );
      }
    },
    [soundEnabled, currentSessionId, effectivePoints, activeRink?.rinkId]
  );

  // BLE Caliper callbacks
  useEffect(() => {
    const unsubStatus = bleCaliper.onStatusChange((status, message) => {
      setBleStatus(status);
      if (message) setBleStatusMessage(message);
      if (status === 'disconnected') {
        releaseWakeLock();
      }
    });

    const unsubMeasurement = bleCaliper.onMeasurement((valMm) => {
      if (activePointNumber !== null) {
        applyMeasurement(activePointNumber, valMm, autoAdvance);
      }
    });

    return () => {
      unsubStatus();
      unsubMeasurement();
    };
  }, [activePointNumber, applyMeasurement, autoAdvance, releaseWakeLock]);

  // Re-request Wake Lock when page returns to visible state and Bluetooth is still connected
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        (bleStatus === 'connected' || bleCaliper.getStatus() === 'connected')
      ) {
        requestWakeLock();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [bleStatus, requestWakeLock]);

  // Release Wake Lock when leaving the measurements screen (component unmount)
  useEffect(() => {
    return () => {
      releaseWakeLock();
    };
  }, [releaseWakeLock]);

  // Handle measurement arriving from GemRed Bluetooth HID Caliper
  const handleHidMeasurement = useCallback(
    (valMm: number) => {
      const targetPoint =
        activePointNumber ?? (effectivePoints[0] ? Number(effectivePoints[0].number) : 1);
      setLastHidValue(valMm);
      applyMeasurement(targetPoint, valMm, autoAdvance);
      notify('success', `GemRed: ${valMm.toFixed(2)} mm → №${targetPoint}`, 2500);
    },
    [activePointNumber, effectivePoints, applyMeasurement, autoAdvance]
  );

  // Global keydown listener for Bluetooth HID Caliper (GemRed sends digits + Enter/Tab)
  useEffect(() => {
    const commitBuffer = () => {
      if (hidCommitTimerRef.current) {
        clearTimeout(hidCommitTimerRef.current);
        hidCommitTimerRef.current = null;
      }
      const raw = hidBufferRef.current.trim();
      hidBufferRef.current = '';
      setHidBuffer('');
      if (!raw) return;

      const parsed = bleCaliper.parseCaliperString(raw);
      if (parsed !== null) {
        handleHidMeasurement(parsed);
      }
    };

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      // Ignore if typing inside an input, textarea, or select element
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (
        isSettingsOpen ||
        isPointsAdminOpen ||
        isManualInputOpen ||
        isGemRedGuideOpen ||
        isVenueSetupOpen ||
        isRinkSelectOpen ||
        isInviteOpen
      ) {
        return;
      }

      if (/^[0-9.,+-]$/.test(e.key)) {
        hidBufferRef.current += e.key;
        setHidBuffer(hidBufferRef.current);

        if (hidCommitTimerRef.current) clearTimeout(hidCommitTimerRef.current);
        hidCommitTimerRef.current = setTimeout(() => {
          commitBuffer();
        }, 500);
      } else if ((e.key === 'Enter' || e.key === 'Tab') && hidBufferRef.current.length > 0) {
        e.preventDefault();
        commitBuffer();
      } else if (e.key === 'Escape' && hidBufferRef.current.length > 0) {
        hidBufferRef.current = '';
        setHidBuffer('');
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => {
      window.removeEventListener('keydown', handleGlobalKeyDown);
    };
  }, [
    handleHidMeasurement,
    isSettingsOpen,
    isPointsAdminOpen,
    isManualInputOpen,
    isGemRedGuideOpen,
    isVenueSetupOpen,
    isRinkSelectOpen,
    isInviteOpen,
  ]);

  // Connect BLE Caliper
  const handleConnectBle = async () => {
    try {
      const connected = await bleCaliper.connect(
        settings.bleServiceUuid,
        settings.bleCharacteristicUuid
      );
      if (connected) {
        const dev = bleCaliper.getDevice();
        setDeviceName(dev?.name || 'BLE Caliper');
        notify('success', `${dev?.name || 'BLE'} ${t.connected}`);

        if (!isWakeLockSupported) {
          notify('info', 'Держите экран включённым вручную');
        } else {
          const lockAcquired = await requestWakeLock();
          if (!lockAcquired) {
            notify('info', 'Держите экран включённым вручную');
          }
        }
      } else if (bleCaliper.getStatus() === 'error') {
        // Show GemRed / HID setup guide when Web Bluetooth is blocked or unsupported
        setIsGemRedGuideOpen(true);
      }
    } catch (e: any) {
      if (e.name !== 'NotFoundError') {
        setIsGemRedGuideOpen(true);
      }
    }
  };

  const handleDisconnectBle = async () => {
    await bleCaliper.disconnect();
    await releaseWakeLock();
    setDeviceName(null);
    notify('info', t.disconnected);
  };

  // Simulate caliper measurement for test / demo
  const handleSimulateValue = () => {
    if (activePointNumber === null) return;
    const base = 38.0 + (Math.random() * 8.0 - 4.0);
    const value = Math.round(base * 100) / 100;
    applyMeasurement(activePointNumber, value, autoAdvance);
  };

  // Clear active point value
  const handleClearActivePoint = () => {
    if (activePointNumber === null) return;
    setMeasurements((prev) => {
      const next = { ...prev };
      delete next[activePointNumber];
      saveActiveDraft(next, currentSessionId, activeRink?.rinkId);
      return next;
    });
  };

  // Clear whole session
  const handleResetSession = () => {
    if (Object.keys(measurements).length === 0) return;
    if (confirm(t.confirmResetSession)) {
      setMeasurements({});
      const newSessId = `sess_${Date.now()}`;
      setCurrentSessionId(newSessId);
      saveActiveDraft({}, newSessId, activeRink?.rinkId);
      if (effectivePoints[0]) setActivePointNumber(effectivePoints[0].number);
      notify('info', t.sessionStarted);
    }
  };

  // Format date helper: strictly "DD.MM.YYYY, HH:mm:ss" (e.g. 30.09.2026, 15:11:49)
  const getFormattedDate = useCallback(() => {
    return formatSessionDateTime(new Date());
  }, []);

  // Save Session & Sync with Google Sheets
  const handleSaveSession = async () => {
    const measuredCount = Object.keys(measurements).length;
    if (measuredCount === 0) {
      notify('error', t.noMeasurementsToSave);
      return;
    }

    setIsSaving(true);
    const now = new Date();
    const yearStr = now.getFullYear().toString();
    const targetSheetName = activeRink
      ? resolveSheetTitle(activeRink.sheetNamePattern, yearStr, activeRink.rinkName)
      : undefined;

    let activeEmail = googleUserEmail || getCachedUserEmail() || undefined;
    if (!activeEmail) {
      const cachedTok = getCachedToken();
      if (cachedTok) {
        try {
          const fetched = await fetchUserEmail(cachedTok);
          if (fetched) {
            activeEmail = fetched;
            setGoogleUserEmail(fetched);
          }
        } catch {
          // Ignore
        }
      }
    }

    const newSession: MeasurementSession = {
      id: currentSessionId,
      timestamp: now.toISOString(),
      formattedDate: getFormattedDate(),
      arenaName: getLocalizedArenaName(effectiveSettings.arenaName, lang),
      rinkId: activeRink?.rinkId,
      rinkName: activeRink?.rinkName,
      targetSheetName,
      measurements: { ...measurements },
      pointsConfig: [...effectivePoints],
      userEmail: activeEmail,
      syncedToGoogleSheets: false,
    };

    try {
      // 1. Save to local IndexedDB
      await saveSession(newSession);

      // 2. Try sync with Google Sheets
      const syncRes = await syncSessionToGoogleSheets(
        newSession,
        effectivePoints,
        effectiveSettings.spreadsheetId,
        undefined,
        targetSheetName
      );
      if (syncRes.success) {
        newSession.syncedToGoogleSheets = true;
        await saveSession(newSession);
        notify('success', syncRes.message || t.syncSuccess);
      } else if (syncRes.queuedLocally) {
        const queue = await getOfflineQueue();
        setOfflineQueueCount(queue.length);
        notify('info', syncRes.message);
      } else {
        notify('error', syncRes.message);
      }

      // Update session list
      const updated = await getAllSessions();
      setSessionsState(updated);
      // Reset draft
      saveActiveDraft({}, `sess_${Date.now()}`, activeRink?.rinkId);
    } catch (e: any) {
      notify('error', `${t.syncError}: ${e.message || e}`);
    } finally {
      setIsSaving(false);
    }
  };

  // Save/update an entire Rink config (Admin)
  const handleSaveRink = async (updatedRink: RinkConfig) => {
    const nextRinks = rinks.some((r) => r.rinkId === updatedRink.rinkId)
      ? rinks.map((r) => (r.rinkId === updatedRink.rinkId ? updatedRink : r))
      : [...rinks, updatedRink];

    setRinksState(nextRinks);
    saveCachedRinksSync(nextRinks);

    // If active rink was archived, switch to another active rink if any
    if (updatedRink.rinkId === activeRinkId && !updatedRink.isActive && !isAdmin) {
      const nextActive = nextRinks.find((r) => r.isActive);
      setActiveRinkIdState(nextActive?.rinkId || null);
      setActiveRinkIdSync(nextActive?.rinkId || null);
    }

    const token = getCachedToken();
    if (venue?.spreadsheetId && token) {
      try {
        await upsertRinkInConfig(venue.spreadsheetId, updatedRink, token);
        notify('success', t.rinkSavedToConfig);
      } catch (err: any) {
        notify('error', `${t.syncError}: ${err?.message || err}`);
      }
    } else {
      notify('success', t.pointsUpdated);
    }
  };

  // Add a brand new Rink (Admin) with FMC-27 default layout & default thresholds
  const handleAddRink = async (rinkNameInput: string) => {
    const cleanName = rinkNameInput.trim();
    if (!cleanName) return;
    const sanitizedPatternName = cleanName.replace(/\s+/g, '');
    const newRink: RinkConfig = {
      rinkId: `rink_${Date.now()}`,
      rinkName: cleanName,
      sheetNamePattern: `{year}_${sanitizedPatternName || 'Rink'}`,
      points: FMC_27_LAYOUT.map((p) => ({ ...p })),
      thresholds: { ...DEFAULT_THRESHOLDS },
      isActive: true,
    };

    const nextRinks = [...rinks, newRink];
    setRinksState(nextRinks);
    saveCachedRinksSync(nextRinks);
    setActiveRinkIdState(newRink.rinkId);
    setActiveRinkIdSync(newRink.rinkId);
    setMeasurements({});
    if (newRink.points[0]) setActivePointNumber(newRink.points[0].number);

    const token = getCachedToken();
    if (venue?.spreadsheetId && token) {
      try {
        await upsertRinkInConfig(venue.spreadsheetId, newRink, token);
        notify('success', t.rinkSavedToConfig);
      } catch (err: any) {
        notify('error', `${t.syncError}: ${err?.message || err}`);
      }
    } else {
      notify('success', t.rinkSavedToConfig);
    }
  };

  // Update Points coords from rink drag/click (Admin only)
  const handleUpdatePointCoords = (pointId: string, x: number, y: number) => {
    if (!isAdmin) return;
    const updated = effectivePoints.map((p) => (p.id === pointId ? { ...p, x, y } : p));
    if (activeRink) {
      handleSaveRink({ ...activeRink, points: updated });
    } else {
      setPointsState(updated);
      savePoints(updated);
    }
  };

  // Save modified settings
  const handleSaveSettings = async (newSettings: ArenaSettings) => {
    setSettingsState(newSettings);
    await saveSettings(newSettings);
    if (venue) {
      const updatedVenue: Venue = {
        ...venue,
        venueName: newSettings.arenaName || venue.venueName,
        spreadsheetId: newSettings.spreadsheetId || venue.spreadsheetId,
        clientId: newSettings.googleClientId || venue.clientId,
      };
      setVenueState(updatedVenue);
      saveVenueSync(updatedVenue);
    }
    setHasGoogleToken(!!getCachedToken());
    setGoogleUserEmail(getCachedUserEmail());
    notify('success', t.settingsSaved);
  };

  // Save modified points list (standalone fallback when no Config rink is active)
  const handleSavePoints = async (newPoints: PointLocation[]) => {
    setPointsState(newPoints);
    await savePoints(newPoints);
    if (!newPoints.some((p) => p.number === activePointNumber) && newPoints[0]) {
      setActivePointNumber(newPoints[0].number);
    }
    notify('success', t.pointsUpdated);
  };

  // Load session from history
  const handleLoadSession = (session: MeasurementSession) => {
    setMeasurements({ ...session.measurements });
    if (session.rinkId && rinks.some((r) => r.rinkId === session.rinkId)) {
      setActiveRinkIdState(session.rinkId);
      setActiveRinkIdSync(session.rinkId);
    } else if (session.pointsConfig && session.pointsConfig.length > 0 && !activeRink) {
      setPointsState(session.pointsConfig);
    }
    setCurrentSessionId(session.id);
    notify('info', `${t.sessionLoaded} ${session.formattedDate || session.timestamp}`);
  };

  // Delete session from history
  const handleDeleteSession = async (sessionId: string) => {
    await deleteSession(sessionId);
    const updated = await getAllSessions();
    setSessionsState(updated);
    notify('info', t.sessionDeleted);
  };

  // Resync specific session
  const handleResyncSession = async (session: MeasurementSession) => {
    const res = await syncSessionToGoogleSheets(
      session,
      session.pointsConfig && session.pointsConfig.length > 0 ? session.pointsConfig : effectivePoints,
      effectiveSettings.spreadsheetId,
      undefined,
      session.targetSheetName
    );
    if (res.success) {
      session.syncedToGoogleSheets = true;
      await saveSession(session);
      const updated = await getAllSessions();
      setSessionsState(updated);
      notify('success', t.syncSuccess);
    } else {
      notify('error', res.message);
    }
  };

  // Handle Venue Setup / Operator Join completion
  const handleVenueSetupComplete = async (result: {
    venue: Venue;
    rinks: RinkConfig[];
    role: UserRole;
    initialRinkId?: string;
  }) => {
    const cachedEmail = getCachedUserEmail();
    const finalRole: UserRole = cachedEmail
      ? isPrimaryAdminEmail(cachedEmail)
        ? 'admin'
        : 'operator'
      : result.role;

    saveVenueSync(result.venue);
    setVenueState(result.venue);
    setUserRoleSync(finalRole);
    setUserRoleState(finalRole);
    if (finalRole === 'operator') {
      setEditRinkMode(false);
      setIsPointsAdminOpen(false);
      setIsInviteOpen(false);
    }
    saveCachedRinksSync(result.rinks);
    setRinksState(result.rinks);

    const updatedSettings: ArenaSettings = {
      ...settings,
      arenaName: result.venue.venueName,
      spreadsheetId: result.venue.spreadsheetId,
      googleClientId: result.venue.clientId || settings.googleClientId,
    };
    setSettingsState(updatedSettings);
    await saveSettings(updatedSettings);

    setHasGoogleToken(!!getCachedToken());
    setGoogleUserEmail(cachedEmail);
    setIsVenueSetupOpen(false);

    const activeOnes = result.rinks.filter((r) => r.isActive);
    const chosenId = result.initialRinkId || activeOnes[0]?.rinkId || null;
    if (chosenId) {
      await handleSelectRink(chosenId);
    }

    if (finalRole === 'operator' || activeOnes.length > 1) {
      setIsRinkSelectOpen(true);
    }
  };

  // Disconnect from current Venue
  const handleLeaveVenue = () => {
    clearVenueSync();
    setVenueState(null);
    setRinksState([]);
    setActiveRinkIdState(null);
    const cachedEmail = getCachedUserEmail();
    const nextRole: UserRole = cachedEmail
      ? isPrimaryAdminEmail(cachedEmail)
        ? 'admin'
        : 'operator'
      : 'admin';
    setUserRoleSync(nextRole);
    setUserRoleState(nextRole);
    setVenueSetupMode('create_venue');
    setIsVenueSetupOpen(true);
  };

  // Calculate Statistics
  const stats: SessionStatistics = useMemo(() => {
    const values: number[] = Object.values(measurements).filter(
      (v): v is number => typeof v === 'number' && !isNaN(v)
    );
    const count = values.length;
    if (count === 0) {
      return {
        count: 0,
        totalPoints: effectivePoints.length,
        min: null,
        max: null,
        avg: null,
        delta: null,
        minPoint: null,
        maxPoint: null,
        optimalPercentage: 0,
      };
    }

    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    let minPoint: number | null = null;
    let maxPoint: number | null = null;
    let optimalCount = 0;

    Object.entries(measurements).forEach(([pointStr, val]) => {
      const pNum = parseInt(pointStr, 10);
      const numVal = Number(val);
      if (isNaN(numVal)) return;

      sum += numVal;
      if (numVal < min) {
        min = numVal;
        minPoint = pNum;
      }
      if (numVal > max) {
        max = numVal;
        maxPoint = pNum;
      }
      if (
        numVal >= effectiveThresholds.warningMin &&
        numVal <= effectiveThresholds.warningMax
      ) {
        optimalCount++;
      }
    });

    const avg = sum / count;
    const delta = max - min;
    const optimalPercentage = Math.round((optimalCount / count) * 100);

    return {
      count,
      totalPoints: effectivePoints.length,
      min: Math.round(min * 100) / 100,
      max: Math.round(max * 100) / 100,
      avg: Math.round(avg * 100) / 100,
      delta: Math.round(delta * 100) / 100,
      minPoint,
      maxPoint,
      optimalPercentage,
    };
  }, [measurements, effectivePoints, effectiveThresholds]);

  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col selection:bg-sky-500 selection:text-white">
      {/* --- TOP APP BAR --- */}
      <header className="sticky top-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 shadow-sm px-3 sm:px-4 py-2 sm:py-2.5">
        <div className="max-w-7xl mx-auto">
          {/* Main Top Line: Brand on Left, Primary Save + Mobile Menu on Right */}
          <div className="flex items-center justify-between gap-2">
            {/* Brand, Arena Name & Rink Switcher */}
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-2xl bg-sky-600 flex items-center justify-center text-white shadow-md shadow-sky-600/30 shrink-0">
                <Zap className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                  <h1 className="text-sm sm:text-base font-extrabold tracking-tight text-slate-900 dark:text-white truncate max-w-[120px] xs:max-w-[170px] sm:max-w-[220px]">
                    {getLocalizedArenaName(effectiveSettings.arenaName, lang)}
                  </h1>

                  {/* Active Rink Selector Dropdown (switches without re-auth) */}
                  {visibleRinks.length > 0 && activeRink ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <select
                        value={activeRink.rinkId}
                        onChange={(e) => handleSelectRink(e.target.value)}
                        title={t.switchRink}
                        className="px-2 py-0.5 rounded-lg text-[11px] font-bold bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200 border border-sky-200 dark:border-sky-800 cursor-pointer focus:outline-none"
                      >
                        {visibleRinks.map((r) => (
                          <option key={r.rinkId} value={r.rinkId}>
                            {r.rinkName}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => setIsRinkSelectOpen(true)}
                        title={t.selectRinkTitle}
                        className="p-1 rounded-lg text-slate-500 hover:text-sky-600 hover:bg-sky-50 dark:hover:bg-slate-800 transition"
                      >
                        <Layers className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300 uppercase shrink-0">
                      30×60 m
                    </span>
                  )}

                  {isWakeLockActive && (
                    <span
                      title="Экран не гаснет, данные принимаются"
                      className="hidden md:inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                    >
                      <Sun className="w-3 h-3 text-amber-500" />
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
                  <span
                    className={`hidden md:inline font-bold ${
                      isAdmin ? 'text-sky-600 dark:text-sky-400' : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {isAdmin ? t.roleAdmin : t.roleOperator}
                  </span>
                  <span className="hidden md:inline">•</span>
                  <span className="flex items-center gap-1">
                    {isOnline ? (
                      <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                        <Cloud className="w-3 h-3" /> <span className="hidden sm:inline">{t.online}</span>
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium">
                        <CloudOff className="w-3 h-3" /> <span className="hidden sm:inline">{t.offline}</span>
                      </span>
                    )}
                  </span>
                  <span>•</span>
                  <button
                    type="button"
                    onClick={() => setIsSettingsOpen(true)}
                    className="flex items-center gap-1 hover:underline text-left cursor-pointer"
                    title={
                      effectiveSettings.spreadsheetId
                        ? hasGoogleToken
                          ? googleUserEmail
                            ? `${t.authorizedAs}: ${googleUserEmail}`
                            : 'Вход выполнен, но старый токен без доступа к Email. Нажмите для обновления'
                          : t.signInGoogle
                        : t.spreadsheetIdHelp
                    }
                  >
                    <FileSpreadsheet className="w-3 h-3" />
                    {effectiveSettings.spreadsheetId ? (
                      hasGoogleToken ? (
                        <span
                          className={
                            googleUserEmail
                              ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                              : 'text-amber-600 dark:text-amber-400 font-medium'
                          }
                        >
                          Sheets{googleUserEmail ? ` (${googleUserEmail.split('@')[0]})` : ' (нет email)'}
                        </span>
                      ) : (
                        <span className="text-amber-600 dark:text-amber-400 font-medium">Sheets: {t.signInGoogle}</span>
                      )
                    ) : (
                      <span className="text-slate-400 font-medium">Sheets?</span>
                    )}
                  </button>
                  {offlineQueueCount > 0 && (
                    <span
                      onClick={triggerQueueSync}
                      className="cursor-pointer text-amber-500 font-bold bg-amber-100 dark:bg-amber-950/60 px-1 py-0.2 rounded text-[10px]"
                      title={t.resyncGoogle}
                    >
                      Q:{offlineQueueCount}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Right: Primary Save Action + Controls */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {/* Save Session Button - prominently placed on top line for ALL devices */}
              <button
                onClick={handleSaveSession}
                disabled={isSaving || Object.keys(measurements).length === 0}
                className="flex items-center gap-1.5 px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:pointer-events-none text-white shadow-md shadow-emerald-600/30 transition active:scale-95 shrink-0"
                title={t.saveSession}
              >
                <Save className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                <span className="hidden sm:inline">
                  {isSaving ? t.syncing : t.saveSession}
                </span>
                <span className="sm:hidden">
                  {isSaving ? '...' : stats.count > 0 ? `${t.saveSession.slice(0, 5)} (${stats.count})` : t.saveSession.slice(0, 5)}
                </span>
              </button>

              {/* Reset Session on top bar when active measurements exist */}
              {Object.keys(measurements).length > 0 && (
                <button
                  onClick={handleResetSession}
                  title={t.resetSession}
                  className="p-1.5 sm:p-2 rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-slate-800 transition"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              )}

              {/* Mobile Menu Toggle Button (visible on mobile only) */}
              <button
                type="button"
                onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
                className={`p-1.5 rounded-xl border sm:hidden transition ${
                  isMobileMenuOpen
                    ? 'bg-sky-600 text-white border-sky-500'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                }`}
                title={t.settings}
              >
                {isMobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              </button>

              {/* Desktop-only action buttons */}
              <div className="hidden sm:flex items-center gap-1.5">
                {/* Quick Language Selector */}
                <div className="flex items-center bg-slate-100 dark:bg-slate-800 rounded-xl p-0.5 border border-slate-200 dark:border-slate-700">
                  {(['lv', 'en', 'ru'] as Language[]).map((l) => (
                    <button
                      key={l}
                      onClick={() => setLang(l)}
                      className={`px-2 py-1 rounded-lg text-xs font-extrabold uppercase transition ${
                        lang === l
                          ? 'bg-sky-600 text-white shadow-sm'
                          : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                      }`}
                      title={l === 'lv' ? 'Latviešu' : l === 'en' ? 'English' : 'Русский'}
                    >
                      {l}
                    </button>
                  ))}
                </div>

                <PWAInstallButton />

                {/* History Button */}
                <button
                  onClick={() => setIsHistoryOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
                  title={t.history}
                >
                  <History className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  <span>{t.history}</span>
                  {sessions.length > 0 && (
                    <span className="w-4 h-4 rounded-full bg-slate-300 dark:bg-slate-700 text-[10px] font-bold flex items-center justify-center">
                      {sessions.length}
                    </span>
                  )}
                </button>

                {/* Admin-only: Points & Rink Config Button */}
                {isAdmin && (
                  <button
                    onClick={() => setIsPointsAdminOpen(true)}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
                    title={t.points}
                  >
                    <MapPin className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                    <span>{t.points} ({effectivePoints.length})</span>
                  </button>
                )}

                {/* Admin-only: Invite Operator Button */}
                {isAdmin && venue && (
                  <button
                    onClick={() => setIsInviteOpen(true)}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 transition"
                    title={t.inviteTitle}
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>{t.inviteBtn}</span>
                  </button>
                )}

                {/* Settings Button */}
                <button
                  onClick={() => setIsSettingsOpen(true)}
                  className="p-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition flex items-center gap-1.5"
                  title={t.settings}
                >
                  <Settings className="w-4 h-4 text-slate-600 dark:text-slate-400" />
                </button>

                {/* Export PNG Button */}
                <button
                  onClick={() => setIsExportOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 dark:bg-slate-700 text-white hover:bg-slate-700 dark:hover:bg-slate-600 transition shadow-sm"
                  title={t.exportPng}
                >
                  <Download className="w-4 h-4 text-sky-400" />
                  <span>PNG</span>
                </button>
              </div>
            </div>
          </div>

          {/* Mobile Quick-Actions Swipe Bar (Smooth scrollable row on smartphones) */}
          <div className="sm:hidden mt-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-800/70 flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5 -mx-1 px-1">
            {/* Quick Language Switcher */}
            <div className="flex items-center bg-slate-100 dark:bg-slate-800 rounded-xl p-0.5 border border-slate-200 dark:border-slate-700 shrink-0">
              {(['lv', 'en', 'ru'] as Language[]).map((l) => (
                <button
                  key={l}
                  onClick={() => setLang(l)}
                  className={`px-2 py-1 rounded-lg text-xs font-black uppercase transition ${
                    lang === l
                      ? 'bg-sky-600 text-white shadow-sm'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {l}
                </button>
              ))}
            </div>

            <PWAInstallButton />

            <button
              onClick={() => setIsHistoryOpen(true)}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 shrink-0 transition"
            >
              <History className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              <span>{t.history}</span>
              {sessions.length > 0 && (
                <span className="px-1 rounded-full bg-slate-300 dark:bg-slate-700 text-[10px] font-bold">
                  {sessions.length}
                </span>
              )}
            </button>

            {isAdmin && (
              <button
                onClick={() => setIsPointsAdminOpen(true)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 shrink-0 transition"
              >
                <MapPin className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                <span>{t.points} ({effectivePoints.length})</span>
              </button>
            )}

            {isAdmin && venue && (
              <button
                onClick={() => setIsInviteOpen(true)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 shrink-0 transition"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>{t.inviteBtn}</span>
              </button>
            )}

            <button
              onClick={() => setIsSettingsOpen(true)}
              className="p-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 shrink-0 transition"
              title={t.settings}
            >
              <Settings className="w-4 h-4 text-slate-600 dark:text-slate-400" />
            </button>

            <button
              onClick={() => setIsExportOpen(true)}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-slate-800 dark:bg-slate-700 text-white hover:bg-slate-700 shrink-0 transition shadow-sm"
            >
              <Download className="w-3.5 h-3.5 text-sky-400" />
              <span>PNG</span>
            </button>
          </div>

          {/* Expandable Mobile Menu Drawer (when hamburger clicked) */}
          {isMobileMenuOpen && (
            <div className="sm:hidden mt-2 p-3 bg-slate-50 dark:bg-slate-800/95 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-lg animate-fade-in flex flex-col gap-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                {t.settings} & {t.history}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => {
                    setIsHistoryOpen(true);
                    setIsMobileMenuOpen(false);
                  }}
                  className="flex items-center gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 text-left active:scale-95 transition"
                >
                  <History className="w-4 h-4 text-sky-500" />
                  <span>{t.history} ({sessions.length})</span>
                </button>

                {isAdmin && (
                  <button
                    onClick={() => {
                      setIsPointsAdminOpen(true);
                      setIsMobileMenuOpen(false);
                    }}
                    className="flex items-center gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 text-left active:scale-95 transition"
                  >
                    <MapPin className="w-4 h-4 text-emerald-500" />
                    <span>{t.points} ({effectivePoints.length})</span>
                  </button>
                )}

                {isAdmin && venue && (
                  <button
                    onClick={() => {
                      setIsInviteOpen(true);
                      setIsMobileMenuOpen(false);
                    }}
                    className="flex items-center gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 text-left active:scale-95 transition"
                  >
                    <Share2 className="w-4 h-4 text-indigo-500" />
                    <span>{t.inviteBtn}</span>
                  </button>
                )}

                <button
                  onClick={() => {
                    setIsRinkSelectOpen(true);
                    setIsMobileMenuOpen(false);
                  }}
                  className="flex items-center gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 text-left active:scale-95 transition"
                >
                  <Layers className="w-4 h-4 text-sky-500" />
                  <span>{t.switchRink}</span>
                </button>

                <button
                  onClick={() => {
                    setIsSettingsOpen(true);
                    setIsMobileMenuOpen(false);
                  }}
                  className="flex items-center gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 text-left active:scale-95 transition"
                >
                  <Settings className="w-4 h-4 text-amber-500" />
                  <span>{t.settings}</span>
                </button>

                <button
                  onClick={() => {
                    setIsExportOpen(true);
                    setIsMobileMenuOpen(false);
                  }}
                  className="flex items-center gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 text-left active:scale-95 transition"
                >
                  <Download className="w-4 h-4 text-sky-400" />
                  <span>{t.exportPng}</span>
                </button>
              </div>

              {Object.keys(measurements).length > 0 && (
                <button
                  onClick={() => {
                    handleResetSession();
                    setIsMobileMenuOpen(false);
                  }}
                  className="mt-1 flex items-center justify-center gap-1.5 p-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 dark:text-rose-400 text-xs font-semibold active:scale-95 transition"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{t.resetSession}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      {/* --- NOTIFICATION TOAST --- */}
      {notification && (
        <div className="fixed top-16 right-4 z-50 animate-bounce-in max-w-sm">
          <div
            className={`p-3.5 rounded-2xl shadow-xl border flex items-start gap-2.5 text-xs font-medium backdrop-blur-md ${
              notification.type === 'success'
                ? 'bg-emerald-950/90 text-emerald-200 border-emerald-700'
                : notification.type === 'error'
                ? 'bg-rose-950/90 text-rose-200 border-rose-700'
                : 'bg-sky-950/90 text-sky-200 border-sky-700'
            }`}
          >
            {notification.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            ) : notification.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            ) : (
              <Sparkles className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
            )}
            <div className="flex-1">{notification.message}</div>
          </div>
        </div>
      )}

      {/* --- MAIN CONTENT AREA --- */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-3 sm:p-5 space-y-4 sm:space-y-5">
        {/* 1. BLUETOOTH CALIPER CONTROL BAR */}
        <CaliperPanel
          bleStatus={bleStatus}
          bleStatusMessage={bleStatusMessage}
          deviceName={deviceName}
          onConnectBle={handleConnectBle}
          onDisconnectBle={handleDisconnectBle}
          onSimulateValue={handleSimulateValue}
          onHidMeasurement={handleHidMeasurement}
          onOpenGemRedGuide={() => setIsGemRedGuideOpen(true)}
          hidBuffer={hidBuffer}
          lastHidValue={lastHidValue}
          activePoint={activePoint}
          currentValue={
            activePointNumber !== null ? measurements[Number(activePointNumber)] : undefined
          }
          onOpenManualInput={() => handleOpenManualInput()}
          onClearActivePoint={handleClearActivePoint}
          onPrevPoint={handlePrevPoint}
          onNextPoint={handleNextPoint}
          hasPrev={activePointNumber !== null && effectivePoints.length > 0}
          hasNext={activePointNumber !== null && effectivePoints.length > 0}
          autoAdvance={autoAdvance}
          onToggleAutoAdvance={setAutoAdvance}
          soundEnabled={soundEnabled}
          onToggleSound={setSoundEnabled}
          thresholds={effectiveThresholds}
          isBleSupported={isBleSupported}
          isWakeLockActive={isWakeLockActive}
          isWakeLockSupported={isWakeLockSupported}
          onRequestWakeLock={requestWakeLock}
          onReleaseWakeLock={releaseWakeLock}
        />

        {/* 2. INTERACTIVE HOCKEY RINK (30x60m) */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-3 sm:p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                {activeRink ? `${activeRink.rinkName} — ${t.rinkSchemeTitle}` : t.rinkSchemeTitle}
              </h2>
              <span className="text-xs text-slate-400">
                ({t.clickToSelect})
              </span>
            </div>

            {isAdmin && (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setEditRinkMode(!editRinkMode)}
                  className={`px-3 py-1 rounded-xl text-xs font-semibold border transition ${
                    editRinkMode
                      ? 'bg-amber-100 text-amber-900 border-amber-400 dark:bg-amber-950 dark:text-amber-200'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-transparent'
                  }`}
                >
                  {editRinkMode ? `✓ ${t.movePointsMode}` : t.movePointsMode}
                </button>
              </div>
            )}
          </div>

          {isAdmin && editRinkMode && (
            <div className="mb-3 p-2.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-xl text-xs text-amber-800 dark:text-amber-300">
              ⚡ {t.clickToMove} №{activePointNumber}.
            </div>
          )}

          {/* Scalable SVG Ice Rink */}
          <HockeyRink
            points={effectivePoints}
            measurements={measurements}
            activePointNumber={activePointNumber}
            onSelectPoint={handleSelectPoint}
            onOpenManualInput={handleOpenManualInput}
            thresholds={effectiveThresholds}
            editMode={isAdmin && editRinkMode}
            onUpdatePointCoords={handleUpdatePointCoords}
          />
        </div>

        {/* 3. SESSION METRICS & THRESHOLD LEGEND */}
        <SessionStats stats={stats} thresholds={effectiveThresholds} />
      </main>

      {/* --- FOOTER --- */}
      <footer className="mt-auto border-t border-slate-200 dark:border-slate-800 py-4 px-4 bg-white/50 dark:bg-slate-900/50 text-xs text-slate-500 text-center">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <div>
            {getLocalizedArenaName(effectiveSettings.arenaName, lang)}
            {activeRink ? ` • ${activeRink.rinkName}` : ''} • 30×60 m
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={() => setIsSettingsOpen(true)}
              className="hover:underline text-slate-600 dark:text-slate-400"
            >
              Google Sheets API
            </button>
            <span>•</span>
            <span>Bluetooth Low Energy 4.0/5.0</span>
          </div>
        </div>
      </footer>

      {/* --- MODALS --- */}
      <ManualInputModal
        isOpen={isManualInputOpen}
        onClose={() => setIsManualInputOpen(false)}
        point={activePoint}
        points={effectivePoints}
        measurements={measurements}
        onSelectPoint={handleSelectPoint}
        initialValue={
          activePointNumber !== null ? measurements[Number(activePointNumber)] : undefined
        }
        onSave={(val, advanceNext) => {
          const targetPointNum = activePoint ? Number(activePoint.number) : activePointNumber;
          if (targetPointNum !== null) {
            applyMeasurement(targetPointNum, val, advanceNext);
          }
        }}
        onClearPoint={handleClearActivePoint}
        onPrevPoint={handlePrevPoint}
        onNextPoint={handleNextPoint}
        hasPrev={activePointNumber !== null && effectivePoints.length > 0}
        hasNext={activePointNumber !== null && effectivePoints.length > 0}
      />

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => {
          setIsSettingsOpen(false);
          setHasGoogleToken(!!getCachedToken());
          setGoogleUserEmail(getCachedUserEmail());
        }}
        settings={effectiveSettings}
        onSaveSettings={handleSaveSettings}
        userRole={userRole}
        venue={venue}
        onOpenVenueSetup={() => {
          setVenueSetupMode('create_venue');
          setIsVenueSetupOpen(true);
        }}
        onRefreshConfig={() => refreshConfigFromSheets(undefined, true)}
        onLeaveVenue={handleLeaveVenue}
        onAuthChange={handleAuthChange}
      />

      <PointsAdminModal
        isOpen={isPointsAdminOpen}
        onClose={() => setIsPointsAdminOpen(false)}
        points={effectivePoints}
        onSavePoints={handleSavePoints}
        activeRink={activeRink}
        allRinks={rinks}
        onSelectRink={handleSelectRink}
        onSaveRink={handleSaveRink}
        onAddRink={handleAddRink}
      />

      <ExportModal
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        settings={effectiveSettings}
        points={effectivePoints}
        measurements={measurements}
        dateStr={getFormattedDate()}
        rinkName={activeRink?.rinkName}
      />

      <HistoryModal
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
        sessions={sessions}
        points={effectivePoints}
        onLoadSession={handleLoadSession}
        onDeleteSession={handleDeleteSession}
        onResyncSession={handleResyncSession}
      />

      <GemRedGuideModal
        isOpen={isGemRedGuideOpen}
        onClose={() => setIsGemRedGuideOpen(false)}
        onTestMeasurement={handleHidMeasurement}
        onTryWebBle={handleConnectBle}
      />

      <VenueSetupModal
        isOpen={isVenueSetupOpen}
        mode={venueSetupMode}
        onClose={() => setIsVenueSetupOpen(false)}
        initialSheetId={
          venueSetupMode === 'operator_join'
            ? joinParams.sheetId || venue?.spreadsheetId || ''
            : venue?.spreadsheetId || ''
        }
        initialClientId={
          venueSetupMode === 'operator_join'
            ? joinParams.clientId || venue?.clientId || effectiveSettings.googleClientId
            : venue?.clientId || effectiveSettings.googleClientId
        }
        initialVenueName={venue?.venueName}
        canClose={venueSetupMode === 'create_venue' || rinks.length > 0}
        onComplete={handleVenueSetupComplete}
      />

      <RinkSelectModal
        isOpen={isRinkSelectOpen}
        onClose={() => setIsRinkSelectOpen(false)}
        venue={venue}
        rinks={rinks}
        activeRinkId={activeRink?.rinkId || activeRinkId}
        userRole={userRole}
        sessions={sessions}
        onSelectRink={handleSelectRink}
        onAddRink={isAdmin ? handleAddRink : undefined}
        onRestoreRink={isAdmin ? (rink) => handleSaveRink({ ...rink, isActive: true }) : undefined}
        onRefreshConfig={() => refreshConfigFromSheets(undefined, true)}
        onOpenInvite={isAdmin ? () => setIsInviteOpen(true) : undefined}
        canClose={visibleRinks.length > 0}
      />

      <InviteModal
        isOpen={isInviteOpen}
        onClose={() => setIsInviteOpen(false)}
        venue={venue}
      />
    </div>
  );
}
