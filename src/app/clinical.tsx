import { ClinicalOperations } from '@/features/admin/ClinicalOperations';
import { BackBar, PageHeading, Screen, goBack } from '@/components/Screen';
import { sessionHome, useSessionRole } from '@/store/auth-store';

export default function ClinicScheduling() {
  const role = useSessionRole();
  return (
    <Screen wide header={<BackBar label="Account" onPress={() => goBack(sessionHome[role])} />}>
      <PageHeading title="Clinic scheduling" />
      <ClinicalOperations />
    </Screen>
  );
}
