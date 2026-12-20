// `terminal.*` RPC kaydı (16 metot, yalnız `ui`; isVer iş girişi, kabukBaslat/kabukListe kabuk servisi verilince).
// Kabuk termId'sinde yaz/boyut/kapat kabuk servisine gider, ekle reddedilir; abone/onay/birak ortak akıştan.
// Genel sonuç şemaları contracts'tan gelir (SONUC_SOZLESMELERI); `kanca.*` metotları terminalKancaRpcKur'da kanca rolüyle kayıtlıdır.
import {
  TerminalAboneParamsSemasi, TerminalBaslatParamsSemasi, TerminalBirakParamsSemasi, TerminalBirakSonucuSemasi, TerminalBoyutParamsSemasi,
  TerminalDisGecmisParamsSemasi, TerminalEkleParamsSemasi, TerminalIsVerParamsSemasi, TerminalIzleParamsSemasi, TerminalKabukBaslatParamsSemasi,
  TerminalKabukListeParamsSemasi, TerminalKapatParamsSemasi, TerminalListeParamsSemasi, TERMINAL_HATA_KODLARI as K, TerminalOnayParamsSemasi,
  TerminalSecimParamsSemasi, TerminalSurdurParamsSemasi, TerminalYazParamsSemasi, type Metod,
} from '@ofis/contracts';
import type { z } from 'zod';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import { IpcHatasi, type IstekBaglami, type MetotSecenekleri } from '../ipc/tipler.js';
import type { TerminalAkisi, TerminalBaglantisi } from './akis.js';
import type { TerminalIsKapisi } from './isGirisi.js';
import type { KabukServisi } from './kabuk.js';
import type { TerminalServisi } from './servis.js';

type TerminalRpcSunucusu = Pick<IpcSunucusu, 'metotKaydet'>;
type TerminalRpcServisi = Pick<TerminalServisi, 'secim' | 'baslat' | 'liste' | 'disGecmis' | 'surdur' | 'abone' | 'onay' | 'yaz' | 'boyut' | 'ekle' | 'kapat'>;
type TerminalRpcKabugu = Pick<KabukServisi, 'baslat' | 'liste' | 'sahipMi' | 'yaz' | 'boyut' | 'kapat'>;

export function terminalRpcKaydet(
  sunucu: TerminalRpcSunucusu, servis: TerminalRpcServisi, akis?: Pick<TerminalAkisi, 'izle'>, isGirisi?: Pick<TerminalIsKapisi, 'isVer'>,
  kabuk?: TerminalRpcKabugu,
): void {
  const birakIslevleri = new Map<number, (termId: string) => boolean>();
  const kaydet = <S extends z.ZodType>(
    ad: Metod, sema: S, fn: (p: z.infer<S>, baglam: IstekBaglami) => unknown, sonuc?: MetotSecenekleri['sonuc'],
  ): void => {
    sunucu.metotKaydet(ad, (ham, baglam) => {
      const p = sema.safeParse(ham ?? {});
      if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Terminal parametreleri geçersiz');
      return fn(p.data, baglam);
    }, { roller: ['ui'], ...(sonuc === undefined ? {} : { sonuc }) });
  };
  kaydet('terminal.secim', TerminalSecimParamsSemasi, (p) => servis.secim(p));
  kaydet('terminal.baslat', TerminalBaslatParamsSemasi, (p) => servis.baslat(p));
  if (isGirisi !== undefined) kaydet('terminal.isVer', TerminalIsVerParamsSemasi, (p) => isGirisi.isVer(p));
  kaydet('terminal.liste', TerminalListeParamsSemasi, () => servis.liste());
  kaydet('terminal.disGecmis', TerminalDisGecmisParamsSemasi, (p) => servis.disGecmis(p));
  kaydet('terminal.surdur', TerminalSurdurParamsSemasi, (p) => servis.surdur(p));
  kaydet('terminal.abone', TerminalAboneParamsSemasi, (p, baglam) => {
    const baglanti: TerminalBaglantisi = {
      ...baglam,
      aboneOldu: (birak) => {
        birakIslevleri.set(baglam.baglantiNo, birak);
        baglam.kapaninca(() => birakIslevleri.delete(baglam.baglantiNo));
      },
    };
    return servis.abone(p.termId, baglanti, p.sonSeq);
  });
  kaydet('terminal.birak', TerminalBirakParamsSemasi, (p, baglam) => ({
    ok: birakIslevleri.get(baglam.baglantiNo)?.(p.termId) ?? false,
  }), { sema: TerminalBirakSonucuSemasi, adIcermez: true });
  kaydet('terminal.onay', TerminalOnayParamsSemasi, (p, baglam) => servis.onay(p.termId, baglam.baglantiNo, p.seq));
  const kabukSahibi = (termId: string): TerminalRpcKabugu | undefined => (kabuk?.sahipMi(termId) === true ? kabuk : undefined);
  kaydet('terminal.yaz', TerminalYazParamsSemasi, (p) => kabukSahibi(p.termId)?.yaz(p.termId, p.veri) ?? servis.yaz(p.termId, p.veri));
  kaydet('terminal.boyut', TerminalBoyutParamsSemasi, (p) =>
    kabukSahibi(p.termId)?.boyut(p.termId, p.cols, p.rows) ?? servis.boyut(p.termId, p.cols, p.rows));
  kaydet('terminal.ekle', TerminalEkleParamsSemasi, (p) => {
    if (kabukSahibi(p.termId) !== undefined) throw new IpcHatasi(K.terminalYok, 'Kabukta görsel ek yok');
    return servis.ekle(p.termId, p.ekId);
  });
  kaydet('terminal.kapat', TerminalKapatParamsSemasi, (p) => kabukSahibi(p.termId)?.kapat(p.termId) ?? servis.kapat(p.termId));
  if (kabuk !== undefined) {
    kaydet('terminal.kabukBaslat', TerminalKabukBaslatParamsSemasi, (p) =>
      kabuk.baslat(p.hedef, p.kaynakOnayi === true ? { kaynakOnayi: true } : undefined));
    kaydet('terminal.kabukListe', TerminalKabukListeParamsSemasi, () => kabuk.liste());
  }
  kaydet('terminal.izle', TerminalIzleParamsSemasi, (_p, baglam) => akis?.izle({ ...baglam }) ?? { ok: false });
}
