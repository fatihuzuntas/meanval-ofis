import {
  KurumEslemeKartlariSonucuSemasi, KurumEslemeOnaylaParamsSemasi, KurumYazimSonucuSemasi,
  ProjeCoolifyAtaParamsSemasi, ProjeKurumAtaParamsSemasi, type SonucSozlesmesi,
} from '@ofis/contracts';
import { z } from 'zod';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { KurumEsleme } from './esleme.js';

const Bos = z.strictObject({});
function cozumle<T>(sema: z.ZodType<T>, p: unknown): T {
  const s = sema.safeParse(p);
  if (!s.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
  return s.data;
}

// Yapı bilen kayıt modu sunumu: kart proje kimliği, yol ve repo taşır; genel sunum() ise `secenekler`deki
// 'meanval' sabitini takma ada çevirip şemayı düşürüyordu. Kayıt modunda kart çıkmaz (işleyiciyle aynı kural).
const KARTLAR_SONUCU: SonucSozlesmesi = {
  sema: KurumEslemeKartlariSonucuSemasi,
  adIcermez: false,
  sunum: (sonuc) => {
    KurumEslemeKartlariSonucuSemasi.parse(sonuc);
    return [];
  },
};

export function kurumMetotlariKaydet(sunucu: IpcSunucusu, kurum: KurumEsleme): void {
  const sonuc = { sema: KurumYazimSonucuSemasi, adIcermez: true };
  sunucu.metotKaydet('proje.kurumAta', p => kurum.ata(cozumle(ProjeKurumAtaParamsSemasi, p)), { sonuc });
  sunucu.metotKaydet('proje.coolifyAta', p => kurum.coolifyAta(cozumle(ProjeCoolifyAtaParamsSemasi, p)), { sonuc });
  sunucu.metotKaydet('kurum.eslemeOnayla', p => kurum.onayla(cozumle(KurumEslemeOnaylaParamsSemasi, p)), { sonuc });
  sunucu.metotKaydet('kurum.eslemeKartlari', p => {
    cozumle(Bos, p);
    return sunucu.kayitModu.acik ? [] : kurum.kartlar();
  }, { sonuc: KARTLAR_SONUCU });
}
