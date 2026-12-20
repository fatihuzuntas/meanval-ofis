// Cep'e terminal durumu, Remote Control adresi ve içeriksiz bildirimler gider.
import { TERMINAL_OTURUM_DESENI } from '@ofis/contracts';
import { TERMINAL_ARAC_AD_EN_COK, TERMINAL_SATIR_EN_COK, TERMINAL_SIRADA_EN_COK, type TerminalIsi } from '@ofis/mobil-protokol';
import type { KayitModu } from '../cikis/kayitModu.js';
import type { TerminalMobilDegisimi, TerminalMobilKaynagi, TerminalMobilOturumu } from '../terminal/mobilDurum.js';
import { OFIS_ID, type KimlikCevirici } from './anliklar.js';
import type { Zamanlayici } from './baglanti.js';
import type { AnlikPushTuru } from './pushKur.js';

/**
 * Eski Cep'in katı şeması `is.liste`'deki `terminaller` anahtarını tanımaz ve bütün paketi reddeder. Cep bu
 * sürümle yayınlanıp telefonda yenilenince true yapılmalı (MASA_ISLERI_GONDER ile aynı yöntem).
 */
export const TERMINAL_CEP_GONDER = { acik: true };
/** Cep yeni durum ve adres alanını tanıyınca açılır. */
export const TERMINAL_AYRINTI_GONDER = { acik: true };
/** Cep meşgul alanlarını (sonOlay, acikArac, sirada, dongu, teslimSorunu) tanıyınca açılır. */
export const TERMINAL_MESGUL_GONDER = { acik: false };
/** Cep `terminal.ekran.iste`, `terminal.tus` ve `terminal.kapat` gönderir; kapalıyken üçü de `desteklenmiyor` ile reddedilir. */
export const TERMINAL_EKRAN_GONDER = { acik: true };
/** Onay bu süre içinde çözülmezse bir kez push gider. */
export const TERMINAL_ONAY_PUSH_MS = 30_000;
/** Biten oturum bu kadar saat listede kalır. */
export const TERMINAL_SON_SAAT = 24;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ETIKET_EN_COK = 30;
const TERMINAL_TUR_PUSH_MS = 60_000;

export interface TerminalIsleriSecenekleri {
  kaynak: TerminalMobilKaynagi;
  kayitModu: Pick<KayitModu, 'acik'>;
  kimlik: KimlikCevirici;
  saat: () => number;
  zamanlayici: Zamanlayici;
  pushIzni: (t: AnlikPushTuru) => boolean;
  /** `gonderilebilir` şifrelemeden sonra, gönderimden hemen önce yeniden denetlenir (kayıt modu yarışı). */
  push: (duz: { anahtar: string; tur: 'is'; baslik: string; govde: string; etiket: string }, gonderilebilir: () => boolean) => Promise<unknown>;
  degisti: () => void;
  /** MASA_ISLERI_GONDER (döngüsel import olmasın diye dışarıdan). */
  masaAcik: () => boolean;
  log: (satir: string) => void;
}

interface OnayBekleyen { bolum: number; iptal: () => void }
interface SonDurum { durum: TerminalIsi['durum']; bolum: number; turBaslangici: number; teslim: boolean }

const zaman = (x: number): number => Math.max(0, Math.trunc(x));

/** Kilit ekranında görünür: proje adı ya da kişisel konu (≤ 30), gövde boş. */
function pushBasligi(etiket: string | undefined, olay: string): string {
  const ad = etiket !== undefined ? etiket.slice(0, ETIKET_EN_COK).trim() : '';
  return ad.length > 0 ? `${ad}: ${olay.replace(/^Terminal /, 'terminal ')}` : olay;
}

/** Meşgul alanları: yalnız bayrak açıkken, canlı ve gizli olmayan satırda; görünür durumla tutarlı. */
function mesgulAlanlari(o: TerminalMobilOturumu, durum: TerminalIsi['durum']): Partial<TerminalIsi> {
  if (!TERMINAL_MESGUL_GONDER.acik) return {};
  const ad = o.acikArac?.ad.slice(0, TERMINAL_ARAC_AD_EN_COK);
  const sirada = Math.min(Math.trunc(o.sirada ?? 0), TERMINAL_SIRADA_EN_COK);
  return {
    ...(o.sonOlay === undefined ? {} : { sonOlay: zaman(o.sonOlay) }),
    ...(o.acikArac !== undefined && ad !== undefined && ad.length > 0 ? { acikArac: { ad, baslangic: zaman(o.acikArac.baslangic) } } : {}),
    ...(sirada >= 1 ? { sirada } : {}),
    ...(o.dongu === true && durum === 'calisiyor' ? { dongu: true as const } : {}),
    ...(o.teslimSorunu === true && durum === 'yanitBekliyor' ? { teslimSorunu: true as const } : {}),
  };
}

function cepDurumu(durum: TerminalIsi['durum']): TerminalIsi['durum'] {
  return !TERMINAL_AYRINTI_GONDER.acik && durum === 'yanitBekliyor' ? 'calisiyor' : durum;
}

export class TerminalIsleri {
  readonly #s: TerminalIsleriSecenekleri;
  readonly #kurulus: number;
  readonly #bekleyenler = new Map<string, OnayBekleyen>();
  /** termId → son bildirilen durum ve onay bölümü (zamanlayıcı dolunca karşılaştırılır). */
  readonly #son = new Map<string, SonDurum>();
  readonly #birak: () => void;
  #kesilmeGitti = false;
  /** Süren kesilme push'u: eşzamanlı zorunlu eşitlemeler aynı sözü bekler (çift gönderim yok). */
  #kesilmeSuren: Promise<void> | null = null;

  constructor(s: TerminalIsleriSecenekleri) {
    this.#s = s;
    this.#kurulus = s.saat();
    this.#birak = s.kaynak.dinle((d) => { this.#degisim(d); });
  }

  etkin(): boolean {
    return TERMINAL_CEP_GONDER.acik && this.#s.masaAcik();
  }

  satirlar(): TerminalIsi[] {
    const gizli = this.#s.kayitModu.acik;
    const esik = this.#s.saat() - TERMINAL_SON_SAAT * 3_600_000;
    return this.#s.kaynak.oturumlar(esik, TERMINAL_SATIR_EN_COK).flatMap((o): TerminalIsi[] => {
      if (!UUID.test(o.termId)) return [];
      const durum = cepDurumu(o.durum);
      const taban = { termId: o.termId, durum, olusturuldu: zaman(o.baslangic), guncellendi: zaman(o.guncellendi) };
      if (gizli) return [{ ...taban, gizli: true, uzaktan: false }];
      const canli = durum !== 'bitti' && durum !== 'kesildi';
      const adres = canli && TERMINAL_AYRINTI_GONDER.acik ? this.#s.kaynak.adres(o.termId) : undefined;
      const proje = o.hedefTur === 'proje' && o.projeId !== undefined && OFIS_ID.test(o.projeId)
        ? o.projeId : undefined;
      return [{
        ...taban, gizli: false, hedefTur: o.hedefTur,
        ...(proje === undefined ? {} : { projeId: this.#s.kimlik.sun('proje', proje) }),
        ...(adres !== undefined && TERMINAL_OTURUM_DESENI.test(adres) ? { adres } : {}),
        uzaktan: canli && o.uzaktan,
        ...(canli ? mesgulAlanlari(o, durum) : {}),
      }];
    });
  }

  /** Açılışta yarım kalıp kesilen oturumlar için tek push; gönderilemezse sonraki çağrıda yeniden denenir. */
  kesilmeBildir(): Promise<void> {
    if (this.#kesilmeSuren !== null) return this.#kesilmeSuren;
    const n = this.#s.kaynak.acilistaKesilen;
    if (!this.etkin() || n <= 0 || this.#kesilmeGitti || this.#s.kayitModu.acik || !this.#s.pushIzni('is')) return Promise.resolve();
    const suren = this.#kesilmeGonder(n).finally(() => { this.#kesilmeSuren = null; });
    this.#kesilmeSuren = suren;
    return suren;
  }

  async #kesilmeGonder(n: number): Promise<void> {
    try {
      const sonuc = await this.#s.push({
        anahtar: `terminal-kesildi|${this.#kurulus}`, tur: 'is', govde: '', etiket: 'is-terminal',
        baslik: n === 1 ? 'Terminal oturumu kesildi' : `${n} terminal oturumu kesildi`,
      }, () => this.#gonderilebilir());
      if (sonuc === true) this.#kesilmeGitti = true;
    } catch {
      this.#s.log('mobil köprü: terminal kesilme bildirimi gönderilemedi');
    }
  }

  /** Gönderim anında: bayrak açık, kayıt modu kapalı, push izni var. */
  #gonderilebilir(): boolean {
    return this.etkin() && !this.#s.kayitModu.acik && this.#s.pushIzni('is');
  }

  kapat(): void {
    this.#birak();
    for (const b of this.#bekleyenler.values()) b.iptal();
    this.#bekleyenler.clear();
    this.#son.clear();
  }

  #degisim(d: TerminalMobilDegisimi): void {
    if (!this.etkin()) return;
    if (d.tur === 'kapandi') {
      this.#iptal(d.termId);
      this.#son.delete(d.termId);
      if (d.durum === 'bitti' && !d.kullanici) {
        void this.#bildir(`terminal-bitti|${d.termId}|${d.baslangic}`, d.termId, pushBasligi(d.etiket, 'Terminal oturumu bitti'));
      }
    } else {
      const { oturum: o, onayBolumu: bolum } = d;
      this.#turDurumu(d);
      if (o.durum === 'onayBekliyor') this.#onayKur(o.termId, bolum, pushBasligi(d.etiket, 'Terminal onay bekliyor'));
      else this.#iptal(o.termId);
    }
    this.#s.degisti();
  }

  #turDurumu({ oturum: o, onayBolumu: bolum, etiket }: Extract<TerminalMobilDegisimi, { tur: 'durum' }>): void {
    const onceki = this.#son.get(o.termId);
    const { durum } = o;
    const turBaslangici = onceki === undefined ? o.baslangic
      : onceki.durum === 'yanitBekliyor' && durum !== 'yanitBekliyor' ? o.guncellendi : onceki.turBaslangici;
    const teslim = o.teslimSorunu === true;
    this.#son.set(o.termId, { durum, bolum, turBaslangici, teslim });
    if (TERMINAL_MESGUL_GONDER.acik && teslim && onceki?.teslim !== true) {
      void this.#bildir(`terminal-teslim|${o.termId}|${o.guncellendi}`, o.termId, pushBasligi(etiket, 'Claude mesajı almadı'), TERMINAL_MESGUL_GONDER);
    }
    if (TERMINAL_AYRINTI_GONDER.acik && durum === 'yanitBekliyor' && onceki?.durum !== durum
      && o.guncellendi - turBaslangici >= TERMINAL_TUR_PUSH_MS) {
      void this.#bildir(`terminal-tur|${o.termId}|${turBaslangici}`, o.termId, pushBasligi(etiket, 'Claude bitirdi'), TERMINAL_AYRINTI_GONDER);
    }
  }

  #onayKur(termId: string, bolum: number, baslik: string): void {
    if (this.#bekleyenler.get(termId)?.bolum === bolum) return;
    this.#iptal(termId);
    const iptal = this.#s.zamanlayici.sonra(TERMINAL_ONAY_PUSH_MS, () => {
      if (this.#bekleyenler.get(termId)?.bolum !== bolum) return;
      this.#bekleyenler.delete(termId);
      const son = this.#son.get(termId);
      if (!this.etkin() || son?.durum !== 'onayBekliyor' || son.bolum !== bolum) return;
      void this.#bildir(`terminal-onay|${termId}|${bolum}`, termId, baslik);
    });
    this.#bekleyenler.set(termId, { bolum, iptal });
  }

  #iptal(termId: string): void {
    const b = this.#bekleyenler.get(termId);
    if (b === undefined) return;
    this.#bekleyenler.delete(termId);
    b.iptal();
  }

  /** `bayrak` verilirse gönderim anında yeniden denetlenir. */
  async #bildir(anahtar: string, termId: string, baslik: string, bayrak?: { acik: boolean }): Promise<void> {
    const gonderilebilir = (): boolean => this.#gonderilebilir() && (bayrak === undefined || bayrak.acik);
    if (!gonderilebilir()) return;
    await this.#s.push({ anahtar, tur: 'is', baslik, govde: '', etiket: `is-${termId}` }, gonderilebilir)
      .catch(() => this.#s.log('mobil köprü: terminal bildirimi gönderilemedi'));
  }
}
