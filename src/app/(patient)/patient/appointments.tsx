import { useState } from 'react';
import { RefreshControl, StyleSheet, Text, View } from 'react-native';
import { Button, InlineNotice } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { RefreshNotice } from '@/components/RefreshNotice';
import { Card, PageHeading, Screen } from '@/components/Screen';
import { Space, useAppColors, type ThemeColors } from '@/constants/theme';
import { useAppointmentChange, useAppointmentClock, useAppointments, useDoctors, useSlots } from '@/features/patient/hooks';
import { AppointmentSummary, formatSlot, PatientError, PatientLoading } from '@/features/patient/PatientUI';
import type { Appointment, Doctor, Slot } from '@/features/patient/types';
import { getErrorMessage } from '@/lib/errors';
import { useManualRefresh } from '@/lib/refresh';

export default function PatientAppointments() {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const appointments = useAppointments();
  const now = useAppointmentClock();
  const doctors = useDoctors();
  const change = useAppointmentChange();
  const [selection, setSelection] = useState<{ doctor: Doctor; appointmentId?: string } | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<Slot | null>(null);
  const [cancelTarget, setCancelTarget] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const slots = useSlots(selection?.doctor.id ?? null);
  const { refreshing, refresh } = useManualRefresh(selection ? [appointments, doctors, slots] : [appointments, doctors]);
  const offer = selectedSlot && slots.data?.some((slot) => slot.id === selectedSlot.id) ? selectedSlot : null;

  function chooseDoctor(doctor: Doctor, appointmentId?: string) {
    setSelection({ doctor, appointmentId });
    setSelectedSlot(null);
    setCancelTarget(null);
    setMessage(null);
  }

  function rescheduleAppointment(appointment: Appointment) {
    const doctor = doctors.data?.find((item) => item.id === appointment.doctor_id);
    if (doctor) chooseDoctor(doctor, appointment.id);
  }

  async function submitBooking() {
    if (!selection || !offer || change.isPending) return;
    setMessage(null);
    try {
      await change.mutateAsync(selection.appointmentId
        ? { type: 'reschedule', appointmentId: selection.appointmentId, slotId: offer.id }
        : { type: 'book', slotId: offer.id });
      setMessage({ tone: 'success', text: selection.appointmentId ? 'Appointment rescheduled.' : 'Appointment requested.' });
      setSelection(null);
      setSelectedSlot(null);
    } catch (error) {
      setMessage({ tone: 'error', text: getErrorMessage(error, 'Could not save the appointment.') });
    }
  }

  async function cancelAppointment(appointmentId: string) {
    if (change.isPending) return;
    setMessage(null);
    try {
      await change.mutateAsync({ type: 'cancel', appointmentId });
      setCancelTarget(null);
      setMessage({ tone: 'success', text: 'Appointment cancelled.' });
    } catch (error) {
      setMessage({ tone: 'error', text: getErrorMessage(error, 'Could not cancel the appointment.') });
    }
  }

  return (
    <Screen refreshControl={
      <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.tealDark} />
    }>
      <PageHeading title="Appointments" subtitle="Book, reschedule or cancel your consultations." />
      <RefreshNotice failed={[appointments.isRefetchError]} />
      {message ? <InlineNotice tone={message.tone}>{message.text}</InlineNotice> : null}
      {selection ? (
        <Card>
          <Text accessibilityRole="header" style={styles.sectionTitle}>{selection.appointmentId ? 'Reschedule' : 'Choose a time'}</Text>
          <View style={styles.doctor}>
            <View aria-hidden style={styles.doctorIcon}><Icon name="stethoscope" size={22} color={colors.tealDark} /></View>
            <View style={styles.doctorCopy}>
              <Text style={styles.rowTitle}>{selection.doctor.name}</Text>
              <Text style={styles.muted}>{selection.doctor.specialization} · {selection.doctor.branch_name}</Text>
            </View>
          </View>
          {slots.isLoading ? <PatientLoading label="Loading available times…" /> : null}
          {slots.isError ? <PatientError error={slots.error} onRetry={() => void slots.refetch()} /> : null}
          {slots.data?.length === 0 ? <Text style={styles.muted}>No times are available for this doctor.</Text> : null}
          {slots.data?.length ? (
            <View style={styles.slots}>
              {slots.data.map((slot) => (
                <View key={slot.id} style={styles.slot}>
                  <Button variant={offer?.id === slot.id ? 'primary' : 'secondary'} disabled={change.isPending} onPress={() => setSelectedSlot(slot)}>
                    {formatSlot(slot.starts_at)} IST
                  </Button>
                </View>
              ))}
            </View>
          ) : null}
          {offer ? (
            <Button loading={change.isPending} onPress={() => void submitBooking()}>
              {selection.appointmentId ? 'Confirm new time' : 'Request appointment'}
            </Button>
          ) : null}
          <Button variant="quiet" disabled={change.isPending} onPress={() => { setSelection(null); setSelectedSlot(null); }}>Back to appointments</Button>
        </Card>
      ) : null}
      {appointments.isLoading ? <PatientLoading label="Loading your appointments…" /> : null}
      {appointments.isLoadingError ? <PatientError error={appointments.error} onRetry={() => void appointments.refetch()} /> : null}
      {appointments.data ? (
        <Card>
          <Text accessibilityRole="header" style={styles.sectionTitle}>My appointments</Text>
          {appointments.data.length === 0 ? <Text style={styles.muted}>You don’t have any appointments yet.</Text> : appointments.data.map((appointment) => {
            const active = appointment.status !== 'completed' && appointment.status !== 'cancelled' && Date.parse(appointment.starts_at) > now;
            const canReschedule = doctors.data?.some((doctor) => doctor.id === appointment.doctor_id);
            return (
              <View key={appointment.id} style={styles.record}>
                <AppointmentSummary appointment={appointment} />
                {active && !selection ? (
                  cancelTarget === appointment.id ? (
                    <View style={styles.group}>
                      <Text style={styles.muted}>Cancel this appointment?</Text>
                      <Button loading={change.isPending} onPress={() => void cancelAppointment(appointment.id)}>Confirm cancellation</Button>
                      <Button variant="quiet" disabled={change.isPending} onPress={() => setCancelTarget(null)}>Keep appointment</Button>
                    </View>
                  ) : (
                    <View style={styles.actions}>
                      {canReschedule ? <Button variant="secondary" disabled={change.isPending} onPress={() => rescheduleAppointment(appointment)}>Reschedule</Button> : null}
                      <Button variant="quiet" disabled={change.isPending} onPress={() => { setMessage(null); setCancelTarget(appointment.id); }}>Cancel visit</Button>
                    </View>
                  )
                ) : null}
              </View>
            );
          })}
        </Card>
      ) : null}
      {!selection ? (
        <>
          {doctors.isLoading ? <PatientLoading label="Loading doctors…" /> : null}
          {doctors.isError ? <PatientError error={doctors.error} onRetry={() => void doctors.refetch()} /> : null}
          {doctors.data ? (
            <Card>
              <Text accessibilityRole="header" style={styles.sectionTitle}>Book consultation</Text>
              {doctors.data.length === 0 ? <Text style={styles.muted}>No doctors are available for online booking.</Text> : doctors.data.map((doctor) => (
                <View key={doctor.id} style={styles.record}>
                  <View style={styles.doctor}>
                    <View aria-hidden style={styles.doctorIcon}><Icon name="stethoscope" size={22} color={colors.tealDark} /></View>
                    <View style={styles.doctorCopy}>
                      <Text style={styles.rowTitle}>{doctor.name}</Text>
                      <Text style={styles.muted}>{doctor.specialization} · {doctor.branch_name}</Text>
                    </View>
                  </View>
                  <Button variant="soft" icon="forward" onPress={() => chooseDoctor(doctor)}>View available times</Button>
                </View>
              ))}
            </Card>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    sectionTitle: { color: colors.ink, fontSize: 16, fontWeight: '700' },
    rowTitle: { color: colors.ink, fontSize: 14, fontWeight: '700' },
    muted: { color: colors.inkMuted, fontSize: 13, lineHeight: 19 },
    record: { borderTopWidth: 1, borderColor: colors.line, paddingTop: Space.md, gap: Space.sm },
    group: { gap: Space.sm },
    actions: { flexDirection: 'row', gap: Space.sm, flexWrap: 'wrap' },
    doctor: { flexDirection: 'row', alignItems: 'center', gap: Space.md },
    doctorIcon: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.softTeal },
    doctorCopy: { flex: 1, minWidth: 0, gap: 2 },
    slots: { flexDirection: 'row', flexWrap: 'wrap', gap: Space.sm },
    slot: { flexGrow: 1, flexBasis: 150 },
  });
}
