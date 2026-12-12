import { Tabs } from 'expo-router';
import { PlatformPressable } from 'expo-router/react-navigation';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View, type ColorValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from '@/components/Icon';
import { PressMotion } from '@/components/PressMotion';
import { Space, useAppColors } from '@/constants/theme';

function TabIcon({ focused, desktop, children }: { focused: boolean; desktop: boolean; children: ReactNode }) {
  const colors = useAppColors();
  return (
    <View style={[styles.icon, !desktop && styles.mobileIcon, !desktop && focused && { backgroundColor: colors.softTeal }]} aria-hidden>
      {children}
    </View>
  );
}

const tabs: { name: string; label: string; icon: IconName }[] = [
  { name: 'index', label: 'Home', icon: 'home' },
  { name: 'patients', label: 'Patients', icon: 'clipboard' },
  { name: 'network', label: 'Network', icon: 'share-2' },
  { name: 'wallet', label: 'Wallet', icon: 'wallet' },
  { name: 'account', label: 'Profile', icon: 'user' },
];

/** Tab tints are theme strings; the fallback only satisfies the wider ColorValue type. */
function tint(color: ColorValue, fallback: string) {
  return typeof color === 'string' ? color : fallback;
}

type TabButtonProps = ComponentProps<typeof PlatformPressable>;

function MobileTabButton({ children, onPressIn, onPressOut, style, ...props }: TabButtonProps) {
  const colors = useAppColors();
  const [pressed, setPressed] = useState(false);

  return (
    <PlatformPressable
      {...props}
      style={[style, styles.mobileButton, { outlineColor: colors.focus }, pressed && { backgroundColor: colors.subtle }]}
      onPressIn={(event) => {
        setPressed(true);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        setPressed(false);
        onPressOut?.(event);
      }}
    >
      <PressMotion pressed={pressed} scale={0.96} style={styles.mobileButtonContent}>{children}</PressMotion>
    </PlatformPressable>
  );
}

function renderMobileTabButton(props: TabButtonProps) {
  return <MobileTabButton {...props} />;
}

const styles = StyleSheet.create({
  icon: { width: 42, height: 28, alignItems: 'center', justifyContent: 'center' },
  mobileIcon: { width: 44, height: 26, borderRadius: 8 },
  mobileButton: { justifyContent: 'center', padding: 0, marginVertical: 3, marginHorizontal: 4, borderRadius: 10, outlineOffset: -2 },
  mobileButtonContent: { alignItems: 'center', gap: 2 },
});

export default function AgentTabs() {
  const colors = useAppColors();
  const { width, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const desktop = Platform.OS === 'web' && width >= 760;
  const mobileHeight = 60 + insets.bottom + Math.ceil(16 * Math.max(0, fontScale - 1));
  return (
    <Tabs
      backBehavior={desktop ? undefined : 'history'}
      screenOptions={{
        headerShown: false,
        animation: 'fade',
        tabBarActiveTintColor: colors.tealDark,
        tabBarInactiveTintColor: colors.inkMuted,
        tabBarPosition: desktop ? 'top' : 'bottom',
        tabBarLabelPosition: desktop ? 'beside-icon' : 'below-icon',
        tabBarActiveBackgroundColor: desktop ? colors.softTeal : colors.surface,
        tabBarLabelStyle: { fontSize: 12, fontWeight: '600', ...(!desktop && { lineHeight: 16 }) },
        tabBarIconStyle: desktop ? undefined : styles.mobileIcon,
        tabBarItemStyle: desktop ? { marginVertical: 7, marginHorizontal: 4, borderRadius: 6 } : undefined,
        tabBarButton: desktop ? undefined : renderMobileTabButton,
        tabBarStyle: [
          { borderColor: colors.line, backgroundColor: colors.surface, elevation: 0 },
          desktop
            ? { borderBottomWidth: 1, height: 62, paddingHorizontal: Math.max(Space.lg, (Math.min(width, 1440) - 900) / 2) }
            : { borderTopWidth: 1, height: mobileHeight },
        ],
      }}
    >
      {tabs.map(({ name, label, icon }) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={{
            title: label,
            tabBarAccessibilityLabel: label,
            tabBarIcon: ({ color, focused }) => (
              <TabIcon focused={focused} desktop={desktop}><Icon name={icon} size={20} color={tint(color, colors.inkMuted)} /></TabIcon>
            ),
          }}
        />
      ))}
    </Tabs>
  );
}
