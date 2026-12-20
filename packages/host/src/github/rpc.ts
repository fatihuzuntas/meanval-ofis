// `envanter.senkron` ve `envanter.liste` RPC kaydı (plan §22, §25.2, M2 kabul 11).
// Kayıt modu açıkken hem istek başı hem sonu denetlenerek gerçek adlar ve özel erişimler gizlenir.
import {
  EnvanterListeParamsSemasi,
  EnvanterListeSonucuSemasi,
  EnvanterSenkronParamsSemasi,
  EnvanterSenkronSonucuSemasi,
  type SonucSozlesmesi,
} from '@ofis/contracts';
import { IpcHatasi, type IpcSunucusu } from '../ipc/sunucu.js';
import { envanterListeKayitGorunumu, envanterSenkronKayitGorunumu } from './kayitModu.js';
import type { EnvanterServisi } from './senkron.js';

const SENKRON_SONUCU: SonucSozlesmesi = { sema: EnvanterSenkronSonucuSemasi, adIcermez: false };
const LISTE_SONUCU: SonucSozlesmesi = { sema: EnvanterListeSonucuSemasi, adIcermez: false };

export function envanterMetotlariKaydet(sunucu: IpcSunucusu, servis: EnvanterServisi): void {
  sunucu.metotKaydet(
    'envanter.senkron',
    async (params) => {
      const p = EnvanterSenkronParamsSemasi.safeParse(params ?? {});
      if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      const acikBas = sunucu.kayitModu.acik;
      const sonuc = await servis.senkron(p.data ?? { elle: true });
      return acikBas || sunucu.kayitModu.acik ? envanterSenkronKayitGorunumu(sonuc) : sonuc;
    },
    { roller: ['ui'], sonuc: SENKRON_SONUCU },
  );

  sunucu.metotKaydet(
    'envanter.liste',
    async (params) => {
      const p = EnvanterListeParamsSemasi.safeParse(params ?? {});
      if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      const acikBas = sunucu.kayitModu.acik;
      const sonuc = await servis.liste(p.data ?? {});
      return acikBas || sunucu.kayitModu.acik ? envanterListeKayitGorunumu(sonuc, servis.kurumlarAl()) : sonuc;
    },
    { roller: ['ui'], sonuc: LISTE_SONUCU },
  );
}
