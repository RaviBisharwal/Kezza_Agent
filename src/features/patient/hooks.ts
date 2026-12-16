import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { AgentProfileResponse } from '@/features/auth/types';
import { api } from '@/lib/api';
import { useLiveOptions } from '@/lib/refresh';
import type { Appointment, Attribution, Doctor, PatientDashboard, PatientInvitation, PatientPayment, PatientWallet, Slot } from './types';

export function useAppointmentClock() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export function usePatientDashboard() {
  return useQuery({
    ...useLiveOptions(),
    queryKey: ['patient', 'dashboard'],
    queryFn: async ({ signal }) => (await api.get<PatientDashboard>('/patients/me/dashboard', { signal })).data,
  });
}

export function usePatientWallet() {
  return useQuery({
    ...useLiveOptions(),
    queryKey: ['patient', 'wallet'],
    queryFn: async ({ signal }) => (await api.get<PatientWallet>('/wallet/patient', { signal })).data,
  });
}

export function usePatientPayments() {
  return useQuery({
    ...useLiveOptions(),
    queryKey: ['patient', 'payments'],
    queryFn: async ({ signal }) => (await api.get<PatientPayment[]>('/payments/history', { signal })).data,
  });
}

export function usePatientAttribution() {
  return useQuery({
    ...useLiveOptions(),
    queryKey: ['patient', 'attribution'],
    queryFn: async ({ signal }) => (await api.get<Attribution>('/referrals/patient-attribution', { signal })).data,
  });
}

/** Patient invitations are for patients only: referral partners invite people with their partner link. */
export function usePatientInvitation(enabled = true) {
  return useQuery({
    ...useLiveOptions(enabled),
    queryKey: ['patient', 'invitation'],
    queryFn: async ({ signal }) => (await api.get<PatientInvitation>('/patients/me/invitation', { signal })).data,
  });
}

export function useCreatePatientInvitation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => (await api.post<PatientInvitation>('/patients/me/invitation')).data,
    onSuccess: (data) => { queryClient.setQueryData(['patient', 'invitation'], data); },
  });
}

/** A referral partner opens a patient wallet on their own account. The reply is their refreshed profile. */
export function useOpenPatientWallet() {
  return useMutation({
    mutationFn: async () => (await api.post<AgentProfileResponse>('/patients/me/wallet')).data,
  });
}

export function useAppointments(upcoming = false) {
  return useQuery({
    ...useLiveOptions(),
    queryKey: ['patient', 'appointments', upcoming],
    queryFn: async ({ signal }) => (await api.get<Appointment[]>('/appointments', {
      signal,
      params: upcoming ? { upcoming: true, limit: 1 } : undefined,
    })).data,
  });
}

export function useDoctors() {
  return useQuery({
    queryKey: ['patient', 'doctors'],
    queryFn: async ({ signal }) => (await api.get<Doctor[]>('/doctors', { signal })).data,
  });
}

export function useClinicSchedulingAccess() {
  return useQuery({
    queryKey: ['patient', 'clinic-scheduling-access'],
    queryFn: async ({ signal }) => {
      const response = await api.get<{ memberships: unknown[] }>('/admin/clinical/scope', {
        signal,
        validateStatus: (status) => status === 200 || status === 403,
      });
      return response.status === 200 && response.data.memberships.length > 0;
    },
  });
}

export function useSlots(doctorId: string | null) {
  return useQuery({
    queryKey: ['patient', 'slots', doctorId],
    enabled: Boolean(doctorId),
    queryFn: async ({ signal }) => (await api.get<Slot[]>(`/doctors/${doctorId}/slots`, { signal })).data,
  });
}

type AppointmentChange =
  | { type: 'book'; slotId: string }
  | { type: 'reschedule'; appointmentId: string; slotId: string }
  | { type: 'cancel'; appointmentId: string };

export function useAppointmentChange() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (change: AppointmentChange) => {
      if (change.type === 'book') return api.post<Appointment>('/appointments', { slot_id: change.slotId });
      const payload = change.type === 'reschedule'
        ? { status: 'rescheduled', slot_id: change.slotId }
        : { status: 'cancelled' };
      return api.patch<Appointment>(`/appointments/${change.appointmentId}`, payload);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['patient', 'appointments'] }),
        queryClient.invalidateQueries({ queryKey: ['patient', 'slots'] }),
      ]);
    },
    onError: async () => {
      // A concurrent booking may have taken a slot after the directory opened.
      await queryClient.invalidateQueries({ queryKey: ['patient', 'slots'] });
    },
  });
}
