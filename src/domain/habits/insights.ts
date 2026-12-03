import { lastChangedAt } from '@domain/checkins/entries';
import { Entry } from '@domain/checkins/types';
import { average } from '@domain/shared/math';
import { weekSoFar, weekStart } from '@domain/shared/dates';

import { Habit, HabitLog, activeHabits, countsDoses, inSweetSpot, periodTotal } from './habits';

/** Total doses of a habit per day, only for days where it was logged at least once. */
export function dosesByDay(entries: Entry[], habitId: string): Map<string, number> {
  const days = new Map<string, number>();
  for (const e of entries) {
    const dose = e.habits?.doses[habitId];
    if (dose) days.set(e.date, (days.get(e.date) ?? 0) + dose.count);
  }
  return days;
}

/**
 * Euros kept by having less than usual. Each logged day counts
 * (usual − actual) × price and never goes below zero: a heavier day saves
 * nothing, it doesn't take anything back.
 */
export function savings(entries: Entry[], habit: Habit, fromDate?: string, toDate?: string): number {
  if (!habit.pricePerDose || !habit.usualPerDay) return 0;
  let total = 0;
  for (const [date, count] of dosesByDay(entries, habit.id)) {
    if ((fromDate && date < fromDate) || (toDate && date > toDate)) continue;
    total += Math.max(0, habit.usualPerDay - count) * habit.pricePerDose;
  }
  return Math.round(total * 100) / 100;
}

/** What the doses cost: doses × price per dose, over the logged days in the range. */
export function spent(entries: Entry[], habit: Habit, fromDate?: string, toDate?: string): number {
  if (!habit.pricePerDose) return 0;
  let doses = 0;
  for (const [date, count] of dosesByDay(entries, habit.id)) {
    if ((fromDate && date < fromDate) || (toDate && date > toDate)) continue;
    doses += count;
  }
  return Math.round(doses * habit.pricePerDose * 100) / 100;
}

export const totalSpent = (entries: Entry[], habits: Habit[], fromDate?: string, toDate?: string) =>
  Math.round(
    habits.reduce((sum, h) => sum + (h.kind === 'reduce' ? spent(entries, h, fromDate, toDate) : 0), 0) * 100,
  ) / 100;

/** What one habit to reduce kept away over some days, against its usual amount. */
export type KeptHabit = {
  habit: Habit;
  /** Days the habit was logged; only those count. */
  days: number;
  /** Doses below the usual, added up day by day; a day above usual adds nothing. */
  fewer: number;
  /** `fewer` × price per dose, or null when the habit has no price. */
  saved: number | null;
};

/**
 * Per habit to reduce with a usual amount, what was kept away between two dates
 * (inclusive), the workings behind the savings jar. Habits not logged then are left out.
 */
export function keptByHabit(
  entries: Entry[],
  habits: Habit[],
  fromDate?: string,
  toDate?: string,
): KeptHabit[] {
  const kept: KeptHabit[] = [];
  for (const habit of habits) {
    if (habit.kind !== 'reduce' || !habit.usualPerDay) continue;
    let days = 0;
    let fewer = 0;
    for (const [date, count] of dosesByDay(entries, habit.id)) {
      if ((fromDate && date < fromDate) || (toDate && date > toDate)) continue;
      days += 1;
      fewer += Math.max(0, habit.usualPerDay - count);
    }
    if (days === 0) continue;
    const saved = habit.pricePerDose ? Math.round(fewer * habit.pricePerDose * 100) / 100 : null;
    kept.push({ habit, days, fewer, saved });
  }
  return kept;
}

export const totalSavings = (entries: Entry[], habits: Habit[], fromDate?: string, toDate?: string) =>
  habits.reduce((sum, h) => sum + (h.kind === 'reduce' ? savings(entries, h, fromDate, toDate) : 0), 0);

/** One habit added up over some days: doses for habits counted in doses, check-ins done for the rest. */
export type HabitTotal = {
  habit: Habit;
  /** Check-ins that logged this habit; for habits to grow, check-ins that logged any habit. */
  checkIns: number;
  /** Doses in all, or check-ins where it was done. */
  total: number;
};

/**
 * Per habit, what was tracked between two dates (inclusive). Habits never logged then
 * are left out, and so are archived habits to grow that weren't done.
 */
export function habitTotals(
  entries: Entry[],
  habits: Habit[],
  fromDate: string,
  toDate: string,
): HabitTotal[] {
  const range = entries.filter((e) => e.habits && e.date >= fromDate && e.date <= toDate);
  return habits.flatMap((habit) => {
    if (countsDoses(habit)) {
      const logged = range.filter((e) => e.habits!.doses[habit.id]);
      const total = logged.reduce((sum, e) => sum + e.habits!.doses[habit.id].count, 0);
      return logged.length ? [{ habit, checkIns: logged.length, total }] : [];
    }
    const total = range.filter((e) => e.habits!.did.includes(habit.id)).length;
    return range.length && (total > 0 || !habit.archived) ? [{ habit, checkIns: range.length, total }] : [];
  });
}

export type HabitWeek = {
  habit: Habit;
  /** Check-ins this week that logged this habit; days, for habits to balance. */
  logged: number;
  /** Of those, how many had none (reduce), did it (grow) or were in the sweet spot (balance). */
  wins: number;
  total: number;
  saved: number;
  /** Average mood on win days (none, done, in the sweet spot) vs other logged days; null if either has none. */
  moodOnWins: number | null;
  moodOnOthers: number | null;
};

/** Mood on win check-ins vs the others, as neutral numbers; null unless both kinds exist. */
function moodSplit(checkIns: { mood: number; win: boolean }[]) {
  const on = (win: boolean) => average(checkIns.filter((c) => c.win === win).map((c) => c.mood));
  const moodOnWins = on(true);
  const moodOnOthers = on(false);
  return moodOnWins !== null && moodOnOthers !== null
    ? { moodOnWins, moodOnOthers }
    : { moodOnWins: null, moodOnOthers: null };
}

/** The latest "what you did instead" notes this week, most recently written first. */
export function recentInsteadNotes(entries: Entry[], today: string, count = 3): string[] {
  const days = new Set(weekSoFar(today));
  return entries
    .filter((e) => days.has(e.date) && e.habits?.instead)
    .sort((a, b) => (lastChangedAt(a) < lastChangedAt(b) ? 1 : -1))
    .slice(0, count)
    .map((e) => e.habits!.instead!);
}

/** This week's view (Monday to today) of each active habit, built to show what's going right. */
export function habitWeek(entries: Entry[], habits: Habit[], today: string): HabitWeek[] {
  const days = new Set(weekSoFar(today));
  const week = entries.filter((e) => days.has(e.date));
  return activeHabits(habits).map((habit) => {
    if (habit.kind === 'grow') {
      const logged = week.filter((e) => e.habits);
      const wins = logged.filter((e) => e.habits!.did.includes(habit.id)).length;
      return {
        habit,
        logged: logged.length,
        wins,
        total: wins,
        saved: 0,
        ...moodSplit(logged.map((e) => ({ mood: e.mood, win: e.habits!.did.includes(habit.id) }))),
      };
    }
    if (habit.kind === 'balance') {
      // All entries for the totals so far: a monthly sweet spot can start before Monday.
      const byDay = dosesByDay(entries, habit.id);
      const weekByDay = dosesByDay(week, habit.id);
      const days = [...weekByDay];
      return {
        habit,
        logged: days.length,
        wins: days.filter(([date, total]) => inSweetSpot(habit, total, periodTotal(habit, byDay, date)))
          .length,
        total: days.reduce((sum, [, total]) => sum + total, 0),
        saved: 0,
        ...moodSplit(
          week.flatMap((e) => {
            const day = weekByDay.get(e.date);
            return day === undefined
              ? []
              : [{ mood: e.mood, win: inSweetSpot(habit, day, periodTotal(habit, byDay, e.date)) }];
          }),
        ),
      };
    }
    const logged = week.filter((e) => e.habits?.doses[habit.id]);
    const none = logged.filter((e) => e.habits!.doses[habit.id].count === 0);
    const some = logged.filter((e) => e.habits!.doses[habit.id].count > 0);
    return {
      habit,
      logged: logged.length,
      wins: none.length,
      total: logged.reduce((sum, e) => sum + e.habits!.doses[habit.id].count, 0),
      saved: savings(entries, habit, weekStart(today), today),
      ...moodSplit([
        ...none.map((e) => ({ mood: e.mood, win: true })),
        ...some.map((e) => ({ mood: e.mood, win: false })),
      ]),
    };
  });
}

/** A check-in's habits as short text, e.g. "🚬 2≈ · 🍺 0 · 💧 🚶". */
export function describeLog(log: HabitLog | undefined, habits: Habit[]): string {
  if (!log) return '';
  const byId = new Map(habits.map((h) => [h.id, h]));
  const doses = Object.entries(log.doses).map(
    ([id, d]) => `${byId.get(id)?.emoji ?? id} ${d.count}${d.approx || d.corrected ? '≈' : ''}`,
  );
  const did = log.did.map((id) => {
    const habit = byId.get(id);
    const picked = log.chosen?.[id]?.map((o) => habit?.options?.find((x) => x.id === o)?.emoji ?? o) ?? [];
    return [habit?.emoji ?? id, ...picked].join('');
  });
  return [...doses, ...(did.length ? [did.join(' ')] : [])].join(' · ');
}

/** Milestone amounts in euros; the UI names something real each could buy. */
export const SAVINGS_MILESTONES = [5, 12, 25, 50, 100, 150, 300, 600];

/** The biggest milestone reached, the next one to aim for, and progress toward it. */
export function savingsMilestone(amount: number) {
  const reached = [...SAVINGS_MILESTONES].reverse().find((a) => amount >= a) ?? null;
  const next = SAVINGS_MILESTONES.find((a) => amount < a) ?? null;
  return { reached, next, progress: next ? amount / next : 1 };
}
