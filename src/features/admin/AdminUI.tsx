import { isAxiosError } from 'axios';
import { useState, type PropsWithChildren, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useAppColors } from '@/constants/theme';
import { getErrorMessage } from '@/lib/errors';
import { AdminReportContractError } from './hooks';

type PanelProps = PropsWithChildren<{
  title?: string;
  description?: string;
  action?: ReactNode;
  style?: StyleProp<ViewStyle>;
}>;

export function AdminPanel({ title, description, action, style, children }: PanelProps) {
  const colors = useAppColors();
  return (
    <View style={[styles.panel, { backgroundColor: colors.surface, borderColor: colors.line }, style]}>
      {title || action ? (
        <View style={styles.panelHeader}>
          <View style={styles.panelCopy}>
            {title ? <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>{title}</Text> : null}
            {description ? <Text style={[styles.description, { color: colors.inkMuted }]}>{description}</Text> : null}
          </View>
          {action}
        </View>
      ) : null}
      {children}
    </View>
  );
}

export function AdminAction({ label, onPress, disabled, primary = false, compact = false }: { label: string; onPress: () => void; disabled?: boolean; primary?: boolean; compact?: boolean }) {
  const colors = useAppColors();
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.action,
        compact && styles.compactAction,
        { borderColor: primary ? colors.teal : colors.inputLine, backgroundColor: primary ? colors.teal : hovered ? colors.subtle : colors.surface },
        focused && { outlineColor: colors.focus, outlineStyle: 'solid', outlineWidth: 2, outlineOffset: 2 },
        (disabled || pressed) && styles.dimmed,
      ]}
    >
      <Text style={[styles.actionLabel, compact && styles.compactLabel, { color: primary ? colors.onTeal : colors.ink }]}>{label}</Text>
    </Pressable>
  );
}

type StateProps = { title: string; detail?: string; loading?: boolean; onRetry?: () => void; tone?: 'error' };

export function AdminState({ title, detail, loading, onRetry, tone }: StateProps) {
  const colors = useAppColors();
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[styles.state, {
        backgroundColor: tone === 'error' ? colors.redSoft : colors.subtle,
        borderColor: tone === 'error' ? colors.red : colors.line,
      }]}
    >
      {loading ? <ActivityIndicator size="small" color={colors.tealDark} /> : null}
      <View style={styles.panelCopy}>
        <Text style={[styles.stateTitle, { color: tone === 'error' ? colors.red : colors.ink }]}>{title}</Text>
        {detail ? <Text style={[styles.description, { color: colors.inkMuted }]}>{detail}</Text> : null}
      </View>
      {onRetry ? <AdminAction label="Retry" onPress={onRetry} /> : null}
    </View>
  );
}

export function AdminQueryError({ title, error, onRetry }: { title: string; error: unknown; onRetry: () => void }) {
  const incompatible = error instanceof AdminReportContractError || (isAxiosError(error) && error.response?.status === 404);
  const detail = incompatible
    ? 'This section needs the matching Kezza backend. Check the API connection and retry.'
    : getErrorMessage(error, 'The Kezza API could not load this section. Try again.');
  return <AdminState title={title} detail={detail} onRetry={onRetry} tone="error" />;
}

const styles = StyleSheet.create({
  panel: { borderWidth: 1, borderRadius: 8, padding: 18, gap: 16, minWidth: 0 },
  panelHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  panelCopy: { flex: 1, minWidth: 150, gap: 4 },
  title: { fontSize: 18, lineHeight: 24, fontWeight: '700', letterSpacing: -0.25 },
  description: { fontSize: 13, lineHeight: 20 },
  action: { minHeight: 40, alignSelf: 'flex-start', justifyContent: 'center', alignItems: 'center', borderRadius: 6, borderWidth: 1, paddingHorizontal: 13 },
  actionLabel: { fontSize: 13, fontWeight: '600' },
  compactAction: { minHeight: 34, paddingHorizontal: 9 },
  compactLabel: { fontSize: 12 },
  dimmed: { opacity: 0.62 },
  state: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 6, padding: 14 },
  stateTitle: { fontSize: 14, lineHeight: 19, fontWeight: '600' },
});
