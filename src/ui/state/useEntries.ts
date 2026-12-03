import { useCallback, useEffect, useRef, useState } from 'react';

import { mergeEntries, removeEntry, upsertEntry } from '@domain/checkins/entries';
import { Urge, addUrge as withUrge, mergeUrges } from '@domain/habits/urges';
import { loadUrges, saveUrges } from '@infrastructure/storage/urgesRepository';
import { loadPayments, savePayments } from '@infrastructure/storage/paymentsRepository';
import { Payment, mergePayments } from '@domain/spending/payments';
import { CapturedDay, mergeCapturedDays } from '@domain/signals/dailyUnlocks';
import { loadCapturedDays, saveCapturedDays } from '@infrastructure/storage/dailyUnlocksRepository';
import { loadEntries, migrateEntries, saveEntries } from '@infrastructure/storage/entriesRepository';
import { Entry, Slot } from '@domain/checkins/types';

/** App-wide entry state (check-ins, urges, imported payments, whole-day unlocks), persisted to AsyncStorage on every change. */
export function useEntries() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [urges, setUrges] = useState<Urge[]>([]);
  const latest = useRef<Entry[]>([]);
  const latestUrges = useRef<Urge[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const latestPayments = useRef<Payment[]>([]);
  const [capturedDays, setCapturedDays] = useState<CapturedDay[]>([]);
  const latestCapturedDays = useRef<CapturedDay[]>([]);

  useEffect(() => {
    loadEntries()
      .then(migrateEntries)
      .then((stored) => {
        latest.current = stored;
        setEntries(stored);
      })
      .then(() => loadUrges())
      .then((stored) => {
        latestUrges.current = stored;
        setUrges(stored);
      })
      .then(() => loadPayments())
      .then((stored) => {
        latestPayments.current = stored;
        setPayments(stored);
      })
      .then(() => loadCapturedDays())
      .then((stored) => {
        latestCapturedDays.current = stored;
        setCapturedDays(stored);
      })
      .finally(() => setLoaded(true));
  }, []);

  const commit = useCallback(async (next: Entry[]) => {
    latest.current = next;
    setEntries(next);
    await saveEntries(next);
  }, []);

  const save = useCallback((entry: Entry) => commit(upsertEntry(latest.current, entry)), [commit]);
  /** Saves several check-ins at once, e.g. a spending correction. */
  const saveMany = useCallback(
    (changed: Entry[]) => commit(changed.reduce(upsertEntry, latest.current)),
    [commit],
  );
  const remove = useCallback(
    (date: string, slot: Slot) => commit(removeEntry(latest.current, date, slot)),
    [commit],
  );
  const importEntries = useCallback(
    (incoming: Entry[]) => commit(mergeEntries(latest.current, incoming)),
    [commit],
  );

  const commitUrges = useCallback(async (next: Urge[]) => {
    latestUrges.current = next;
    setUrges(next);
    await saveUrges(next);
  }, []);
  const addUrge = useCallback(
    (urge: Urge) => commitUrges(withUrge(latestUrges.current, urge)),
    [commitUrges],
  );
  const importUrges = useCallback(
    (incoming: Urge[]) => commitUrges(mergeUrges(latestUrges.current, incoming)),
    [commitUrges],
  );

  const commitPayments = useCallback(async (next: Payment[]) => {
    latestPayments.current = next;
    setPayments(next);
    await savePayments(next);
  }, []);
  /** Adds payments from a statement or backup; returns how many were new. */
  const importPayments = useCallback(
    async (incoming: Payment[]) => {
      const next = mergePayments(latestPayments.current, incoming);
      const added = next.length - latestPayments.current.length;
      await commitPayments(next);
      return added;
    },
    [commitPayments],
  );
  const clearPayments = useCallback(() => commitPayments([]), [commitPayments]);

  /** Adds days read whole from the phone or from a backup; a day already known keeps its value. */
  const addCapturedDays = useCallback(async (incoming: CapturedDay[]) => {
    if (!incoming.length) return;
    const next = mergeCapturedDays(latestCapturedDays.current, incoming);
    latestCapturedDays.current = next;
    setCapturedDays(next);
    await saveCapturedDays(next);
  }, []);

  return {
    entries,
    urges,
    payments,
    capturedDays,
    loaded,
    save,
    saveMany,
    remove,
    importEntries,
    addUrge,
    importUrges,
    importPayments,
    clearPayments,
    addCapturedDays,
  };
}

export type EntriesStore = ReturnType<typeof useEntries>;
