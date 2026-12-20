// `musteri.yerel` ve `musteri.yerelKaydet` (yalnız `ui`). Kayıt modunda okuma `gizli: true` boş döner, yazım
// `kayit_modu`. Sonuç ödeyecek etiketi (kişi adı) taşır; mod geçişindeki geç yanıt reddedilir. Yazımdan sonra
// `sonra` (bakım taraması) çağrılır; ağ ve model çağrısı yok.
import {
  MUSTERI_YEREL_SEMALARI, type MusteriYerelKaydetParams, type MusteriYerelMetodu, type MusteriYerelSonucu, type SonucSozlesmesi,
} from '@ofis/contracts';
import type { z } from 'zod';
import type { KayitModu } from '../cikis/kayitModu.js';
import { IpcHatasi, type Isleyici, type MetotSecenekleri } from '../ipc/tipler.js';
import type { MusteriDepo } from './depo.js';
import { MusteriYerelDepo } from './yerelDepo.js';

interface YerelKayitSunucusu {
  readonly kayitModu: Pick<KayitModu, 'acik'>;
  metotKaydet(ad: MusteriYerelMetodu, isleyici: Isleyici, secenekler?: MetotSecenekleri): void;
}

export const GIZLI_MUSTERI_YERELI: MusteriYerelSonucu = { gizli: true, backend: 'bilinmiyor', backendKaynagi: 'yok', odeyecekler: [] };

export function musteriYerelSonucSozlesmesi(ad: MusteriYerelMetodu): SonucSozlesmesi {
  return { sema: MUSTERI_YEREL_SEMALARI[ad].sonuc, adIcermez: false, modGecisindeRet: true };
}

export class MusteriYerelServisi {
  readonly depo: MusteriYerelDepo;

  constructor(
    private readonly musteri: Pick<MusteriDepo, 'db' | 'musteri' | 'hizmetler'>,
    private readonly sonra: () => void = () => undefined,
    private readonly saat: () => number = Date.now,
  ) {
    this.depo = new MusteriYerelDepo(musteri.db);
  }

  yerel(musteriId: string): MusteriYerelSonucu {
    this.#musteri(musteriId);
    const b = this.depo.backendBul(musteriId);
    return { gizli: false, backend: b.backend, backendKaynagi: b.kaynak, odeyecekler: this.depo.odeyecekler(musteriId) };
  }

  kaydet(p: MusteriYerelKaydetParams): MusteriYerelSonucu {
    this.#musteri(p.musteriId);
    const simdi = this.saat();
    if ('backend' in p) this.depo.backendYaz(p.musteriId, p.backend, simdi);
    else {
      if (!this.musteri.hizmetler(p.musteriId).some((h) => h.id === p.hizmetId && h.silindi_at === null)) {
        throw new IpcHatasi('girdi_gecersiz', 'Hizmet bu müşterinin değil');
      }
      this.depo.odeyecekYaz(p.hizmetId, p.odeyecek, simdi);
    }
    try {
      this.sonra();
    } catch {
      // Tarama sonraki tikte yine olur; yazım geri alınmaz.
    }
    return this.yerel(p.musteriId);
  }

  #musteri(id: string): void {
    const m = this.musteri.musteri(id);
    if (m === null || m.silindi_at !== null) throw new IpcHatasi('musteri_yok', 'Müşteri yansımada yok');
  }
}

type Semalar = typeof MUSTERI_YEREL_SEMALARI;
type Isleyiciler = { [M in MusteriYerelMetodu]: (p: z.infer<Semalar[M]['params']>) => z.infer<Semalar[M]['sonuc']> };

export function musteriYerelMetotlariKaydet(sunucu: YerelKayitSunucusu, servis: MusteriYerelServisi): void {
  const isleyiciler: Isleyiciler = {
    'musteri.yerel': (p) => (sunucu.kayitModu.acik ? GIZLI_MUSTERI_YERELI : servis.yerel(p.musteriId)),
    'musteri.yerelKaydet': (p) => {
      if (sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', 'Kayıt modunda müşteri bilgisi yazılamaz');
      return servis.kaydet(p);
    },
  };
  for (const ad of Object.keys(isleyiciler) as MusteriYerelMetodu[]) {
    const sema: z.ZodType = MUSTERI_YEREL_SEMALARI[ad].params;
    const isle = isleyiciler[ad] as (p: unknown) => unknown;
    sunucu.metotKaydet(ad, (params) => {
      const p = sema.safeParse(params ?? {});
      if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      return isle(p.data);
    }, { roller: ['ui'], sonuc: musteriYerelSonucSozlesmesi(ad) });
  }
}
