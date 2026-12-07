/**
 * High-Resolution Canvas Exporter for Ice Thickness Arena Scheme
 * Exports official PNG report with 30x60m hockey rink markings,
 * numbered measurement points, mm values, color-coded status,
 * summary statistics, and legend.
 * Supports localized labels (LV, EN, RU).
 */

import { ArenaSettings, PointLocation, SessionStatistics } from '../types';
import { getLocalizedArenaName } from '../data/defaultPoints';
import { translations, Language } from '../i18n/translations';

export function getPointColor(
  value: number | undefined,
  thresholds: ArenaSettings['thresholds'],
  lang: Language = 'ru'
): { bg: string; border: string; text: string; label: string } {
  const t = translations[lang] || translations.ru;

  if (value === undefined || value === null) {
    return { bg: '#e2e8f0', border: '#94a3b8', text: '#64748b', label: t.notMeasured };
  }
  if (value < thresholds.criticalMin) {
    return { bg: '#fee2e2', border: '#ef4444', text: '#b91c1c', label: t.criticallyThin };
  }
  if (value < thresholds.warningMin) {
    return { bg: '#fef3c7', border: '#f59e0b', text: '#b45309', label: t.belowNormal };
  }
  if (value <= thresholds.warningMax) {
    return { bg: '#dcfce7', border: '#10b981', text: '#047857', label: t.optimal };
  }
  return { bg: '#e0e7ff', border: '#6366f1', text: '#4338ca', label: t.criticallyThick };
}

export function calculateStatistics(
  measurements: Record<number, number>,
  points: PointLocation[],
  thresholds: ArenaSettings['thresholds']
): SessionStatistics {
  const values: { point: number; val: number }[] = [];
  points.forEach((p) => {
    const v = measurements[p.number];
    if (v !== undefined && v !== null && !isNaN(v)) {
      values.push({ point: p.number, val: v });
    }
  });

  if (values.length === 0) {
    return {
      count: 0,
      totalPoints: points.length,
      min: null,
      minPoint: null,
      max: null,
      maxPoint: null,
      avg: null,
      delta: null,
      optimalPercentage: 0,
    };
  }

  let minVal = values[0].val;
  let minPt = values[0].point;
  let maxVal = values[0].val;
  let maxPt = values[0].point;
  let sum = 0;
  let optimalCount = 0;

  for (const item of values) {
    if (item.val < minVal) {
      minVal = item.val;
      minPt = item.point;
    }
    if (item.val > maxVal) {
      maxVal = item.val;
      maxPt = item.point;
    }
    sum += item.val;
    if (item.val >= thresholds.warningMin && item.val <= thresholds.warningMax) {
      optimalCount++;
    }
  }

  const avg = Math.round((sum / values.length) * 100) / 100;
  const delta = Math.round((maxVal - minVal) * 100) / 100;
  const optimalPercentage = Math.round((optimalCount / values.length) * 100);

  return {
    count: values.length,
    totalPoints: points.length,
    min: minVal,
    minPoint: minPt,
    max: maxVal,
    maxPoint: maxPt,
    avg,
    delta,
    optimalPercentage,
  };
}

interface NormalizedThresholds {
  criticalMin: number;
  warningMin: number;
  midOptimal: number;
  warningMax: number;
  criticalMax: number;
}

function normalizeThresholds(thresholds: ArenaSettings['thresholds']): NormalizedThresholds {
  const criticalMin = Number.isFinite(thresholds?.criticalMin) ? thresholds.criticalMin : 25;
  const warningMin = Math.max(
    criticalMin + 1,
    Number.isFinite(thresholds?.warningMin) ? thresholds.warningMin : 32
  );
  const warningMax = Math.max(
    warningMin + 1,
    Number.isFinite(thresholds?.warningMax) ? thresholds.warningMax : 46
  );
  const criticalMax = Math.max(
    warningMax + 1,
    Number.isFinite(thresholds?.criticalMax) ? thresholds.criticalMax : 55
  );
  const midOptimal = (warningMin + warningMax) / 2;
  return { criticalMin, warningMin, midOptimal, warningMax, criticalMax };
}

function getThermalColorStops(norm: NormalizedThresholds): { v: number; rgb: [number, number, number] }[] {
  return [
    { v: norm.criticalMin, rgb: [37, 99, 235] },   // #2563eb Blue (thin ice)
    { v: norm.warningMin, rgb: [6, 182, 212] },    // #06b6d4 Cyan (below target)
    { v: norm.midOptimal, rgb: [34, 197, 94] },    // #22c55e Emerald (optimal center)
    { v: norm.warningMax, rgb: [245, 158, 11] },   // #f59e0b Amber (upper target)
    { v: norm.criticalMax, rgb: [220, 38, 38] },   // #dc2626 Red (thick ice)
  ];
}

function getThermalRgb(
  value: number,
  stops: { v: number; rgb: [number, number, number] }[]
): [number, number, number] {
  if (value <= stops[0].v) return stops[0].rgb;
  if (value >= stops[stops.length - 1].v) return stops[stops.length - 1].rgb;

  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (value >= a.v && value <= b.v) {
      const ratio = (value - a.v) / (b.v - a.v);
      return [
        Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * ratio),
        Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * ratio),
        Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * ratio),
      ];
    }
  }
  return stops[2].rgb;
}

/**
 * Render smooth IDW (Inverse Distance Weighting) thermal map onto rink bounds
 */
function renderHeatmapLayer(
  ctx: CanvasRenderingContext2D,
  rinkX: number,
  rinkY: number,
  rinkW: number,
  rinkH: number,
  points: PointLocation[],
  measurements: Record<number, number>,
  norm: NormalizedThresholds
) {
  const samples: { x: number; y: number; val: number }[] = [];
  for (const p of points) {
    const rawVal = measurements[p.number];
    if (rawVal !== undefined && rawVal !== null && !isNaN(Number(rawVal))) {
      samples.push({ x: p.x, y: p.y, val: Number(rawVal) });
    }
  }
  if (samples.length === 0) return;

  const stops = getThermalColorStops(norm);
  const gridW = 240; // 0.25m resolution along 60m rink
  const gridH = 120; // 0.25m resolution along 30m rink

  const offCanvas = document.createElement('canvas');
  offCanvas.width = gridW;
  offCanvas.height = gridH;
  const offCtx = offCanvas.getContext('2d');
  if (!offCtx) return;

  const imgData = offCtx.createImageData(gridW, gridH);
  const data = imgData.data;

  // Smoothing core radius^2 in meters^2 to prevent harsh point spikes
  const epsilonSq = 0.25;

  for (let gy = 0; gy < gridH; gy++) {
    const my = ((gy + 0.5) / gridH) * 30;
    for (let gx = 0; gx < gridW; gx++) {
      const mx = ((gx + 0.5) / gridW) * 60;

      let weightSum = 0;
      let valueSum = 0;
      let exactVal: number | null = null;

      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        const dx = mx - s.x;
        const dy = my - s.y;
        const distSq = dx * dx + dy * dy;
        if (distSq < 0.0004) {
          exactVal = s.val;
          break;
        }
        // Power p = 2.5 => dist^(-2.5) = (distSq + epsilonSq)^(-1.25)
        const d2 = distSq + epsilonSq;
        const w = 1 / (d2 * Math.sqrt(Math.sqrt(d2)));
        weightSum += w;
        valueSum += w * s.val;
      }

      const val = exactVal !== null ? exactVal : valueSum / weightSum;
      const [r, g, b] = getThermalRgb(val, stops);
      const idx = (gy * gridW + gx) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }

  offCtx.putImageData(imgData, 0, 0);

  ctx.save();
  ctx.globalAlpha = 0.52;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(offCanvas, rinkX, rinkY, rinkW, rinkH);
  ctx.restore();
}

export async function generateArenaPng(
  settings: ArenaSettings,
  points: PointLocation[],
  measurements: Record<number, number>,
  dateStr: string,
  lang: Language = 'ru',
  includeHeatmap: boolean = true
): Promise<string> {
  const t = translations[lang] || translations.ru;
  const norm = normalizeThresholds(settings.thresholds);
  const stops = getThermalColorStops(norm);
  const width = 1600;
  const height = 1100;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Cannot get canvas 2d context');

  // Background
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, width, height);

  // Top Card / Header Bar
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, width, 120);

  // Title
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 30px system-ui, -apple-system, sans-serif';
  ctx.fillText(getLocalizedArenaName(settings.arenaName, lang), 50, 52);

  const subHeader =
    lang === 'lv'
      ? `LEDUS BIEZUMA SHĒMA UN PROTOKOLS (30 × 60 m) • Datums: ${dateStr}`
      : lang === 'en'
      ? `ICE THICKNESS DIAGRAM & PROTOCOL (30 × 60 m) • Date: ${dateStr}`
      : `ПРОТОКОЛ И КАРТА ТОЛЩИНЫ ЛЬДА (30 × 60 м) • Дата: ${dateStr}`;

  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 18px system-ui, -apple-system, sans-serif';
  ctx.fillText(subHeader, 50, 90);

  // Status badge on right
  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.roundRect(width - 320, 30, 270, 60, 12);
  ctx.fill();

  ctx.fillStyle = '#38bdf8';
  ctx.font = 'bold 15px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    lang === 'lv'
      ? 'LEDUS KONTROLES SISTĒMA'
      : lang === 'en'
      ? 'ICE CONTROL SYSTEM'
      : 'СИСТЕМА КОНТРОЛЯ ЛЬДА',
    width - 300,
    55
  );
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '13px system-ui, -apple-system, sans-serif';
  ctx.fillText(includeHeatmap ? `BLE Caliper • ${t.heatmapToggle}` : 'Bluetooth BLE Caliper', width - 300, 75);

  // --- RINK DRAWING DIMENSIONS ---
  // Hockey rink: 60m x 30m (ratio 2:1)
  const rinkX = 70;
  const rinkY = 160;
  const rinkW = 1460;
  const rinkH = 730;
  const scale = rinkW / 60; // pixels per meter
  const cornerRadius = 8.5 * scale;

  // Ice surface background with subtle ice texture / gradient
  const iceGrad = ctx.createLinearGradient(rinkX, rinkY, rinkX, rinkY + rinkH);
  iceGrad.addColorStop(0, '#f0f9ff');
  iceGrad.addColorStop(0.5, '#e0f2fe');
  iceGrad.addColorStop(1, '#f0f9ff');

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(rinkX, rinkY, rinkW, rinkH, cornerRadius);
  ctx.clip();

  // Draw ice base
  ctx.fillStyle = iceGrad;
  ctx.fillRect(rinkX, rinkY, rinkW, rinkH);

  // Draw IDW Thermal Heatmap layer clipped inside the rink (underneath rink markings)
  if (includeHeatmap) {
    renderHeatmapLayer(ctx, rinkX, rinkY, rinkW, rinkH, points, measurements, norm);
  }

  // Ice faint grid / reflection lines
  ctx.strokeStyle = includeHeatmap ? 'rgba(255, 255, 255, 0.25)' : 'rgba(186, 230, 253, 0.4)';
  ctx.lineWidth = 1;
  for (let gx = rinkX; gx <= rinkX + rinkW; gx += 40) {
    ctx.beginPath();
    ctx.moveTo(gx, rinkY);
    ctx.lineTo(gx, rinkY + rinkH);
    ctx.stroke();
  }

  // --- Official Rink Markings ---
  // Red Goal Lines (4.0m from each end)
  const goalLineLeftX = rinkX + 4.0 * scale;
  const goalLineRightX = rinkX + (60 - 4.0) * scale;
  ctx.strokeStyle = includeHeatmap ? 'rgba(220, 38, 38, 0.85)' : '#ef4444';
  ctx.lineWidth = 2.5;

  ctx.beginPath();
  ctx.moveTo(goalLineLeftX, rinkY);
  ctx.lineTo(goalLineLeftX, rinkY + rinkH);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(goalLineRightX, rinkY);
  ctx.lineTo(goalLineRightX, rinkY + rinkH);
  ctx.stroke();

  // Blue Lines (22.86m from ends / attacking zone borders)
  const blueLeftX = rinkX + 22.86 * scale;
  const blueRightX = rinkX + (60 - 22.86) * scale;
  ctx.strokeStyle = includeHeatmap ? 'rgba(30, 64, 175, 0.85)' : '#2563eb';
  ctx.lineWidth = 6;

  ctx.beginPath();
  ctx.moveTo(blueLeftX, rinkY);
  ctx.lineTo(blueLeftX, rinkY + rinkH);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(blueRightX, rinkY);
  ctx.lineTo(blueRightX, rinkY + rinkH);
  ctx.stroke();

  // Center Red Line (at 30m) with dashed pattern
  const centerLineX = rinkX + 30 * scale;
  ctx.strokeStyle = includeHeatmap ? 'rgba(185, 28, 28, 0.9)' : '#dc2626';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(centerLineX, rinkY);
  ctx.lineTo(centerLineX, rinkY + rinkH);
  ctx.stroke();

  // Center line white dashes overlay
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.setLineDash([12, 12]);
  ctx.beginPath();
  ctx.moveTo(centerLineX, rinkY);
  ctx.lineTo(centerLineX, rinkY + rinkH);
  ctx.stroke();
  ctx.setLineDash([]); // reset dash

  // Center Faceoff Circle (R = 4.5m) and dot (at 30m, 15m)
  const centerY = rinkY + 15 * scale;
  ctx.strokeStyle = includeHeatmap ? 'rgba(30, 64, 175, 0.85)' : '#2563eb';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(centerLineX, centerY, 4.5 * scale, 0, Math.PI * 2);
  ctx.stroke();

  // Center Blue Spot (30cm diameter dot)
  ctx.fillStyle = includeHeatmap ? 'rgba(30, 64, 175, 0.9)' : '#2563eb';
  ctx.beginPath();
  ctx.arc(centerLineX, centerY, 0.45 * scale, 0, Math.PI * 2);
  ctx.fill();

  // 4 Zone Faceoff Circles & Spots (R = 4.5m)
  const zoneSpotXLeft = rinkX + 10 * scale;
  const zoneSpotXRight = rinkX + 50 * scale;
  const zoneSpotYTop = rinkY + 8.5 * scale;
  const zoneSpotYBottom = rinkY + 21.5 * scale;
  const spots = [
    { x: zoneSpotXLeft, y: zoneSpotYTop },
    { x: zoneSpotXLeft, y: zoneSpotYBottom },
    { x: zoneSpotXRight, y: zoneSpotYTop },
    { x: zoneSpotXRight, y: zoneSpotYBottom },
  ];

  ctx.strokeStyle = includeHeatmap ? 'rgba(185, 28, 28, 0.85)' : '#dc2626';
  ctx.lineWidth = 2.5;
  spots.forEach((sp) => {
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, 4.5 * scale, 0, Math.PI * 2);
    ctx.stroke();

    // Red spot
    ctx.fillStyle = includeHeatmap ? 'rgba(185, 28, 28, 0.9)' : '#dc2626';
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, 0.4 * scale, 0, Math.PI * 2);
    ctx.fill();
  });

  // 4 Neutral Zone Faceoff Dots
  const neutralDots = [
    { x: rinkX + 25 * scale, y: zoneSpotYTop },
    { x: rinkX + 25 * scale, y: zoneSpotYBottom },
    { x: rinkX + 35 * scale, y: zoneSpotYTop },
    { x: rinkX + 35 * scale, y: zoneSpotYBottom },
  ];
  ctx.fillStyle = includeHeatmap ? 'rgba(185, 28, 28, 0.9)' : '#dc2626';
  neutralDots.forEach((np) => {
    ctx.beginPath();
    ctx.arc(np.x, np.y, 0.4 * scale, 0, Math.PI * 2);
    ctx.fill();
  });

  // Goal Creases (light blue semi-circle at goal line)
  ctx.fillStyle = includeHeatmap ? 'rgba(255, 255, 255, 0.35)' : 'rgba(56, 189, 248, 0.35)';
  ctx.strokeStyle = includeHeatmap ? 'rgba(185, 28, 28, 0.9)' : '#dc2626';
  ctx.lineWidth = 2;

  // Goal crease left
  ctx.beginPath();
  ctx.arc(goalLineLeftX, centerY, 1.8 * scale, -Math.PI / 2, Math.PI / 2, false);
  ctx.fill();
  ctx.stroke();

  // Goal crease right
  ctx.beginPath();
  ctx.arc(goalLineRightX, centerY, 1.8 * scale, Math.PI / 2, -Math.PI / 2, false);
  ctx.fill();
  ctx.stroke();

  ctx.restore(); // restore clipping

  // Boards (Outer border + yellow kick-plate)
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(rinkX, rinkY, rinkW, rinkH, cornerRadius);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 6;
  ctx.stroke();

  // Inner yellow kickplate
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  // Zone text markers in rink corners (with subtle light halo for legibility over heatmap)
  ctx.save();
  ctx.font = 'bold 13px system-ui, -apple-system, sans-serif';
  const zoneLabels = [
    { text: t.defendingZone.toUpperCase(), x: rinkX + 25, y: rinkY + 30 },
    { text: t.attackingZone.toUpperCase(), x: rinkX + rinkW - 160, y: rinkY + 30 },
    { text: t.neutralZone.toUpperCase(), x: centerLineX - 45, y: rinkY + 30 },
  ];
  zoneLabels.forEach((zl) => {
    if (includeHeatmap) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      ctx.strokeText(zl.text, zl.x, zl.y);
      ctx.fillStyle = '#0f172a';
    } else {
      ctx.fillStyle = '#64748b';
    }
    ctx.fillText(zl.text, zl.x, zl.y);
  });
  ctx.restore();

  // --- DRAW MEASUREMENT POINTS & VALUES ---
  points.forEach((p) => {
    const px = rinkX + p.x * scale;
    const py = rinkY + p.y * scale;
    const val = measurements[p.number];
    const hasVal = val !== undefined && val !== null && !isNaN(Number(val));
    const colorInfo = getPointColor(val, settings.thresholds, lang);

    let borderHex = colorInfo.border;
    let bgHex = colorInfo.bg;
    let numTextHex = colorInfo.text;

    if (includeHeatmap && hasVal) {
      const [r, g, b] = getThermalRgb(Number(val), stops);
      borderHex = `rgb(${r}, ${g}, ${b})`;
      bgHex = '#ffffff';
      numTextHex = '#0f172a';
    }

    // Outer white halo for crisp contrast over heatmap
    const badgeR = 17;
    ctx.shadowColor = 'rgba(15, 23, 42, 0.28)';
    ctx.shadowBlur = 7;
    ctx.shadowOffsetY = 2;

    if (includeHeatmap) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
      ctx.beginPath();
      ctx.arc(px, py, badgeR + 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = borderHex;
    ctx.beginPath();
    ctx.arc(px, py, badgeR, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = bgHex;
    ctx.beginPath();
    ctx.arc(px, py, badgeR - 3.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    // Point number inside circle
    ctx.fillStyle = numTextHex;
    ctx.font = 'bold 15px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${p.number}`, px, py);

    // Value label plaque above or below point
    const valueText = hasVal ? `${Number(val).toFixed(2)} mm` : '—';
    const tagY = py > rinkY + rinkH - 45 ? py - 32 : py + 32;

    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.32)';
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 1.5;

    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.beginPath();
    ctx.roundRect(px - 39, tagY - 12, 78, 24, 6);
    ctx.fill();

    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    ctx.strokeStyle = includeHeatmap ? 'rgba(255, 255, 255, 0.85)' : colorInfo.border;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = includeHeatmap ? (hasVal ? '#ffffff' : '#94a3b8') : colorInfo.border;
    ctx.font = 'bold 12px system-ui, -apple-system, sans-serif';
    ctx.fillText(valueText, px, tagY);
    ctx.restore();
  });

  // --- BOTTOM STATISTICS & LEGEND BAR ---
  const stats = calculateStatistics(measurements, points, settings.thresholds);
  const bottomY = 920;

  // Stats Card
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(70, bottomY, 860, 150, 16);
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Stats Header
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 17px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(t.statistics.toUpperCase(), 95, bottomY + 36);

  // Stats Columns
  const statItems = [
    { label: t.progress, value: `${stats.count} / ${stats.totalPoints}` },
    { label: t.average, value: stats.avg !== null ? `${stats.avg.toFixed(2)} mm` : '—' },
    {
      label: t.minimum,
      value: stats.min !== null ? `${stats.min.toFixed(2)} mm (№${stats.minPoint})` : '—',
    },
    {
      label: t.maximum,
      value: stats.max !== null ? `${stats.max.toFixed(2)} mm (№${stats.maxPoint})` : '—',
    },
    { label: t.delta, value: stats.delta !== null ? `${stats.delta.toFixed(2)} mm` : '—' },
    { label: t.optimalIce, value: `${stats.optimalPercentage}%` },
  ];

  statItems.forEach((item, idx) => {
    const colX = 95 + (idx % 3) * 260;
    const rowY = bottomY + 70 + Math.floor(idx / 3) * 45;

    ctx.fillStyle = '#64748b';
    ctx.font = '13px system-ui, -apple-system, sans-serif';
    ctx.fillText(item.label, colX, rowY);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 16px system-ui, -apple-system, sans-serif';
    ctx.fillText(item.value, colX, rowY + 20);
  });

  // Legend Card
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(950, bottomY, 580, 150, 16);
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 17px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(t.legend.toUpperCase(), 975, bottomY + 36);

  if (includeHeatmap) {
    // Badge on right side of Legend header
    ctx.fillStyle = '#64748b';
    ctx.font = '600 12px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(t.heatmapToggle, 1505, bottomY + 35);

    // Continuous thermal gradient bar mapped to configured thresholds
    const barX = 975;
    const barY = bottomY + 54;
    const barW = 530;
    const barH = 24;
    const span = norm.criticalMax - norm.criticalMin;

    const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
    stops.forEach((st) => {
      const offset = Math.max(0, Math.min(1, (st.v - norm.criticalMin) / span));
      grad.addColorStop(offset, `rgb(${st.rgb[0]}, ${st.rgb[1]}, ${st.rgb[2]})`);
    });

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, barH, 6);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    // Tick marks and mm threshold labels directly underneath gradient bar
    const formatNum = (n: number) => (Number.isInteger(n) ? `${n}` : n.toFixed(1));
    const ticks: { val: number; label: string; align: CanvasTextAlign; priority: number }[] = [
      { val: norm.criticalMin, label: `≤ ${formatNum(norm.criticalMin)}`, align: 'left', priority: 3 },
      { val: norm.warningMin, label: `${formatNum(norm.warningMin)}`, align: 'center', priority: 2 },
      { val: norm.midOptimal, label: `${formatNum(norm.midOptimal)}`, align: 'center', priority: 1 },
      { val: norm.warningMax, label: `${formatNum(norm.warningMax)}`, align: 'center', priority: 2 },
      { val: norm.criticalMax, label: `≥ ${formatNum(norm.criticalMax)} mm`, align: 'right', priority: 3 },
    ];

    const placedX: number[] = [];
    // Sort by priority descending so outer thresholds and warning bounds always render cleanly
    const orderedTicks = [...ticks].sort((a, b) => b.priority - a.priority);

    orderedTicks.forEach((tk) => {
      const ratio = Math.max(0, Math.min(1, (tk.val - norm.criticalMin) / span));
      const tx = barX + ratio * barW;

      // Avoid overlapping labels if user configured very close thresholds
      const tooClose = placedX.some((px) => Math.abs(px - tx) < 46);
      if (tooClose) return;
      placedX.push(tx);

      // Tick vertical mark
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(tx, barY + barH);
      ctx.lineTo(tx, barY + barH + 5);
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.font = tk.priority >= 2 ? 'bold 12px system-ui, -apple-system, sans-serif' : '600 11px system-ui, -apple-system, sans-serif';
      ctx.textAlign = tk.align;
      ctx.fillText(tk.label, tx, barY + barH + 19);
    });

    // Bottom semantic summary row
    const summaryY = bottomY + 126;

    // Left: Thin (Blue)
    ctx.fillStyle = '#2563eb';
    ctx.beginPath();
    ctx.roundRect(barX, summaryY - 10, 12, 12, 3);
    ctx.fill();
    ctx.fillStyle = '#334155';
    ctx.font = '600 12px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`${t.heatmapThin} (< ${formatNum(norm.criticalMin)} mm)`, barX + 18, summaryY);

    // Center: Optimal (Green)
    const optLabel = `${t.optimal} (${formatNum(norm.warningMin)}–${formatNum(norm.warningMax)} mm)`;
    ctx.font = '600 12px system-ui, -apple-system, sans-serif';
    const optW = ctx.measureText(optLabel).width;
    const optStartX = barX + barW / 2 - (optW + 18) / 2;
    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.roundRect(optStartX, summaryY - 10, 12, 12, 3);
    ctx.fill();
    ctx.fillStyle = '#334155';
    ctx.fillText(optLabel, optStartX + 18, summaryY);

    // Right: Thick (Red)
    const thickLabel = `${t.heatmapThick} (> ${formatNum(norm.criticalMax)} mm)`;
    ctx.font = '600 12px system-ui, -apple-system, sans-serif';
    const thickW = ctx.measureText(thickLabel).width;
    const thickSquareX = barX + barW - thickW - 18;
    ctx.fillStyle = '#dc2626';
    ctx.beginPath();
    ctx.roundRect(thickSquareX, summaryY - 10, 12, 12, 3);
    ctx.fill();
    ctx.fillStyle = '#334155';
    ctx.textAlign = 'right';
    ctx.fillText(thickLabel, barX + barW, summaryY);
  } else {
    const legendItems = [
      { color: '#ef4444', label: `< ${settings.thresholds.criticalMin} mm`, desc: t.criticallyThin },
      { color: '#f59e0b', label: `${settings.thresholds.criticalMin}–${settings.thresholds.warningMin} mm`, desc: t.belowNormal },
      { color: '#10b981', label: `${settings.thresholds.warningMin}–${settings.thresholds.warningMax} mm`, desc: t.optimal },
      { color: '#6366f1', label: `> ${settings.thresholds.warningMax} mm`, desc: t.criticallyThick },
    ];

    legendItems.forEach((lg, idx) => {
      const lx = 975 + (idx % 2) * 260;
      const ly = bottomY + 68 + Math.floor(idx / 2) * 40;

      ctx.fillStyle = lg.color;
      ctx.beginPath();
      ctx.arc(lx + 8, ly + 8, 8, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 14px system-ui, -apple-system, sans-serif';
      ctx.fillText(lg.label, lx + 26, ly + 12);

      ctx.fillStyle = '#64748b';
      ctx.font = '13px system-ui, -apple-system, sans-serif';
      ctx.fillText(`(${lg.desc})`, lx + 125, ly + 12);
    });
  }

  return canvas.toDataURL('image/png');
}
