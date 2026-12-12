import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useGlassStyles } from '@/constants/glass';
import { Space, useAppColors, type ThemeColors } from '@/constants/theme';
import type { AgentUser } from '@/store/auth-store';
import { useThemeStore, type ThemeMode } from '@/store/theme-store';
import { AdminAction } from './AdminUI';

export function AdminProfilePanel({ user, name, initials, onClose }: {
  user: AgentUser;
  name: string;
  initials: string;
  onClose: () => void;
}) {
  const colors = useAppColors();
  const surface = useGlassStyles();
  const styles = createStyles(colors);
  const mode = useThemeStore((state) => state.mode);
  const setMode = useThemeStore((state) => state.setMode);
  const [progress] = useState(() => new Animated.Value(0));

  useEffect(() => {
    let mounted = true;
    const reveal = (reduceMotion: boolean) => {
      if (!mounted) return;
      if (reduceMotion) progress.setValue(1);
      else Animated.timing(progress, {
        toValue: 1, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: Platform.OS !== 'web',
      }).start();
    };
    void AccessibilityInfo.isReduceMotionEnabled().then(reveal, () => reveal(true));
    return () => {
      mounted = false;
      progress.stopAnimation();
    };
  }, [progress]);

  const email = user.email?.trim();
  const accountContact = email || user.phone.trim();

  return (
    <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={styles.overlay}>
      <Pressable
        accessible={false}
        aria-hidden
        {...Platform.select({ web: { tabIndex: -1 as const } })}
        onPress={onClose}
        style={StyleSheet.absoluteFill}
      />
      <ScrollView style={styles.sheetScroll} keyboardShouldPersistTaps="handled">
        <Animated.View
          role="dialog"
          aria-modal
          accessibilityLabel="Administrator profile"
          accessibilityViewIsModal
          style={[styles.sheet, surface.surface, surface.reveal, {
            opacity: progress,
            transform: [
              { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [-6, 0] }) },
            ],
          }]}
        >
          <View style={styles.heading}>
            <Text accessibilityRole="header" style={styles.title}>Admin profile</Text>
            <AdminAction label="Close" onPress={onClose} />
          </View>
          <View style={styles.identity}>
            <View aria-hidden style={[styles.avatar, surface.avatar]}><Text style={styles.initials}>{initials}</Text></View>
            <View style={styles.identityCopy}>
              <Text style={styles.name}>{name}</Text>
              <Text style={styles.role}>Administrator</Text>
            </View>
          </View>
          {accountContact ? (
            <View style={styles.info}>
              <Text style={styles.label}>{email ? 'Email address' : 'Mobile number'}</Text>
              <Text selectable style={styles.contact}>{accountContact}</Text>
            </View>
          ) : null}
          <View style={styles.info}>
            <Text style={styles.label}>Appearance</Text>
            <View role="radiogroup" accessibilityLabel="Appearance" style={styles.options}>
              {(['light', 'dark'] as ThemeMode[]).map((choice) => {
                const selected = choice === mode;
                return (
                  <Pressable
                    key={choice}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    onPress={() => void setMode(choice)}
                    style={({ pressed }) => [styles.mode, selected && styles.modeSelected, pressed && styles.pressed]}
                  >
                    <Text style={[styles.modeLabel, selected && styles.modeLabelSelected]}>{choice === 'light' ? 'Light' : 'Dark'}</Text>
                    {selected ? <Text aria-hidden style={styles.modeLabelSelected}>✓</Text> : null}
                  </Pressable>
                );
              })}
            </View>
          </View>
        </Animated.View>
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    overlay: { flex: 1, alignItems: 'flex-end', paddingHorizontal: Space.lg, paddingVertical: Space.sm, backgroundColor: colors.scrim },
    sheetScroll: { width: '100%', maxWidth: 392, flexGrow: 0, flexShrink: 1 },
    sheet: { width: '100%', gap: Space.lg, borderWidth: 1, borderRadius: 8, padding: Space.xl },
    heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space.md },
    title: { flex: 1, color: colors.ink, fontSize: 19, fontWeight: '700' },
    identity: { flexDirection: 'row', alignItems: 'center', gap: Space.md },
    avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
    initials: { color: colors.tealDark, fontSize: 17, fontWeight: '700' },
    identityCopy: { flex: 1, gap: Space.xs },
    name: { color: colors.ink, fontSize: 17, fontWeight: '700' },
    role: { color: colors.inkMuted, fontSize: 12 },
    info: { gap: Space.sm, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: Space.md },
    label: { color: colors.inkMuted, fontSize: 12, fontWeight: '700' },
    contact: { color: colors.ink, fontSize: 14, fontWeight: '700' },
    options: { flexDirection: 'row', gap: Space.sm },
    mode: { flex: 1, flexDirection: 'row', minHeight: 44, justifyContent: 'center', alignItems: 'center', gap: Space.sm, borderRadius: 6, borderWidth: 1, borderColor: colors.inputLine, backgroundColor: colors.surface },
    modeSelected: { borderColor: colors.tealDark, backgroundColor: colors.softTeal },
    modeLabel: { color: colors.inkMuted, fontSize: 13, fontWeight: '700' },
    modeLabelSelected: { color: colors.tealDark, fontWeight: '700' },
    pressed: { opacity: 0.72 },
  });
}
