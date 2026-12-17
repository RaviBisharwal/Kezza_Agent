import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { InlineNotice } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Radius, Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { getErrorMessage } from '@/lib/errors';
import { useAuthStore, type AgentUser } from '@/store/auth-store';

/** What the person gives up, so they can collect unpaid money before deleting. */
function consequences(user: AgentUser | null) {
  return [
    'Your name, mobile number and email are removed from your account.',
    ...(user?.agentId ? ['Your coins, points and any unpaid commission are lost. Collect what Kezza owes you first.'] : []),
    ...(user?.patientId ? ['Your Kezza Coins are lost, and your upcoming appointments are cancelled.'] : []),
    'The clinic keeps its payment records. Its own patient lists may still show your details.',
  ];
}

/** "Delete my account" at the end of the partner and patient profiles, with its confirmation. */
export function DeleteAccountButton() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const user = useAuthStore((state) => state.user);
  const deleteAccount = useAuthStore((state) => state.deleteAccount);
  const [visible, setVisible] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const blocked = deleting || !understood;

  function open() {
    setUnderstood(false);
    setError('');
    setVisible(true);
  }

  function close() {
    if (!deleting) setVisible(false);
  }

  async function confirm() {
    setDeleting(true);
    setError('');
    try {
      // This ends the session, and the sign-in screen replaces this one.
      await deleteAccount();
    } catch (caught) {
      setDeleting(false);
      setError(getErrorMessage(caught, 'Could not delete your account. Please try again.'));
    }
  }

  return (
    <>
      <Pressable accessibilityRole="button" onPress={open} style={({ pressed }) => [styles.openButton, pressed && styles.pressed]}>
        <Icon name="trash-2" size={16} color={colors.red} />
        <Text style={styles.openText}>Delete my account</Text>
      </Pressable>

      <Modal visible={visible} transparent animationType="fade" onRequestClose={close} accessibilityLabel="Delete your account">
        <View style={styles.backdrop}>
          <ScrollView style={styles.dialog} contentContainerStyle={styles.dialogContent}>
            <Text accessibilityRole="header" style={styles.title}>Delete your account?</Text>
            <Text style={styles.message}>This can’t be undone. Signing up again starts a new, empty account.</Text>
            <View style={styles.list}>
              {consequences(user).map((line) => (
                <View key={line} style={styles.listRow}>
                  <Text aria-hidden style={styles.message}>•</Text>
                  <Text style={[styles.message, styles.grow]}>{line}</Text>
                </View>
              ))}
            </View>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: understood, disabled: deleting }}
              aria-checked={understood}
              disabled={deleting}
              onPress={() => setUnderstood((current) => !current)}
              style={({ pressed }) => [styles.confirmRow, pressed && styles.pressed]}
            >
              <View style={[styles.checkbox, understood && styles.checked]}>{understood ? <Text style={styles.check}>✓</Text> : null}</View>
              <Text style={[styles.confirmText, styles.grow]}>I understand, and I want to delete my account.</Text>
            </Pressable>
            {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: deleting }}
                disabled={deleting}
                onPress={close}
                style={({ pressed }) => [styles.action, styles.cancel, deleting && styles.blocked, pressed && styles.pressed]}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: blocked, busy: deleting }}
                disabled={blocked}
                onPress={() => void confirm()}
                style={({ pressed }) => [styles.action, styles.delete, blocked && styles.blocked, pressed && styles.pressed]}
              >
                <Text style={styles.deleteText}>{deleting ? 'Deleting…' : 'Delete account'}</Text>
              </Pressable>
            </View>
          </ScrollView>
        </View>
      </Modal>
    </>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    openButton: { minHeight: 44, flexDirection: 'row', gap: Space.sm, alignItems: 'center', justifyContent: 'center', borderRadius: Radius.control },
    openText: { color: colors.red, fontSize: 14, fontWeight: '600' },
    backdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: Space.xl, backgroundColor: colors.scrim },
    dialog: { width: '100%', maxWidth: 420, flexGrow: 0, flexShrink: 1, backgroundColor: colors.surface, borderRadius: Radius.panel, borderWidth: 1, borderColor: colors.line },
    dialogContent: { padding: Space.xl, gap: Space.md },
    title: { color: colors.ink, fontSize: 19, fontWeight: '700' },
    message: { color: colors.inkMuted, fontSize: 14, lineHeight: 20 },
    list: { gap: Space.sm },
    listRow: { flexDirection: 'row', gap: Space.sm },
    grow: { flex: 1, minWidth: 0 },
    confirmRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Space.md, minHeight: 44, paddingVertical: Space.sm },
    checkbox: { width: 20, height: 20, borderRadius: 4, borderWidth: 1, borderColor: colors.inkMuted, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
    checked: { backgroundColor: colors.redFill, borderColor: colors.redFill },
    check: { color: colors.onRed, fontSize: 13, fontWeight: '700' },
    confirmText: { color: colors.ink, fontSize: 14, lineHeight: 20, fontWeight: '600' },
    actions: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: Space.sm },
    action: { minHeight: 44, justifyContent: 'center', paddingHorizontal: Space.lg, borderRadius: Radius.control },
    cancel: { borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
    cancelText: { color: colors.ink, fontSize: 14, fontWeight: '600' },
    delete: { backgroundColor: colors.redFill },
    deleteText: { color: colors.onRed, fontSize: 14, fontWeight: '600' },
    blocked: { opacity: 0.5 },
    pressed: { opacity: 0.75 },
  });
}
