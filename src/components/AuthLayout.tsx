import { Children, isValidElement, useEffect, useState, type PropsWithChildren, type ReactNode } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Reveal } from '@/components/Reveal';
import { KezzaBrand } from '@/components/KezzaBrand';
import { BackBar, PageHeading } from '@/components/Screen';
import { Radius, Space, useAppColors, type ThemeColors } from '@/constants/theme';

// Entrance order: the card, then the brand and heading, then each form row in turn.
const ROW_DELAY = 170;
const ROW_STAGGER = 45;
const MAX_STAGGERED_ROWS = 6;

export function AuthLayout({ title, description, backLabel, illustration, variant = 'light', children }: PropsWithChildren<{
  title: string;
  description?: string;
  backLabel?: string;
  illustration?: ReactNode;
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

  return (
    <SafeAreaView style={[styles.screen, administrator && styles.adminScreen]}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, desktop && styles.desktopContent]}>
        <Reveal offset={16} duration={320} style={[styles.panel, administrator && styles.adminPanel]}>
          {!administrator && backLabel ? <BackBar label={backLabel} /> : null}
          <View style={styles.brand}>
            <Reveal delay={80} duration={380} offset={0} scaleFrom={0.7}>
              <KezzaBrand inverse={administrator} />
            </Reveal>
            <Reveal delay={130} offset={8} style={styles.heading}>
              <PageHeading title={title} subtitle={description} centered inverse={administrator} />
            </Reveal>
          </View>
          {illustration ? <View style={styles.illustration}>{illustration}</View> : null}
          <View style={[styles.form, desktop && styles.desktopForm]}>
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
            {administrator && backLabel ? <BackBar label={backLabel} /> : null}
          </View>
        </Reveal>
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.canvas },
    adminScreen: { backgroundColor: colors.sidebar },
    content: { flexGrow: 1, alignItems: 'center', padding: Space.lg, paddingTop: Space.lg },
    desktopContent: { justifyContent: 'center', padding: Space.xxxl },
    panel: { width: '100%', maxWidth: 480, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: Radius.panel + 8, overflow: 'hidden' },
    adminPanel: { backgroundColor: colors.sidebar, borderColor: colors.sidebarLine },
    brand: { alignItems: 'center', gap: Space.xl, padding: Space.xl, paddingTop: Space.xxl },
    heading: { width: '100%' },
    illustration: { marginHorizontal: Space.sm, borderRadius: Radius.panel, overflow: 'hidden' },
    form: { gap: Space.lg, padding: Space.xl, justifyContent: 'center', backgroundColor: colors.surface },
    desktopForm: { paddingHorizontal: Space.xxxl, paddingBottom: Space.xxxl },
  });
}
