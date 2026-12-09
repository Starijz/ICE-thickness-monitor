/**
 * FMC-27 Standard 27-Point Ice Thickness Measurement Layout
 * Dimensions: 60m (length, x: 0..60) × 30m (width, y: 0..30)
 * Distributed uniformly across all rink zones:
 * corners, goal lines, behind goals, face-off circles, slots, blue lines, and center ice.
 */

import { PointLocation } from '../types';

export const FMC_27_LAYOUT: PointLocation[] = [
  // Left End / Goal Line & Corners (1 - 5)
  { id: 'fmc1', number: 1, name: 'Зона защиты — верхний левый угол', x: 5.5, y: 3.0, zone: 'defending' },
  { id: 'fmc2', number: 2, name: 'Зона защиты — линия ворот (верх)', x: 4.5, y: 9.5, zone: 'defending' },
  { id: 'fmc3', number: 3, name: 'За левыми воротами', x: 2.0, y: 15.0, zone: 'defending' },
  { id: 'fmc4', number: 4, name: 'Зона защиты — линия ворот (низ)', x: 4.5, y: 20.5, zone: 'defending' },
  { id: 'fmc5', number: 5, name: 'Зона защиты — нижний левый угол', x: 5.5, y: 27.0, zone: 'defending' },

  // Left Face-Off Circles & Slot (6 - 8)
  { id: 'fmc6', number: 6, name: 'Круг вбрасывания левый (верх)', x: 11.0, y: 7.5, zone: 'defending' },
  { id: 'fmc7', number: 7, name: 'Пятак перед левыми воротами', x: 9.5, y: 15.0, zone: 'defending' },
  { id: 'fmc8', number: 8, name: 'Круг вбрасывания левый (низ)', x: 11.0, y: 22.5, zone: 'defending' },

  // Left Blue Line (9 - 12)
  { id: 'fmc9', number: 9, name: 'Синяя линия левая (верхний борт)', x: 22.5, y: 2.5, zone: 'defending' },
  { id: 'fmc10', number: 10, name: 'Синяя линия левая (верх-центр)', x: 22.5, y: 10.5, zone: 'defending' },
  { id: 'fmc11', number: 11, name: 'Синяя линия левая (низ-центр)', x: 22.5, y: 19.5, zone: 'defending' },
  { id: 'fmc12', number: 12, name: 'Синяя линия левая (нижний борт)', x: 22.5, y: 27.5, zone: 'defending' },

  // Neutral Zone & Center Ice (13 - 15)
  { id: 'fmc13', number: 13, name: 'Центр — верхний борт', x: 30.0, y: 3.0, zone: 'neutral' },
  { id: 'fmc14', number: 14, name: 'Центральный круг (центр поля)', x: 30.0, y: 15.0, zone: 'neutral' },
  { id: 'fmc15', number: 15, name: 'Центр — нижний борт', x: 30.0, y: 27.0, zone: 'neutral' },

  // Right Blue Line (16 - 19)
  { id: 'fmc16', number: 16, name: 'Синяя линия правая (верхний борт)', x: 37.5, y: 2.5, zone: 'attacking' },
  { id: 'fmc17', number: 17, name: 'Синяя линия правая (верх-центр)', x: 37.5, y: 10.5, zone: 'attacking' },
  { id: 'fmc18', number: 18, name: 'Синяя линия правая (низ-центр)', x: 37.5, y: 19.5, zone: 'attacking' },
  { id: 'fmc19', number: 19, name: 'Синяя линия правая (нижний борт)', x: 37.5, y: 27.5, zone: 'attacking' },

  // Right Face-Off Circles & Slot (20 - 22)
  { id: 'fmc20', number: 20, name: 'Круг вбрасывания правый (верх)', x: 49.0, y: 7.5, zone: 'attacking' },
  { id: 'fmc21', number: 21, name: 'Пятак перед правыми воротами', x: 50.5, y: 15.0, zone: 'attacking' },
  { id: 'fmc22', number: 22, name: 'Круг вбрасывания правый (низ)', x: 49.0, y: 22.5, zone: 'attacking' },

  // Right End / Goal Line & Corners (23 - 27)
  { id: 'fmc23', number: 23, name: 'Зона атаки — верхний правый угол', x: 54.5, y: 3.0, zone: 'attacking' },
  { id: 'fmc24', number: 24, name: 'Зона атаки — линия ворот (верх)', x: 55.5, y: 9.5, zone: 'attacking' },
  { id: 'fmc25', number: 25, name: 'За правыми воротами', x: 58.0, y: 15.0, zone: 'attacking' },
  { id: 'fmc26', number: 26, name: 'Зона атаки — линия ворот (низ)', x: 55.5, y: 20.5, zone: 'attacking' },
  { id: 'fmc27', number: 27, name: 'Зона атаки — нижний правый угол', x: 54.5, y: 27.0, zone: 'attacking' },
];
