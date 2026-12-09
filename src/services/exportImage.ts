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

interface ScalarFieldData {
  cols: number; // number of cells horizontally (grid width = cols + 1)
  rows: number; // number of cells vertically (grid height = rows + 1)
  grid: Float64Array;
  minVal: number;
  maxVal: number;
  step: number;
  levels: number[];
}

/**
 * Evaluate smooth IDW scalar field across the 60x30m rink with binomial smoothing
 */
function buildScalarField(
  points: PointLocation[],
  measurements: Record<number, number>
): ScalarFieldData | null {
  const samples: { x: number; y: number; val: number }[] = [];
  for (const p of points) {
    const rawVal = measurements[p.number];
    if (rawVal !== undefined && rawVal !== null && !isNaN(Number(rawVal))) {
      samples.push({ x: p.x, y: p.y, val: Number(rawVal) });
    }
  }
  if (samples.length === 0) return null;

  const cols = 240;
  const rows = 120;
  const gw = cols + 1;
  const gh = rows + 1;
  let grid = new Float64Array(gw * gh);

  // Smooth core radius^2 in m^2 and power p = 2.2 to yield organic, flowing contour ovals
  const epsilonSq = 0.7;

  for (let r = 0; r < gh; r++) {
    const my = (r / rows) * 30;
    for (let c = 0; c < gw; c++) {
      const mx = (c / cols) * 60;
      let weightSum = 0;
      let valueSum = 0;
      let exactVal: number | null = null;

      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        const dx = mx - s.x;
        const dy = my - s.y;
        const distSq = dx * dx + dy * dy;
        if (distSq < 0.0001) {
          exactVal = s.val;
          break;
        }
        const d2 = distSq + epsilonSq;
        const w = 1 / Math.pow(d2, 1.1); // dist^(-2.2)
        weightSum += w;
        valueSum += w * s.val;
      }

      grid[r * gw + c] = exactVal !== null ? exactVal : valueSum / weightSum;
    }
  }

  // Two light 3x3 binomial smoothing passes to eliminate sharp local kinks on isolines
  for (let pass = 0; pass < 2; pass++) {
    const next = new Float64Array(gw * gh);
    for (let r = 0; r < gh; r++) {
      const rUp = Math.max(0, r - 1);
      const rDn = Math.min(gh - 1, r + 1);
      for (let c = 0; c < gw; c++) {
        const cLt = Math.max(0, c - 1);
        const cRt = Math.min(gw - 1, c + 1);
        const sum =
          grid[rUp * gw + cLt] +
          2 * grid[rUp * gw + c] +
          grid[rUp * gw + cRt] +
          2 * grid[r * gw + cLt] +
          4 * grid[r * gw + c] +
          2 * grid[r * gw + cRt] +
          grid[rDn * gw + cLt] +
          2 * grid[rDn * gw + c] +
          grid[rDn * gw + cRt];
        next[r * gw + c] = sum / 16;
      }
    }
    grid = next;
  }

  let minVal = Infinity;
  let maxVal = -Infinity;
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] < minVal) minVal = grid[i];
    if (grid[i] > maxVal) maxVal = grid[i];
  }

  const span = maxVal - minVal;
  const niceSteps = [0.5, 1, 2, 2.5, 3, 4, 5, 10];
  let step = 2.5;
  for (const candidate of niceSteps) {
    if (span / candidate <= 8) {
      step = candidate;
      break;
    }
  }

  const levels: number[] = [];
  if (span >= 0.2) {
    const firstLevel = Math.ceil((minVal + 0.05) / step) * step;
    const lastLevel = Math.floor((maxVal - 0.05) / step) * step;
    for (let lv = firstLevel; lv <= lastLevel + 1e-6; lv += step) {
      levels.push(Math.round(lv * 100) / 100);
    }
  }

  return { cols, rows, grid, minVal, maxVal, step, levels };
}

/**
 * Render stepped translucent contour band fills inside clipped rink bounds
 */
function renderContourBandFills(
  ctx: CanvasRenderingContext2D,
  rinkX: number,
  rinkY: number,
  rinkW: number,
  rinkH: number,
  field: ScalarFieldData,
  norm: NormalizedThresholds
) {
  const stops = getThermalColorStops(norm);
  const { cols, rows, grid, levels, step } = field;
  const gw = cols + 1;

  // Build band representative colors (N levels -> N + 1 bands)
  const bandColors: [number, number, number][] = [];
  if (levels.length === 0) {
    const avgVal = (field.minVal + field.maxVal) / 2;
    bandColors.push(getThermalRgb(avgVal, stops));
  } else {
    bandColors.push(getThermalRgb(levels[0] - step * 0.5, stops));
    for (let i = 0; i < levels.length - 1; i++) {
      bandColors.push(getThermalRgb((levels[i] + levels[i + 1]) / 2, stops));
    }
    bandColors.push(getThermalRgb(levels[levels.length - 1] + step * 0.5, stops));
  }

  const outW = 730;
  const outH = 365;
  const offCanvas = document.createElement('canvas');
  offCanvas.width = outW;
  offCanvas.height = outH;
  const offCtx = offCanvas.getContext('2d');
  if (!offCtx) return;

  const imgData = offCtx.createImageData(outW, outH);
  const data = imgData.data;

  for (let py = 0; py < outH; py++) {
    const gy = ((py + 0.5) / outH) * rows;
    const r0 = Math.min(rows - 1, Math.floor(gy));
    const r1 = r0 + 1;
    const ty = gy - r0;

    for (let px = 0; px < outW; px++) {
      const gx = ((px + 0.5) / outW) * cols;
      const c0 = Math.min(cols - 1, Math.floor(gx));
      const c1 = c0 + 1;
      const tx = gx - c0;

      const v00 = grid[r0 * gw + c0];
      const v10 = grid[r0 * gw + c1];
      const v01 = grid[r1 * gw + c0];
      const v11 = grid[r1 * gw + c1];

      const val =
        v00 * (1 - tx) * (1 - ty) +
        v10 * tx * (1 - ty) +
        v01 * (1 - tx) * ty +
        v11 * tx * ty;

      let bandIdx = 0;
      for (let k = 0; k < levels.length; k++) {
        if (val >= levels[k]) bandIdx++;
        else break;
      }

      const [r, g, b] = bandColors[bandIdx];
      const idx = (py * outW + px) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }

  offCtx.putImageData(imgData, 0, 0);

  ctx.save();
  ctx.globalAlpha = 0.42;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(offCanvas, rinkX, rinkY, rinkW, rinkH);
  ctx.restore();
}

interface ContourSegment {
  x1: number;
  y1: number;
  e1: string;
  x2: number;
  y2: number;
  e2: string;
  used: boolean;
}

interface ContourPolyline {
  points: { x: number; y: number }[];
  closed: boolean;
}

/**
 * Marching Squares isoline extractor + topological edge chaining
 */
function extractContourPolylines(
  field: ScalarFieldData,
  level: number,
  rinkW: number,
  rinkH: number
): ContourPolyline[] {
  const { cols, rows, grid } = field;
  const gw = cols + 1;
  const segments: ContourSegment[] = [];
  const edgeMap = new Map<string, ContourSegment[]>();

  const registerSeg = (seg: ContourSegment) => {
    segments.push(seg);
    let list1 = edgeMap.get(seg.e1);
    if (!list1) {
      list1 = [];
      edgeMap.set(seg.e1, list1);
    }
    list1.push(seg);

    let list2 = edgeMap.get(seg.e2);
    if (!list2) {
      list2 = [];
      edgeMap.set(seg.e2, list2);
    }
    list2.push(seg);
  };

  const interpT = (va: number, vb: number) => {
    const denom = vb - va;
    if (Math.abs(denom) < 1e-9) return 0.5;
    return Math.max(0.01, Math.min(0.99, (level - va) / denom));
  };

  // Edge pairs per Marching Squares case (0..15): 0=top, 1=right, 2=bottom, 3=left
  const caseTable: Record<number, [number, number][]> = {
    1: [[3, 2]],
    2: [[2, 1]],
    3: [[3, 1]],
    4: [[0, 1]],
    6: [[0, 2]],
    7: [[3, 0]],
    8: [[0, 3]],
    9: [[0, 2]],
    11: [[0, 1]],
    12: [[1, 3]],
    13: [[1, 2]],
    14: [[2, 3]],
  };

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const v0 = grid[r * gw + c];
      const v1 = grid[r * gw + c + 1];
      const v2 = grid[(r + 1) * gw + c + 1];
      const v3 = grid[(r + 1) * gw + c];

      const mask =
        (v0 >= level ? 8 : 0) |
        (v1 >= level ? 4 : 0) |
        (v2 >= level ? 2 : 0) |
        (v3 >= level ? 1 : 0);

      if (mask === 0 || mask === 15) continue;

      let pairs: [number, number][];
      if (mask === 5) {
        const center = (v0 + v1 + v2 + v3) * 0.25;
        pairs = center >= level ? [[0, 1], [3, 2]] : [[0, 3], [2, 1]];
      } else if (mask === 10) {
        const center = (v0 + v1 + v2 + v3) * 0.25;
        pairs = center >= level ? [[0, 3], [1, 2]] : [[0, 1], [3, 2]];
      } else {
        pairs = caseTable[mask] || [];
      }

      const getEdgePt = (edge: number): { x: number; y: number; key: string } => {
        switch (edge) {
          case 0: {
            const t = interpT(v0, v1);
            return { x: ((c + t) / cols) * rinkW, y: (r / rows) * rinkH, key: `H:${r}:${c}` };
          }
          case 1: {
            const t = interpT(v1, v2);
            return { x: ((c + 1) / cols) * rinkW, y: ((r + t) / rows) * rinkH, key: `V:${r}:${c + 1}` };
          }
          case 2: {
            const t = interpT(v3, v2);
            return { x: ((c + t) / cols) * rinkW, y: ((r + 1) / rows) * rinkH, key: `H:${r + 1}:${c}` };
          }
          default: {
            const t = interpT(v0, v3);
            return { x: (c / cols) * rinkW, y: ((r + t) / rows) * rinkH, key: `V:${r}:${c}` };
          }
        }
      };

      for (const [eA, eB] of pairs) {
        const pA = getEdgePt(eA);
        const pB = getEdgePt(eB);
        registerSeg({
          x1: pA.x,
          y1: pA.y,
          e1: pA.key,
          x2: pB.x,
          y2: pB.y,
          e2: pB.key,
          used: false,
        });
      }
    }
  }

  const polylines: ContourPolyline[] = [];

  for (const startSeg of segments) {
    if (startSeg.used) continue;
    startSeg.used = true;

    const pts: { x: number; y: number }[] = [
      { x: startSeg.x1, y: startSeg.y1 },
      { x: startSeg.x2, y: startSeg.y2 },
    ];
    let headEdge = startSeg.e1;
    let tailEdge = startSeg.e2;

    // Extend forward from tailEdge
    while (true) {
      const candidates = edgeMap.get(tailEdge);
      const next = candidates?.find((s) => !s.used);
      if (!next) break;
      next.used = true;
      if (next.e1 === tailEdge) {
        pts.push({ x: next.x2, y: next.y2 });
        tailEdge = next.e2;
      } else {
        pts.push({ x: next.x1, y: next.y1 });
        tailEdge = next.e1;
      }
      if (tailEdge === headEdge) break;
    }

    let closed = tailEdge === headEdge;

    // Extend backward from headEdge if open
    if (!closed) {
      while (true) {
        const candidates = edgeMap.get(headEdge);
        const prev = candidates?.find((s) => !s.used);
        if (!prev) break;
        prev.used = true;
        if (prev.e1 === headEdge) {
          pts.unshift({ x: prev.x2, y: prev.y2 });
          headEdge = prev.e2;
        } else {
          pts.unshift({ x: prev.x1, y: prev.y1 });
          headEdge = prev.e1;
        }
        if (headEdge === tailEdge) {
          closed = true;
          break;
        }
      }
    }

    if (closed && pts.length > 2) {
      pts.pop(); // remove duplicate closing vertex
    }

    if (pts.length >= 4) {
      // Subsample vertices to >= 9px spacing for extra-fluid quadratic curve smoothing
      const simplified: { x: number; y: number }[] = [pts[0]];
      for (let i = 1; i < pts.length - 1; i++) {
        const last = simplified[simplified.length - 1];
        const dx = pts[i].x - last.x;
        const dy = pts[i].y - last.y;
        if (dx * dx + dy * dy >= 81) {
          simplified.push(pts[i]);
        }
      }
      simplified.push(pts[pts.length - 1]);
      if (simplified.length >= 3) {
        polylines.push({ points: simplified, closed });
      }
    }
  }

  return polylines;
}

/**
 * Draw crisp Marching Squares isolines with inline rotated mm labels (with line gap cutout)
 */
function renderContourIsolines(
  ctx: CanvasRenderingContext2D,
  rinkX: number,
  rinkY: number,
  rinkW: number,
  rinkH: number,
  cornerRadius: number,
  scale: number,
  field: ScalarFieldData,
  points: PointLocation[]
) {
  if (field.levels.length === 0) return;

  const contourCanvas = document.createElement('canvas');
  contourCanvas.width = rinkW;
  contourCanvas.height = rinkH;
  const cCtx = contourCanvas.getContext('2d');
  if (!cCtx) return;

  // Clip isolines inside the rounded rink shape
  cCtx.save();
  cCtx.beginPath();
  cCtx.roundRect(0, 0, rinkW, rinkH, cornerRadius);
  cCtx.clip();

  cCtx.strokeStyle = 'rgba(30, 58, 138, 0.82)'; // #1e3a8a crisp dark blue isoline
  cCtx.lineWidth = 1.6;
  cCtx.lineCap = 'round';
  cCtx.lineJoin = 'round';

  // Precompute point & value plaque collision areas in local rink coords [0..rinkW, 0..rinkH]
  const pointColliders = points.map((p) => {
    const px = p.x * scale;
    const py = p.y * scale;
    const tagY = py > rinkH - 45 ? py - 32 : py + 32;
    return { px, py, tagY };
  });

  const isInsideRinkSafeMargin = (x: number, y: number): boolean => {
    const m = 42;
    if (x < m || x > rinkW - m || y < 28 || y > rinkH - 28) return false;
    // Check rounded corners
    const r = cornerRadius;
    const cx = x < r ? r : x > rinkW - r ? rinkW - r : x;
    const cy = y < r ? r : y > rinkH - r ? rinkH - r : y;
    if (cx !== x && cy !== y) {
      const dx = x - cx;
      const dy = y - cy;
      if (Math.sqrt(dx * dx + dy * dy) > r - 28) return false;
    }
    return true;
  };

  const collidesWithPoints = (x: number, y: number): boolean => {
    for (const c of pointColliders) {
      const dxC = x - c.px;
      const dyC = y - c.py;
      if (dxC * dxC + dyC * dyC < 38 * 38) return true;
      if (Math.abs(x - c.px) < 54 && Math.abs(y - c.tagY) < 24) return true;
    }
    return false;
  };

  interface PlacedLabel {
    x: number;
    y: number;
    angle: number;
    text: string;
    width: number;
  }

  const placedLabels: PlacedLabel[] = [];
  cCtx.font = 'bold 12px system-ui, -apple-system, sans-serif';

  for (const level of field.levels) {
    const polylines = extractContourPolylines(field, level, rinkW, rinkH);
    const labelText = level.toFixed(1);
    const labelWidth = cCtx.measureText(labelText).width;

    for (const poly of polylines) {
      const pts = poly.points;
      // Draw smooth quadratic midpoint Bezier curve
      cCtx.beginPath();
      if (poly.closed && pts.length >= 3) {
        const startMx = (pts[pts.length - 1].x + pts[0].x) / 2;
        const startMy = (pts[pts.length - 1].y + pts[0].y) / 2;
        cCtx.moveTo(startMx, startMy);
        for (let i = 0; i < pts.length; i++) {
          const curr = pts[i];
          const next = pts[(i + 1) % pts.length];
          cCtx.quadraticCurveTo(curr.x, curr.y, (curr.x + next.x) / 2, (curr.y + next.y) / 2);
        }
        cCtx.closePath();
      } else {
        cCtx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length - 1; i++) {
          const mx = (pts[i].x + pts[i + 1].x) / 2;
          const my = (pts[i].y + pts[i + 1].y) / 2;
          cCtx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
        }
        const last = pts[pts.length - 1];
        cCtx.lineTo(last.x, last.y);
      }
      cCtx.stroke();

      // Compute arc length to decide label count (0 for short specks, 1–2 for substantial contours)
      let totalLen = 0;
      const cumLen: number[] = [0];
      for (let i = 1; i < pts.length; i++) {
        totalLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
        cumLen.push(totalLen);
      }
      if (totalLen < 95) continue;

      const targetTargets = totalLen > 520 ? [0.28, 0.72] : [0.5];

      for (const targetFrac of targetTargets) {
        const targetDist = totalLen * targetFrac;
        let bestIdx = -1;
        let bestScore = Infinity;

        // Search around target position for the flattest, unobstructed point
        for (let i = 2; i < pts.length - 2; i++) {
          const pt = pts[i];
          if (!isInsideRinkSafeMargin(pt.x, pt.y)) continue;
          if (collidesWithPoints(pt.x, pt.y)) continue;

          // Avoid colliding with already placed isoline labels
          const nearOtherLabel = placedLabels.some(
            (lb) => Math.hypot(lb.x - pt.x, lb.y - pt.y) < 76
          );
          if (nearOtherLabel) continue;

          // Local curvature penalty (dot product of incoming and outgoing segments)
          const pPrev = pts[i - 2];
          const pNext = pts[i + 2];
          const v1x = pt.x - pPrev.x;
          const v1y = pt.y - pPrev.y;
          const v2x = pNext.x - pt.x;
          const v2y = pNext.y - pt.y;
          const l1 = Math.hypot(v1x, v1y) || 1;
          const l2 = Math.hypot(v2x, v2y) || 1;
          const cosA = (v1x * v2x + v1y * v2y) / (l1 * l2);
          if (cosA < 0.75) continue; // skip sharp bends

          const distScore = Math.abs(cumLen[i] - targetDist) / totalLen;
          const curvePenalty = (1 - cosA) * 2.5;
          const score = distScore + curvePenalty;
          if (score < bestScore) {
            bestScore = score;
            bestIdx = i;
          }
        }

        if (bestIdx !== -1) {
          const pA = pts[bestIdx - 2];
          const pB = pts[bestIdx + 2];
          let angle = Math.atan2(pB.y - pA.y, pB.x - pA.x);
          // Keep text right-side-up
          if (angle > Math.PI / 2) angle -= Math.PI;
          if (angle < -Math.PI / 2) angle += Math.PI;

          placedLabels.push({
            x: pts[bestIdx].x,
            y: pts[bestIdx].y,
            angle,
            text: labelText,
            width: labelWidth,
          });
        }
      }
    }
  }

  // Erase clean line gaps behind each placed label without disturbing the band fill beneath
  cCtx.globalCompositeOperation = 'destination-out';
  cCtx.fillStyle = '#000000';
  for (const lb of placedLabels) {
    cCtx.save();
    cCtx.translate(lb.x, lb.y);
    cCtx.rotate(lb.angle);
    cCtx.beginPath();
    cCtx.roundRect(-(lb.width + 10) / 2, -8, lb.width + 10, 16, 4);
    cCtx.fill();
    cCtx.restore();
  }
  cCtx.restore(); // restore clip & composite mode

  // Composite crisp isolines onto main canvas
  ctx.drawImage(contourCanvas, rinkX, rinkY);

  // Draw crisp inline rotated numeric labels inside the cleared gaps
  ctx.save();
  ctx.font = 'bold 12px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#1e3a8a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const lb of placedLabels) {
    ctx.save();
    ctx.translate(rinkX + lb.x, rinkY + lb.y);
    ctx.rotate(lb.angle);
    ctx.fillText(lb.text, 0, 0.5);
    ctx.restore();
  }
  ctx.restore();
}

export async function generateArenaPng(
  settings: ArenaSettings,
  points: PointLocation[],
  measurements: Record<number, number>,
  dateStr: string,
  lang: Language = 'ru',
  includeHeatmap: boolean = true,
  rinkName?: string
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
  const baseArenaTitle = getLocalizedArenaName(settings.arenaName, lang);
  const fullHeaderTitle = rinkName ? `${baseArenaTitle} — ${rinkName}` : baseArenaTitle;
  ctx.fillText(fullHeaderTitle, 50, 52);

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

  // Build IDW scalar field once when contour heatmap is enabled
  const scalarField = includeHeatmap ? buildScalarField(points, measurements) : null;

  // Draw ice base
  ctx.fillStyle = iceGrad;
  ctx.fillRect(rinkX, rinkY, rinkW, rinkH);

  // Draw stepped translucent contour band fills inside the rink (underneath rink markings)
  if (includeHeatmap && scalarField) {
    renderContourBandFills(ctx, rinkX, rinkY, rinkW, rinkH, scalarField, norm);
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

  // Draw Marching Squares isolines & inline rotated thickness labels over rink markings
  if (includeHeatmap && scalarField) {
    renderContourIsolines(
      ctx,
      rinkX,
      rinkY,
      rinkW,
      rinkH,
      cornerRadius,
      scale,
      scalarField,
      points
    );
  }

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
    // Badge on right side of Legend header (includes isoline step if available)
    ctx.fillStyle = '#64748b';
    ctx.font = '600 12px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'right';
    const stepText =
      scalarField && scalarField.levels.length > 0
        ? ` • ${lang === 'lv' ? 'solis' : lang === 'en' ? 'step' : 'шаг'} ${scalarField.step} mm`
        : '';
    ctx.fillText(`${t.heatmapToggle}${stepText}`, 1505, bottomY + 35);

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
