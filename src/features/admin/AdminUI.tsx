import { isAxiosError } from 'axios';
import type { PropsWithChildren, ReactNode } from 'react';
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

export function AdminAction({ label, onPress, disabled, primary = false }: { label: string; onPress: () => void; disabled?: boolean; primary?: boolean }) {
  const colors = useAppColors();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.action,
        { borderColor: primary ? colors.tealDark : colors.line, backgroundColor: primary ? colors.tealDark : hovered ? colors.softTeal : colors.surface },
        (disabled || pressed) && styles.dimmed,
      ]}
    >
      <Text style={[styles.actionLabel, { color: primary ? colors.canvas : colors.ink }]}>{label}</Text>
    </Pressable>
  );
}

type StateProps = { title: string; detail?: string; loading?: boolean; onRetry?: () => void; tone?: 'error' };

export function AdminState({ title, detail, loading, onRetry, tone }: StateProps) {
  const colors = useAppColors();
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[styles.state, { backgroundColor: colors.canvas, borderColor: colors.line }]}
    >
      <View style={[styles.stateMark, { backgroundColor: tone === 'error' ? colors.redSoft : colors.softTeal }]}>
        {loading ? <ActivityIndicator size="small" color={colors.tealDark} /> : (
          <Text accessible={false} style={[styles.stateSymbol, { color: tone === 'error' ? colors.red : colors.tealDark }]}>{tone === 'error' ? '!' : '—'}</Text>
        )}
      </View>
      <View style={styles.panelCopy}>
        <Text style={[styles.stateTitle, { color: colors.ink }]}>{title}</Text>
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
  panel: { borderWidth: 1, borderRadius: 16, padding: 18, gap: 16, minWidth: 0 },
  panelHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  panelCopy: { flex: 1, minWidth: 150, gap: 4 },
  title: { fontSize: 16, lineHeight: 22, fontWeight: '800', letterSpacing: -0.25 },
  description: { fontSize: 13, lineHeight: 19 },
  action: { minHeight: 38, alignSelf: 'flex-start', justifyContent: 'center', alignItems: 'center', borderRadius: 9, borderWidth: 1, paddingHorizontal: 13 },
  actionLabel: { fontSize: 13, fontWeight: '700' },
  dimmed: { opacity: 0.62 },
  state: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 12, padding: 14 },
  stateMark: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  stateSymbol: { fontSize: 17, fontWeight: '800' },
  stateTitle: { fontSize: 14, lineHeight: 19, fontWeight: '800' },
});
