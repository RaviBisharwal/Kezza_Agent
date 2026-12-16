import { LinearGradient } from 'expo-linear-gradient';
import { Children, isValidElement, useEffect, useState, type PropsWithChildren, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon, type IconName } from '@/components/Icon';
import { Reveal } from '@/components/Reveal';
import { KezzaBrand } from '@/components/KezzaBrand';
import { BackBar, goBack, PageHeading } from '@/components/Screen';
import { Radius, Space, useAppColors, type ThemeColors } from '@/constants/theme';

// Entrance order: the card, then the brand and heading, then each form row in turn.
const ROW_DELAY = 170;
const ROW_STAGGER = 45;
const MAX_STAGGERED_ROWS = 6;

/**
 * Sign-in screens. Phones get a full-screen page as in the design reference; wider screens keep a centred card.
 * `hero` replaces the centred heading (the login banner); `icon` sits above the heading.
 */
export function AuthLayout({ title, description, backLabel, illustration, hero, icon, variant = 'light', children }: PropsWithChildren<{
  title: string;
  description?: string;
  backLabel?: string;
  illustration?: ReactNode;
  hero?: ReactNode;
  icon?: IconName;
  variant?: 'light' | 'admin';
}>) {
  const colors = useAppColors();
  const { width } = useWindowDimensions();
  const desktop = width >= 760;
  const administrator = variant === 'admin';
  const styles = createStyles(colors);
  // Rows that mount after the first frame, such as an error notice, ease in without waiting their turn.
  const [entering, setEntering] = useState(true);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntering(false));
    return () => cancelAnimationFrame(frame);
  }, []);

  const page = (
    <SafeAreaView style={[styles.screen, !desktop && !administrator && styles.mobileScreen, administrator && styles.adminScreen]}>
      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={[styles.content, desktop ? styles.desktopContent : styles.mobileContent]}>
        <Reveal
          offset={16}
          duration={320}
          style={[styles.panel, desktop ? styles.desktopPanel : styles.mobilePanel, administrator && (desktop ? styles.adminPanel : styles.adminMobilePanel)]}
        >
          {!administrator && backLabel && desktop ? <BackBar label={backLabel} /> : null}
          <View style={[styles.brand, !desktop && styles.mobileBrand]}>
            <View style={styles.brandRow}>
              {/* On phones the back arrow shares the logo row, as in the design reference. */}
              {!administrator && backLabel && !desktop ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Go back: ${backLabel}`}
                  hitSlop={6}
                  onPress={() => goBack()}
                  style={({ pressed }) => [styles.backIcon, pressed && styles.backIconPressed]}
                >
                  <Icon name="arrow-left" size={22} color={colors.ink} />
                </Pressable>
              ) : null}
              <Reveal delay={80} duration={380} offset={0} scaleFrom={0.7}>
                <KezzaBrand inverse={administrator} />
              </Reveal>
            </View>
            <Reveal delay={130} offset={8} style={styles.heading}>
              {hero ?? (
                <View style={styles.headingStack}>
                  {icon ? (
                    <View style={[styles.icon, administrator && styles.adminIcon]}>
                      <Icon name={icon} size={26} color={administrator ? colors.onCard : colors.tealDark} />
                    </View>
                  ) : null}
                  <PageHeading title={title} subtitle={description} centered inverse={administrator} />
                </View>
              )}
            </Reveal>
          </View>
          {illustration ? <View style={styles.illustration}>{illustration}</View> : null}
          <View style={[styles.form, !desktop && styles.mobileForm, administrator && styles.adminForm, desktop && styles.desktopForm]}>
            {Children.toArray(children).map((row, index) => (
              <Reveal
                key={isValidElement(row) && row.key !== null ? row.key : index}
                delay={entering ? ROW_DELAY + Math.min(index, MAX_STAGGERED_ROWS) * ROW_STAGGER : 0}
                duration={260}
                offset={8}
              >
                {row}
              </Reveal>
            ))}
            {administrator && backLabel ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Go back: ${backLabel}`}
                hitSlop={8}
                onPress={() => goBack()}
                style={({ pressed }) => [styles.adminBack, pressed && styles.adminBackPressed]}
              >
                <Icon name="chevron-left" size={20} color={colors.onCard} />
                <Text style={styles.adminBackLabel}>{backLabel}</Text>
              </Pressable>
            ) : null}
          </View>
        </Reveal>
      </ScrollView>
    </SafeAreaView>
  );

  if (!administrator) return page;
  return <LinearGradient colors={colors.heroGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.gradient}>{page}</LinearGradient>;
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    gradient: { flex: 1 },
    screen: { flex: 1, backgroundColor: colors.canvas },
    mobileScreen: { backgroundColor: colors.surface },
    adminScreen: { backgroundColor: 'transparent' },
    content: { flexGrow: 1, alignItems: 'center' },
    mobileContent: { padding: 0 },
    desktopContent: { justifyContent: 'center', padding: Space.xxxl },
    panel: { width: '100%', maxWidth: 480, backgroundColor: colors.surface, overflow: 'hidden' },
    mobilePanel: { flexGrow: 1 },
    desktopPanel: { borderWidth: 1, borderColor: colors.line, borderRadius: Radius.panel + 8 },
    adminPanel: { backgroundColor: 'rgba(255,255,255,0.06)', borderColor: 'rgba(255,255,255,0.16)' },
    adminMobilePanel: { backgroundColor: 'transparent' },
    brand: { alignItems: 'center', gap: Space.xl, padding: Space.xl, paddingTop: Space.xxl },
    mobileBrand: { paddingTop: Space.xl, paddingBottom: Space.md },
    brandRow: { alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', minHeight: 44 },
    backIcon: { position: 'absolute', left: -Space.sm, top: '50%', marginTop: -22, width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
    backIconPressed: { backgroundColor: colors.subtle },
    heading: { width: '100%' },
    headingStack: { alignItems: 'center', gap: Space.md },
    icon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.softTeal },
    adminIcon: { backgroundColor: 'rgba(255,255,255,0.12)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)' },
    illustration: { marginHorizontal: Space.sm, borderRadius: Radius.panel, overflow: 'hidden' },
    form: { gap: Space.lg, padding: Space.xl, justifyContent: 'center', backgroundColor: colors.surface },
    mobileForm: { paddingTop: Space.md },
    adminForm: { backgroundColor: 'transparent' },
    desktopForm: { paddingHorizontal: Space.xxxl, paddingBottom: Space.xxxl },
    adminBack: { flexDirection: 'row', alignItems: 'center', alignSelf: 'center', gap: Space.xs, paddingVertical: Space.sm, paddingHorizontal: Space.md, borderRadius: Radius.control },
    adminBackPressed: { backgroundColor: 'rgba(255,255,255,0.12)' },
    adminBackLabel: { color: colors.onCard, fontSize: 15, fontWeight: '700' },
  });
}
