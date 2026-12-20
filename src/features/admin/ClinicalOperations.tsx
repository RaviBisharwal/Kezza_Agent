import { isAxiosError } from 'axios';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { InlineNotice } from '@/components/Button';
import { FormField } from '@/components/FormField';
import { useAppColors } from '@/constants/theme';
import { api } from '@/lib/api';
import { getErrorMessage } from '@/lib/errors';
import { useAppointmentClock } from '@/features/patient/hooks';
import { AdminAction, AdminPanel, AdminQueryError, AdminState } from './AdminUI';

type StaffRole = 'branch_admin' | 'receptionist' | 'doctor';
type Status = 'requested' | 'confirmed' | 'rescheduled' | 'completed' | 'cancelled';
type Staff = { user_id: string; branch_id: string; role: StaffRole; doctor_id: string | null };
type Branch = { id: string; name: string; city: string };
type Scope = { super_admin: boolean; memberships: Staff[]; branches: Branch[] };
type Doctor = { id: string; name: string; specialization: string; branch_id: string; branch_name: string; is_active: boolean };
type Slot = { id: string; starts_at: string; ends_at: string };
type Visit = Slot & { doctor_id: string; doctor_name: string; branch_id: string; branch_name: string; patient_name: string; status: Status };
type Command = { path: string; method: 'post' | 'patch' | 'put' | 'delete'; data?: object; message: string };

const clock = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const staffRoles: { value: StaffRole; name: string }[] = [
  { value: 'branch_admin', name: 'Branch admin' }, { value: 'receptionist', name: 'Receptionist' }, { value: 'doctor', name: 'Doctor' },
];
const statuses: Status[] = ['requested', 'confirmed', 'rescheduled', 'completed', 'cancelled'];
const humanize = (text: string) => text.replaceAll('_', ' ').replace(/^./, (first) => first.toUpperCase());

export function useClinicalScope(enabled = true) {
  return useQuery({
    queryKey: ['clinical', 'scope'], enabled, staleTime: 30_000, retry: false,
    queryFn: async () => (await api.get<Scope>('/admin/clinical/scope')).data,
  });
}

export function ClinicalOperations() {
  const client = useQueryClient();
  const scope = useClinicalScope();
  const [tab, setTab] = useState<'visits' | 'doctors' | 'staff'>('visits');
  const [done, setDone] = useState('');
  const command = useMutation({
    mutationFn: async ({ path, method, data }: Command) => { await api.request({ url: path, method, data }); },
    onMutate: () => setDone(''),
    onSuccess: (_, { message }) => {
      setDone(message);
      void client.invalidateQueries({ queryKey: ['clinical'] });
      void client.invalidateQueries({ queryKey: ['patient'] });
    },
  });

  if (scope.isPending) return <AdminState title="Loading clinic access" loading />;
  if (scope.isError) {
    if (isAxiosError(scope.error) && scope.error.response?.status === 403) {
      return <AdminState title="Clinical access required" detail="Ask a super administrator to assign you to a clinic." />;
    }
    return <AdminQueryError title="Could not load clinic access" error={scope.error} onRetry={() => void scope.refetch()} />;
  }
  const access = scope.data;

  function open(next: typeof tab) {
    command.reset();
    setDone('');
    setTab(next);
  }

  return (
    <View style={styles.stack}>
      <View style={styles.row}>
        <AdminAction label="Appointments" primary={tab === 'visits'} onPress={() => open('visits')} />
        <AdminAction label="Doctors and schedules" primary={tab === 'doctors'} onPress={() => open('doctors')} />
        {access.super_admin ? <AdminAction label="Clinical staff access" primary={tab === 'staff'} onPress={() => open('staff')} /> : null}
      </View>
      {command.isError ? <InlineNotice tone="error">{getErrorMessage(command.error, 'Could not save the clinic change.')}</InlineNotice> : null}
      {done ? <InlineNotice tone="success">{done}</InlineNotice> : null}
      {tab === 'visits' ? <Visits access={access} run={command.mutate} busy={command.isPending} /> : null}
      {tab === 'doctors' ? <Doctors access={access} run={command.mutate} busy={command.isPending} /> : null}
      {tab === 'staff' && access.super_admin ? <StaffAccess access={access} run={command.mutate} busy={command.isPending} /> : null}
    </View>
  );
}

type PanelProps = { access: Scope; run: (command: Command, options?: { onSuccess?: () => void }) => void; busy: boolean };

function Branches({ branches, selected, select, allowAll = false }: {
  branches: Branch[]; selected: string; select: (id: string) => void; allowAll?: boolean;
}) {
  return (
    <View style={styles.row}>
      {allowAll ? <AdminAction label="All assigned clinics" primary={!selected} onPress={() => select('')} compact /> : null}
      {branches.map((branch) => <AdminAction key={branch.id} label={branch.name} primary={selected === branch.id} onPress={() => select(branch.id)} compact />)}
    </View>
  );
}

function Visits({ access, run, busy }: PanelProps) {
  const colors = useAppColors();
  const now = useAppointmentClock();
  const [branch, setBranch] = useState('');
  const [status, setStatus] = useState<Status | ''>('');
  const [rescheduling, setRescheduling] = useState<Visit | null>(null);
  const [confirmCancel, setConfirmCancel] = useState('');
  const visits = useQuery({
    queryKey: ['clinical', 'visits', branch, status],
    queryFn: async () => (await api.get<Visit[]>('/admin/appointments', { params: { branch_id: branch || undefined, status: status || undefined } })).data,
  });
  const slots = useQuery({
    queryKey: ['clinical', 'slots', rescheduling?.doctor_id], enabled: Boolean(rescheduling),
    queryFn: async () => (await api.get<Slot[]>(`/doctors/${rescheduling?.doctor_id}/slots`)).data,
  });

  function change(visit: Visit, next: Status, slot?: string) {
    setConfirmCancel('');
    setRescheduling(null);
    run({ path: `/admin/appointments/${visit.id}`, method: 'patch', data: { status: next, slot_id: slot }, message: `Appointment ${next}.` });
  }

  return (
    <AdminPanel title="Clinic appointments">
      <Branches branches={access.branches} selected={branch} select={setBranch} allowAll />
      <View style={styles.row}>
        <AdminAction label="Any status" primary={!status} onPress={() => setStatus('')} compact />
        {statuses.map((value) => <AdminAction key={value} label={humanize(value)} primary={status === value} onPress={() => setStatus(value)} compact />)}
      </View>
      {visits.isPending ? <AdminState title="Loading appointments" loading /> : null}
      {visits.isError ? <AdminQueryError title="Appointments unavailable" error={visits.error} onRetry={() => void visits.refetch()} /> : null}
      {visits.data?.length === 0 ? <AdminState title="No appointments match these filters" /> : null}
      {visits.data?.map((visit) => {
        const open = !['completed', 'cancelled'].includes(visit.status);
        const future = Date.parse(visit.starts_at) > now;
        const canComplete = access.super_admin || access.memberships.some((grant) => grant.branch_id === visit.branch_id && (grant.role === 'branch_admin' || grant.doctor_id === visit.doctor_id));
        return (
          <View key={visit.id} style={[styles.record, { borderColor: colors.line }]}>
            <Text style={[styles.title, { color: colors.ink }]}>{visit.patient_name}</Text>
            <Text style={{ color: colors.inkMuted }}>{visit.doctor_name} · {visit.branch_name} · {clock.format(new Date(visit.starts_at))}</Text>
            <Text style={{ color: colors.tealDark }}>{humanize(visit.status)}</Text>
            {open ? <View style={styles.row}>
              {future && visit.status !== 'confirmed' ? <AdminAction label="Confirm" primary disabled={busy} onPress={() => change(visit, 'confirmed')} compact /> : null}
              {future ? <AdminAction label="Reschedule" disabled={busy} onPress={() => setRescheduling(rescheduling?.id === visit.id ? null : visit)} compact /> : null}
              {future ? <AdminAction label={confirmCancel === visit.id ? 'Confirm cancellation' : 'Cancel appointment'} disabled={busy} onPress={() => confirmCancel === visit.id ? change(visit, 'cancelled') : setConfirmCancel(visit.id)} compact /> : null}
              {!future && canComplete && visit.status !== 'requested' ? <AdminAction label="Mark completed" primary disabled={busy} onPress={() => change(visit, 'completed')} compact /> : null}
            </View> : null}
            {rescheduling?.id === visit.id ? (
              <View style={styles.stack}>
                {slots.isPending ? <AdminState title="Loading available times" loading /> : null}
                {slots.isError ? <AdminQueryError title="Could not load available times" error={slots.error} onRetry={() => void slots.refetch()} /> : null}
                {slots.data?.length === 0 ? <AdminState title="No other slots are available" /> : null}
                <View style={styles.row}>{slots.data?.slice(0, 12).map((slot) => (
                  <AdminAction key={slot.id} label={clock.format(new Date(slot.starts_at))} disabled={busy} onPress={() => change(visit, 'rescheduled', slot.id)} compact />
                ))}</View>
              </View>
            ) : null}
          </View>
        );
      })}
    </AdminPanel>
  );
}

function useStaffDoctors() {
  return useQuery({
    queryKey: ['clinical', 'directory'],
    queryFn: async () => (await api.get<Doctor[]>('/admin/doctors')).data,
  });
}

function Doctors({ access, run, busy }: PanelProps) {
  const colors = useAppColors();
  const doctors = useStaffDoctors();
  const [branchId, setBranchId] = useState('');
  const [name, setName] = useState('');
  const [specialization, setSpecialization] = useState('');
  const [selectedDoctor, setDoctor] = useState('');
  const [date, setDate] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const branches = access.branches.filter((branch) => access.super_admin || access.memberships.some((grant) => grant.branch_id === branch.id && grant.role === 'branch_admin'));
  const doctor = doctors.data?.find((row) => row.id === selectedDoctor);
  const canSchedule = doctor?.is_active && (access.super_admin || access.memberships.some((grant) => grant.branch_id === doctor.branch_id && (grant.role === 'branch_admin' || grant.doctor_id === doctor.id)));
  const isoTime = (value: string) => `${date}T${value}:00+05:30`;
  const validTime = /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}$/.test(start) && /^\d{2}:\d{2}$/.test(end)
    && Date.parse(isoTime(start)) < Date.parse(isoTime(end));

  return (
    <View style={styles.stack}>
      <AdminPanel title="Doctor directory">
        {doctors.isPending ? <AdminState title="Loading doctors" loading /> : null}
        {doctors.isError ? <AdminQueryError title="Doctor directory unavailable" error={doctors.error} onRetry={() => void doctors.refetch()} /> : null}
        {doctors.data?.length === 0 ? <AdminState title="No doctors in your assigned clinics" /> : null}
        <View style={styles.row}>{doctors.data?.map((row) => (
          <AdminAction key={row.id} label={`${row.name} · ${row.branch_name}`} primary={selectedDoctor === row.id} onPress={() => setDoctor(row.id)} compact />
        ))}</View>
        {doctor ? <Text style={{ color: colors.inkMuted }}>{doctor.specialization} · {doctor.is_active ? 'Active' : 'Inactive'}</Text> : null}
        {canSchedule ? (
          <View style={styles.stack}>
            <FormField label="Consultation date (YYYY-MM-DD)" value={date} onChangeText={setDate} placeholder="YYYY-MM-DD" maxLength={10} />
            <View style={styles.row}>
              <View style={styles.field}><FormField label="Start time IST (HH:MM)" value={start} onChangeText={setStart} placeholder="09:30" maxLength={5} /></View>
              <View style={styles.field}><FormField label="End time IST (HH:MM)" value={end} onChangeText={setEnd} placeholder="10:00" maxLength={5} /></View>
            </View>
            <AdminAction label="Add consultation slot" primary disabled={busy || !validTime} onPress={() => run({
              path: `/admin/doctors/${doctor.id}/slots`, method: 'post', data: { starts_at: isoTime(start), ends_at: isoTime(end) }, message: 'Consultation slot added.',
            })} />
          </View>
        ) : null}
      </AdminPanel>
      {branches.length ? (
        <AdminPanel title="Add doctor">
          <Branches branches={branches} selected={branchId} select={setBranchId} />
          <FormField label="Doctor name" value={name} onChangeText={setName} placeholder="Doctor's full name" maxLength={150} />
          <FormField label="Specialization" value={specialization} onChangeText={setSpecialization} placeholder="e.g. Dermatology" maxLength={120} />
          <AdminAction label="Add doctor" primary disabled={busy || !branchId || !name.trim() || !specialization.trim()} onPress={() => run({
            path: '/admin/doctors', method: 'post', data: { branch_id: branchId, name, specialization }, message: 'Doctor added.',
          }, {
            // Clear the form so a second press cannot add the same doctor twice.
            onSuccess: () => { setName(''); setSpecialization(''); },
          })} />
        </AdminPanel>
      ) : null}
    </View>
  );
}

function StaffAccess({ access, run, busy }: PanelProps) {
  const colors = useAppColors();
  const [userId, setUserId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [role, setRole] = useState<StaffRole>('receptionist');
  const [doctorId, setDoctorId] = useState('');
  const [revoke, setRevoke] = useState('');
  const doctors = useStaffDoctors();
  const staff = useQuery({
    queryKey: ['clinical', 'staff'],
    queryFn: async () => (await api.get<Staff[]>('/admin/clinical/staff')).data,
  });
  const userReady = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(userId.trim());

  return (
    <AdminPanel title="Clinical staff access">
      <FormField label="Staff account ID" value={userId} onChangeText={setUserId} placeholder="Account ID (UUID)" maxLength={36} />
      <Branches branches={access.branches} selected={branchId} select={(id) => { setBranchId(id); setDoctorId(''); }} />
      <View style={styles.row}>{staffRoles.map((option) => (
        <AdminAction key={option.value} label={option.name} primary={role === option.value} onPress={() => setRole(option.value)} compact />
      ))}</View>
      {role === 'doctor' ? <View style={styles.row}>{doctors.data?.filter((doctor) => doctor.branch_id === branchId && doctor.is_active).map((doctor) => (
        <AdminAction key={doctor.id} label={doctor.name} primary={doctorId === doctor.id} onPress={() => setDoctorId(doctor.id)} compact />
      ))}</View> : null}
      <AdminAction label="Save staff access" primary disabled={busy || !userReady || !branchId || (role === 'doctor' && !doctorId)} onPress={() => run({
        path: '/admin/clinical/staff', method: 'put', data: { user_id: userId.trim(), branch_id: branchId, role, doctor_id: role === 'doctor' ? doctorId : undefined }, message: 'Clinical staff access saved.',
      })} />
      {staff.isPending ? <AdminState title="Loading staff access" loading /> : null}
      {staff.isError ? <AdminQueryError title="Staff access unavailable" error={staff.error} onRetry={() => void staff.refetch()} /> : null}
      {staff.data?.map((member) => {
        const key = [member.user_id, member.branch_id].join('/');
        return <View key={key} style={[styles.record, { borderColor: colors.line }]}>
          <Text style={[styles.title, { color: colors.ink }]}>{humanize(member.role)} · {access.branches.find((branch) => branch.id === member.branch_id)?.name ?? 'Clinic'}</Text>
          <Text selectable style={{ color: colors.inkMuted }}>{member.user_id}</Text>
          <AdminAction label={revoke === key ? 'Confirm removal' : 'Remove access'} disabled={busy} compact onPress={() => {
            if (revoke !== key) { setRevoke(key); return; }
            setRevoke('');
            run({ path: `/admin/clinical/staff/${key}`, method: 'delete', message: 'Clinical staff access removed.' });
          }} />
        </View>;
      })}
    </AdminPanel>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 14 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  field: { flex: 1, minWidth: 150 },
  record: { borderTopWidth: 1, paddingTop: 12, gap: 8 },
  title: { fontSize: 15, fontWeight: '700' },
});
