// Push planlayıcısının kurulumu (index.ts'ten taşındı): tür seçimi, plan kaynakları ve tür bazlı anlık push izni
// (`mobil.push.is` / `mobil.push.onay`; varsayılan açık). Kilit ekranı metinleri nötr.
import type { OfisYaml } from '@ofis/contracts';
import type { Kasa } from '../kisisel/kasa.js';
import { ilacOrnekleriniAc } from '../kisisel/hatirlatma/mobilPlan.js';
import type { NotlarServisi } from '../kisisel/notlar/servis.js';
import type { TakvimServisi } from '../kisisel/takvim/servis.js';
import { ilacSureleri, type BugunKaynagi } from './bugun.js';
import type { CihazSatiri, MobilDepo } from './depo.js';
import { PushPlanlayici, type PushPlanlayiciSecenekleri } from './pushPlan.js';

export type AnlikPushTuru = 'is' | 'onay';

export interface PushKurulumu extends Pick<PushPlanlayiciSecenekleri, 'gonder' | 'saat' | 'log' | 'anahtarlar' | 'kabul'> {
  mobil: () => NonNullable<OfisYaml['mobil']> | null;
  etkin: () => OfisYaml | null;
  kasa: { al(): Kasa | null };
  kisiselMk: { notlar: NotlarServisi; takvim: TakvimServisi } | null;
  bugun: Pick<BugunKaynagi, 'vadeTarihleri'>;
  depo: Pick<MobilDepo, 'erteleSayisi'>;
  cihaz: () => CihazSatiri | null;
}

/** İş bitişi push metni: yalnız durum, prompt metni yok. */
export function bitisMetni(durum: 'bitti' | 'hata' | 'iptal'): { baslik: string; govde: string } {
  if (durum === 'bitti') return { baslik: 'Görev bitti', govde: 'Bir görev bitti' };
  if (durum === 'hata') return { baslik: 'Görev hata verdi', govde: 'Bir görev hata verdi' };
  return { baslik: 'Görev iptal edildi', govde: 'Bir görev iptal edildi' };
}

export function pushKur(k: PushKurulumu): { push: PushPlanlayici; pushIzni: (tur: AnlikPushTuru) => boolean } {
  const { mobil, cihaz } = k;
  const push = new PushPlanlayici({
    gonder: k.gonder, saat: k.saat, log: k.log, anahtarlar: k.anahtarlar,
    ...(k.kabul === undefined ? {} : { kabul: k.kabul }),
    secim: () => {
      const m = mobil();
      return { ilac: m?.push?.ilac !== false, takvim: m?.push?.takvim !== false, vade: m?.push?.vade !== false, ufukGun: m?.pushUfukGun ?? 7 };
    },
    kaynaklar: {
      kasaKilitli: () => { const d = k.kasa.al()?.durum; return d !== undefined && d !== 'acik'; },
      ilac: (simdi, ufukMs) => {
        const kasa = k.kasa.al();
        if (kasa?.durum !== 'acik' || k.etkin()?.kisisel?.ilac?.etkin !== true) return [];
        return ilacOrnekleriniAc(kasa, simdi, ufukMs, kasa.notlar().db);
      },
      ilacAyar: () => ilacSureleri(k.etkin()),
      takvim: (gun) => {
        const t = k.kisiselMk?.takvim;
        if (t === undefined || !t.etkinMi()) return [];
        return t.liste(Math.min(14, gun + 1)).olaylar.map((o) => ({ baslangic: o.baslangic, tumGun: o.tumGun }));
      },
      vadeler: () => k.bugun.vadeTarihleri(k.saat()),
      // Okuma hatası yutulmaz: planlayıcı kaynak başına yalıtır, hatalı boş sonuçta önceki planı korur.
      yapilacak: () => {
        const n = k.kisiselMk?.notlar;
        if (n === undefined || !n.etkinMi()) return [];
        return n.liste('acik').ogeler.filter((o) => o.tur === 'yapilacak').map((o) => ({ gun: o.vade, saat: o.vadeSaati }));
      },
      erteleSayisi: (fireId) => { const c = cihaz(); return c === null ? 0 : k.depo.erteleSayisi(fireId, c.id); },
    },
  });
  const pushIzni = (tur: AnlikPushTuru): boolean => {
    const p = mobil()?.push;
    return tur === 'is' ? p?.is !== false : p?.onay !== false;
  };
  return { push, pushIzni };
}
