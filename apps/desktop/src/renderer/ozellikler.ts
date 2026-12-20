// Özellik anahtarları. Telegram ve ilaç askıda (TELEGRAM_ACIK/ILAC_ACIK=false); testler bu modülü sahteleyip açabilir.
import { ILAC_ACIK, TELEGRAM_ACIK } from '@ofis/contracts';

export const telegramAcik = (): boolean => TELEGRAM_ACIK;
export const ilacAcik = (): boolean => ILAC_ACIK;
