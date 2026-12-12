import { Tabs } from 'expo-router';
import { PlatformPressable } from 'expo-router/react-navigation';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View, type ColorValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PressMotion } from '@/components/PressMotion';
import { useAppColors } from '@/constants/theme';

function HomeIcon({ color, backgroundColor, size }: { color: ColorValue; backgroundColor: ColorValue; size: number }) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'flex-end' }}>
      <View style={{
        position: 'absolute', top: 3, width: size * 0.57, height: size * 0.57,
        borderTopWidth: 1.7, borderLeftWidth: 1.7, borderColor: color,
        borderTopLeftRadius: 2, transform: [{ rotate: '45deg' }],
      }} />
      <View style={{ width: size * 0.66, height: size * 0.5, borderWidth: 1.7, borderTopWidth: 0, borderColor: color, borderBottomLeftRadius: 2, borderBottomRightRadius: 2, backgroundColor }} />
    </View>
  );
}

function PeopleIcon({ color, size }: { color: ColorValue; size: number }) {
  const s = size * 0.88;
  const hr = s * 0.13;
  const bh = s * 0.26;
  const bw = s * 0.28;
  return (
    <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'flex-end', flexDirection: 'row', gap: s * 0.05 }}>
      <View style={{ alignItems: 'center', marginRight: -(s * 0.09), opacity: 0.55 }}>
        <View style={{ width: hr * 2, height: hr * 2, borderRadius: hr, borderWidth: 1.5, borderColor: color }} />
        <View style={{ width: bw * 0.82, height: bh * 0.88, borderWidth: 1.5, borderColor: color, borderTopLeftRadius: 4, borderTopRightRadius: 4, marginTop: 2 }} />
      </View>
      <View style={{ alignItems: 'center' }}>
        <View style={{ width: hr * 2, height: hr * 2, borderRadius: hr, borderWidth: 1.5, borderColor: color }} />
        <View style={{ width: bw, height: bh, borderWidth: 1.5, borderColor: color, borderTopLeftRadius: 4, borderTopRightRadius: 4, marginTop: 2 }} />
      </View>
    </View>
  );
}

function WalletIcon({ color, size }: { color: ColorValue; size: number }) {
  const s = size * 0.88;
  return (
    <View style={{ width: s, height: s * 0.74, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{
        width: s, height: s * 0.66,
        borderRadius: s * 0.13,
        borderWidth: s * 0.072,
        borderColor: color,
        justifyContent: 'center',
        alignItems: 'flex-end',
        paddingRight: s * 0.09,
      }}>
        <View style={{ width: s * 0.24, height: s * 0.24, borderRadius: s * 0.12, backgroundColor: color }} />
      </View>
    </View>
  );
}

function TabIcon({ focused, desktop, children }: { focused: boolean; desktop: boolean; children: ReactNode }) {
  const colors = useAppColors();
  return (
    <View style={[styles.icon, !desktop && styles.mobileIcon, !desktop && focused && { backgroundColor: colors.softTeal }]} aria-hidden>
      {children}
    </View>
  );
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
            ? { borderBottomWidth: 1, height: 62, paddingHorizontal: (Math.min(width, 1440) - 640) / 2 }
            : { borderTopWidth: 1, height: mobileHeight },
        ],
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Overview',
          tabBarAccessibilityLabel: 'Overview',
          tabBarIcon: ({ color, size, focused }) => (
            <TabIcon focused={focused} desktop={desktop}><HomeIcon color={color} backgroundColor={focused ? colors.softTeal : colors.surface} size={size * 0.82} /></TabIcon>
          ),
        }}
      />
      <Tabs.Screen
        name="patients"
        options={{
          title: 'Patients',
          tabBarAccessibilityLabel: 'Patients',
          tabBarIcon: ({ color, size, focused }) => (
            <TabIcon focused={focused} desktop={desktop}><PeopleIcon color={color} size={size} /></TabIcon>
          ),
        }}
      />
      <Tabs.Screen
        name="wallet"
        options={{
          // Hide only the button on mobile: since expo-router 58, `href: null` also makes the route unreachable.
          ...(!desktop && { tabBarItemStyle: { display: 'none' } }),
          title: 'Wallet',
          tabBarAccessibilityLabel: 'Wallet',
          tabBarIcon: ({ color, size, focused }) => (
            <TabIcon focused={focused} desktop={desktop}><WalletIcon color={color} size={size} /></TabIcon>
          ),
        }}
      />
    </Tabs>
  );
}
