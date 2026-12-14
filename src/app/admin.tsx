import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Easing,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ScrollViewInstance,
  type ViewInstance,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DarkColors, Radius, Space, useAppColors } from '@/constants/theme';
import { Icon, type IconName } from '@/components/Icon';
import { KezzaBrand } from '@/components/KezzaBrand';
import { AdminAgentPoints } from '@/features/admin/AdminAgentPoints';
import { AdminCommissions, AdminWallets } from '@/features/admin/AdminFinancialSections';
import { ClinicalOperations, useClinicalScope } from '@/features/admin/ClinicalOperations';
import { AdminOverviewContent } from '@/features/admin/AdminOverviewContent';
import { AdminProfilePanel } from '@/features/admin/AdminProfilePanel';
import { AdminBranchControls, AdminDateControls, getReportDates, type ReportPeriod } from '@/features/admin/AdminReportControls';
import { AdminBranches, AdminReferrals } from '@/features/admin/AdminReportingSections';
import { AdminAction, AdminPanel } from '@/features/admin/AdminUI';
import { ADMIN_LIVE_REFRESH_MS, useAdminAgents, useAdminOverview, useBranchFinancials } from '@/features/admin/hooks';
import { currentReferralDate } from '@/features/referrals/dates';
import { queryClient } from '@/lib/query-client';
import { useAuthStore, type AgentUser } from '@/store/auth-store';

const sections = {
  overview: { label: 'Dashboard', icon: 'bar-chart-2', title: 'Admin dashboard', description: 'Clinic referrals, conversions, and verified revenue.' },
  branches: { label: 'Branches', icon: 'map-pin', title: 'Branch performance', description: 'Referral activity and verified revenue by location.' },
  referrals: { label: 'Referrals', icon: 'share-2', title: 'Referral tracking', description: 'Manage referral records, visits, and treatment payments.' },
  wallets: { label: 'Patient wallets', icon: 'wallet', title: 'Patient wallets', description: 'Review payment history, Kezza Coin balances, and credits waiting for signup.' },
  commissions: { label: 'Commissions', icon: 'rupee', title: 'Commission approvals', description: 'Review treatment payments and approve agent commissions.' },
  agentPoints: { label: 'Agent points', icon: 'award', title: 'Agent point cycles', description: 'Track each agent’s 1,00,000-point cycle, add reward points, and reset cycles when needed.' },
  clinical: { label: 'Clinic scheduling', icon: 'calendar', title: 'Clinic scheduling', description: 'Manage doctor schedules and patient appointments in your assigned clinics.' },
} as const satisfies Record<string, { label: string; icon: IconName; title: string; description: string }>;

type Section = keyof typeof sections;
type AdminOverlay = 'menu' | 'profile' | 'signOut' | 'menuSignOut';
const analytics: Section[] = ['overview', 'branches'];
const workflows: Section[] = ['referrals', 'wallets', 'commissions', 'agentPoints'];

export default function AdminScreen() {
  const colors = useAppColors();
  const user = useAuthStore((state) => state.user);
  const isHydrated = useAuthStore((state) => state.isHydrated);

  if (!isHydrated || user?.role !== 'admin') {
    return <View style={[styles.startup, { backgroundColor: colors.canvas }]}><ActivityIndicator color={colors.tealDark} accessibilityLabel="Loading admin portal" /></View>;
  }

  return <AdminWorkspace key={user.id} user={user} />;
}

function AdminWorkspace({ user }: { user: AgentUser }) {
  const colors = useAppColors();
  const { width, fontScale } = useWindowDimensions();
  const desktop = width >= 920;
  const compactHeader = !desktop && width < 430 * Math.max(1, fontScale);
  const scroll = useRef<ScrollViewInstance>(null);
  const refreshingRef = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const [section, setSection] = useState<Section>('overview');
  const [visited, setVisited] = useState<Section[]>(['overview']);
  const [overlay, setOverlay] = useState<AdminOverlay | null>(null);
  const signOutDialog = useRef<ViewInstance>(null);
  const [signOutBusy, setSignOutBusy] = useState(false);
  const [signOutError, setSignOutError] = useState('');
  const [accountFocused, setAccountFocused] = useState(false);
  const signOut = useAuthStore((state) => state.signOut);
  const clinicalScope = useClinicalScope();
  const clinicalAllowed = clinicalScope.isSuccess;

  const [period, setPeriod] = useState<ReportPeriod>('month');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [treatment, setTreatment] = useState('');
  const [agentSearch, setAgentSearch] = useState('');
  const [agentId, setAgentId] = useState('');
  const reporting = section === 'overview' || section === 'branches';
  const [today, setToday] = useState(currentReferralDate);
  useEffect(() => {
    if (!reporting) return;
    const timer = setInterval(() => setToday(currentReferralDate()), ADMIN_LIVE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [reporting]);
  const range = getReportDates(period, customStart, customEnd, today);
  const filters = { ...range, agentId: section === 'branches' ? agentId || undefined : undefined, treatment: section === 'branches' ? treatment.trim() || undefined : undefined, live: reporting };
  const overview = useAdminOverview({ ...range, live: section === 'overview' });
  const branches = useBranchFinancials(filters);
  const agents = useAdminAgents(visited.includes('branches'));
  const current = sections[section];
  const name = user.fullName.trim() || 'Administrator';
  const initials = name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  const showingSignOut = overlay === 'signOut' || overlay === 'menuSignOut';

  useEffect(() => {
    if (!showingSignOut || Platform.OS !== 'web') return;
    const frame = requestAnimationFrame(() => signOutDialog.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [showingSignOut]);

  function navigate(next: Section) {
    if (next === section) return;
    if (next === 'overview' || next === 'branches') setToday(currentReferralDate());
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
    setOverlay(overlay === 'menu' ? 'menuSignOut' : 'signOut');
  }

  function closeOverlay() {
    if (signOutBusy) return;
    setOverlay(overlay === 'menuSignOut' && !desktop ? 'menu' : null);
  }

  function selectMenuSection(next: Section) {
    closeOverlay();
    navigate(next);
  }

  return (
    <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={[styles.safe, { backgroundColor: colors.canvas }]}>
      <View style={styles.layout}>
        {desktop ? (
          <View style={[styles.sidebar, { backgroundColor: colors.sidebar }]}>
            <Brand sidebar />
            <ScrollView style={styles.sidebarScroll} keyboardShouldPersistTaps="handled">
              <AdminNavigation section={section} onSelect={navigate} clinicalAllowed={clinicalAllowed} />
            </ScrollView>
            <AdminSignOutAction onPress={showSignOut} />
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
            ) : (
              <View style={styles.headerStart}>
                <AdminMenuButton expanded={overlay === 'menu'} onPress={() => setOverlay('menu')} />
                <Brand />
              </View>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open administrator profile for ${name}`}
              accessibilityState={{ expanded: overlay === 'profile' }}
              onPress={() => setOverlay('profile')}
              onFocus={() => setAccountFocused(true)}
              onBlur={() => setAccountFocused(false)}
              style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                styles.account,
                (pressed || hovered) && { backgroundColor: colors.subtle },
                accountFocused && { borderColor: colors.focus },
              ]}
            >
              <View aria-hidden style={[styles.accountAvatar, { backgroundColor: colors.softTeal }]}>
                <Text style={[styles.accountInitial, { color: colors.tealDark }]}>{initials}</Text>
              </View>
              {!compactHeader ? (
                <View style={styles.accountCopy}>
                  <Text numberOfLines={1} style={[styles.accountName, { color: colors.ink }]}>{name}</Text>
                  {desktop ? <Text style={[styles.accountRole, { color: colors.inkMuted }]}>Administrator</Text> : null}
                </View>
              ) : null}
              <Text aria-hidden style={[styles.accountChevron, { color: colors.inkMuted }]}>⌄</Text>
            </Pressable>
          </View>

          <ScrollView
            ref={scroll}
            style={styles.scroll}
            contentContainerStyle={[styles.content, desktop && styles.contentWide]}
            keyboardShouldPersistTaps="handled"
            refreshControl={Platform.OS === 'web' ? undefined : <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={colors.tealDark} />}
          >
            <View style={styles.pageHeading}>
              <View style={styles.headingCopy}>
                <Text accessibilityRole="header" style={[styles.heading, { color: colors.ink }, desktop && styles.headingWide]}>{current.title}</Text>
                <Text style={[styles.subtitle, { color: colors.inkMuted }]}>{current.description}</Text>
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
            {visited.includes('referrals') ? <View style={section !== 'referrals' && styles.hidden}><AdminReferrals active={section === 'referrals'} /></View> : null}
            {visited.includes('wallets') ? <View style={section !== 'wallets' && styles.hidden}><AdminWallets active={section === 'wallets'} /></View> : null}
            {visited.includes('commissions') ? <View style={section !== 'commissions' && styles.hidden}><AdminCommissions active={section === 'commissions'} /></View> : null}
            {section === 'agentPoints' ? <AdminAgentPoints onScrollTop={() => scroll.current?.scrollTo({ y: 0, animated: false })} /> : null}
            {section === 'clinical' ? <ClinicalOperations /> : null}
          </ScrollView>
        </View>
      </View>

      <Modal
        visible={overlay !== null}
        transparent
        animationType="none"
        onRequestClose={closeOverlay}
        accessibilityLabel={showingSignOut ? 'Confirm sign out' : overlay === 'menu' ? 'Admin menu' : 'Administrator profile'}
      >
        {overlay === 'menu' ? (
          <AdminNavigationDrawer section={section} onSelect={selectMenuSection} clinicalAllowed={clinicalAllowed} onClose={closeOverlay} onSignOut={showSignOut} />
        ) : overlay === 'profile' ? (
          <AdminProfilePanel user={user} name={name} initials={initials} onClose={closeOverlay} />
        ) : showingSignOut ? (
          <View style={[styles.dialogBackdrop, { backgroundColor: colors.scrim }]}>
            <View ref={signOutDialog} tabIndex={-1} accessibilityViewIsModal accessibilityLabel="Confirm sign out" style={styles.dialog}>
              <AdminPanel title="Sign out of Kezza Admin?" description="You’ll need to sign in again to access the portal.">
                {signOutError ? <Text accessibilityRole="alert" style={{ color: colors.red }}>{signOutError}</Text> : null}
                <View style={styles.dialogActions}>
                  <AdminAction label="Cancel" onPress={closeOverlay} disabled={signOutBusy} />
                  <AdminAction label={signOutBusy ? 'Signing out…' : 'Sign out'} onPress={() => void confirmSignOut()} primary disabled={signOutBusy} />
                </View>
              </AdminPanel>
            </View>
          </View>
        ) : null}
      </Modal>
    </SafeAreaView>
  );
}

function Brand({ sidebar }: { sidebar?: boolean }) {
  return (
    <View style={[styles.brand, sidebar && styles.sidebarBrand]}>
      <KezzaBrand inverse={sidebar} compact />
    </View>
  );
}

type NavigationProps = { section: Section; onSelect: (section: Section) => void; clinicalAllowed: boolean };

function AdminMenuButton({ expanded, onPress }: { expanded: boolean; onPress: () => void }) {
  const colors = useAppColors();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Open admin menu"
      accessibilityState={{ expanded }}
      onPress={onPress}
      style={({ pressed, focused }: { pressed: boolean; focused?: boolean }) => [
        styles.menuButton,
        { borderColor: focused ? colors.focus : colors.inputLine },
        pressed && { backgroundColor: colors.subtle },
      ]}
    >
      <View aria-hidden style={styles.menuGlyph}>
        <View style={[styles.menuLine, { backgroundColor: colors.ink }]} />
        <View style={[styles.menuLine, { backgroundColor: colors.ink }]} />
        <View style={[styles.menuLine, { backgroundColor: colors.ink }]} />
      </View>
    </Pressable>
  );
}

function AdminNavigationDrawer({ section, onSelect, clinicalAllowed, onClose, onSignOut }: NavigationProps & {
  onClose: () => void;
  onSignOut: () => void;
}) {
  const colors = useAppColors();
  const closeButton = useRef<ViewInstance>(null);
  const [progress] = useState(() => new Animated.Value(0));
  const tint = colors === DarkColors ? 'rgba(18, 31, 50, 0.82)' : 'rgba(21, 38, 65, 0.80)';

  useEffect(() => {
    let active = true;
    const reveal = (reduceMotion: boolean) => {
      if (!active) return;
      if (reduceMotion) progress.setValue(1);
      else Animated.timing(progress, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: Platform.OS !== 'web',
      }).start();
    };
    void AccessibilityInfo.isReduceMotionEnabled().then(reveal, () => reveal(true));
    const focusFrame = Platform.OS === 'web' ? requestAnimationFrame(() => closeButton.current?.focus()) : null;
    return () => {
      active = false;
      progress.stopAnimation();
      if (focusFrame !== null) cancelAnimationFrame(focusFrame);
    };
  }, [progress]);

  return (
    <View style={styles.drawerOverlay}>
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim, opacity: progress }]}
      />
      <Animated.View style={[styles.drawer, {
        backgroundColor: Platform.OS === 'web' ? tint : colors.sidebar,
        borderColor: colors.sidebarLine,
        transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [-28, 0] }) }],
        ...Platform.select({ web: { backdropFilter: 'blur(16px) saturate(1.15)' } }),
      }]}>
        <SafeAreaView accessibilityViewIsModal style={styles.drawerSafe}>
          <View style={[styles.drawerHeading, { borderBottomColor: colors.sidebarLine }]}>
            <Text accessibilityRole="header" style={[styles.drawerTitle, { color: colors.sidebarInk }]}>Navigation</Text>
            <Pressable
              ref={closeButton}
              accessibilityRole="button"
              accessibilityLabel="Close admin menu"
              onPress={onClose}
              style={({ pressed, hovered, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => [
                styles.menuButton,
                { borderColor: focused ? colors.sidebarActiveInk : colors.sidebarLine },
                (pressed || hovered) && { backgroundColor: colors.sidebarHover },
              ]}
            >
              <Text aria-hidden style={[styles.closeGlyph, { color: colors.sidebarInk }]}>×</Text>
            </Pressable>
          </View>
          <ScrollView style={styles.drawerScroll} contentContainerStyle={styles.drawerContent} keyboardShouldPersistTaps="handled">
            <AdminNavigation section={section} onSelect={onSelect} clinicalAllowed={clinicalAllowed} />
          </ScrollView>
          <View style={styles.drawerFooter}><AdminSignOutAction onPress={onSignOut} /></View>
        </SafeAreaView>
      </Animated.View>
      <Pressable accessible={false} aria-hidden tabIndex={-1} style={StyleSheet.absoluteFill} onPress={onClose} />
    </View>
  );
}

function AdminSignOutAction({ onPress }: { onPress: () => void }) {
  const colors = useAppColors();
  const [focused, setFocused] = useState(false);

  return (
    <View style={[styles.sidebarFooter, { borderTopColor: colors.sidebarLine }]}>
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
          styles.signOut,
          (pressed || hovered) && { backgroundColor: colors.sidebarHover },
          focused && { borderColor: colors.sidebarActiveInk },
        ]}
      >
        <View aria-hidden style={styles.signOutIcon}>
          <Icon name="log-out" size={18} color={colors.sidebarMuted} />
        </View>
        <Text style={[styles.sideSignOut, { color: colors.sidebarInk }]}>Sign out</Text>
      </Pressable>
    </View>
  );
}

function AdminNavigation({ section, onSelect, clinicalAllowed }: NavigationProps) {
  const colors = useAppColors();
  return (
    <View style={styles.navigation} role="navigation" accessibilityLabel="Admin navigation">
      <Text style={[styles.navGroup, { color: colors.sidebarMuted }]}>Analytics</Text>
      {analytics.map((id) => <NavItem key={id} id={id} selected={section === id} onPress={() => onSelect(id)} />)}
      <Text style={[styles.navGroup, styles.secondGroup, { color: colors.sidebarMuted, borderTopColor: colors.sidebarLine }]}>Workflows</Text>
      {workflows.map((id) => <NavItem key={id} id={id} selected={section === id} onPress={() => onSelect(id)} />)}
      {clinicalAllowed ? <NavItem id="clinical" selected={section === 'clinical'} onPress={() => onSelect('clinical')} /> : null}
    </View>
  );
}

function NavItem({ id, selected, onPress }: { id: Section; selected: boolean; onPress: () => void }) {
  const colors = useAppColors();
  const [focused, setFocused] = useState(false);
  const item = sections[id];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      aria-current={selected ? 'page' : undefined}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.navItem,
        selected && { backgroundColor: colors.sidebarActive },
        !selected && (hovered || pressed) && { backgroundColor: colors.sidebarHover },
        focused && { borderColor: colors.sidebarActiveInk },
        pressed && styles.pressed,
      ]}
    >
      <View aria-hidden style={styles.navIcon}>
        <Icon name={item.icon} size={18} color={selected ? colors.sidebarActiveInk : colors.sidebarMuted} />
      </View>
      <Text style={[styles.navText, selected && styles.selectedText, { color: selected ? colors.sidebarActiveInk : colors.sidebarInk }]}>{item.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  startup: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  safe: { flex: 1 },
  layout: { flex: 1, flexDirection: 'row', minHeight: 0 },
  sidebar: { width: 228, minHeight: 0, flexShrink: 0, paddingHorizontal: 12, paddingVertical: 14, gap: 14 },
  sidebarScroll: { flex: 1, minHeight: 0 },
  brand: { flexDirection: 'row', alignItems: 'center', minWidth: 0, flexShrink: 1 },
  sidebarBrand: { paddingHorizontal: 8, paddingVertical: 2, flexShrink: 0 },
  navigation: { gap: 3 },
  navGroup: { paddingHorizontal: 10, fontSize: 11, fontWeight: '600', letterSpacing: 0.45, textTransform: 'uppercase', marginBottom: 4 },
  secondGroup: { marginTop: 9, paddingTop: 11, borderTopWidth: StyleSheet.hairlineWidth },
  navItem: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 5, borderWidth: 1, borderRadius: Radius.control, borderColor: 'transparent' },
  navIcon: { width: 20, alignItems: 'center' },
  navText: { flex: 1, minWidth: 0, fontSize: 13, lineHeight: 18, fontWeight: '500' },
  selectedText: { fontWeight: '700' },
  pressed: { opacity: 0.72 },
  sidebarFooter: { borderTopWidth: 1, paddingTop: 6, flexShrink: 0 },
  signOut: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingHorizontal: 10, borderRadius: 6, borderWidth: 1, borderColor: 'transparent' },
  signOutIcon: { width: 20, alignItems: 'center' },
  sideSignOut: { flexShrink: 1, fontSize: 13, fontWeight: '600' },
  workspace: { flex: 1, minWidth: 0, minHeight: 0 },
  header: { minHeight: 56, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 6, borderBottomWidth: 1 },
  headerWide: { minHeight: 60, paddingHorizontal: 24 },
  headerStart: { flexDirection: 'row', alignItems: 'center', gap: Space.sm, flex: 1, minWidth: 0 },
  crumbs: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, flex: 1, minWidth: 0 },
  crumb: { fontSize: 13, fontWeight: '600' },
  crumbActive: { minWidth: 0, flexShrink: 1, fontSize: 13, fontWeight: '600' },
  account: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, minWidth: 0, flexShrink: 1, paddingHorizontal: 4, borderRadius: 6, borderWidth: 1, borderColor: 'transparent' },
  accountAvatar: { width: 32, height: 32, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderRadius: 16 },
  accountInitial: { fontSize: 12, fontWeight: '700' },
  accountCopy: { maxWidth: 144, minWidth: 0, flexShrink: 1 },
  accountName: { fontSize: 13, fontWeight: '600' },
  accountRole: { fontSize: 11 },
  accountChevron: { fontSize: 14, lineHeight: 18, fontWeight: '700' },
  menuButton: { width: 44, height: 44, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderRadius: Radius.control, borderWidth: 1 },
  menuGlyph: { gap: 4 },
  menuLine: { width: 18, height: 2, borderRadius: 1 },
  closeGlyph: { fontSize: 24, lineHeight: 27 },
  drawerOverlay: { flex: 1, flexDirection: 'row', alignItems: 'flex-start' },
  drawer: { width: '86%', maxWidth: 284, maxHeight: '100%', minHeight: 0, zIndex: 1, borderEndWidth: 1, borderBottomEndRadius: Radius.panel, overflow: 'hidden', boxShadow: '8px 0 28px rgba(5, 12, 24, 0.18)' },
  drawerSafe: { flexShrink: 1, minHeight: 0 },
  drawerScroll: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  drawerHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: Space.sm, paddingHorizontal: Space.md, paddingVertical: 6, borderBottomWidth: 1 },
  drawerTitle: { flexShrink: 1, fontSize: 17, lineHeight: 23, fontWeight: '700' },
  drawerContent: { paddingHorizontal: Space.md, paddingVertical: Space.sm },
  drawerFooter: { paddingHorizontal: Space.md, paddingBottom: Space.sm, flexShrink: 0 },
  scroll: { flex: 1, minHeight: 0 },
  content: { padding: 14, paddingBottom: 32, gap: 12 },
  contentWide: { padding: 24, paddingBottom: 40, gap: 16 },
  pageHeading: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, paddingVertical: 2 },
  headingCopy: { flexGrow: 1, flexShrink: 1, flexBasis: 220, minWidth: 0, gap: 4 },
  heading: { fontSize: 25, lineHeight: 32, letterSpacing: -0.5, fontWeight: '700' },
  headingWide: { fontSize: 31, lineHeight: 39, letterSpacing: -0.7 },
  subtitle: { fontSize: 14, lineHeight: 20 },
  hidden: { display: 'none' },
  dialogBackdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 18 },
  dialog: { width: '100%', maxWidth: 420 },
  dialogActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 },
});
