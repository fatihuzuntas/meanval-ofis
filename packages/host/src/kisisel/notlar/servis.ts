// Notlar servisi (MK2, v4 §27.5): yerel yapılacak/not, Google Tasks salt-okuma görünümü, özet bloğu, "Çalışana ata".
// Not düzenlemek ya da vadesini geçirmek AI çağırmaz: sağlayıcıya giden tek yol `ata` (açık eylem + önizleme hash'i).
import type { NotAtaOnizleme, NotAtaSonucu, NotListeSonucu, NotOgesi, NotKaydetParams, OfisYaml } from '@ofis/contracts';
import { createHash } from 'node:crypto';
import { istanbulZamani } from '../../finans/tarih.js';
import { istanbulGunBasi } from '../takvim/tipler.js';
import { ataServisiKur, type AtamaGoreviniBul, type GorevOlusturucu } from './ata.js';
import { ATA_ONEKI, notDeposuKur } from './depo.js';
import { NotHatasi, type HariciGorev, type NotKaydi, type NotKasaErisimi } from './tipler.js';
import { KasaKilitli } from '../kasa.js';

type NotAyari = NonNullable<NonNullable<OfisYaml['kisisel']>['notlar']>;

export class NotlarKapali extends Error {
  constructor() {
    super('Notlar kullanılamıyor (modül kapalı ya da kasa kilitli)');
    this.name = 'NotlarKapali';
  }
}

export interface NotlarServisSecenekleri {
  /** Açık kasanın notlar erişimi; kasa kapalı/kilitliyse null. */
  kasa: () => NotKasaErisimi | null;
  ayar: () => NotAyari | undefined;
  /** Takvim modülünün görev önbelleği (Google Tasks / Anımsatıcılar); salt-okuma. Kapalıysa boş. */
  harici?: () => readonly HariciGorev[];
  /** Orkestrasyon `gorev.olustur` köprüsü (baslat verir); yoksa `ata` `gorev_baglantisi_yok` döner. */
  gorevOlustur?: () => GorevOlusturucu | undefined;
  gorevBul?: AtamaGoreviniBul;
  simdi?: () => number;
  /** Kalıcı yazımdan sonra bir kez (mobil push planı yenilemesi); hatası yerel yazımı bozmaz. */
  degisti?: () => void;
}

export interface NotBildirimi {
  id: string;
  vadeAni: number;
  /** Mac bildirimi metni: `saglik` nötr, `ozel` başlık (§28.1). */
  metin: string;
}

export interface NotlarServisi {
  etkinMi(): boolean;
  liste(durum?: 'acik' | 'tamam' | 'hepsi'): NotListeSonucu;
  kaydet(p: NotKaydetParams): { id: string; revizyon: number; sinif: NotKaydi['sinif'] };
  tamamla(id: string, revizyon: number, tamam: boolean): { id: string; revizyon: number; sinif: NotKaydi['sinif'] };
  ertele(id: string, revizyon: number, vade: string): { id: string; revizyon: number; sinif: NotKaydi['sinif'] };
  kopyala(id: string): { id: string; revizyon: number; sinif: NotKaydi['sinif'] };
  sil(id: string, revizyon?: number): boolean;
  ataOnizle(g: { id: string; calisanId: string; projeId?: string | undefined }): NotAtaOnizleme;
  ata(g: { id: string; calisanId: string; projeId?: string | undefined; onizlemeHash: string }): Promise<NotAtaSonucu>;
  /** 09:00 özetinin yapılacaklar bloğu; varsayılan sayı. Başlık yalnız `notlar.telegram: baslik` + `ozel` + kayıt modu kapalı. */
  ozetBlogu(gun: string, kayitModu: boolean): string | null;
  /** Vadesi saatli, açık öğeler (Mac bildirimi için); çağıran kayıt modunda bastırır. */
  yaklasanlar(simdi: number, pencereMs: number): NotBildirimi[];
}

const iki = (n: number) => String(n).padStart(2, '0');

function baslikSatiri(baslik: string): string {
  const tek = baslik.replace(/\s+/g, ' ').trim();
  return tek.length > 80 ? `${tek.slice(0, 79)}…` : tek;
}

function ogeGorunumu(o: NotKaydi): NotOgesi {
  return {
    id: o.id, kaynak: 'yerel', tur: o.tur, sinif: o.sinif, durum: o.durum, revizyon: o.revizyon, vade: o.vade,
    vadeSaati: o.vadeSaati, atandi: o.gorevId !== null, atanabilir: o.sinif === 'ozel' && o.gorevId === null,
    baslik: { sinif: o.sinif, deger: o.baslik }, govde: { sinif: o.sinif, deger: o.govde },
  };
}

function hariciGorunum(h: HariciGorev): NotOgesi {
  const anahtar = createHash('sha256').update(JSON.stringify([h.kaynakId, h.vadeGun, h.vadeAni, h.baslik.deger]), 'utf8').digest('hex');
  const z = h.vadeAni === null ? null : istanbulZamani(h.vadeAni);
  return {
    id: `harici:${anahtar.slice(0, 24)}`, kaynak: 'harici', rozet: h.rozet, tur: 'yapilacak', sinif: h.baslik.sinif, durum: 'acik',
    revizyon: null, vade: h.vadeGun ?? z?.gun ?? null, vadeSaati: z === null ? null : `${iki(z.saat)}:${iki(z.dakika)}`,
    atandi: false, atanabilir: false, baslik: h.baslik, govde: { sinif: h.baslik.sinif, deger: '' },
  };
}

export function notlarServisiKur(s: NotlarServisSecenekleri): NotlarServisi {
  const simdi = s.simdi ?? Date.now;
  const surenAtamalar = new Map<string, Promise<NotAtaSonucu>>();
  let onbellek: { erisim: NotKasaErisimi; depo: ReturnType<typeof notDeposuKur>; ata: ReturnType<typeof ataServisiKur> } | null = null;

  function ic() {
    if (s.ayar()?.etkin !== true) throw new NotlarKapali();
    const erisim = s.kasa();
    // Modül etkin, kasa kilitli: ayrı neden (panel çözümü doğru gösterir).
    if (erisim === null) throw new KasaKilitli();
    if (onbellek?.erisim !== erisim) {
      const depo = notDeposuKur(() => erisim, simdi);
      const ata = ataServisiKur(depo, () => s.gorevOlustur?.(), s.gorevBul, surenAtamalar);
      ata.uzlastir();
      onbellek = { erisim, depo, ata };
    }
    return onbellek;
  }

  function veri(p: NotKaydetParams) {
    return {
      tur: p.tur, sinif: p.sinif, vade: p.vade ?? null,
      veri: { baslik: p.baslik.trim(), govde: p.govde ?? '', vadeSaati: p.vade == null ? null : p.vadeSaati ?? null },
    };
  }

  const yazim = (id: string, revizyon: number, sinif: NotKaydi['sinif']) => ({ id, revizyon, sinif });
  // Yazım kalıcı olduktan sonra çağrılır; köprü kapalı ya da iletim başarısızsa sonuç yine döner.
  function bildir<T>(sonuc: T): T {
    try { s.degisti?.(); } catch { /* Köprü hatası yerel yazımı etkilemez. */ }
    return sonuc;
  }

  function hariciOgeler() {
    try {
      return (s.harici?.() ?? []).map(h => ({ oge: hariciGorunum(h), baslikIzinli: h.telegramBaslik === true }));
    } catch { return []; }
  }

  function acikOgeler() {
    return [...ic().depo.liste('acik').map(o => ({ oge: ogeGorunumu(o), baslikIzinli: true })), ...hariciOgeler()];
  }

  function ataDenetle(o: NotKaydi | undefined): void {
    if (o?.gorevId?.startsWith(ATA_ONEKI)) throw new NotHatasi('ata_suruyor');
  }

  if (s.gorevBul !== undefined && s.ayar()?.etkin === true && s.kasa() !== null) ic();

  return {
    etkinMi: () => s.ayar()?.etkin === true && s.kasa() !== null,
    liste(durum = 'acik') {
      const { depo } = ic();
      const yerel = depo.liste(durum).map(ogeGorunumu);
      return { ogeler: durum === 'tamam' ? yerel : [...yerel, ...hariciOgeler().map(({ oge }) => oge)] };
    },
    kaydet(p) {
      const { depo } = ic();
      const yeni = veri(p);
      if (p.id === undefined) return bildir(yazim(depo.ekle(yeni).id, 1, p.sinif));
      const eski = depo.al(p.id);
      if (eski === undefined) throw new NotHatasi('bulunamadi');
      ataDenetle(eski);
      if (eski.sinif === 'saglik' && p.sinif === 'ozel' && p.sinifiDusur !== true) throw new NotHatasi('sinif_dusurme_onayi');
      // Sağlık işaretlenen öğedeki görev bağı olamaz (CHECK): önce atanmış öğe işaretlenemez.
      if (p.sinif === 'saglik' && eski.gorevId !== null) throw new NotHatasi('saglik_atanamaz');
      return bildir(yazim(p.id, depo.guncelle(p.id, p.revizyon ?? eski.revizyon, yeni), p.sinif));
    },
    tamamla(id, revizyon, tamam) {
      const { depo } = ic();
      const eski = depo.al(id);
      if (eski === undefined) throw new NotHatasi('bulunamadi');
      ataDenetle(eski);
      return bildir(yazim(id, depo.tamamla(id, revizyon, tamam), eski.sinif));
    },
    ertele(id, revizyon, vade) {
      const { depo } = ic();
      const eski = depo.al(id);
      if (eski === undefined) throw new NotHatasi('bulunamadi');
      ataDenetle(eski);
      return bildir(yazim(id, depo.ertele(id, revizyon, vade), eski.sinif));
    },
    kopyala(id) {
      const { depo } = ic();
      const o = depo.al(id);
      if (o === undefined) throw new NotHatasi('bulunamadi');
      // Kopya sınıfı taşır; görev bağı ve tamamlanma taşınmaz.
      const yeni = depo.ekle({ tur: o.tur, sinif: o.sinif, vade: o.vade, veri: { baslik: o.baslik, govde: o.govde, vadeSaati: o.vadeSaati } });
      return bildir(yazim(yeni.id, yeni.revizyon, o.sinif));
    },
    sil(id, revizyon) {
      const { depo } = ic();
      ataDenetle(depo.al(id));
      const silindi = depo.sil(id, revizyon);
      return silindi ? bildir(true) : false;
    },
    ataOnizle: g => ic().ata.onizle(g),
    ata: g => {
      try { return ic().ata.ata(g); } catch (hata) { return Promise.reject(hata instanceof Error ? hata : new Error('ata')); }
    },
    ozetBlogu(gun, kayitModu) {
      if (s.ayar()?.etkin !== true || s.kasa() === null) return null;
      const gorevler = acikOgeler().filter(({ oge }) => oge.tur === 'yapilacak' && oge.vade !== null && oge.vade <= gun);
      if (gorevler.length === 0) return null;
      const baslikAcik = !kayitModu && s.ayar()?.telegram === 'baslik';
      const satirlar: string[] = [];
      let sayi = 0;
      for (const { oge: o, baslikIzinli } of gorevler) {
        // Başlık yalnız açık ayar + `ozel`; `saglik` her zaman yalnız sayıdır.
        if (baslikAcik && baslikIzinli && o.sinif === 'ozel') satirlar.push(`• ${baslikSatiri(o.baslik.deger)}`);
        else sayi++;
      }
      if (sayi > 0) satirlar.push(satirlar.length === 0 ? `• ${sayi} yapılacak` : `• +${sayi} yapılacak`);
      return `Yapılacaklar\n${satirlar.join('\n')}`;
    },
    yaklasanlar(an, pencereMs) {
      const sonuc: NotBildirimi[] = [];
      for (const { oge: o } of acikOgeler()) {
        if (o.vade === null || o.vadeSaati === null) continue;
        const [sa, dk] = o.vadeSaati.split(':').map(Number);
        const ani = istanbulGunBasi(o.vade) + ((sa ?? 0) * 60 + (dk ?? 0)) * 60_000;
        if (ani < an || ani - an > pencereMs) continue;
        sonuc.push({ id: o.id, vadeAni: ani, metin: o.sinif === 'saglik' ? 'Hatırlatma' : baslikSatiri(o.baslik.deger) });
      }
      return sonuc.sort((a, b) => a.vadeAni - b.vadeAni);
    },
  };
}

