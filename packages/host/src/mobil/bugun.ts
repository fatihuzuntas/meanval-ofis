// Telefonun Bugün ekranı (mobil-uygulama §5, §9, §12): hatırlatmalar, yapılacaklar, rutinler, takvim,
// vadeler. Metin alanları yalnız `cikisaIzinVarMi(sinif, 'mobil')` ve kayıt modu kapalıyken doldurulur;
// kasa kilitliyse yalnız sayılar. `hatirlatma.eylem` mevcut tek geçiş kuralıyla (`yanitla`) işlenir.
import { cikisaIzinVarMi, type HatirlatmaEylemi, type OfisYaml, type VadeKalemi } from '@ofis/contracts';
import { TEL_GOREV_NOTU_SINIRI, type BugunPaketi, type SonucKodu, type TelYuk } from '@ofis/mobil-protokol';
import { istanbulGunu, istanbulZamani } from '../finans/tarih.js';
import { KasaKilitli, type Kasa } from '../kisisel/kasa.js';
import { eylemler, HatirlatmaHatasi } from '../kisisel/hatirlatma/durum.js';
import type { HatirlatmaServisi } from '../kisisel/hatirlatma/bildirim.js';
import type { NotlarServisi } from '../kisisel/notlar/servis.js';
import { NotHatasi } from '../kisisel/notlar/tipler.js';
import type { TakvimServisi } from '../kisisel/takvim/servis.js';
import { istanbulGunBasi } from '../kisisel/takvim/tipler.js';
import type { RutinServisi } from '../rutinler/servis.js';
import { gunEkle } from '../zamanlayici/gunluk.js';
import type { KimlikCevirici } from './anliklar.js';
import type { MobilDepo } from './depo.js';
import type { IslemBaglami, IslemSonucu } from './gelen.js';
import { googleGorevKimligi, mobilGorevEkle, mobilGorevGuncelle, mobilGorevSil, mobilGorevTamamla } from './gorevler.js';

type HatirlatmaEylemYuku = Extract<TelYuk, { tur: 'hatirlatma.eylem' }>;
type NotTamamlaYuku = Extract<TelYuk, { tur: 'not.tamamla' }>;
type NotErteleYuku = Extract<TelYuk, { tur: 'not.ertele' }>;
type GorevTamamlaYuku = Extract<TelYuk, { tur: 'gorev.tamamla' }>;
type GorevEkleYuku = Extract<TelYuk, { tur: 'gorev.ekle' }>;
type GorevGuncelleYuku = Extract<TelYuk, { tur: 'gorev.guncelle' }>;
type GorevSilYuku = Extract<TelYuk, { tur: 'gorev.sil' }>;
type Sinif = 'is' | 'ozel' | 'finans' | 'saglik';

const DILIM: Record<string, string> = {
  sabah: 'Sabah', ogle: 'Öğle', aksam: 'Akşam', gece: 'Gece', ek1: 'Ek 1', ek2: 'Ek 2', ek3: 'Ek 3', ek4: 'Ek 4',
};
const VADE_UFUK_GUN = 7;
const VADE_SAATI_DESENI = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface BugunKurulumu {
  depo: MobilDepo;
  kasa: () => Kasa | null;
  etkin: () => OfisYaml | null;
  kayitModu: { readonly acik: boolean; readonly rev: number };
  kimlik: KimlikCevirici;
  hatirlatma: () => Pick<HatirlatmaServisi, 'yanitla' | 'macKapat'> | null;
  notlar: () => NotlarServisi | null;
  takvim: () => TakvimServisi | null;
  rutin: () => Pick<RutinServisi, 'liste'> | null;
  vadeler: () => VadeKalemi[];
  saat: () => number;
  /** Google görev ayrıntısı gönderilsin mi; verilmezse `GOREV_AYRINTI_GONDER` (testler açar). */
  gorevAyrinti?: boolean;
}

export function ilacSureleri(veri: OfisYaml | null): { gecerlilikDk: number; ertelemeDk: number; enFazlaErteleme: number } {
  const a = veri?.kisisel?.ilac;
  return { gecerlilikDk: a?.gecerlilikDk ?? 30, ertelemeDk: a?.ertelemeDk ?? 10, enFazlaErteleme: a?.enFazlaErteleme ?? 3 };
}

function guvenli<T>(f: () => T[]): T[] {
  try {
    return f();
  } catch {
    return [];
  }
}

function tutarMetni(t: VadeKalemi['tutar']): string | undefined {
  if (t === undefined) return undefined;
  return `${(t.kurus / 100).toFixed(2)} ${t.paraBirimi}`.slice(0, 40);
}

/** Cep yeni sürümle yayınlanınca true yapılır (eski Cep bütün Bugün paketini reddeder). */
export const VADE_SAATLI_GONDER = true;
/** Cep yeni sürümle yayınlanınca true: Google görev notu ve bugün tamamlananlar (eski Cep paketi reddeder). */
export const GOREV_AYRINTI_GONDER = true;
/** Bugün paketindeki toplam not metni üst sınırı (zarf sınırı); aşan notlar `notUzun` gider. */
const NOT_BUTCESI = 60_000;

export class BugunKaynagi {
  readonly #k: BugunKurulumu;
  #rev = 0;

  constructor(k: BugunKurulumu) {
    this.#k = k;
  }

  /** Metin alanı bu sınıf için telefona çıkabilir mi. */
  #metinIzinli(sinif: Sinif): boolean {
    return !this.#k.kayitModu.acik && cikisaIzinVarMi(sinif, 'mobil');
  }

  #acikKasa(): Kasa | null {
    const kasa = this.#k.kasa();
    return kasa?.durum === 'acik' ? kasa : null;
  }

  /**
   * Vade kalemleri (bugünden ufka); kasa ve finans kaynakları birleşik. Push planı için: okuma hatası boş
   * diziye çevrilmez, planlayıcı hatalı boşu geçerli boştan ayırır (Bugün paketi kendi `guvenli` korumasıyla okur).
   */
  vadeTarihleri(simdi: number): string[] {
    const gun = istanbulGunu(simdi);
    const son = gunEkle(gun, VADE_UFUK_GUN);
    return this.#k.vadeler().flatMap((v) => v.vade !== null && v.vade >= gun && v.vade <= son ? [v.vade] : []);
  }

  paket(cihazId: string, ek: { isTtlSaat: number; pushPlaniBitis: number | null; onaySayisi: number }): BugunPaketi {
    const simdi = this.#k.saat();
    const gun = istanbulGunu(simdi);
    const kasaHam = this.#k.kasa();
    const kasa = this.#acikKasa();
    const hatirlatmalar = kasa === null ? [] : this.#hatirlatmalar(kasa, cihazId, gun, simdi);
    const yapilacaklar = kasa === null ? [] : this.#yapilacaklar();
    const takvim = kasa === null ? [] : this.#takvim(gun);
    const rutinler = this.#rutinler(gun);
    const vadeler = this.#vadeler(gun);
    this.#rev = Math.max(this.#rev + 1, simdi);
    return {
      tur: 'bugun.paket', modRev: this.#k.kayitModu.rev, rev: this.#rev, uretildi: simdi, gun,
      kayitModu: this.#k.kayitModu.acik, kasa: kasaHam === null ? 'yok' : kasa === null ? 'kilitli' : 'acik',
      isTtlSaat: ek.isTtlSaat, pushPlaniBitis: ek.pushPlaniBitis, onaySayisi: ek.onaySayisi,
      hatirlatmalar, yapilacaklar, rutinler, takvim, vadeler,
      sayilar: { hatirlatma: hatirlatmalar.length, yapilacak: yapilacaklar.filter((y) => y.tamamlandi !== true).length, takvim: takvim.length, vade: vadeler.length },
    };
  }

  #hatirlatmalar(kasa: Kasa, cihazId: string, gun: string, simdi: number): BugunPaketi['hatirlatmalar'] {
    if (this.#k.etkin()?.kisisel?.ilac?.etkin !== true) return [];
    return guvenli(() => {
      const { plan, durum } = kasa.hatirlatma();
      const sureler = ilacSureleri(this.#k.etkin());
      const metin = this.#metinIzinli('saglik');
      return durum.liste(istanbulGunBasi(gun)).filter((o) => istanbulGunu(o.zaman) === gun).slice(0, 500).map((o) => {
        const saglik = plan.ornekSaglikAl(o.id);
        // Telefonun taban revizyonu: bu cihazdan uygulanmış ertelemeler düşülür (adım kuralı, §9).
        const taban = Math.max(1, o.revizyon - this.#k.depo.erteleSayisi(o.id, cihazId));
        return {
          sinif: 'saglik' as const, id: o.id, planId: o.planId.slice(0, 128), zaman: o.zaman,
          dilim: DILIM[saglik?.dilim ?? ''] ?? 'Hatırlatma',
          ...(metin && saglik !== undefined ? { ad: saglik.ad.slice(0, 120) } : {}),
          ...(metin && saglik?.doz !== undefined ? { doz: saglik.doz.slice(0, 120) } : {}),
          durum: o.durum.slice(0, 40), revizyon: taban, eylemler: eylemler(o, sureler, simdi),
        };
      });
    });
  }

  #yapilacaklar(): BugunPaketi['yapilacaklar'] {
    const yerel = guvenli(() => {
      const n = this.#k.notlar();
      if (n === null || !n.etkinMi()) return [];
      return n.liste('acik').ogeler.filter((o) => o.kaynak === 'yerel' && o.tur === 'yapilacak').map((o) => {
        const saatli = o.vade !== null && typeof o.vadeSaati === 'string' && VADE_SAATI_DESENI.test(o.vadeSaati);
        const [sa = 9, dk = 0] = (o.vadeSaati ?? '09:00').split(':').map(Number);
        return {
          sinif: o.sinif as Sinif, id: o.id, kaynak: 'yerel' as const,
          ...(this.#metinIzinli(o.sinif) ? { baslik: o.baslik.deger.slice(0, 300) } : {}),
          vade: o.vade === null ? null : istanbulGunBasi(o.vade) + (sa * 60 + dk) * 60_000,
          ...(o.vade === null ? {} : { vadeSaatli: saatli }),
          revizyon: o.revizyon, tamamlanabilir: o.revizyon !== null,
        };
      });
    });
    const harici = guvenli(() => {
      const t = this.#k.takvim();
      if (t === null || !t.etkinMi()) return [];
      const liste = t.liste(1);
      // Google görevi: opak `g:` kimliği, bağlantı bağlı ve yazma izni varsa tamamlanabilir; bugün tamamlananlar yalnız ayrıntı açıkken gider.
      const google = new Map(liste.kaynaklar.filter((k) => k.tur === 'google' && k.icerik === 'gorev').map((k) => [k.id, k.yazilabilir === true]));
      let butce = NOT_BUTCESI;
      const ayrintiAcik = this.#k.gorevAyrinti ?? GOREV_AYRINTI_GONDER;
      // Önbellekteki tamamlanmış Google görevleri bugün tamamlananlardır (Bugün tamamlananlar, Geri al).
      return liste.gorevler.filter((g) => !g.tamamlandi || (ayrintiAcik && google.has(g.kaynakId))).map((g, i) => {
        const yazilabilir = google.get(g.kaynakId);
        let ayrinti: { not?: string; notUzun?: boolean; tamamlandi?: boolean } = {};
        if (ayrintiAcik && yazilabilir !== undefined) {
          const n = g.not;
          const dolu = n !== null && n.deger !== '';
          const izinli = dolu && this.#metinIzinli(n.sinif);
          // Gizli not da "uzun" sayılır: telefon boş alanı düzenleyip var olan notu ezmesin.
          const uzun = g.notKirpildi === true || (dolu && !izinli) || (izinli && (n.deger.length > TEL_GOREV_NOTU_SINIRI || n.deger.length > butce));
          if (izinli && !uzun) butce -= n.deger.length;
          ayrinti = {
            ...(izinli && !uzun ? { not: n.deger } : {}),
            // Ayrıntılı pakette her Google görevi notUzun taşır: telefon not alanını yalnız false iken düzenletir.
            notUzun: uzun,
            ...(g.tamamlandi ? { tamamlandi: true } : {}),
          };
        }
        return {
          sinif: g.baslik.sinif as Sinif, id: yazilabilir === undefined ? `harici:${i}` : googleGorevKimligi(g.kaynakId, g.gorevId),
          kaynak: g.rozet === 'mac' ? 'apple' as const : 'google' as const,
          ...(this.#metinIzinli(g.baslik.sinif) ? { baslik: g.baslik.deger.slice(0, 300) } : {}),
          vade: g.vadeAni ?? (g.vadeGun === null ? null : istanbulGunBasi(g.vadeGun)),
          ...(g.vadeAni == null && g.vadeGun == null ? {} : { vadeSaatli: g.vadeAni != null }), revizyon: null,
          tamamlanabilir: yazilabilir === true, ...ayrinti,
        };
      });
    });
    // Kesim sıralamadan sonra: tarihsiz yerel yığın yakın vadeli harici görevi dışarıda bırakmasın.
    // Sıralama kararlı; eşit vadede kaynak sırası (yerel, harici) korunur, null vade sona.
    // Şemanın taşıyamadığı vade (1970 öncesi, taşan) tarihsiz sayılır; tek kayıt zarfı düşürmesin.
    const gecerli = <T extends { vade: number | null; vadeSaatli?: boolean }>(o: T): T => {
      if (o.vade === null || (Number.isSafeInteger(o.vade) && o.vade >= 0)) return o;
      const geri: T = { ...o, vade: null };
      delete geri.vadeSaatli;
      return geri;
    };
    // Eski Cep strict şeması vadeSaatli'yi tanımaz; Cep yayınlanana kadar alan gönderilmez.
    const kirp = <T extends { vadeSaatli?: boolean }>(o: T): T => {
      if (VADE_SAATLI_GONDER || !('vadeSaatli' in o)) return o;
      const geri: T = { ...o };
      delete geri.vadeSaatli;
      return geri;
    };
    const sira = (v: number | null): number => v ?? Number.MAX_SAFE_INTEGER;
    return [...yerel, ...harici].map(gecerli).map(kirp).sort((a, b) => sira(a.vade) - sira(b.vade)).slice(0, 500);
  }

  #takvim(gun: string): BugunPaketi['takvim'] {
    return guvenli(() => {
      const t = this.#k.takvim();
      if (t === null || !t.etkinMi()) return [];
      return t.liste(1).olaylar.filter((o) => (o.baslangicGun ?? istanbulGunu(o.baslangic)) <= gun).slice(0, 500).map((o, i) => ({
        // Kaynak kimliği (takvim/hesap adı taşıyabilir) telefona gitmez: sıra + başlangıç yeterli anahtar.
        sinif: o.baslik.sinif as Sinif, id: `takvim-${i + 1}:${o.baslangic}`, baslangic: o.baslangic,
        bitis: o.bitis, tumGun: o.tumGun, ...(this.#metinIzinli(o.baslik.sinif) ? { baslik: o.baslik.deger.slice(0, 300) } : {}),
      }));
    });
  }

  #rutinler(gun: string): BugunPaketi['rutinler'] {
    return guvenli(() => {
      const r = this.#k.rutin();
      if (r === null) return [];
      return r.liste().rutinler.filter((x) => x.etkin && (x.bekleyenZaman !== null || (x.sonraki !== null && istanbulGunu(x.sonraki) === gun)))
        .slice(0, 200).map((x) => {
          const an = x.sonraki === null ? null : istanbulZamani(x.sonraki);
          return {
            id: this.#k.kimlik.sun('rutin', x.rutinId).slice(0, 64),
            ...(this.#k.kayitModu.acik ? {} : { ad: x.rutinId.slice(0, 120) }),
            ...(an === null ? {} : { saat: `${String(an.saat).padStart(2, '0')}:${String(an.dakika).padStart(2, '0')}` }),
            durum: x.bekleyenZaman !== null ? 'telafi_bekliyor' : 'planli',
          };
        });
    });
  }

  #vadeler(gun: string): BugunPaketi['vadeler'] {
    const son = gunEkle(gun, VADE_UFUK_GUN);
    return guvenli(() => this.#k.vadeler()).filter((v) => v.vade !== null && v.vade <= son).slice(0, 200).map((v, i) => {
      const metin = this.#metinIzinli(v.sinif);
      const tutar = metin ? tutarMetni(v.tutar) : undefined;
      return {
        sinif: v.sinif, id: this.#k.kayitModu.acik ? `vade-${i + 1}` : `${v.kaynak}:${v.kaynakId}`.slice(0, 128),
        tarih: v.vade ?? gun, ...(metin ? { baslik: (v.etiket ?? v.tur).slice(0, 300) } : {}),
        ...(tutar === undefined ? {} : { tutar }),
      };
    });
  }

  /**
   * Telefon eylemi: beklenen = tabanRevizyon + bu cihazdan uygulanmış ertele sayısı (§9 adım kuralı). Çevrimdışı
   * eylem imzalı `eylemAni`na göre uygulanır (uygunluk, acted_at, erteleme hedefi); an gelecekte ya da zarftan
   * sonra olamaz.
   */
  hatirlatmaEylem(yuk: HatirlatmaEylemYuku, b: IslemBaglami): IslemSonucu {
    const ret = (kod: SonucKodu): IslemSonucu => ({ durum: 'ret', kod });
    if (this.#k.etkin()?.kisisel?.ilac?.etkin !== true) return ret('ilac_kapali');
    const kasa = this.#acikKasa();
    if (kasa === null) return ret('kasa_kilitli');
    const { durum } = kasa.hatirlatma();
    const o = durum.ornek(yuk.fireId);
    if (o === undefined) return ret('hatirlatma_yok');
    const sayi = this.#k.depo.erteleSayisi(yuk.fireId, b.cihazId);
    if (o.revizyon !== yuk.tabanRevizyon + sayi) return ret('revizyon_uyusmuyor');
    const eylem: HatirlatmaEylemi = yuk.eylem;
    let sonuc: { uygulandi: boolean };
    try {
      const servis = this.#k.hatirlatma();
      const an = b.cevrimdisi ? Math.min(this.#k.saat(), b.zaman, yuk.eylemAni) : this.#k.saat();
      sonuc = b.cevrimdisi || servis === null
        ? durum.yanitla(o.id, o.revizyon, eylem, 'panel', an, ilacSureleri(this.#k.etkin()), b.cevrimdisi)
          ?? { uygulandi: false }
        : servis.yanitla({ id: o.id, revizyon: o.revizyon, eylem });
    } catch (hata) {
      if (hata instanceof HatirlatmaHatasi) return ret(hata.kod === 'ilac_kapali' ? 'ilac_kapali' : 'hatirlatma_yok');
      if (hata instanceof KasaKilitli) return ret('kasa_kilitli');
      throw hata;
    }
    // Telegram/Mac'ten önce yanıtlanmış ya da eylem artık geçersiz: tek geçiş.
    if (!sonuc.uygulandi) return ret('revizyon_uyusmuyor');
    // Çevrimdışı yol durumu doğrudan yazar: telefonda yanıtlanan dozun Mac bildirimi de kapanır.
    if (b.cevrimdisi) this.#k.hatirlatma()?.macKapat();
    if (eylem === 'ertele') this.#k.depo.erteleArtir(yuk.fireId, b.cihazId);
    return { durum: 'tamam' };
  }

  notTamamla(yuk: NotTamamlaYuku): IslemSonucu {
    const ret = (kod: SonucKodu): IslemSonucu => ({ durum: 'ret', kod });
    if (yuk.notId.startsWith('harici:')) return ret('salt_okunur');
    const n = this.#k.notlar();
    if (n === null || this.#acikKasa() === null) return ret('kasa_kilitli');
    try {
      n.tamamla(yuk.notId, yuk.revizyon, true);
      return { durum: 'tamam' };
    } catch (hata) {
      if (hata instanceof NotHatasi) return ret(hata.kod === 'revizyon_degisti' ? 'revizyon_uyusmuyor' : 'not_yok');
      if (hata instanceof KasaKilitli) return ret('kasa_kilitli');
      return ret('desteklenmiyor');
    }
  }

  gorevTamamla(yuk: GorevTamamlaYuku): Promise<IslemSonucu> {
    return mobilGorevTamamla({ takvim: this.#k.takvim, kasaAcik: () => this.#acikKasa() !== null }, yuk);
  }

  gorevEkle(yuk: GorevEkleYuku): Promise<IslemSonucu> {
    return mobilGorevEkle({ takvim: this.#k.takvim, kasaAcik: () => this.#acikKasa() !== null }, yuk);
  }

  gorevGuncelle(yuk: GorevGuncelleYuku): Promise<IslemSonucu> {
    return mobilGorevGuncelle({
      takvim: this.#k.takvim, kasaAcik: () => this.#acikKasa() !== null, metinIzinli: (sinif) => this.#metinIzinli(sinif as Sinif),
    }, yuk);
  }

  gorevSil(yuk: GorevSilYuku): Promise<IslemSonucu> {
    return mobilGorevSil({ takvim: this.#k.takvim, kasaAcik: () => this.#acikKasa() !== null }, yuk);
  }

  /**
   * Yarına erteleme: hedef gün telefondan gelmez, Mac İstanbul takviminde hesaplar. Gün imzalı zarf anından
   * (dokunuş anı; ileri saat kayması host saatiyle sınırlı): telefonun gönderim kuyruğunda gece yarısını geçen zarf
   * canlı sayılsa da kaymaz. Kurtarmada ayrıca kayıtlı alım anı. Vade + revizyon dışında hiçbir alan değişmez.
   */
  notErtele(yuk: NotErteleYuku, b: IslemBaglami): IslemSonucu {
    const ret = (kod: SonucKodu): IslemSonucu => ({ durum: 'ret', kod });
    if (yuk.notId.startsWith('harici:')) return ret('salt_okunur');
    const n = this.#k.notlar();
    if (n === null || this.#acikKasa() === null) return ret('kasa_kilitli');
    const simdi = this.#k.saat();
    const an = b.kurtarma !== undefined ? Math.min(b.zaman, b.kurtarma.alindi, simdi) : Math.min(b.zaman, simdi);
    const bugun = istanbulGunu(an);
    const hedef = gunEkle(bugun, 1);
    try {
      const o = n.liste('hepsi').ogeler.find((x) => x.id === yuk.notId && x.kaynak === 'yerel');
      if (o === undefined) return ret('not_yok');
      // Yazım yapılmış ama sonuç kaydedilememiş: aynı hedef ve beklenen sonraki revizyon varsa yeniden yazılmaz.
      if (b.kurtarma !== undefined && o.vade === hedef && o.revizyon === yuk.revizyon + 1) return { durum: 'tamam' };
      if (o.durum !== 'acik') return ret('not_yok');
      if (o.tur !== 'yapilacak') return ret('desteklenmiyor');
      if (o.revizyon !== yuk.revizyon) return ret('revizyon_uyusmuyor');
      // Yalnız gecikmiş, bugünkü ya da tarihsiz iş ertelenir; ileri vade geriye/yanlış güne çekilmez.
      if (o.vade !== null && o.vade > bugun) return ret('desteklenmiyor');
      n.ertele(yuk.notId, yuk.revizyon, hedef);
      return { durum: 'tamam' };
    } catch (hata) {
      if (hata instanceof NotHatasi) return ret(hata.kod === 'revizyon_degisti' ? 'revizyon_uyusmuyor' : 'not_yok');
      if (hata instanceof KasaKilitli) return ret('kasa_kilitli');
      return ret('desteklenmiyor');
    }
  }
}
