import { Tabs } from 'expo-router';
import { Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from '@/components/Icon';
import { useAppColors } from '@/constants/theme';

const tabs: { name: string; label: string; icon: IconName }[] = [
  { name: 'index', label: 'Home', icon: 'home' },
  { name: 'wallet', label: 'Wallet', icon: 'wallet' },
  { name: 'refer', label: 'Refer', icon: 'users' },
  { name: 'appointments', label: 'Appointments', icon: 'calendar' },
  { name: 'profile', label: 'Profile', icon: 'user' },
];

export default function PatientTabs() {
  const colors = useAppColors();
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      backBehavior="history"
      screenOptions={{
        headerShown: false,
        animation: 'fade',
        tabBarActiveTintColor: colors.tealDark,
        tabBarInactiveTintColor: colors.inkMuted,
        // A custom height replaces the default 49 + inset, so the bottom inset is added back here.
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.line, height: 58 + insets.bottom },
      }}
    >
      {tabs.map(({ name, label, icon }) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={{
            title: label,
            tabBarAccessibilityLabel: label,
            // A full line height keeps descenders visible; "Appointments" shrinks on narrow Android phones instead of being cut.
            tabBarLabel: ({ color }) => (
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ color, fontSize: 10.5, lineHeight: 14, fontWeight: '700', letterSpacing: -0.2, width: 76, maxWidth: 76, marginHorizontal: -4, marginTop: 2, textAlign: 'center' }}>{label}</Text>
            ),
            // Tint colours here are theme strings; the fallback only satisfies the wider ColorValue type.
            tabBarIcon: ({ color }) => <Icon name={icon} size={22} color={typeof color === 'string' ? color : colors.inkMuted} />,
          }}
        />
      ))}
    </Tabs>
  );
}
