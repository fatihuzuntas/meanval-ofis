// Host terminal akışı: birleştirme, RAM halkası ve geri basınç (S16 §7).
import {
  TERMINAL_VERI_BAYT, terminalSahneSunumu, type TerminalAboneSonucu, type TerminalDurumCercevesi,
  type TerminalHassasiyeti, type TerminalKancaOlayi, type TerminalKapanisOzeti, type TerminalSahneCercevesi, type TerminalVeriCercevesi,
} from '@ofis/contracts';
import {
  AkisIzleyici, cerceveYaz, drainTemizle, duraklamaBaslat, duraklamaBitir, durumZorla, siraliDurumlariYaz, soketDoldur,
  type AboneKaydi, type BaglantiDurumu, type TerminalAkisiSecenekleri, type TerminalBaglantisi,
} from './akisIzleyici.js';
import type { PtyDuraklamaBildirimi } from '../kaynak/izleyici.js';
import { TerminalHalkasi, VARSAYILAN_HALKA_BAYT } from './halka.js';
import { KapanisHafizasi } from './kapanisHafizasi.js';
import { dinlemeyiBirak, type PtyAkis, type PtyDinlemeBirak } from './pty.js';

export type { TerminalAkisiSecenekleri, TerminalBaglantisi } from './akisIzleyici.js';
export type { PtyAkis, PtyDinlemeBirak } from './pty.js';

export const BIRLESME_MS = 16;
export const BIRLESME_BAYT = 32 * 1024;
export const DURAKLAT_BAYT = 256 * 1024;
export const SURDUR_BAYT = 64 * 1024;

const MAKS_HAM_PARCA_BAYT = Math.floor(TERMINAL_VERI_BAYT / 4) * 3;

type Kapanis = TerminalKapanisOzeti & { readonly bitir: () => void };

interface TerminalKaydi {
  readonly termId: string; readonly pty: PtyAkis; readonly halka: TerminalHalkasi; readonly nesil: number;
  readonly aboneler: Map<number, AboneKaydi>;
  dinlemeBirak: PtyDinlemeBirak | (() => void) | void;
  tamponlar: Buffer[]; tamponBayt: number; zamanlayici: ReturnType<typeof setTimeout> | null;
  duraklatildi: boolean; duraklamaBaslangic: number | null;
  kapanis: Kapanis | null;
}

export class TerminalAkisi {
  readonly #kayitModuAcik: () => boolean;
  readonly #modRev: (() => number) | undefined;
  readonly #duraklamaBildir: ((olay: PtyDuraklamaBildirimi) => void) | undefined;
  readonly #saat: () => number;
  readonly #birlesmeMs: number; readonly #birlesmeBayt: number;
  readonly #duraklatBayt: number; readonly #surdurBayt: number; readonly #halkaBayt: number;
  readonly #terminaller = new Map<string, TerminalKaydi>();
  readonly #nesiller = new Map<string, number>();
  readonly #baglantilar = new Map<number, BaglantiDurumu>();
  readonly #nesilTabani: number;
  readonly #izleyiciler = new AkisIzleyici();
  readonly #hafiza = new KapanisHafizasi();

  constructor(sec: TerminalAkisiSecenekleri) {
    this.#kayitModuAcik = sec.kayitModuAcik; this.#modRev = sec.modRev;
    this.#duraklamaBildir = sec.duraklamaBildir; this.#saat = sec.saat ?? Date.now;
    this.#birlesmeMs = sec.birlesmeMs ?? BIRLESME_MS; this.#birlesmeBayt = sec.birlesmeBayt ?? BIRLESME_BAYT;
    this.#duraklatBayt = sec.duraklatBayt ?? DURAKLAT_BAYT; this.#surdurBayt = sec.surdurBayt ?? SURDUR_BAYT;
    this.#halkaBayt = sec.halkaBayt ?? VARSAYILAN_HALKA_BAYT;
    this.#nesilTabani = sec.nesilTabani === undefined ? 0 : sec.nesilTabani;
    if (!Number.isSafeInteger(this.#nesilTabani) || this.#nesilTabani < 0) throw new RangeError('nesilTabani geçersiz');
    if (this.#birlesmeMs < 0) throw new RangeError('birlesmeMs negatif olamaz');
    const bayt = this.#birlesmeBayt;
    if (!Number.isInteger(bayt) || bayt <= 0 || bayt > MAKS_HAM_PARCA_BAYT) throw new RangeError(`birlesmeBayt 1..${MAKS_HAM_PARCA_BAYT} olmalı`);
    if (this.#duraklatBayt <= 0 || this.#surdurBayt < 0 || this.#surdurBayt > this.#duraklatBayt) throw new RangeError('Geri basınç eşikleri geçersiz');
  }

  ekle(termId: string, pty: PtyAkis): void {
    if (this.#terminaller.has(termId)) throw new Error(`Terminal akışı zaten kayıtlı: ${termId}`);
    const kayit: TerminalKaydi = {
      termId, pty, nesil: this.yeniNesil(termId), halka: new TerminalHalkasi(this.#halkaBayt), aboneler: new Map(),
      dinlemeBirak: undefined, tamponlar: [], tamponBayt: 0, zamanlayici: null, duraklatildi: false, duraklamaBaslangic: null, kapanis: null,
    };
    this.#terminaller.set(termId, kayit);
    try { kayit.dinlemeBirak = pty.onData((veri) => this.#veriGeldi(kayit, veri)); }
    catch (hata) { this.#terminaller.delete(termId); throw hata; }
    this.#hafiza.sil(termId);
  }

  yeniNesil(termId: string): number {
    const nesil = (this.#nesiller.get(termId) ?? this.#nesilTabani) + 1;
    if (!Number.isSafeInteger(nesil)) throw new RangeError('Terminal nesli sınırı aşıldı');
    this.#nesiller.set(termId, nesil);
    return nesil;
  }

  varMi(termId: string): boolean { return this.#terminaller.has(termId); }
  duraklatildiMi(termId: string): boolean { return this.#terminaller.get(termId)?.duraklatildi ?? false; }
  aboneSayisi(termId: string): number { return this.#terminaller.get(termId)?.aboneler.size ?? 0; }
  onaylanmamisBayt(termId: string, baglantiNo: number): number {
    return this.#terminaller.get(termId)?.aboneler.get(baglantiNo)?.bekleyenBayt ?? 0;
  }

  bosalt(termId: string): void {
    const kayit = this.#terminaller.get(termId);
    if (kayit !== undefined) this.#tamponYay(kayit, true);
  }

  /** Bağlantıyı tüm terminallerin sahne/durum yayınına ekler (PTY verisi gitmez). */
  izle(baglanti: TerminalBaglantisi): { ok: boolean } { this.#izleyiciler.ekle(baglanti); return { ok: true }; }

  abone(termId: string, baglanti: TerminalBaglantisi, sonSeq?: number): TerminalAboneSonucu {
    const kayit = this.#terminaller.get(termId);
    if (kayit === undefined) {
      const ozet = this.#hafiza.al(termId);
      if (ozet === undefined) return { ok: false, nesil: this.#nesiller.get(termId) ?? 0, eksikGecmis: false };
      const { nesil, ...kapanis } = ozet;
      return { ok: false, nesil, eksikGecmis: false, kapanis };
    }
    this.#tamponYay(kayit, true);
    const istenen = sonSeq === undefined ? 0 : Math.max(0, Math.floor(sonSeq));
    // Host'un üretmediği seq istenirse (eski oturum) imleç sona çekilir, istemci sıfırlasın diye eksik bildirilir.
    const ileride = istenen > kayit.halka.sonSeq;
    const dilim = kayit.halka.sonrasi(ileride ? kayit.halka.sonSeq : istenen);
    // Bildirilen boşluğun ötesinden başlanır; sonradan açılan boşluk aboneyi düşürür (#aboneyeAkit).
    const ilk = dilim.parcalar[0]?.seq ?? kayit.halka.sonSeq + 1;
    const imlec = ileride ? kayit.halka.sonSeq : dilim.eksikGecmis ? ilk - 1 : istenen;
    const baglantiDurumu = this.#baglantiDurumuAl(baglanti);
    baglantiDurumu.terminaller.add(termId);
    const abone: AboneKaydi = { baglantiNo: baglanti.baglantiNo, baglantiDurumu, hazir: false, sonGonderilenSeq: imlec,
      bekleyenler: [], bekleyenBas: 0, bekleyenBayt: 0, baskiAltinda: false, bekleyenDurumlar: [], durumGitti: false };
    kayit.aboneler.set(baglanti.baglantiNo, abone);
    this.#basincGuncelle(kayit);

    const baslat = (): void => {
      if (kayit.aboneler.get(baglanti.baglantiNo) === abone) { abone.hazir = true; this.#aboneyeAkit(kayit, abone); }
    };
    if (baglanti.yanittanSonra !== undefined) baglanti.yanittanSonra(baslat); else baslat();
    return { ok: true, nesil: kayit.nesil, eksikGecmis: dilim.eksikGecmis || ileride };
  }

  birak({ baglantiNo }: Pick<TerminalBaglantisi, 'baglantiNo'>, termId: string): boolean {
    const kayit = this.#terminaller.get(termId);
    if (kayit === undefined || !kayit.aboneler.delete(baglantiNo)) return false;
    this.#baglantidanBirak(baglantiNo, termId);
    this.#basincGuncelle(kayit);
    this.#kapanisDenetle(kayit);
    return true;
  }

  onay(termId: string, baglantiNo: number, seq: number): boolean {
    const kayit = this.#terminaller.get(termId);
    const abone = kayit?.aboneler.get(baglantiNo);
    if (kayit === undefined || abone === undefined) return false;
    while (abone.bekleyenBas < abone.bekleyenler.length) {
      const oge = abone.bekleyenler[abone.bekleyenBas];
      if (oge === undefined || oge.seq > seq) break;
      abone.bekleyenBas += 1;
      abone.bekleyenBayt = Math.max(0, abone.bekleyenBayt - oge.bayt);
    }
    if (abone.bekleyenBas > 64 && abone.bekleyenBas * 2 >= abone.bekleyenler.length) {
      abone.bekleyenler = abone.bekleyenler.slice(abone.bekleyenBas); abone.bekleyenBas = 0;
    }
    if (abone.baskiAltinda && abone.bekleyenBayt < this.#surdurBayt) {
      abone.baskiAltinda = false; if (abone.hazir) this.#aboneyeAkit(kayit, abone);
    }
    this.#basincGuncelle(kayit);
    this.#kapanisDenetle(kayit);
    return true;
  }

  durumGonder(termId: string, durum: TerminalDurumCercevesi['durum'], cikisKodu?: number): void {
    const kayit = this.#terminaller.get(termId);
    if (kayit === undefined) return;
    this.#tamponYay(kayit, true);
    const cerceve = this.#durumCercevesi(kayit, durum, cikisKodu);
    if (cerceve === null) return;
    this.#izleyiciler.yaz(cerceve, (no) => kayit.aboneler.has(no));
    for (const abone of [...kayit.aboneler.values()]) {
      abone.bekleyenDurumlar.push({ sonSeq: kayit.halka.sonSeq, cerceve });
      if (abone.hazir) this.#aboneyeAkit(kayit, abone);
    }
  }

  /** PTY çıkışı: özet hafızaya yazılır, abonelere kalan veriden SONRA durum gider; süre dolunca zorla yazılıp kaldırılır. */
  kapanisaGec(termId: string, durum: TerminalKapanisOzeti['durum'], cikisKodu?: number, beklemeMs = 5000): Promise<void> {
    const kayit = this.#terminaller.get(termId);
    if (kayit === undefined || kayit.kapanis !== null) return Promise.resolve();
    const ozet = { durum, ...(cikisKodu === undefined ? {} : { cikisKodu }) };
    this.#hafiza.kaydet(termId, { ...ozet, nesil: kayit.nesil });
    this.#tamponYay(kayit, true);
    return new Promise((coz) => {
      const sure = setTimeout(() => {
        try { durumZorla(kayit.aboneler.values(), this.#durumCercevesi(kayit, durum, cikisKodu)); }
        finally { bitir(); }
      }, beklemeMs);
      sure.unref?.();
      const bitir = (): void => { clearTimeout(sure); if (this.#terminaller.get(termId) === kayit) this.kaldir(termId); coz(); };
      kayit.kapanis = { ...ozet, bitir };
      const cerceve = this.#durumCercevesi(kayit, durum, cikisKodu);
      if (cerceve !== null) this.#izleyiciler.yaz(cerceve, (no) => kayit.aboneler.has(no));
      for (const abone of [...kayit.aboneler.values()]) if (abone.hazir) this.#aboneyeAkit(kayit, abone);
      this.#kapanisDenetle(kayit);
    });
  }

  sahneGonder(termId: string, olay: TerminalKancaOlayi, hassasiyet: TerminalHassasiyeti): void {
    const kayit = this.#terminaller.get(termId);
    if (kayit === undefined) return;
    const rev = this.#yayinModRev();
    if (rev === null) return;
    const ham: TerminalSahneCercevesi = { tur: 'terminal.sahne', termId, olay, ...(rev !== undefined ? { modRev: rev } : {}) };
    const cerceve = terminalSahneSunumu(ham, hassasiyet);
    this.#izleyiciler.yaz(cerceve, (no) => kayit.aboneler.has(no));
    for (const abone of [...kayit.aboneler.values()]) {
      if (abone.hazir) this.#ekCerceveYaz(abone, cerceve);
    }
  }

  kayitModuDegisti(): void {
    const acik = this.#kayitModuAcikMi();
    for (const kayit of this.#terminaller.values()) {
      if (acik) for (const abone of kayit.aboneler.values()) abone.bekleyenDurumlar.length = 0;
      this.#basincGuncelle(kayit);
    }
  }

  kaldir(termId: string): void {
    const kayit = this.#terminaller.get(termId);
    if (kayit === undefined) return;
    this.#terminaller.delete(termId);
    if (kayit.zamanlayici !== null) { clearTimeout(kayit.zamanlayici); kayit.zamanlayici = null; }
    dinlemeyiBirak(kayit.dinlemeBirak);
    // Akış kalksa da pty yaşıyorsa duraklatılmış kalmasın.
    if (kayit.duraklatildi) duraklamaBitir(kayit, this.#terminaller.values(), this.#saat, true, this.#duraklamaBildir);
    for (const baglantiNo of kayit.aboneler.keys()) this.#baglantidanBirak(baglantiNo, termId);
    kayit.aboneler.clear();
    kayit.tamponlar = []; kayit.tamponBayt = 0;
    kayit.halka.temizle();
    const kapanis = kayit.kapanis;
    kayit.kapanis = null;
    kapanis?.bitir();
  }

  hepsiniKaldir(): void {
    for (const termId of [...this.#terminaller.keys()]) this.kaldir(termId);
    for (const bd of this.#baglantilar.values()) drainTemizle(bd);
    this.#baglantilar.clear();
    this.#nesiller.clear();
    this.#izleyiciler.temizle();
    this.#hafiza.temizle();
  }

  #veriGeldi(kayit: TerminalKaydi, ham: string | Uint8Array): void {
    if (this.#terminaller.get(kayit.termId) !== kayit) return;
    const parca = typeof ham === 'string' ? Buffer.from(ham, 'utf8') : Buffer.from(ham);
    if (parca.byteLength === 0) return;
    kayit.tamponlar.push(parca);
    kayit.tamponBayt += parca.byteLength;
    if (kayit.tamponBayt >= this.#birlesmeBayt) this.#tamponYay(kayit, false);
    if (kayit.tamponBayt === 0) {
      if (kayit.zamanlayici !== null) { clearTimeout(kayit.zamanlayici); kayit.zamanlayici = null; }
    } else if (kayit.zamanlayici === null) {
      kayit.zamanlayici = setTimeout(() => { kayit.zamanlayici = null; this.#tamponYay(kayit, true); }, this.#birlesmeMs);
      kayit.zamanlayici.unref?.();
    }
  }

  #tamponYay(kayit: TerminalKaydi, hepsi: boolean): void {
    if (hepsi && kayit.zamanlayici !== null) { clearTimeout(kayit.zamanlayici); kayit.zamanlayici = null; }
    if (kayit.tamponBayt === 0) return;
    const ilk = kayit.tamponlar[0];
    const tum = kayit.tamponlar.length === 1 && ilk !== undefined ? ilk : Buffer.concat(kayit.tamponlar, kayit.tamponBayt);
    const tamBayt = hepsi ? tum.byteLength : Math.floor(tum.byteLength / this.#birlesmeBayt) * this.#birlesmeBayt;
    const kalan = tamBayt < tum.byteLength ? Buffer.from(tum.subarray(tamBayt)) : null;
    kayit.tamponlar = kalan === null ? [] : [kalan];
    kayit.tamponBayt = kalan?.byteLength ?? 0;
    for (let konum = 0; konum < tamBayt; konum += this.#birlesmeBayt) {
      this.#parcaYay(kayit, tum.subarray(konum, Math.min(konum + this.#birlesmeBayt, tamBayt)));
    }
  }

  #parcaYay(kayit: TerminalKaydi, hamBayt: Uint8Array): void {
    if (kayit.halka.ekle(hamBayt) === null) return;
    if (!this.#kayitModuAcikMi()) for (const abone of [...kayit.aboneler.values()]) if (abone.hazir) this.#aboneyeAkit(kayit, abone);
    this.#basincGuncelle(kayit);
  }

  #aboneyeAkit(kayit: TerminalKaydi, abone: AboneKaydi): void {
    const ilkRev = this.#yayinModRev();
    const durumYaz = (cerceve: TerminalDurumCercevesi): boolean => this.#ekCerceveYaz(abone, cerceve);
    if (ilkRev === null || !siraliDurumlariYaz(abone, ilkRev, durumYaz) || abone.baskiAltinda) return;
    const dilim = kayit.halka.sonrasi(abone.sonGonderilenSeq);
    // İmleç sonrası halkadan düştü (ör. kayıt modunda taşma): sessiz boşluk yerine abonelik düşer, yeniden abone eksikGecmis alır.
    if (dilim.eksikGecmis) { this.birak(abone, kayit.termId); return; }
    for (const parca of dilim.parcalar) {
      if (kayit.aboneler.get(abone.baglantiNo) !== abone) return;
      if (abone.baglantiDurumu.soketDolu || abone.baskiAltinda) break;
      const rev = this.#yayinModRev();
      if (rev === null) break;
      const cerceve: TerminalVeriCercevesi = { tur: 'terminal.veri', termId: kayit.termId, nesil: kayit.nesil, seq: parca.seq,
        veri: Buffer.from(parca.veri).toString('base64'), ...(rev !== undefined ? { modRev: rev } : {}) };
      const sonuc = cerceveYaz(abone.baglantiDurumu, cerceve);
      if (sonuc === 'yazilamaz') { this.#baglantiKoptu(abone.baglantiNo); return; }
      abone.sonGonderilenSeq = parca.seq;
      abone.bekleyenler.push({ seq: parca.seq, bayt: parca.veri.byteLength });
      abone.bekleyenBayt += parca.veri.byteLength;
      if (abone.bekleyenBayt >= this.#duraklatBayt) abone.baskiAltinda = true;
      if (sonuc === 'bekle') { this.#soketDoldu(abone.baglantiDurumu); break; }
      if (!siraliDurumlariYaz(abone, rev, durumYaz)) break;
    }
    this.#basincGuncelle(kayit);
    this.#kapanisDurumu(kayit, abone);
  }

  #kapanisDurumu(kayit: TerminalKaydi, abone: AboneKaydi): void {
    const k = kayit.kapanis;
    if (k === null || abone.durumGitti || abone.sonGonderilenSeq < kayit.halka.sonSeq || abone.baglantiDurumu.soketDolu) return;
    const cerceve = kayit.aboneler.get(abone.baglantiNo) === abone ? this.#durumCercevesi(kayit, k.durum, k.cikisKodu) : null;
    if (cerceve === null) return;
    const sonuc = cerceveYaz(abone.baglantiDurumu, cerceve);
    if (sonuc === 'yazilamaz') { this.#baglantiKoptu(abone.baglantiNo); return; }
    abone.durumGitti = true;
    if (sonuc === 'bekle') this.#soketDoldu(abone.baglantiDurumu);
    this.#kapanisDenetle(kayit);
  }

  /** Tüm aboneler durumu aldı ve veriyi onayladıysa kapanış tamamlanır. */
  #kapanisDenetle(kayit: TerminalKaydi): void {
    if (kayit.kapanis === null) return;
    for (const a of kayit.aboneler.values()) if (!a.durumGitti || a.bekleyenBayt > 0) return;
    kayit.kapanis.bitir();
  }

  #durumCercevesi(kayit: TerminalKaydi, durum: TerminalDurumCercevesi['durum'], cikisKodu?: number): TerminalDurumCercevesi | null {
    const rev = this.#yayinModRev();
    if (rev === null) return null;
    return { tur: 'terminal.durum', termId: kayit.termId, nesil: kayit.nesil, durum,
      ...(cikisKodu !== undefined ? { cikisKodu } : {}), ...(rev !== undefined ? { modRev: rev } : {}) };
  }

  #ekCerceveYaz(abone: AboneKaydi, cerceve: TerminalDurumCercevesi | TerminalSahneCercevesi): boolean {
    const sonuc = cerceveYaz(abone.baglantiDurumu, cerceve);
    if (sonuc === 'yazilamaz') this.#baglantiKoptu(abone.baglantiNo);
    else if (sonuc === 'bekle') this.#soketDoldu(abone.baglantiDurumu);
    return sonuc === 'gonderildi';
  }

  #soketDoldu(bd: BaglantiDurumu): void {
    soketDoldur(bd, () => this.#drainOldu(bd.baglanti.baglantiNo));
    for (const kayit of this.#kayitlar(bd)) this.#basincGuncelle(kayit);
  }

  #drainOldu(baglantiNo: number): void {
    const bd = this.#baglantilar.get(baglantiNo);
    if (bd === undefined) return;
    bd.soketDolu = false; bd.drainIptal = null;
    for (const termId of [...bd.terminaller]) {
      const kayit = this.#terminaller.get(termId);
      const abone = kayit?.aboneler.get(baglantiNo);
      if (kayit === undefined || abone === undefined) continue;
      if (abone.hazir) this.#aboneyeAkit(kayit, abone);
      this.#basincGuncelle(kayit);
    }
  }

  #baglantidanBirak(baglantiNo: number, termId: string): void {
    const bd = this.#baglantilar.get(baglantiNo);
    if (bd !== undefined && bd.terminaller.delete(termId) && bd.terminaller.size === 0) drainTemizle(bd);
  }

  #baglantiDurumuAl(baglanti: TerminalBaglantisi): BaglantiDurumu {
    const mevcut = this.#baglantilar.get(baglanti.baglantiNo);
    if (mevcut !== undefined) return mevcut;
    const yeni: BaglantiDurumu = { baglanti, soketDolu: false, drainIptal: null, terminaller: new Set() };
    this.#baglantilar.set(baglanti.baglantiNo, yeni);
    baglanti.kapaninca(() => this.#baglantiKoptu(baglanti.baglantiNo));
    baglanti.aboneOldu?.((termId) => this.birak(baglanti, termId));
    return yeni;
  }

  #baglantiKoptu(baglantiNo: number): void {
    const bd = this.#baglantilar.get(baglantiNo);
    if (bd === undefined) return;
    this.#baglantilar.delete(baglantiNo);
    drainTemizle(bd);
    for (const kayit of this.#kayitlar(bd)) {
      kayit.aboneler.delete(baglantiNo); this.#basincGuncelle(kayit); this.#kapanisDenetle(kayit);
    }
    bd.terminaller.clear();
  }

  #kayitlar(bd: BaglantiDurumu): TerminalKaydi[] {
    return [...bd.terminaller].flatMap((t) => this.#terminaller.get(t) ?? []);
  }

  #basincGuncelle(kayit: TerminalKaydi): void {
    const baski = !this.#kayitModuAcikMi()
      && [...kayit.aboneler.values()].some((a) => a.baskiAltinda || a.baglantiDurumu.soketDolu);
    if (baski && !kayit.duraklatildi) duraklamaBaslat(kayit, this.#terminaller.values(), this.#saat, this.#duraklamaBildir);
    else if (!baski && kayit.duraklatildi) duraklamaBitir(kayit, this.#terminaller.values(), this.#saat, false, this.#duraklamaBildir);
  }

  #kayitModuAcikMi(): boolean { try { return this.#kayitModuAcik() !== false; } catch { return true; } }
  #yayinModRev(): number | undefined | null {
    if (this.#kayitModuAcikMi()) return null;
    if (this.#modRev === undefined) return undefined;
    try { return this.#modRev(); } catch { return null; }
  }
}
