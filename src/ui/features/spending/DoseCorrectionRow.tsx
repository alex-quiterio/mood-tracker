import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Entry } from '@domain/checkins/types';
import { Habit } from '@domain/habits/habits';
import { DoseCorrection, applyDoseCorrection } from '@domain/spending/doseCorrection';
import { dayAndMonth, formatEuros, weekdayShort } from '@ui/foundation/i18n/format';
import { useLocale } from '@ui/foundation/i18n/LocaleContext';
import { Palette, spacing, useThemedStyles } from '@ui/foundation/theme/theme';
import { Button } from '@ui/kit/Button';
import { Chip } from '@ui/kit/Chip';
import { PressableScale } from '@ui/kit/PressableScale';
import { Text } from '@ui/kit/Text';

type Props = {
  habit: Habit;
  correction: DoseCorrection;
  entries: Entry[];
  onAdd: (changed: Entry[]) => void;
  onDismiss: () => void;
};

/**
 * A habit whose linked spending is more than its logged doses explain: how many
 * doses that would be, where they'd go, and a tap to add them (or not).
 */
export function DoseCorrectionRow({ habit, correction, entries, onAdd, onDismiss }: Props) {
  const styles = useThemedStyles(makeStyles);
  const { m, locale } = useLocale();
  const [open, setOpen] = useState(false);
  const gap = formatEuros(Math.max(0, correction.spent - correction.estimate), locale);

  return (
    <View style={styles.box}>
      <Text style={styles.body}>
        {m.compare.gap(`${habit.emoji} ${habit.name}`, gap, correction.missing, habit.unit)}
      </Text>
      <PressableScale
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
      >
        <Text style={styles.link}>{m.compare.gapReview}</Text>
      </PressableScale>
      {open && (
        <>
          {correction.additions.map((a) => (
            <Text key={`${a.date}|${a.slot}`} style={styles.body}>
              {m.compare.gapAddition(
                `${weekdayShort(a.date, locale)} ${dayAndMonth(a.date, locale)}`,
                m.slots[a.slot],
                a.add,
              )}
            </Text>
          ))}
          <Text style={styles.muted}>{m.compare.gapHint}</Text>
          <View style={styles.actions}>
            <Button
              title={m.compare.gapAdd}
              onPress={() => onAdd(applyDoseCorrection(entries, correction, new Date().toISOString()))}
            />
            <Chip role="button" label={m.compare.gapNotNow} selected={false} onPress={onDismiss} />
          </View>
        </>
      )}
    </View>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    box: { gap: spacing(2), paddingTop: spacing(2) },
    body: { color: c.text, fontSize: 14 },
    muted: { color: c.muted, fontSize: 12, lineHeight: 16 },
    link: { color: c.accent, fontSize: 14, fontWeight: '600' },
    actions: { flexDirection: 'row', alignItems: 'center', gap: spacing(3), flexWrap: 'wrap' },
  });
