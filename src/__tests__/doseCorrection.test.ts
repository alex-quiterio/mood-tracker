import { describe, expect, it } from '@jest/globals';

import { Entry, Slot } from '@domain/checkins/types';
import { Habit, parseHabitLog, withCount } from '@domain/habits/habits';
import { applyDoseCorrection, doseCorrection } from '@domain/spending/doseCorrection';
import { Payment } from '@domain/spending/payments';

const drinks: Habit = {
  id: 'drinks',
  name: 'Drinks',
  emoji: '🍺',
  kind: 'reduce',
  unit: 'drinks',
  pricePerDose: 3,
};
const links = { 'de republiek': 'drinks' };

const checkIn = (date: string, slot: Slot, count?: number): Entry => ({
  date,
  slot,
  mood: 3,
  recordedAt: `${date}T12:00:00.000Z`,
  ...(count === undefined ? {} : { habits: { doses: { drinks: { count } }, did: [] } }),
});

const pay = (at: string, amount: number, description = 'De Republiek', currency = 'EUR'): Payment => ({
  at,
  date: at.slice(0, 10),
  amount,
  currency,
  description,
  kind: 'card',
});

describe('doseCorrection', () => {
  it('turns spending above the estimate into doses, from each payment onwards', () => {
    const entries = [
      checkIn('2026-11-02', 'evening', 1),
      checkIn('2026-11-06', 'evening', 2),
      checkIn('2026-11-07', 'evening'),
      checkIn('2026-11-08', 'evening'),
    ];
    // €3 + €6 = €9 logged; €27 spent on the 6th: 6 drinks missing, over the 6th to the 8th.
    const payments = [pay('2026-11-06T21:00:00', 27)];
    const c = doseCorrection(entries, drinks, payments, links, '2026-11-01', '2026-11-30');
    expect(c).toEqual({
      habitId: 'drinks',
      estimate: 9,
      spent: 27,
      missing: 6,
      additions: [
        { date: '2026-11-06', slot: 'evening', add: 2 },
        { date: '2026-11-07', slot: 'evening', add: 2 },
        { date: '2026-11-08', slot: 'evening', add: 2 },
      ],
    });
  });

  it('places each payment in its own stretch, up to the next payment', () => {
    const entries = [
      checkIn('2026-11-02', 'evening'),
      checkIn('2026-11-03', 'evening'),
      checkIn('2026-11-09', 'evening'),
    ];
    const payments = [pay('2026-11-02T20:00:00', 6), pay('2026-11-09T22:00:00', 12)];
    const c = doseCorrection(entries, drinks, payments, links, '2026-11-01', '2026-11-30')!;
    expect(c.missing).toBe(6);
    expect(c.additions).toEqual([
      { date: '2026-11-02', slot: 'evening', add: 1 },
      { date: '2026-11-03', slot: 'evening', add: 1 },
      { date: '2026-11-09', slot: 'evening', add: 4 },
    ]);
  });

  it('keeps a logged zero at zero and uses the nearest earlier check-in when a stretch has none', () => {
    const entries = [checkIn('2026-11-02', 'morning'), checkIn('2026-11-04', 'evening', 0)];
    const c = doseCorrection(
      entries,
      drinks,
      [pay('2026-11-04T21:00:00', 9)],
      links,
      '2026-11-01',
      '2026-11-30',
    )!;
    expect(c.additions).toEqual([{ date: '2026-11-02', slot: 'morning', add: 3 }]);
  });

  it('proposes nothing below one dose, for unlinked or foreign spending, or for unpriced habits', () => {
    const entries = [checkIn('2026-11-02', 'evening', 1)];
    const range = ['2026-11-01', '2026-11-30'] as const;
    expect(doseCorrection(entries, drinks, [pay('2026-11-02T20:00:00', 4)], links, ...range)).toBeNull();
    expect(
      doseCorrection(entries, drinks, [pay('2026-11-02T20:00:00', 30, 'Albert Heijn')], links, ...range),
    ).toBeNull();
    expect(
      doseCorrection(
        entries,
        drinks,
        [pay('2026-11-02T20:00:00', 30, 'De Republiek', 'GBP')],
        links,
        ...range,
      ),
    ).toBeNull();
    const free = { ...drinks, pricePerDose: undefined };
    expect(doseCorrection(entries, free, [pay('2026-11-02T20:00:00', 30)], links, ...range)).toBeNull();
    expect(doseCorrection([], drinks, [pay('2026-11-02T20:00:00', 30)], links, ...range)).toBeNull();
  });

  it('adds the doses marked as corrected and leaves the gap closed', () => {
    const entries = [checkIn('2026-11-02', 'evening', 1), checkIn('2026-11-03', 'morning')];
    const payments = [pay('2026-11-02T20:00:00', 12)];
    const c = doseCorrection(entries, drinks, payments, links, '2026-11-01', '2026-11-30')!;
    const changed = applyDoseCorrection(entries, c, '2026-12-03T10:00:00.000Z');
    expect(changed.map((e) => [e.date, e.habits?.doses.drinks, e.updatedAt])).toEqual([
      ['2026-11-02', { count: 3, corrected: 2 }, '2026-12-03T10:00:00.000Z'],
      ['2026-11-03', { count: 1, corrected: 1 }, '2026-12-03T10:00:00.000Z'],
    ]);
    expect(doseCorrection(changed, drinks, payments, links, '2026-11-01', '2026-11-30')).toBeNull();
  });

  it('keeps the corrected mark through storage and drops corrected doses first when lowered by hand', () => {
    const log = { doses: { drinks: { count: 3, corrected: 2 } }, did: [] };
    expect(parseHabitLog(log)?.doses.drinks).toEqual({ count: 3, corrected: 2 });
    expect(parseHabitLog({ doses: { drinks: { count: 1, corrected: 2 } }, did: [] })).toBeNull();
    expect(withCount({ count: 3, corrected: 2 }, 2)).toEqual({ count: 2, corrected: 2 });
    expect(withCount({ count: 3, corrected: 2, approx: true }, 1)).toEqual({
      count: 1,
      corrected: 1,
      approx: true,
    });
    expect(withCount({ count: 1, corrected: 1 }, 0)).toEqual({ count: 0 });
    expect(withCount(undefined, 2)).toEqual({ count: 2 });
  });
});
