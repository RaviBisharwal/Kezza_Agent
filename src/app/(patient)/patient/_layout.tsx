import { Tabs } from 'expo-router';
import { Text } from 'react-native';
import { useAppColors } from '@/constants/theme';

const tabs = [
  { name: 'index', label: 'Home', symbol: '⌂' },
  { name: 'wallet', label: 'Wallet', symbol: '▤' },
  { name: 'refer', label: 'Refer', symbol: '↗' },
  { name: 'appointments', label: 'Visits', symbol: '▦' },
  { name: 'profile', label: 'Profile', symbol: '○' },
];

export default function PatientTabs() {
  const colors = useAppColors();
  return (
    <Tabs
      backBehavior="history"
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.tealDark,
        tabBarInactiveTintColor: colors.inkMuted,
        tabBarLabelStyle: { fontSize: 11, fontWeight: '700' },
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.line },
      }}
    >
      {tabs.map(({ name, label, symbol }) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={{
            title: label,
            tabBarAccessibilityLabel: label,
            tabBarIcon: ({ color }) => <Text aria-hidden style={{ color, fontSize: 20, lineHeight: 24 }}>{symbol}</Text>,
          }}
        />
      ))}
    </Tabs>
  );
}
