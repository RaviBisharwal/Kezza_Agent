import { useEffect, useState } from 'react';
import { Animated, Easing, Platform, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { Icon, type IconName } from '@/components/Icon';
import { useReduceMotion } from '@/lib/motion';
import { Radius, useAppColors, Space, type ThemeColors } from '@/constants/theme';

export function FormField({ label, value, onChangeText, placeholder, keyboardType, maxLength, autoComplete, autoCapitalize = 'none', multiline = false, editable = true, prefix, secureTextEntry = false, rightElement, compact = false, segments, leadingIcon, inverse = false, shake = 0 }: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  keyboardType?: 'default' | 'phone-pad' | 'number-pad' | 'email-address';
  maxLength?: number;
  autoComplete?: TextInputProps['autoComplete'];
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  multiline?: boolean;
  editable?: boolean;
  prefix?: string;
  secureTextEntry?: boolean;
  rightElement?: React.ReactNode;
  compact?: boolean;
  segments?: number;
  /** Line icon shown inside the start of the input. */
  leadingIcon?: IconName;
  /** Light label, for fields on the dark admin screen. */
  inverse?: boolean;
  /** Increase to shake the OTP boxes, e.g. after a wrong code. */
  shake?: number;
}) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const reduceMotion = useReduceMotion();
  const [focused, setFocused] = useState(false);
  const [prefixWidth, setPrefixWidth] = useState(51);
  const [offset] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!segments || !shake || reduceMotion) return;
    const nudge = (toValue: number) => Animated.timing(offset, { toValue, duration: 55, easing: Easing.linear, useNativeDriver: Platform.OS !== 'web', isInteraction: false });
    const animation = Animated.sequence([nudge(-8), nudge(8), nudge(-6), nudge(6), nudge(-3), nudge(0)]);
    animation.start();
    return () => animation.stop();
  }, [offset, reduceMotion, segments, shake]);

  return (
    <View style={styles.wrap}>
      <Text style={[styles.label, inverse && { color: colors.sidebarInk }]}>{label}</Text>
      <View style={styles.inputContainer}>
        {segments ? (
          <Animated.View aria-hidden pointerEvents="none" style={[styles.segments, { transform: [{ translateX: offset }] }]}>
            {Array.from({ length: segments }, (_, index) => (
              <OtpSegment
                key={index}
                digit={value[index] ?? ''}
                active={focused && index === Math.min(value.length, segments - 1)}
                reduceMotion={reduceMotion}
                styles={styles}
              />
            ))}
          </Animated.View>
        ) : null}
        {prefix ? (
          <View pointerEvents="none" style={styles.prefix} onLayout={(event) => setPrefixWidth(Math.ceil(event.nativeEvent.layout.width))}>
            <Text style={styles.prefixText}>{prefix}</Text>
          </View>
        ) : null}
        {leadingIcon && !prefix ? <View pointerEvents="none" style={styles.leadingIcon}><Icon name={leadingIcon} size={18} color={colors.inkMuted} /></View> : null}
        <TextInput
          accessibilityLabel={label}
          value={value}
          onChangeText={onChangeText}
          placeholder={segments ? undefined : placeholder}
          placeholderTextColor={colors.inkMuted}
          keyboardType={keyboardType}
          autoComplete={autoComplete}
          maxLength={maxLength}
          autoCapitalize={autoCapitalize}
          autoCorrect={false}
          caretHidden={Boolean(segments)}
          secureTextEntry={secureTextEntry}
          multiline={multiline}
          editable={editable}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          textAlignVertical={multiline ? 'top' : 'center'}
          style={[
            styles.input,
            compact && styles.compact,
            prefix ? { paddingLeft: prefixWidth + 13 } : null,
            leadingIcon && !prefix ? styles.inputWithLeadingIcon : null,
            rightElement ? styles.inputWithRightElement : null,
            multiline && styles.multiline,
            !editable && styles.readonly,
            segments ? styles.segmentInput : null,
          ]}
        />
        {rightElement ? <View style={styles.rightElement}>{rightElement}</View> : null}
        {/* The ring is its own view: on Android a box shadow that changes on a TextInput clears the input's padding. */}
        {segments ? null : <View aria-hidden pointerEvents="none" style={[styles.ring, focused && styles.ringFocused]} />}
      </View>
    </View>
  );
}

/** One OTP box. A digit pops in as it is typed, unless the system asks for reduced motion. */
function OtpSegment({ digit, active, reduceMotion, styles }: { digit: string; active: boolean; reduceMotion: boolean; styles: ReturnType<typeof createStyles> }) {
  const [scale] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (!digit || reduceMotion) return;
    scale.setValue(0.86);
    const animation = Animated.timing(scale, { toValue: 1, duration: 180, easing: Easing.out(Easing.back(2.2)), useNativeDriver: Platform.OS !== 'web', isInteraction: false });
    animation.start();
    return () => animation.stop();
  }, [digit, reduceMotion, scale]);
  return (
    <Animated.View style={[styles.segment, digit ? styles.filledSegment : null, active && styles.focused, { transform: [{ scale }] }]}>
      <Text style={styles.segmentText}>{digit}</Text>
    </Animated.View>
  );
}

function createStyles(colors: ThemeColors) { return StyleSheet.create({
  wrap: { gap: Space.sm },
  label: { color: colors.ink, fontSize: 13, fontWeight: '600' },
  segments: { flexDirection: 'row', gap: Space.xs + 2 },
  segment: { flex: 1, minHeight: 52, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.inputLine, borderRadius: Radius.control },
  filledSegment: { borderColor: colors.tealDark, backgroundColor: colors.softTeal },
  segmentText: { fontSize: 20, fontWeight: '700', color: colors.ink },
  // The real input sits over the boxes; its own text and placeholder stay invisible.
  segmentInput: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, opacity: 0.01, color: 'transparent' },
  inputContainer: { position: 'relative', justifyContent: 'center' },
  input: { minHeight: 48, borderRadius: Radius.control, borderWidth: 1, borderColor: colors.inputLine, backgroundColor: colors.surface, paddingHorizontal: Space.md, color: colors.ink, fontSize: 16, ...Platform.select({ web: { outlineWidth: 0 } }) },
  compact: { minHeight: 42, fontSize: 14 },
  focused: { borderColor: colors.focus, boxShadow: `0 0 0 1px ${colors.focus}` },
  ring: { position: 'absolute', zIndex: 2, top: -1, right: -1, bottom: -1, left: -1, borderRadius: Radius.control + 1, borderWidth: 2, borderColor: 'transparent' },
  ringFocused: { borderColor: colors.focus },
  inputWithLeadingIcon: { paddingLeft: 42 },
  leadingIcon: { position: 'absolute', zIndex: 1, left: 14, top: 0, bottom: 0, justifyContent: 'center' },
  inputWithRightElement: { paddingRight: 60 },
  rightElement: { position: 'absolute', right: 12, top: 0, bottom: 0, justifyContent: 'center', alignItems: 'center' },
  prefix: { position: 'absolute', zIndex: 1, left: 1, top: 1, bottom: 1, minWidth: 51, paddingHorizontal: Space.md, alignItems: 'center', justifyContent: 'center', borderRightWidth: 1, borderRightColor: colors.line, borderTopLeftRadius: Radius.control - 1, borderBottomLeftRadius: Radius.control - 1, backgroundColor: colors.subtle },
  prefixText: { color: colors.inkMuted, fontSize: 14, fontWeight: '600' },
  multiline: { minHeight: 90, paddingTop: 14 },
  readonly: { backgroundColor: colors.subtle, borderColor: colors.line },
}); }
