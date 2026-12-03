import { Entry, SLOTS, Slot } from '@domain/checkins/types';
import { EMPTY_LOG, Habit, MAX_DOSES } from '@domain/habits/habits';

import { COMPARED_CURRENCY, MerchantLinks, merchantKey } from './categories';
import { Payment, paymentsIn, slotOfPayment } from './payments';
import { priceOf } from './realVsEstimate';

/**
 * When more went to the merchants linked to a priced habit than its logged doses
 * explain (doses × price), the gap is probably doses that were never logged. This
 * proposes them, spread over the check-ins each payment covers: from the part of
 * the day it was made in up to the next payment. Nothing is written until the user
 * accepts, and what is added is marked as corrected (`Dose.corrected`), apart from
 * what was logged.
 */

export type DoseAddition = { date: string; slot: Slot; add: number };

export type DoseCorrection = {
  habitId: string;
  /** Euros the logged doses account for. */
  estimate: number;
  /** Euros really spent at merchants linked to the habit. */
  spent: number;
  /** Doses the gap stands for, all placed in `additions`. */
  missing: number;
  /** Oldest first; only check-ins that get something. */
  additions: DoseAddition[];
};

const cents = (n: number) => Math.round(n * 100) / 100;

/** A check-in or payment's place in time, comparable as a string: date, then part of the day. */
const position = (date: string, slot: Slot) => `${date}|${SLOTS.indexOf(slot)}`;

/**
 * The doses missing from a habit's check-ins between two dates (inclusive), or null
 * when spending doesn't exceed the estimate by at least one dose, or there is no
 * check-in to put them in. A check-in that logged zero of the habit is kept as is.
 */
export function doseCorrection(
  entries: Entry[],
  habit: Habit,
  payments: Payment[],
  links: MerchantLinks,
  from: string,
  to: string,
): DoseCorrection | null {
  const price = priceOf(habit);
  if (price === null) return null;

  const linked = paymentsIn(payments, from, to).filter(
    (p) => p.currency === COMPARED_CURRENCY && links[merchantKey(p.description)] === habit.id,
  );
  const spent = cents(linked.reduce((sum, p) => sum + p.amount, 0));
  const checkIns = entries
    .filter((e) => e.date >= from && e.date <= to)
    .map((e) => ({ entry: e, pos: position(e.date, e.slot) }))
    .sort((a, b) => (a.pos < b.pos ? -1 : a.pos > b.pos ? 1 : 0));
  const estimate = cents(
    checkIns.reduce((sum, { entry }) => sum + (entry.habits?.doses[habit.id]?.count ?? 0) * price, 0),
  );
  const missing = Math.round((spent - estimate) / price);
  if (missing < 1) return null;

  const room = (e: Entry) => {
    const dose = e.habits?.doses[habit.id];
    return dose?.count === 0 ? 0 : MAX_DOSES - (dose?.count ?? 0);
  };
  const open = checkIns.filter(({ entry }) => room(entry) > 0);
  if (open.length === 0) return null;

  // Each payment's amount goes to the check-ins from its part of the day until the next payment's.
  const weight = new Array<number>(open.length).fill(0);
  const paid = linked.map((p) => ({ amount: p.amount, pos: position(p.date, slotOfPayment(p)) }));
  paid.forEach(({ amount, pos }, i) => {
    const until = paid.slice(i + 1).find((next) => next.pos > pos)?.pos;
    let stretch = open.flatMap((c, j) => (c.pos >= pos && (until === undefined || c.pos < until) ? [j] : []));
    if (stretch.length === 0) {
      // No check-in in its stretch: the nearest one before it, or else the first.
      const before = open.filter((c) => c.pos < pos).length - 1;
      stretch = [Math.max(before, 0)];
    }
    for (const j of stretch) weight[j] += amount / stretch.length;
  });

  // Whole doses in proportion to the weights (largest remainder), within each check-in's room.
  const total = weight.reduce((a, b) => a + b, 0);
  const exact = weight.map((w) => (w / total) * missing);
  const add = exact.map((x, j) => Math.min(Math.floor(x), room(open[j].entry)));
  let left = missing - add.reduce((a, b) => a + b, 0);
  const byRemainder = exact
    .map((x, j) => ({ j, rest: x - Math.floor(x) }))
    .sort((a, b) => b.rest - a.rest || a.j - b.j);
  for (const { j } of byRemainder) {
    if (left === 0) break;
    if (exact[j] === 0 || add[j] >= room(open[j].entry)) continue;
    add[j]++;
    left--;
  }

  const additions = open
    .map(({ entry }, j) => ({ date: entry.date, slot: entry.slot, add: add[j] }))
    .filter((a) => a.add > 0);
  return {
    habitId: habit.id,
    estimate,
    spent,
    missing: additions.reduce((sum, a) => sum + a.add, 0),
    additions,
  };
}

/** The check-ins a correction changes, with its doses added and counted in `corrected`. */
export function applyDoseCorrection(entries: Entry[], correction: DoseCorrection, now: string): Entry[] {
  return correction.additions.flatMap(({ date, slot, add }) => {
    const entry = entries.find((e) => e.date === date && e.slot === slot);
    if (!entry) return [];
    const log = entry.habits ?? EMPTY_LOG;
    const dose = log.doses[correction.habitId];
    const count = Math.min(MAX_DOSES, (dose?.count ?? 0) + add);
    const corrected = (dose?.corrected ?? 0) + count - (dose?.count ?? 0);
    return [
      {
        ...entry,
        habits: { ...log, doses: { ...log.doses, [correction.habitId]: { ...dose, count, corrected } } },
        updatedAt: now,
      },
    ];
  });
}
