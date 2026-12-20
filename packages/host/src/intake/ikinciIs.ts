import type { IntakeKayitDurumu } from '@ofis/contracts';
import type { ShowcaseIntake } from '../showcase/intakeSemasi.js';

export const IKINCI_IS_KODU = 'second_job_decision_required';

export function ikinciIsKarari(govde: ShowcaseIntake, kod: string | undefined): IntakeKayitDurumu['ikinciIs'] {
  return kod === IKINCI_IS_KODU && govde.intent === 'is_kabul' && govde.customer.mode === 'existing'
    ? ['append_proposal_payments', 'vazgec'] : undefined;
}
