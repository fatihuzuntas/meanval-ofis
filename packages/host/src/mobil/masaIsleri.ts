// Masaüstünde başlayan görevler telefonda (Faz 5): `is.liste` anlık görünümü, canlı `is.olay`, bitiş/limit push'u ve
// telefondan yanıt. `mobil_is` bağlı telefon işleri burada değil (isler.ts). Hassas görev ve kayıt modu: satır
// içeriksiz (`gizli`), olay yok, yanıt yok. Limit push'u telefon işinde de buradan gider.
import type { KayitliOlay } from '@ofis/contracts';
import type { IsListeYuku, MacYuk, MasaIsi, TelYuk } from '@ofis/mobil-protokol';
import type { KayitModu } from '../cikis/kayitModu.js';
import type { Db } from '../db.js';
import { raporAlintisi } from '../telegram/onayKartlari.js';
import type { TerminalMobilKaynagi } from '../terminal/mobilDurum.js';
import { gorunumSuzgeci, OFIS_ID, type KimlikCevirici } from './anliklar.js';
import type { Zamanlayici } from './baglanti.js';
import type { MobilDepo } from './depo.js';
import type { IslemBaglami, IslemSonucu } from './gelen.js';
import { isEkleriBirak } from './isEkleri.js';
import { adimlarOku, asamaHesapla, BITTI, gorevBasligi, sonSoru } from './isler.js';
import { isYaniti, type IsYanitiSecenekleri } from './isYaniti.js';
import { alan, gorevCozucu, OlayObegi, onemsizKosuOlayi } from './olayObegi.js';
import { bitisMetni, type AnlikPushTuru } from './pushKur.js';
import { TerminalIsleri } from './terminalIsleri.js';

type IsYanitla = Extract<TelYuk, { tur: 'is.yanitla' }>;

/**
 * `is.liste`, masaüstü görevinin `is.olay`/bitiş push'u ve masaüstü görevine yanıt/durdurma kabulü. Eski Cep'in
 * katı şeması `is.liste`'yi tanımaz ve zarfı reddeder (kuyruk tıkanır). Cep bu sürümle yayınlanıp telefonda
 * yenilenince true yapılmalı (IS_SORUSU_GONDER ile aynı yöntem).
 */
export const MASA_ISLERI_GONDER = { acik: true };

const LISTE_GECIKME_MS = 500;
const EN_COK = 30;
const TETIK = /^(gorev|adim|onay)\.|^plan\.hazir$/;
const SON_KOSU = `(SELECT MAX(COALESCE(r.ended_at, r.started_at)) FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id = t.id)`;
// Görünür küme: kullanıcı/rutin görevi, telefon işi değil, sürüyor ya da eşikten sonra bitmiş.
const GORUNUR = `SELECT t.id, t.created_at, t.prompt, t.sensitivity, t.source, ${SON_KOSU} AS son FROM task t
  WHERE t.source IN ('kullanici', 'rutin') AND NOT EXISTS (SELECT 1 FROM mobil_is m WHERE m.gorev_id = t.id)
  AND (t.status NOT IN ('bitti', 'hata', 'iptal') OR COALESCE(${SON_KOSU}, t.created_at) >= ?)`;

interface Satir {
  id: string;
  created_at: number;
  prompt: string;
  sensitivity: string;
  source: string;
  son: number | null;
}

export interface MasaIsleriSecenekleri extends Pick<IsYanitiSecenekleri, 'yanitla' | 'ekler'> {
  db: Db;
  depo: Pick<MobilDepo, 'is'>;
  kayitModu: Pick<KayitModu, 'acik' | 'rev'>;
  kimlik: KimlikCevirici;
  isTtlSaat: () => number;
  rev: () => number;
  saat: () => number;
  gonder: (yuk: MacYuk) => Promise<string | null>;
  cihazId: () => string | null;
  /** Bağlı değilken olay geciktirmesi kurulmaz (canlıya geçişte liste zorla gider). */
  bagli: () => boolean;
  pushIzni: (tur: AnlikPushTuru) => boolean;
  /** `gonderilebilir` verilirse gönderimden hemen önce denetlenir (pushPlan.simdi). */
  push: (duz: { anahtar: string; tur: 'is'; baslik: string; govde: string; etiket: string }, gonderilebilir?: () => boolean) => Promise<unknown>;
  zamanlayici: Zamanlayici;
  log: (satir: string) => void;
  /** Gömülü terminal satırları (TERMINAL_CEP_GONDER arkasında). */
  terminal?: TerminalMobilKaynagi;
}

export class MasaIsleri {
  readonly #s: MasaIsleriSecenekleri;
  readonly #suzgec: ReturnType<typeof gorunumSuzgeci>;
  readonly #obek: OlayObegi;
  readonly #gorevi: (o: KayitliOlay) => string | undefined;
  readonly #terminal: TerminalIsleri | null;
  #zaman: (() => void) | null = null;

  constructor(s: MasaIsleriSecenekleri) {
    this.#s = s;
    this.#terminal = s.terminal === undefined ? null : new TerminalIsleri({
      kaynak: s.terminal, kayitModu: s.kayitModu, kimlik: s.kimlik, saat: s.saat, zamanlayici: s.zamanlayici,
      pushIzni: s.pushIzni, push: s.push, degisti: () => this.#degisti(), masaAcik: () => MASA_ISLERI_GONDER.acik, log: s.log,
    });
    this.#suzgec = gorunumSuzgeci(s.gonder);
    this.#gorevi = gorevCozucu(s.db);
    this.#obek = new OlayObegi({ kayitModu: s.kayitModu, zamanlayici: s.zamanlayici, gonder: s.gonder, log: s.log, bosalt: (id) => this.#obek.gonder(id) });
  }

  /** Telefonun gördüğü masaüstü görevi (bayrak açık ve görünür); yoksa null. */
  kabul(gorevId: string): { gizli: boolean } | null {
    if (!MASA_ISLERI_GONDER.acik) return null;
    const t = this.#satir(gorevId);
    return t === null ? null : { gizli: this.#gizli(t) };
  }

  liste(): IsListeYuku {
    const satirlar = this.#s.db.all<Satir>(`${GORUNUR} ORDER BY t.created_at DESC, t.rowid DESC LIMIT ${EN_COK}`, this.#esik());
    const isler = satirlar.flatMap((t) => { const m = this.#masaIsi(t); return m === null ? [] : [m]; });
    const yuk: IsListeYuku = { tur: 'is.liste', modRev: this.#s.kayitModu.rev, rev: this.#s.rev(), isler };
    // Bayrak kapalıyken anahtar hiç eklenmez (eski Cep'in katı şeması).
    const ti = this.#terminal;
    return ti !== null && ti.etkin() ? { ...yuk, terminaller: ti.satirlar() } : yuk;
  }

  /** Bayrak kapalıyken hiçbir şey göndermez. `zorla` değilse yalnız içerik değiştiyse gider. */
  async gonder(zorla: boolean): Promise<string | null> {
    if (!MASA_ISLERI_GONDER.acik) return null;
    const c = this.#s.cihazId();
    if (c === null) return null;
    // Liste hatası boşaltmanın geri kalanını (telefon işi eşitlemesi) durdurmaz.
    let sonuc: string | null;
    try {
      sonuc = await this.#suzgec(this.liste(), c, zorla);
    } catch {
      this.#s.log('mobil köprü: iş listesi gönderilemedi');
      return null;
    }
    if (zorla) await this.#terminal?.kesilmeBildir();
    return sonuc;
  }

  /** Olay akışı: liste geciktirmeli yenilenir, görünür görevin olayları öbeklenir, bitiş/limit push'u gider. */
  olay(o: KayitliOlay): void {
    const limit = alan(o, 'durum') === 'limit_bekliyor';
    const masa = MASA_ISLERI_GONDER.acik;
    if (!limit && !masa) return;
    if (masa && TETIK.test(o.type)) this.#degisti();
    if (!limit && onemsizKosuOlayi(o)) return;
    const gorevId = this.#gorevi(o);
    if (gorevId === undefined) return;
    const telefonIsi = this.#s.depo.is(gorevId) !== null;
    const t = telefonIsi || !masa ? null : this.#satir(gorevId);
    if (limit && (telefonIsi || t?.source === 'kullanici')) void this.#bildir(`limit|${gorevId}|${alan(o, 'runId') ?? ''}`, gorevId, 'Görev limitte', 'Bir görev limitte bekliyor');
    if (t === null) return;
    if (!this.#gizli(t)) this.#obek.ekle(gorevId, o);
    if ((o.type === 'gorev.bitti' || o.type === 'gorev.hata') && t.source === 'kullanici') {
      const n = this.#s.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id = ?', gorevId)?.n ?? 0;
      const m = bitisMetni(o.type === 'gorev.bitti' ? 'bitti' : 'hata');
      void this.#bildir(`is|${gorevId}|${n}`, gorevId, m.baslik, m.govde);
    }
  }

  /** Masaüstü görevine yanıt: görünür, gizli olmayan görev ve açık PIN oturumu şart. */
  async yanitla(yuk: IsYanitla, b: IslemBaglami): Promise<IslemSonucu> {
    const s = await this.#yanitla(yuk, b);
    if (s.durum !== 'tamam') isEkleriBirak(this.#s.ekler, yuk.ekler);
    else await this.gonder(false);
    return s;
  }

  kapat(): void {
    this.#zaman?.();
    this.#zaman = null;
    this.#obek.kapat();
    this.#terminal?.kapat();
  }

  async #yanitla(yuk: IsYanitla, b: IslemBaglami): Promise<IslemSonucu> {
    const k = this.kabul(yuk.gorevId);
    if (k === null || k.gizli) return { durum: 'ret', kod: 'gorev_yok' };
    // PIN oturumu istenmez (Kullanıcı, 4 Ara): terminal yanıtı gibi masaüstü işine yanıt da serbest.
    // Ek görevi özel yapar (ekler/depo.ts) ve görev telefonda kalıcı gizlenirdi.
    if (yuk.ekler !== undefined && yuk.ekler.length > 0) {
      return { durum: 'ret', kod: 'desteklenmiyor', mesaj: 'Masaüstü görevine telefondan fotoğraf eklenemez.' };
    }
    return isYaniti({ db: this.#s.db, yanitla: this.#s.yanitla, ekler: this.#s.ekler, log: this.#s.log }, yuk, b);
  }

  #esik(): number {
    return this.#s.saat() - this.#s.isTtlSaat() * 3_600_000;
  }

  #satir(gorevId: string): Satir | null {
    return this.#s.db.get<Satir>(`${GORUNUR} AND t.id = ?`, this.#esik(), gorevId) ?? null;
  }

  #gizli(t: Satir): boolean {
    return t.sensitivity !== 'is' || this.#s.kayitModu.acik;
  }

  #masaIsi(t: Satir): MasaIsi | null {
    if (t.id.length > 64) return null;
    const asama = asamaHesapla(this.#s.db, t.id);
    if (asama === null) return null;
    const taban = {
      gorevId: t.id, asama, olusturuldu: Math.max(0, Math.trunc(t.created_at)),
      guncellendi: Math.max(0, Math.trunc(t.son ?? t.created_at)),
    };
    if (this.#gizli(t)) return { ...taban, gizli: true };
    const baslik = gorevBasligi(t.prompt);
    const proje = this.#s.db.get<{ p: string }>(
      'SELECT project_id AS p FROM step WHERE task_id = ? AND project_id IS NOT NULL ORDER BY idx LIMIT 1', t.id)?.p;
    const bitti = BITTI.has(asama);
    const ozet = bitti ? raporAlintisi(this.#s.db, t.id) : null;
    const soru = bitti ? sonSoru(this.#s.db, t.id) : undefined;
    return {
      ...taban, gizli: false,
      ...(baslik === null ? {} : { baslik: baslik.slice(0, 200) }),
      ...(proje === undefined || !OFIS_ID.test(proje) ? {} : { projeId: this.#s.kimlik.sun('proje', proje) }),
      adimlar: adimlarOku(this.#s.db, this.#s.kimlik, t.id),
      ...(ozet === null ? {} : { ozet: ozet.slice(0, 1000) }),
      ...(soru === undefined ? {} : { soru }),
    };
  }

  #degisti(): void {
    if (this.#zaman !== null || !this.#s.bagli()) return;
    this.#zaman = this.#s.zamanlayici.sonra(LISTE_GECIKME_MS, () => {
      this.#zaman = null;
      void this.gonder(false);
    });
  }

  /** Kilit ekranında görünür: metin nötr, prompt yok. */
  async #bildir(anahtar: string, gorevId: string, baslik: string, govde: string): Promise<void> {
    if (!this.#s.pushIzni('is')) return;
    await this.#s.push({ anahtar, tur: 'is', baslik, govde, etiket: `is-${gorevId.slice(0, 40)}` })
      .catch(() => this.#s.log('mobil köprü: iş bildirimi gönderilemedi'));
  }
}
