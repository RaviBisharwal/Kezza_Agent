import { useState } from 'react';
import { Platform, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { Radius, useAppColors, Space, type ThemeColors } from '@/constants/theme';

export function FormField({ label, value, onChangeText, placeholder, keyboardType, maxLength, autoComplete, autoCapitalize = 'none', multiline = false, editable = true, prefix, secureTextEntry = false, rightElement, compact = false, segments }: {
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
}) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.inputContainer}>
        {segments ? (
          <View aria-hidden pointerEvents="none" style={styles.segments}>
            {Array.from({ length: segments }, (_, index) => (
              <View key={index} style={[styles.segment, focused && index === Math.min(value.length, segments - 1) && styles.focused]}>
                <Text style={styles.segmentText}>{value[index]}</Text>
              </View>
            ))}
          </View>
        ) : null}
        {prefix ? <View pointerEvents="none" style={styles.prefix}><Text style={styles.prefixText}>{prefix}</Text></View> : null}
        <TextInput
          accessibilityLabel={label}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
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
            focused && styles.focused,
            prefix && styles.inputWithPrefix,
            rightElement ? styles.inputWithRightElement : null,
            multiline && styles.multiline,
            !editable && styles.readonly,
            segments ? styles.segmentInput : null,
          ]}
        />
        {rightElement ? <View style={styles.rightElement}>{rightElement}</View> : null}
      </View>
    </View>
  );
}

function createStyles(colors: ThemeColors) { return StyleSheet.create({
  wrap: { gap: Space.sm },
  label: { color: colors.ink, fontSize: 13, fontWeight: '600' },
  segments: { flexDirection: 'row', gap: Space.xs + 2 },
  segment: { flex: 1, minHeight: 51, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.subtle, borderWidth: 1, borderColor: colors.line, borderRadius: Radius.control },
  segmentText: { fontSize: 20, fontWeight: '700', color: colors.ink },
  segmentInput: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, opacity: 0.01 },
  inputContainer: { position: 'relative', justifyContent: 'center' },
  input: { minHeight: 48, borderRadius: Radius.control, borderWidth: 1, borderColor: colors.inputLine, backgroundColor: colors.surface, paddingHorizontal: Space.md, color: colors.ink, fontSize: 16, ...Platform.select({ web: { outlineWidth: 0 } }) },
  compact: { minHeight: 42, fontSize: 14 },
  focused: { borderColor: colors.focus, boxShadow: `0 0 0 1px ${colors.focus}` },
  inputWithPrefix: { paddingLeft: 64 },
  inputWithRightElement: { paddingRight: 60 },
  rightElement: { position: 'absolute', right: 12, top: 0, bottom: 0, justifyContent: 'center', alignItems: 'center' },
  prefix: { position: 'absolute', zIndex: 1, left: 1, top: 1, bottom: 1, width: 51, alignItems: 'center', justifyContent: 'center', borderRightWidth: 1, borderRightColor: colors.line, borderTopLeftRadius: Radius.control - 1, borderBottomLeftRadius: Radius.control - 1, backgroundColor: colors.subtle },
  prefixText: { color: colors.inkMuted, fontSize: 14, fontWeight: '600' },
  multiline: { minHeight: 90, paddingTop: 14 },
  readonly: { backgroundColor: colors.subtle, borderColor: colors.line },
}); }
