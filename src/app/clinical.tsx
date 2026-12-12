import { ClinicalOperations } from '@/features/admin/ClinicalOperations';
import { BackBar, PageHeading, Screen, goBack } from '@/components/Screen';
import { sessionHome, useAuthStore } from '@/store/auth-store';

export default function ClinicScheduling() {
  const role = useAuthStore((state) => state.user?.role ?? 'guest');
  return (
    <Screen wide header={<BackBar label="Account" onPress={() => goBack(sessionHome[role])} />}>
      <PageHeading title="Clinic scheduling" />
      <ClinicalOperations />
    </Screen>
  );
}
