import { useState } from 'react';
import { Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Radius, Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { currentReferralDate, formatReferralDate, parseReferralDate } from './dates';

const headings = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const monthLabel = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const dayLabel = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

function utcDay(year: number, month: number, day: number) {
  const date = new Date(0);
  date.setUTCFullYear(year, month, day);
  return date;
}

export function ReferralDateField({ value, onChange, title = 'Referral date', inline = false, disabled = false }: {
  value: string; onChange: (date: string) => void; title?: string; inline?: boolean; disabled?: boolean;
}) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const [month, setMonth] = useState<Date | null>(null);

  function openPicker() {
    const selected = parseReferralDate(value) ?? parseReferralDate(currentReferralDate());
    if (!selected) return;
    Keyboard.dismiss();
    setMonth(utcDay(selected.getUTCFullYear(), selected.getUTCMonth(), 1));
  }

  function selectDate(date: string) {
    onChange(date);
    setMonth(null);
  }

  function changeMonth(offset: number) {
    setMonth((current) => {
      if (!current) return current;
      const next = utcDay(current.getUTCFullYear(), current.getUTCMonth() + offset, 1);
      return next.getUTCFullYear() >= 1 && next.getUTCFullYear() <= 9999 ? next : current;
    });
  }

  const label = value ? formatReferralDate(value) : 'Select a date';
  const pickerTitle = `Choose ${title.toLowerCase()}`;
  const calendar = month ? (
    <View style={styles.panel} role={inline ? 'group' : 'dialog'} aria-modal={!inline} accessibilityViewIsModal={!inline} accessibilityLabel={pickerTitle}>
      <Text style={styles.title} accessibilityRole="header">{pickerTitle}</Text>
      <View style={styles.toolbar}>
        <MonthButton offset={-1} onPress={changeMonth} disabled={month.getUTCFullYear() === 1 && month.getUTCMonth() === 0} styles={styles} />
        <Text style={styles.month} accessibilityLiveRegion="polite">{monthLabel.format(month)}</Text>
        <MonthButton offset={1} onPress={changeMonth} disabled={month.getUTCFullYear() === 9999 && month.getUTCMonth() === 11} styles={styles} />
      </View>
      <MonthGrid month={month} selected={value} today={currentReferralDate()} onSelect={selectDate} styles={styles} />
      <View style={styles.footer}>
        <Pressable accessibilityRole="button" style={styles.footerButton} onPress={() => setMonth(null)}>
          <Text style={styles.footerText}>Cancel</Text>
        </Pressable>
        <Pressable accessibilityRole="button" style={[styles.footerButton, styles.todayButton]} onPress={() => selectDate(currentReferralDate())}>
          <Text style={styles.footerText}>Today</Text>
        </Pressable>
      </View>
    </View>
  ) : null;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${label}`}
        accessibilityHint="Opens the date picker"
        accessibilityState={{ expanded: month !== null, disabled }}
        disabled={disabled}
        onPress={inline && month ? () => setMonth(null) : openPicker}
        style={({ pressed }) => [styles.field, (pressed || disabled) && styles.pressed]}
      >
        <View style={styles.fieldCopy}>
          <Text style={styles.fieldLabel}>{title}</Text>
          <Text style={styles.fieldValue}>{label}</Text>
        </View>
        <View aria-hidden style={styles.calendarBadge}>
          <View style={styles.iconBody}>
            <View style={styles.iconLine} />
            <View style={styles.iconDay} />
          </View>
          <View style={[styles.iconTab, styles.leftTab]} />
          <View style={[styles.iconTab, styles.rightTab]} />
        </View>
      </Pressable>
      {inline ? (disabled ? null : calendar) : month ? (
        <Modal visible transparent animationType="fade" onRequestClose={() => setMonth(null)}>
          <View style={styles.overlay}>
            <ScrollView contentContainerStyle={styles.overlayContent} keyboardShouldPersistTaps="handled">
              {calendar}
            </ScrollView>
          </View>
        </Modal>
      ) : null}
    </>
  );
}

type Styles = ReturnType<typeof createStyles>;

function MonthButton({ offset, onPress, disabled, styles }: { offset: -1 | 1; onPress: (offset: number) => void; disabled: boolean; styles: Styles }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={offset === -1 ? 'Previous month' : 'Next month'}
      disabled={disabled}
      onPress={() => onPress(offset)}
      style={({ pressed }) => [styles.monthButton, (pressed || disabled) && styles.pressed]}
    >
      <Text style={styles.arrow} aria-hidden>{offset === -1 ? '‹' : '›'}</Text>
    </Pressable>
  );
}

function MonthGrid({ month, selected, today, onSelect, styles }: { month: Date; selected: string; today: string; onSelect: (date: string) => void; styles: Styles }) {
  const year = month.getUTCFullYear();
  const monthIndex = month.getUTCMonth();
  const leadingDays = (month.getUTCDay() + 6) % 7;
  const days = utcDay(year, monthIndex + 1, 0).getUTCDate();
  const weekCount = Math.ceil((leadingDays + days) / 7);

  return (
    <View>
      <View style={styles.week}>
        {headings.map((heading) => <Text key={heading} style={styles.weekday} aria-hidden>{heading}</Text>)}
      </View>
      {Array.from({ length: weekCount }, (_, week) => (
        <View key={week} style={styles.week}>
          {Array.from({ length: 7 }, (_, index) => {
            const day = week * 7 + index - leadingDays + 1;
            if (day < 1 || day > days) return <View key={index} style={styles.dayCell} />;
            const date = utcDay(year, monthIndex, day);
            const isoDate = date.toISOString().slice(0, 10);
            const isSelected = isoDate === selected;
            return (
              <Pressable
                key={index}
                accessibilityRole="button"
                accessibilityLabel={dayLabel.format(date)}
                accessibilityState={{ selected: isSelected }}
                aria-pressed={isSelected}
                onPress={() => onSelect(isoDate)}
                style={({ pressed }) => [styles.dayCell, pressed && styles.pressed]}
              >
                <View style={[styles.dayCircle, isoDate === today && styles.currentDay, isSelected && styles.selectedDay]}>
                  <Text style={[styles.dayText, isSelected && styles.selectedDayText]}>{day}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    field: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.md, minHeight: 58, padding: Space.md, borderWidth: 1, borderColor: colors.inputLine, borderRadius: Radius.control, backgroundColor: colors.surface },
    fieldCopy: { flex: 1, gap: Space.xs },
    fieldLabel: { fontSize: 12, fontWeight: '700', color: colors.inkMuted },
    fieldValue: { fontSize: 15, fontWeight: '600', color: colors.ink },
    calendarBadge: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
    iconBody: { width: 17, height: 16, borderColor: colors.tealDark, borderWidth: 1.5, borderRadius: 3, marginTop: 2 },
    iconLine: { height: 1.5, marginTop: 3, backgroundColor: colors.tealDark },
    iconDay: { width: 3, height: 3, borderRadius: 1, marginTop: 2, marginLeft: 3, backgroundColor: colors.tealDark },
    iconTab: { position: 'absolute', width: 1.5, height: 5, top: 7, borderRadius: 1, backgroundColor: colors.tealDark },
    leftTab: { left: 11 },
    rightTab: { right: 11 },
    overlay: { flex: 1, backgroundColor: colors.scrim },
    overlayContent: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: Space.lg },
    panel: { width: '100%', maxWidth: 420, borderWidth: 1, borderColor: colors.line, borderRadius: Radius.panel, backgroundColor: colors.surface, padding: Space.lg, gap: Space.md },
    title: { fontSize: 18, fontWeight: '700', color: colors.ink },
    toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.sm },
    monthButton: { height: 44, width: 44, borderRadius: Radius.control, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.canvas },
    arrow: { fontSize: 26, lineHeight: 30, fontWeight: '700', color: colors.tealDark },
    month: { flex: 1, fontSize: 16, textAlign: 'center', fontWeight: '700', color: colors.ink },
    week: { flexDirection: 'row', alignItems: 'center' },
    weekday: { flex: 1, textAlign: 'center', fontSize: 10, fontWeight: '700', color: colors.inkMuted, paddingVertical: Space.sm },
    dayCell: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
    dayCircle: { width: '100%', maxWidth: 36, aspectRatio: 1, borderRadius: Radius.control, borderWidth: 1, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
    currentDay: { borderColor: colors.tealDark },
    selectedDay: { backgroundColor: colors.tealDark, borderColor: colors.tealDark },
    dayText: { fontSize: 14, fontWeight: '700', color: colors.ink },
    selectedDayText: { color: colors.onTeal },
    footer: { flexDirection: 'row', justifyContent: 'flex-end', gap: Space.sm },
    footerButton: { minHeight: 44, paddingHorizontal: Space.md, justifyContent: 'center', borderRadius: Radius.control },
    todayButton: { backgroundColor: colors.softTeal },
    footerText: { fontSize: 14, fontWeight: '700', color: colors.tealDark },
    pressed: { opacity: 0.65 },
  });
}
