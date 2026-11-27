import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppColors } from '@/constants/theme';
import { AdminCommissions, AdminWallets } from '@/features/admin/AdminFinancialSections';
import { AdminOverviewContent } from '@/features/admin/AdminOverviewContent';
import { AdminBranchControls, AdminDateControls, getReportDates, type ReportPeriod } from '@/features/admin/AdminReportControls';
import { AdminBranches, AdminReferrals } from '@/features/admin/AdminReportingSections';
import { AdminAction, AdminPanel } from '@/features/admin/AdminUI';
import { useAdminAgents, useAdminOverview, useBranchFinancials } from '@/features/admin/hooks';
import { queryClient } from '@/lib/query-client';
import { useAuthStore } from '@/store/auth-store';

const sections = {
  overview: { label: 'Overview', icon: '▦', title: 'Operations overview', description: 'Monitor referrals, conversions, and verified revenue across Kezza.' },
  branches: { label: 'Branches', icon: '▥', title: 'Branch performance', description: 'Compare referral activity, verified revenue, and commissions by location.' },
  referrals: { label: 'Referrals', icon: '↗', title: 'Referral tracking', description: 'Review the latest patient referrals and the agents who sent them.' },
  wallets: { label: 'Patient wallets', icon: '▤', title: 'Patient wallets', description: 'Find an active patient and review or credit their loyalty points.' },
  commissions: { label: 'Commissions', icon: '₹', title: 'Commission approvals', description: 'Review and approve commissions from verified referral payments.' },
} as const;

type Section = keyof typeof sections;
const analytics: Section[] = ['overview', 'branches'];
const workflows: Section[] = ['referrals', 'wallets', 'commissions'];

export default function AdminScreen() {
  const colors = useAppColors();
  const user = useAuthStore((state) => state.user);
  const accessToken = useAuthStore((state) => state.accessToken);
  const isHydrated = useAuthStore((state) => state.isHydrated);

  if (!isHydrated || !accessToken || user?.role !== 'admin') {
    return <View style={[styles.startup, { backgroundColor: colors.canvas }]}><ActivityIndicator color={colors.tealDark} accessibilityLabel="Loading admin portal" /></View>;
  }

  return <AdminWorkspace key={user.id} name={user.fullName || 'Administrator'} />;
}

function AdminWorkspace({ name }: { name: string }) {
  const colors = useAppColors();
  const { width } = useWindowDimensions();
  const desktop = width >= 900;
  const scroll = useRef<ScrollView>(null);
  const refreshingRef = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const [section, setSection] = useState<Section>('overview');
  const [visited, setVisited] = useState<Section[]>(['overview']);
  const [signOutVisible, setSignOutVisible] = useState(false);
  const [signOutBusy, setSignOutBusy] = useState(false);
  const [signOutError, setSignOutError] = useState('');
  const signOut = useAuthStore((state) => state.signOut);

  const [period, setPeriod] = useState<ReportPeriod>('month');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [treatment, setTreatment] = useState('');
  const [agentSearch, setAgentSearch] = useState('');
  const [agentId, setAgentId] = useState('');
  const range = getReportDates(period, customStart, customEnd);
  const filters = { ...range, agentId: agentId || undefined, treatment: treatment.trim() || undefined };
  const overview = useAdminOverview(range);
  const branches = useBranchFinancials(filters);
  const agents = useAdminAgents(visited.includes('branches'));
  const current = sections[section];
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  const reporting = section === 'overview' || section === 'branches';

  function navigate(next: Section) {
    if (next === section) return;
    setVisited((current) => current.includes(next) ? current : [...current, next]);
    setSection(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }

  async function refresh() {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    try {
      await queryClient.refetchQueries({ queryKey: ['admin'], type: 'active' });
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
    }
  }

  async function confirmSignOut() {
    setSignOutBusy(true);
    setSignOutError('');
    try {
      await signOut();
    } catch {
      setSignOutError('Could not sign out. Please try again.');
      setSignOutBusy(false);
    }
  }

  function showSignOut() {
    setSignOutError('');
    setSignOutVisible(true);
  }

  return (
    <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={[styles.safe, { backgroundColor: colors.canvas }]}>
      <View style={styles.layout}>
        {desktop ? (
          <View style={[styles.sidebar, { borderRightColor: '#23364A' }]}>
            <Brand />
            <View style={styles.navigation} accessibilityRole="tablist" accessibilityLabel="Admin navigation">
              <Text style={styles.navGroup}>Analytics</Text>
              {analytics.map((id) => <NavItem key={id} id={id} selected={section === id} onPress={() => navigate(id)} desktop />)}
              <Text style={[styles.navGroup, styles.secondGroup]}>Workflows</Text>
              {workflows.map((id) => <NavItem key={id} id={id} selected={section === id} onPress={() => navigate(id)} desktop />)}
            </View>
            <View style={styles.sidebarFooter}>
              <Pressable accessibilityRole="button" onPress={showSignOut} style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [styles.signOut, (pressed || hovered) && styles.signOutHover]}>
                <Text style={styles.signOutIcon} aria-hidden>↪</Text>
                <Text style={styles.sideSignOut}>Sign out</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        <View style={styles.workspace}>
          <View style={[styles.header, { backgroundColor: colors.surface, borderBottomColor: colors.line }, desktop && styles.headerWide]}>
            {desktop ? (
              <View style={styles.crumbs}>
                <Text style={[styles.crumb, { color: colors.inkMuted }]}>Administration</Text>
                <Text style={[styles.crumb, { color: colors.inkMuted }]} aria-hidden>/</Text>
                <Text style={[styles.crumbActive, { color: colors.ink }]}>{current.label}</Text>
              </View>
            ) : <Brand compact />}
            <View style={styles.account}>
              {desktop ? (
                <>
                  <View style={[styles.accountAvatar, { backgroundColor: colors.softTeal }]}>
                    <Text style={[styles.accountInitial, { color: colors.tealDark }]}>{initials}</Text>
                  </View>
                  <View style={styles.accountCopy}>
                    <Text numberOfLines={1} style={[styles.accountName, { color: colors.ink }]}>{name}</Text>
                    <Text style={[styles.accountRole, { color: colors.inkMuted }]}>Administrator</Text>
                  </View>
                </>
              ) : <AdminAction label="Sign out" onPress={showSignOut} />}
            </View>
          </View>

          {!desktop ? (
            <View style={[styles.mobileNavigation, { borderBottomColor: colors.line, backgroundColor: colors.surface }]}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.mobileLinks}>
                <View style={styles.mobileLinks} accessibilityRole="tablist" accessibilityLabel="Admin navigation">
                  {[...analytics, ...workflows].map((id) => <NavItem key={id} id={id} selected={section === id} onPress={() => navigate(id)} />)}
                </View>
              </ScrollView>
            </View>
          ) : null}

          <ScrollView
            ref={scroll}
            style={styles.scroll}
            contentContainerStyle={[styles.content, desktop && styles.contentWide]}
            keyboardShouldPersistTaps="handled"
            refreshControl={Platform.OS === 'web' ? undefined : <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={colors.tealDark} />}
          >
            <View style={[styles.pageHeading, section === 'overview' && styles.hero]}>
              {section === 'overview' ? (
                <View aria-hidden style={styles.heroDecoration}>
                  <View style={styles.heroRing} />
                  <View style={[styles.heroRing, styles.heroRingInner]} />
                </View>
              ) : null}
              <View style={styles.headingCopy}>
                <Text accessibilityRole="header" style={[styles.heading, { color: section === 'overview' ? '#F5FAFE' : colors.ink }, desktop && styles.headingWide]}>{current.title}</Text>
                <Text style={[styles.subtitle, { color: section === 'overview' ? '#B6D5DF' : colors.inkMuted }]}>{current.description}</Text>
              </View>
              <AdminAction label={refreshing ? 'Refreshing…' : 'Refresh data'} onPress={() => void refresh()} disabled={refreshing} />
            </View>

            {reporting ? (
              <AdminDateControls period={period} onPeriodChange={setPeriod} customStart={customStart} customEnd={customEnd} onStartChange={setCustomStart} onEndChange={setCustomEnd} range={range} />
            ) : null}

            {section === 'overview' ? (
              <AdminOverviewContent
                overview={overview}
                branches={branches}
                ready={range.ready}
                filtered={Boolean(filters.agentId || filters.treatment)}
                onViewBranches={() => navigate('branches')}
                onViewCommissions={() => navigate('commissions')}
              />
            ) : null}

            {section === 'branches' ? (
              <AdminBranchControls
                agents={agents}
                treatment={treatment}
                onTreatmentChange={setTreatment}
                agentSearch={agentSearch}
                agentId={agentId}
                onAgentSearchChange={(value) => { setAgentSearch(value); setAgentId(''); }}
                onAgentSelect={(id, label) => { setAgentId(id); setAgentSearch(label); }}
                onClear={() => { setTreatment(''); setAgentId(''); setAgentSearch(''); }}
              />
            ) : null}

            {visited.includes('branches') ? <View style={section !== 'branches' && styles.hidden}><AdminBranches query={branches} ready={range.ready} /></View> : null}
            {visited.includes('referrals') ? <View style={section !== 'referrals' && styles.hidden}><AdminReferrals /></View> : null}
            {visited.includes('wallets') ? <View style={section !== 'wallets' && styles.hidden}><AdminWallets /></View> : null}
            {visited.includes('commissions') ? <View style={section !== 'commissions' && styles.hidden}><AdminCommissions /></View> : null}
          </ScrollView>
        </View>
      </View>

      <Modal visible={signOutVisible} transparent animationType="fade" onRequestClose={() => { if (!signOutBusy) setSignOutVisible(false); }}>
        <View style={styles.dialogBackdrop}>
          <AdminPanel title="Sign out of Kezza Admin?" description="You’ll need to sign in again to access the portal." style={styles.dialog}>
            {signOutError ? <Text accessibilityRole="alert" style={{ color: colors.red }}>{signOutError}</Text> : null}
            <View style={styles.dialogActions}>
              <AdminAction label="Cancel" onPress={() => setSignOutVisible(false)} disabled={signOutBusy} />
              <AdminAction label={signOutBusy ? 'Signing out…' : 'Sign out'} onPress={() => void confirmSignOut()} primary disabled={signOutBusy} />
            </View>
          </AdminPanel>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function Brand({ compact }: { compact?: boolean }) {
  const colors = useAppColors();
  return (
    <View style={[styles.brand, compact && styles.brandCompact]}>
      <View style={styles.brandIcon}><Text aria-hidden style={styles.brandLetter}>K</Text></View>
      <View>
        <Text style={[styles.brandWord, { color: compact ? colors.ink : '#F7FCFF' }]}>Kezza</Text>
        <Text style={[styles.brandSub, { color: compact ? colors.inkMuted : '#ADC0D2' }]}>Admin portal</Text>
      </View>
    </View>
  );
}

function NavItem({ id, selected, onPress, desktop }: { id: Section; selected: boolean; onPress: () => void; desktop?: boolean }) {
  const colors = useAppColors();
  const item = sections[id];
  const foreground = desktop ? selected ? '#E3FAFB' : '#B7C8D9' : selected ? colors.tealDark : colors.inkMuted;
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      aria-selected={selected}
      onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.navItem,
        desktop && styles.sideItem,
        selected && (desktop ? styles.sideSelected : { backgroundColor: colors.softTeal, borderColor: colors.tealDark }),
        !selected && (hovered || pressed) && { backgroundColor: desktop ? '#1B2B3D' : colors.canvas },
        pressed && styles.pressed,
      ]}
    >
      <Text aria-hidden style={[styles.navIcon, { color: selected && desktop ? '#89E3E6' : foreground }]}>{item.icon}</Text>
      <Text style={[styles.navText, { color: foreground }]}>{item.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  startup: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  safe: { flex: 1 },
  layout: { flex: 1, flexDirection: 'row', minHeight: 0 },
  sidebar: { width: 218, backgroundColor: '#101D2D', borderRightWidth: 1, padding: 16, gap: 25 },
  brand: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9, paddingHorizontal: 7, gap: 10 },
  brandCompact: { padding: 0, paddingHorizontal: 0, paddingVertical: 0 },
  brandIcon: { width: 37, height: 37, borderRadius: 11, backgroundColor: '#A4EEF0', alignItems: 'center', justifyContent: 'center' },
  brandLetter: { color: '#0E3546', fontWeight: '900', fontSize: 21 },
  brandWord: { fontSize: 18, fontWeight: '900', letterSpacing: -0.45 },
  brandSub: { fontSize: 11, lineHeight: 15, fontWeight: '600' },
  navigation: { gap: 6, flex: 1 },
  navGroup: { color: '#93A9BD', paddingLeft: 10, fontSize: 10, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 1.1, marginBottom: 2 },
  secondGroup: { marginTop: 16 },
  navItem: { minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 9, borderRadius: 8, borderWidth: 1, borderColor: 'transparent' },
  sideItem: { minHeight: 43, paddingHorizontal: 10 },
  sideSelected: { backgroundColor: '#1D3E4E', borderColor: '#31596A' },
  navIcon: { width: 17, textAlign: 'center', fontSize: 17, fontWeight: '700' },
  navText: { fontSize: 13, fontWeight: '700' },
  pressed: { opacity: 0.72 },
  sidebarFooter: { borderTopWidth: 1, borderTopColor: '#283C51', paddingTop: 10 },
  signOut: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 40, paddingHorizontal: 10, borderRadius: 8 },
  signOutHover: { backgroundColor: '#1B2B3D' },
  signOutIcon: { color: '#B5CADB', fontSize: 16 },
  sideSignOut: { color: '#B5CADB', fontSize: 13, fontWeight: '700' },
  workspace: { flex: 1, minWidth: 0, minHeight: 0 },
  header: { minHeight: 62, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 8, borderBottomWidth: 1 },
  headerWide: { paddingHorizontal: 26 },
  crumbs: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  crumb: { fontSize: 13, fontWeight: '600' },
  crumbActive: { fontSize: 13, fontWeight: '800' },
  account: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  accountAvatar: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  accountInitial: { fontSize: 12, fontWeight: '900' },
  accountCopy: { maxWidth: 160 },
  accountName: { fontSize: 13, fontWeight: '800' },
  accountRole: { fontSize: 11 },
  mobileNavigation: { borderBottomWidth: 1 },
  mobileLinks: { flexDirection: 'row', gap: 5, paddingVertical: 4, paddingHorizontal: 5 },
  scroll: { flex: 1 },
  content: { padding: 14, paddingBottom: 32, gap: 14 },
  contentWide: { padding: 25, paddingBottom: 40 },
  pageHeading: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingVertical: 3 },
  hero: {
    backgroundColor: '#132B42', borderRadius: 18, overflow: 'hidden', padding: 19, paddingVertical: 22,
    ...Platform.select({
      web: { backgroundImage: 'linear-gradient(110deg, #102237 5%, #163C51 60%, #185366 100%)' },
      default: { experimental_backgroundImage: 'linear-gradient(110deg, #102237 5%, #163C51 60%, #185366 100%)' },
    }),
  },
  heroDecoration: { position: 'absolute', width: 230, height: 230, right: -51, top: -74, alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' },
  heroRing: { position: 'absolute', width: 230, height: 230, borderRadius: 115, borderWidth: 1, borderColor: 'rgba(170, 237, 242, 0.17)' },
  heroRingInner: { width: 184, height: 184, borderRadius: 92 },
  headingCopy: { flexGrow: 1, flexShrink: 1, gap: 5 },
  heading: { fontSize: 24, lineHeight: 30, letterSpacing: -0.7, fontWeight: '900' },
  headingWide: { fontSize: 30, lineHeight: 36, letterSpacing: -1 },
  subtitle: { fontSize: 13, lineHeight: 20 },
  hidden: { display: 'none' },
  dialogBackdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 18, backgroundColor: 'rgba(7, 17, 29, 0.68)' },
  dialog: { width: '100%', maxWidth: 420 },
  dialogActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 },
});
