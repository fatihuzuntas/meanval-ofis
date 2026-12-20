// İş ilanı servisi: vade, "Başlat" (gömülü claude terminali), `sonuc.jsonl` içe alma ve kasadaki liste.
// Model çağrısı yalnız `baslat` ile olur; tik yalnız kasa SQL'i ve dosya `stat`'ı okur. Servis terminal/'i
// doğrudan içe aktarmaz; terminal katmanı `bagla` ile `IlanTerminali` olarak verilir.
import { randomUUID } from 'node:crypto';
import { lstat, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ILAN_LISTE_SINIRLARI, ILAN_URL_AZAMI, redactDerin } from '@ofis/contracts';
import { ZodError } from 'zod';
import type {
  IlanAyari, IlanDurumSonucu, IlanErteleSonucu, IlanGuncellendiOlay, IlanIsareti, IlanIsaretleSonucu,
  IlanKayitDurumu, IlanListeSonucu, IlanSuren, OfisYaml, TerminalBaslatParams, TerminalBaslatSonucu,
  TerminalHedef, TerminalOturumDurumu,
} from '@ofis/contracts';
import { KasaKilitli } from '../kasa.js';
import { ilanAyariCoz, type CozulmusIlanAyari } from './ayar.js';
import { ilanAnahtarHash, ilanDeposuKur, type IlanDeposu } from './depo.js';
import {
  atomikYaz, GORULEN_VARSAYILAN_SINIR, gorulenSatirlari, sinirliOku, SONUC_AZAMI_BAYT, sonucAyristir, taramaDizini,
  type IceAlinanBasvuru,
} from './iceAl.js';
import { ILK_SORU, talimatMetni } from './talimat.js';
import type { IlanDepoKaydi, IlanKasaErisimi, IlanTaramaKaydi } from './tipler.js';
import { ilanGezinmeAnaMakineleri } from './uyum.js';
import { vadeDurumu } from './vade.js';

type Hesap = Pick<NonNullable<OfisYaml['hesaplar']>[number], 'id' | 'saglayici' | 'chromeCihazi'>;

export class IlanHatasi extends Error {
  constructor(readonly kod: string, mesaj: string) {
    super(mesaj);
    this.name = 'IlanHatasi';
  }
}

/** Servisin terminal katmanından gördüğü kesit (baslat/terminal.ts verir). */
export interface IlanTerminali {
  /** `ic.ilanKipi`: terminal kalkanı izinli kaynaklarda okuma, form ve gezinmeyi sormaz. */
  baslat(p: TerminalBaslatParams, ic: { chromeZorunlu: true; ilanKipi: {
    anaMakineler: ReturnType<typeof ilanGezinmeAnaMakineleri>;
  } }): Promise<TerminalBaslatSonucu>;
  oturumKapat(termId: string): { ok: boolean };
  kokCoz(hedef: TerminalHedef): Promise<string>;
  chromeBos(hesapId: string): Promise<boolean>;
  oturumDurumu(termId: string): TerminalOturumDurumu | undefined;
}

export interface IlanServisSecenekleri {
  /** Açık kasanın ilan erişimi; kasa kapalı/kilitliyse null. */
  kasa: () => IlanKasaErisimi | null;
  ayar: () => IlanAyari | undefined;
  hesaplar: () => readonly Hesap[];
  kayitModu: () => boolean;
  olay?: (o: IlanGuncellendiOlay) => void;
  simdi?: () => number;
  log?: (s: string) => void;
}

export interface IlanServisi {
  bagla(terminal: IlanTerminali): void;
  durum(): Promise<IlanDurumSonucu>;
  liste(durum?: IlanKayitDurumu): IlanListeSonucu;
  baslat(): Promise<IlanSuren>;
  ertele(kip: 'sonra' | 'atla'): IlanErteleSonucu;
  isaretle(anahtar: string, durum: IlanIsareti): IlanIsaretleSonucu;
  tik(simdi: number): Promise<void>;
}

const BASLIK = 'İş taraması';
const SIFIR = { yeni: 0, uygun: 0, basvuruldu: 0 };
const LISTE_BAYT_BUTCESI = 500 * 1024;
const GORULEN_BAYT_SINIRI = GORULEN_VARSAYILAN_SINIR * (ILAN_URL_AZAMI + 1);
const BOM_BAYTI = Buffer.byteLength('\uFEFF');
const ozel = <T>(deger: T) => ({ sinif: 'ozel' as const, deger });
const kisalt = (deger: string, sinir: number) => deger.slice(0, sinir).replace(/[\uD800-\uDBFF]$/u, '');

function satirGorunumu(k: IlanDepoKaydi) {
  const { baslik, sirket, konum, olcut, olcutAdedi } = ILAN_LISTE_SINIRLARI;
  const olcutleriKisalt = (dizi: string[]) => ozel(dizi.slice(0, olcutAdedi).map((d) => kisalt(d, olcut)));
  return {
    anahtar: k.anahtar, kaynak: k.kaynak, puan: k.puan, durum: k.durum, ilkGorulme: k.ilkGorulme,
    sonGorulme: k.sonGorulme, basvuruAt: k.basvuruAt, baslik: ozel(kisalt(k.baslik, baslik)),
    sirket: k.sirket === null ? null : ozel(kisalt(k.sirket, sirket)), konum: k.konum === null ? null : ozel(kisalt(k.konum, konum)),
    url: ozel(k.url), eslesen: olcutleriKisalt(k.eslesen), eksik: olcutleriKisalt(k.eksik),
  };
}

function listeGorunumu(kayitlar: IlanDepoKaydi[]): IlanListeSonucu {
  const ilanlar: IlanListeSonucu['ilanlar'] = [];
  let bayt = 0;
  for (const kayit of kayitlar.slice(0, ILAN_LISTE_SINIRLARI.satir)) {
    const satir = satirGorunumu(kayit);
    bayt += Math.max(Buffer.byteLength(JSON.stringify(satir)), Buffer.byteLength(JSON.stringify(redactDerin(satir)))) + 1;
    if (bayt > LISTE_BAYT_BUTCESI) break;
    ilanlar.push(satir);
  }
  return { ilanlar, devami: ilanlar.length < kayitlar.length };
}

async function dosyaMi(yol: string): Promise<boolean> {
  try { return (await lstat(yol)).isFile(); } catch { return false; }
}

export function ilanServisiKur(s: IlanServisSecenekleri): IlanServisi {
  const simdi = s.simdi ?? Date.now;
  let terminal: IlanTerminali | null = null;
  let onbellek: { erisim: IlanKasaErisimi; depo: IlanDeposu } | null = null;
  /** Son içe alınan `sonuc.jsonl` imzası (tarama + boyut + mtime); yeniden açılışta boştur. */
  let imza: string | null = null;
  let sonVade: boolean | null = null;
  let kuyruk: Promise<unknown> = Promise.resolve();

  // Uzlaştırma ve başlatma sırayla çalışır: çift tık ve eşzamanlı tik aynı taramayı iki kez açmaz/kapatmaz.
  function sirala<T>(is: () => Promise<T>): Promise<T> {
    const sonuc = kuyruk.then(is, is);
    kuyruk = sonuc.catch(() => undefined);
    return sonuc;
  }

  const ayar = (): CozulmusIlanAyari => ilanAyariCoz(s.ayar());

  function depo(): IlanDeposu {
    const erisim = s.kasa();
    if (erisim === null) throw new KasaKilitli();
    if (onbellek?.erisim !== erisim) onbellek = { erisim, depo: ilanDeposuKur(() => erisim, simdi) };
    return onbellek.depo;
  }

  function hesapSec(a: CozulmusIlanAyari): Hesap | undefined {
    const claude = s.hesaplar().filter(h => h.saglayici === 'claude');
    if (a.hesap !== null) return claude.find(h => h.id === a.hesap);
    return claude.find(h => h.chromeCihazi !== undefined) ?? claude[0];
  }

  function vade(d: IlanDeposu, a: CozulmusIlanAyari, an: number) {
    const son = d.sonTarama();
    const zaman = d.zamanOku();
    const v = vadeDurumu({ sonTarama: son?.baslangic ?? null, ertelendi: zaman.ertelendi, atlanan: zaman.atlanan, aralikGun: a.aralikGun, simdi: an });
    return { son, ...v };
  }

  function bildir(d: IlanDeposu, vadesiGeldi: boolean): void {
    if (s.kayitModu()) return;
    sonVade = vadesiGeldi;
    const say = d.sayilar();
    try {
      s.olay?.({ type: 'ilan.guncellendi', ts: simdi(), yeniSayisi: say.yeni, uygunSayisi: say.uygun, basvuruSayisi: say.basvuruldu, vadesiGeldi });
    } catch {
      s.log?.('ilan olayı yazılamadı');
    }
  }

  function basvurulariIsle(d: IlanDeposu, basvurular: IceAlinanBasvuru[], taramaId: string, urller: string[]): void {
    const adaylar: { basvuru: IceAlinanBasvuru; anahtar: string | undefined }[] = [];
    const arananlar = new Map<IceAlinanBasvuru['kaynak'], Set<string>>();
    for (const b of basvurular) {
      try {
        const hash = ilanAnahtarHash(b.anahtar);
        const anahtar = d.varMi(hash) ? hash : undefined;
        adaylar.push({ basvuru: b, anahtar });
        if (anahtar !== undefined) continue;
        const adresler = arananlar.get(b.kaynak) ?? new Set<string>();
        adresler.add(b.url);
        arananlar.set(b.kaynak, adresler);
      } catch { s.log?.('başvuru satırı içe alınamadı'); }
    }
    const eslesmeler = new Map<IceAlinanBasvuru['kaynak'], Map<string, string | null>>();
    for (const [kaynak, adresler] of arananlar) {
      try { eslesmeler.set(kaynak, d.urlAnahtarlari(kaynak, adresler)); } catch { s.log?.('başvuru adresleri eşlenemedi'); }
    }
    let eslesmeyen = 0;
    for (const { basvuru: b, anahtar } of adaylar) {
      try {
        const bulunan = anahtar ?? eslesmeler.get(b.kaynak)?.get(b.url);
        if (bulunan == null || (d.isaretle(bulunan, b.kayitDurumu, taramaId) === undefined && !d.varMi(bulunan))) {
          eslesmeyen += 1;
        } else {
          urller.push(b.url);
        }
      } catch { s.log?.('başvuru satırı içe alınamadı'); }
    }
    if (eslesmeyen > 0) s.log?.(`ilan içe alma: ${eslesmeyen} eşleşmeyen başvuru`);
  }

  async function gorulenleriYaz(kok: string, urller: readonly string[]): Promise<void> {
    if (s.kayitModu()) return;
    const yol = join(kok, 'gorulenler.txt');
    const mevcut = await sinirliOku(yol, GORULEN_BAYT_SINIRI);
    if (s.kayitModu()) return;
    const kesildi = mevcut !== null && Buffer.byteLength(mevcut) > GORULEN_BAYT_SINIRI;
    const satirlar = kesildi ? mevcut.slice(0, mevcut.lastIndexOf('\n') + 1) : mevcut;
    const temiz = gorulenSatirlari(satirlar ?? '', urller);
    if (!kesildi && temiz === mevcut) return;
    if (mevcut === null && temiz === '' && !await lstat(yol).then(() => true, () => false)) return;
    if (!s.kayitModu()) await atomikYaz(yol, temiz);
  }

  /** `sonuc.jsonl` değiştiyse içe alır, kabul edilen adresleri `gorulenler.txt`'e ekler; değişiklik oldu mu döner. */
  async function iceAl(t: IlanTerminali, d: IlanDeposu, a: CozulmusIlanAyari, tarama: IlanTaramaKaydi): Promise<boolean> {
    const kok = await t.kokCoz({ tur: 'kisisel', konu: tarama.konu });
    if (s.kayitModu()) return false;
    const dizin = await taramaDizini(kok, tarama.taramaId);
    if (dizin === null || s.kayitModu()) return false;
    const yol = join(dizin, 'sonuc.jsonl');
    let yeniImza: string;
    try {
      const b = await lstat(yol);
      if (!b.isFile()) return false;
      yeniImza = `${tarama.taramaId}:${b.size}:${b.mtimeMs}`;
    } catch {
      return false;
    }
    if (yeniImza === imza) return false;
    if (s.kayitModu()) return false;
    const icerik = await sinirliOku(yol, SONUC_AZAMI_BAYT + BOM_BAYTI);
    if (icerik === null || s.kayitModu()) return false;
    const r = sonucAyristir(icerik, { kaynaklar: a.kaynaklar, sirketler: a.sirketler, olcutler: a.olcutler, esikPuan: a.esikPuan });
    const { taramaId } = tarama;
    const urller: string[] = [];
    // Yalnız satırın kendi verisi (Zod) kalıcı hatadır; disk ya da DB hatasında dosya sonraki turda yeniden denenir.
    let yenidenDene = false;
    for (const i of r.ilanlar) {
      try {
        d.ekleVeyaGor({
          anahtar: i.anahtar, kaynak: i.kaynak, puan: i.puan, durum: i.durum, taramaId,
          veri: { baslik: i.baslik, sirket: i.sirket, konum: i.konum, url: i.url, eslesen: i.eslesen, eksik: i.eksik },
        });
        urller.push(i.url);
      } catch (hata) { yenidenDene ||= !(hata instanceof ZodError); s.log?.('ilan satırı içe alınamadı'); }
    }
    basvurulariIsle(d, r.basvurular, taramaId, urller);
    if (!yenidenDene) imza = yeniImza;
    if (urller.length > 0) {
      try { await gorulenleriYaz(kok, urller); } catch { s.log?.('gorulenler.txt yazılamadı'); }
    }
    return urller.length > 0;
  }

  /** Son taramayı terminal durumuyla eşitler; değişiklik oldu mu döner. */
  async function uzlastir(t: IlanTerminali, d: IlanDeposu, a: CozulmusIlanAyari): Promise<boolean> {
    const son = d.sonTarama();
    if (son === null) return false;
    const durum = t.oturumDurumu(son.termId);
    if (son.durum === 'suruyor') {
      let degisti = false;
      try { degisti = await iceAl(t, d, a, son); } catch { s.log?.('ilan sonucu içe alınamadı'); }
      if (s.kayitModu()) return false;
      if (durum === 'canli') return degisti;
      return d.taramaKapat(son.taramaId, durum === 'bitti' ? 'bitti' : 'kesildi') || degisti;
    }
    if (durum !== 'canli' || !d.taramaYenidenAc(son.taramaId)) return false;
    try { await iceAl(t, d, a, son); } catch { s.log?.('ilan sonucu içe alınamadı'); }
    return true;
  }

  function kayitDenetle(): void {
    if (s.kayitModu()) throw new IlanHatasi('kayit_modu', 'Kayıt modunda iş ilanları kullanılamaz');
  }

  function etkinDenetle(): CozulmusIlanAyari {
    const a = ayar();
    if (!a.etkin) throw new IlanHatasi('ilan_kapali', 'İş ilanı takibi kapalı');
    return a;
  }

  async function baslatIc(t: IlanTerminali): Promise<IlanSuren> {
    kayitDenetle();
    const a = etkinDenetle();
    const d = depo();
    if (await uzlastir(t, d, a)) bildir(d, vade(d, a, simdi()).vadesiGeldi);
    kayitDenetle();
    if (d.sonTarama()?.durum === 'suruyor') throw new IlanHatasi('tarama_suruyor', 'Bir iş taraması zaten sürüyor');
    const hesap = hesapSec(a);
    if (hesap?.chromeCihazi === undefined) throw new IlanHatasi('chrome_yok', 'Chrome ile eşli Claude hesabı yok');
    if (!(await t.chromeBos(hesap.id))) throw new IlanHatasi('chrome_mesgul', 'Chrome başka bir oturumda kullanılıyor');
    const hedef: TerminalHedef = { tur: 'kisisel', konu: a.konu };
    const kok = await t.kokCoz(hedef);
    const taramaId = randomUUID();
    const dizin = await taramaDizini(kok, taramaId, true);
    if (dizin === null) throw new Error('Tarama dizini açılamadı');
    let suren: IlanSuren;
    try {
      const cvVar = await dosyaMi(join(kok, 'profil', 'cv.pdf'));
      kayitDenetle();
      await atomikYaz(join(dizin, 'TALIMAT.md'), talimatMetni(a, { taramaId, cvVar }));
      await gorulenleriYaz(kok, []);
      kayitDenetle();
      const ilanKipi = { anaMakineler: ilanGezinmeAnaMakineleri(a.kaynaklar, a.sirketler) };
      const acilan = await t.baslat({ hedef, hesapId: hesap.id, soru: ILK_SORU(taramaId), baslik: BASLIK }, { chromeZorunlu: true, ilanKipi });
      suren = { taramaId, termId: acilan.termId, sessionId: acilan.sessionId, hesapId: hesap.id, konu: a.konu };
      try {
        kayitDenetle();
        if (!depo().taramaAc(suren, simdi())) throw new IlanHatasi('tarama_suruyor', 'Bir iş taraması zaten sürüyor');
      } catch (hata) {
        try {
          if (!t.oturumKapat(acilan.termId).ok) s.log?.('kayıtsız ilan terminali kapatılamadı');
        } catch { s.log?.('kayıtsız ilan terminali kapatılamadı'); }
        throw hata;
      }
    } catch (hata) {
      // Açılamayan tarama dizinini ve talimatını artık bırakmaz.
      await rm(dizin, { recursive: true, force: true }).catch(() => s.log?.('tarama dizini silinemedi'));
      throw hata;
    }
    imza = null;
    bildir(depo(), false);
    return suren;
  }

  return {
    bagla(t) { terminal = t; },

    async durum() {
      kayitDenetle();
      return sirala(async () => {
        kayitDenetle();
        const a = ayar();
        if (!a.etkin) {
          return { etkin: false, hazir: { hesap: false, chrome: false, cv: false }, vadesiGeldi: false,
            sonTarama: null, sonraki: null, suren: null, sayilar: { ...SIFIR } };
        }
        const d = depo();
        const t = terminal;
        if (t !== null && await uzlastir(t, d, a)) bildir(d, vade(d, a, simdi()).vadesiGeldi);
        kayitDenetle();
        const v = vade(d, a, simdi());
        const hesap = hesapSec(a);
        let cv = false;
        if (t !== null) {
          try { cv = await dosyaMi(join(await t.kokCoz({ tur: 'kisisel', konu: a.konu }), 'profil', 'cv.pdf')); } catch { cv = false; }
        }
        kayitDenetle();
        const son = v.son;
        return {
          etkin: true,
          hazir: { hesap: hesap !== undefined, chrome: hesap?.chromeCihazi !== undefined, cv },
          vadesiGeldi: v.vadesiGeldi, sonTarama: son?.baslangic ?? null, sonraki: v.sonraki,
          suren: son?.durum === 'suruyor'
            ? { taramaId: son.taramaId, termId: son.termId, sessionId: son.sessionId, hesapId: son.hesapId, konu: son.konu }
            : null,
          sayilar: d.sayilar(),
        };
      });
    },

    liste(durum) {
      kayitDenetle();
      etkinDenetle();
      return listeGorunumu(depo().liste(durum));
    },

    async baslat() {
      kayitDenetle();
      etkinDenetle();
      depo();
      const t = terminal;
      if (t === null) throw new IlanHatasi('ilan_kapali', 'Terminal hazır değil');
      return sirala(() => baslatIc(t));
    },

    ertele(kip) {
      kayitDenetle();
      const a = etkinDenetle();
      const d = depo();
      const an = simdi();
      const zaman = d.zamanOku();
      d.zamanYaz(kip === 'sonra' ? { ...zaman, ertelendi: an } : { ...zaman, atlanan: an });
      const v = vade(d, a, an);
      bildir(d, v.vadesiGeldi);
      return { vadesiGeldi: v.vadesiGeldi, sonraki: v.sonraki };
    },

    isaretle(anahtar, durum) {
      kayitDenetle();
      const a = etkinDenetle();
      const d = depo();
      const sonuc = d.isaretle(anahtar, durum);
      if (sonuc === undefined) throw new IlanHatasi('bulunamadi', 'İlan bulunamadı');
      bildir(d, vade(d, a, simdi()).vadesiGeldi);
      return sonuc;
    },

    async tik(an) {
      if (s.kayitModu()) return;
      await sirala(async () => {
        if (s.kayitModu()) return;
        const a = ayar();
        const t = terminal;
        if (!a.etkin || t === null || s.kasa() === null) return;
        const d = depo();
        const degisti = await uzlastir(t, d, a);
        if (s.kayitModu()) return;
        const v = vade(d, a, an).vadesiGeldi;
        if (degisti || (sonVade !== null && sonVade !== v)) bildir(d, v);
        else sonVade = v;
      });
    },
  };
}
