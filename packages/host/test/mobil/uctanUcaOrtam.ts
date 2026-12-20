// Meanval Cep uçtan uca ortamı: gerçek röle (127.0.0.1:0, geçici dizin, geçici sqlite), gerçek host köprüsü
// (bellek DB, sahte GM/servisler, Node WebSocket) ve mobil-protokol ile konuşan simüle telefon.
// Dış ağ yok: yalnız loopback soket; push gönderimi sahte fetch'e gider.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { roleKur, type FetchFn, type Role, type RoleAyari, type SoruIstemcisi } from '@ofis/role';
import {
  b64e, BellekTekrarDeposu, ed25519Imzala, istekImzala, katilimOlustur, kimlikUret, qrMetniCoz,
  RoleCercevesiSemasi, sasHesapla, tekrarKaydet, ucAnahtariUret, utf8, wsKanitMesaji, zarfAc, zarfBitisi, zarfOlustur,
  protokolHatasiMi, type EslemeQr, type MacYuk, type RoleCercevesi, type TelYuk, type UcAnahtari, type Zarf,
} from '@ofis/mobil-protokol';
import { yerelWsFabrikasi, type WsBaglantisi, type WsFabrikasi } from '../../src/ag/wsSarmal.js';
import { BellekSirYazici } from '../../src/baglanti/sirYazici.js';
import type { MobilKopruKurulumu } from '../../src/mobil/index.js';
import { kopruTestKur, PIN } from './sahteRole.js';

/** Gerçek zamanlı yoklama (loopback G/Ç beklenir; sahte saat ilerlemez). */
export async function bekle(kosul: () => boolean | Promise<boolean>, ne = 'koşul', ms = 5000): Promise<void> {
  const son = Date.now() + ms;
  for (;;) {
    if (await kosul()) return;
    if (Date.now() > son) throw new Error(`${ne} gerçekleşmedi`);
    await new Promise((coz) => setTimeout(coz, 5));
  }
}

/** Host'un gerçek WS taşıyıcısını sarar: `kesik` iken giden çerçeveler ağa çıkmaz (kopma benzetimi). */
export class AgKesici {
  kesik = false;
  readonly yutulan: string[] = [];
  #aktif: WsBaglantisi | null = null;

  readonly fabrika: WsFabrikasi = (url, olaylar) => {
    const b = yerelWsFabrikasi(url, olaylar);
    this.#aktif = b;
    return {
      gonder: (m) => {
        if (!this.kesik) return b.gonder(m);
        this.yutulan.push(m);
        return true;
      },
      kapat: (kod) => b.kapat(kod),
    };
  };

  /** Ağ bağlantısı düşer (host kapanışı yeniden bağlanma olarak görür). */
  kopar(): void {
    this.#aktif?.kapat(1000);
  }
}

export type HttpYaniti = { durum: number; govde: unknown; metin: string };
export type HamIstek = { yontem: string; yol: string; govdeMetin: string; basliklar: Record<string, string> };

export async function hamIstek(kok: string, i: HamIstek): Promise<HttpYaniti> {
  const yanit = await fetch(`${kok}${i.yol}`, {
    method: i.yontem, headers: i.basliklar, ...(i.yontem === 'GET' ? {} : { body: i.govdeMetin }),
  });
  const metin = await yanit.text();
  let govde: unknown = null;
  try {
    govde = JSON.parse(metin);
  } catch {
    // SSE ya da düz metin
  }
  return { durum: yanit.status, govde, metin };
}

export const hataKodu = (y: HttpYaniti): string | undefined => (y.govde as { hata?: { kod?: string } } | null)?.hata?.kod;

export class WsKapandi extends Error {
  constructor(readonly kod: number) {
    super(`ws kapandı ${kod}`);
  }
}

/** Simüle telefon: anahtarlar WebCrypto'da çıkarılamaz; tüm uçlar mobil-protokol ile. */
export class Telefon {
  readonly id = kimlikUret();
  readonly gelenler: MacYuk[] = [];
  readonly zarflar: Zarf[] = [];
  readonly cerceveler: RoleCercevesi[] = [];
  readonly kapanislar: number[] = [];
  readonly reddedilen: string[] = [];
  qr: EslemeQr | null = null;
  #sira = 0;
  #istekNo = 0;
  #ws: WsBaglantisi | null = null;
  #islem: Promise<void> = Promise.resolve();
  readonly #tekrar = new BellekTekrarDeposu();

  private constructor(readonly kok: string, readonly saat: () => number, readonly x: UcAnahtari, readonly ed: UcAnahtari) {}

  static async kur(kok: string, saat: () => number): Promise<Telefon> {
    return new Telefon(kok, saat, await ucAnahtariUret('X25519'), await ucAnahtariUret('Ed25519'));
  }

  get macX(): string {
    if (this.qr === null) throw new Error('eşlenmedi');
    return this.qr.x;
  }

  get macEd(): string {
    if (this.qr === null) throw new Error('eşlenmedi');
    return this.qr.s;
  }

  /** İmzalı istek; aynı istek `hamIstek` ile birebir yinelenebilir. */
  async istek(yol: string, govde?: unknown): Promise<HttpYaniti & { gonderilen: HamIstek }> {
    const yontem = govde === undefined ? 'GET' : 'POST';
    const govdeMetin = govde === undefined ? '' : JSON.stringify(govde);
    // Aynı ms'deki iki istek aynı imzayı üretmesin (röle 5 dk tekrar kaydı tutar).
    const zaman = this.saat() + this.#istekNo++;
    const imza = await istekImzala({ yontem, yolVeSorgu: yol, govde: govdeMetin, zaman, cihazId: this.id, edGizli: this.ed.gizli });
    const gonderilen: HamIstek = {
      yontem, yol, govdeMetin, basliklar: { ...(govde === undefined ? {} : { 'Content-Type': 'application/json' }), ...imza },
    };
    return { ...(await hamIstek(this.kok, gonderilen)), gonderilen };
  }

  /** QR metniyle katılım (POST /v1/esleme/katil); telefonun hesapladığı SAS döner. */
  async katil(qrMetni: string): Promise<{ yanit: HttpYaniti; sas: string; eslemeId: string }> {
    const qr = qrMetniCoz(qrMetni);
    this.qr = qr;
    const katilim = await katilimOlustur({ qr, cihazId: this.id, telX: this.x.acik, telE: this.ed.acik, telEdGizli: this.ed.gizli, zaman: this.saat() });
    const yanit = await hamIstek(this.kok, {
      yontem: 'POST', yol: '/v1/esleme/katil', govdeMetin: JSON.stringify(katilim), basliklar: { 'Content-Type': 'application/json' },
    });
    const sas = await sasHesapla({ macX: qr.x, macE: qr.s, telX: this.x.acik, telE: this.ed.acik, eslemeId: qr.e });
    return { yanit, sas, eslemeId: qr.e };
  }

  async eslemeDurumu(eslemeId: string): Promise<string | undefined> {
    const y = await this.istek(`/v1/esleme/durum?eslemeId=${eslemeId}`);
    return (y.govde as { durum?: string } | null)?.durum ?? hataKodu(y);
  }

  zarf(yuk: TelYuk, sira?: number): Promise<Zarf> {
    const zaman = this.saat();
    return zarfOlustur({
      yon: 'tm', gonderen: this.id, alici: 'mac', sira: sira ?? ++this.#sira, zaman,
      bitis: zarfBitisi('tm', zaman), birlesim: null, canli: false, yuk, gonderenEd: this.ed.gizli, aliciX: this.macX,
    });
  }

  /** Zarfı HTTP ile röleye bırakır. */
  async zarfGonder(z: Zarf): Promise<HttpYaniti & { gonderilen: HamIstek }> {
    return this.istek('/v1/zarf', z);
  }

  async gonder(yuk: TelYuk): Promise<Zarf> {
    const z = await this.zarf(yuk);
    const y = await this.zarfGonder(z);
    if (y.durum !== 202) throw new Error(`zarf ${y.durum} ${y.metin}`);
    return z;
  }

  /** WS ile zarf (çerçeve). */
  async wsZarf(yuk: TelYuk): Promise<Zarf> {
    const z = await this.zarf(yuk);
    if (this.#ws === null || !this.#ws.gonder(JSON.stringify({ t: 'zarf', zarf: z }))) throw new Error('ws kapalı');
    return z;
  }

  /** merhaba → meydan → kanit → hazir; hazırdan önce kapanırsa WsKapandi. */
  wsBaglan(): Promise<void> {
    return new Promise((coz, reddet) => {
      let hazir = false;
      const ws: WsBaglantisi = yerelWsFabrikasi(`${this.kok.replace(/^http/, 'ws')}/v1/ws`, {
        acildi: () => { ws.gonder(JSON.stringify({ t: 'merhaba', rol: 'tel', kimlik: this.id, surum: 1 })); },
        mesaj: (m) => {
          this.#islem = this.#islem.then(() => this.#mesaj(m, ws, () => { hazir = true; coz(); })).catch(() => undefined);
        },
        kapandi: (kod) => {
          this.kapanislar.push(kod);
          if (this.#ws === ws) this.#ws = null;
          if (!hazir) reddet(new WsKapandi(kod));
        },
        hata: () => undefined,
      });
      this.#ws = ws;
    });
  }

  wsKapat(): void {
    this.#ws?.kapat(1000);
    this.#ws = null;
  }

  get wsAcik(): boolean {
    return this.#ws !== null;
  }

  async #mesaj(metin: string, ws: WsBaglantisi, hazir: () => void): Promise<void> {
    const c = RoleCercevesiSemasi.parse(JSON.parse(metin));
    this.cerceveler.push(c);
    if (c.t === 'meydan') {
      const imza = await ed25519Imzala(this.ed.gizli, utf8(wsKanitMesaji('tel', this.id, c.nonce, c.zaman)));
      ws.gonder(JSON.stringify({ t: 'kanit', imza: b64e(imza) }));
    } else if (c.t === 'hazir') {
      hazir();
    } else if (c.t === 'zarf') {
      await this.al(c.zarf);
      if (!c.zarf.canli) ws.gonder(JSON.stringify({ t: 'teslim', idler: [c.zarf.id] }));
    }
  }

  /** Mac zarfını açar (şema, imza, zaman, çöz, tekrar); aynı zarf ikinci kez işlenmez. */
  async al(zarf: Zarf): Promise<'yeni' | 'ayni' | 'red'> {
    try {
      const a = await zarfAc(zarf, {
        aliciXGizli: this.x.gizli, aliciXAcik: this.x.acik, gonderenEdAcik: this.macEd, simdi: this.saat(), tekrarDeposu: this.#tekrar,
      });
      if (a.tekrar === 'ayni') return 'ayni';
      await tekrarKaydet(this.#tekrar, a.baslik);
      this.zarflar.push(zarf);
      this.gelenler.push(a.yuk as MacYuk);
      return 'yeni';
    } catch (h) {
      this.reddedilen.push(protokolHatasiMi(h) ? h.kod : 'bilinmiyor');
      return 'red';
    }
  }

  /** HTTP yoklama: bekleyen mt zarfları çeker, açar, teslim eder; alınan sayısı. */
  async cek(): Promise<number> {
    const y = await this.istek('/v1/zarflar?en=100');
    if (y.durum !== 200) throw new Error(`zarflar ${y.durum} ${y.metin}`);
    const zarflar = (y.govde as { zarflar: Zarf[] }).zarflar;
    for (const z of zarflar) await this.al(z);
    if (zarflar.length > 0) await this.istek('/v1/teslim', { idler: zarflar.map((z) => z.id) });
    return zarflar.length;
  }

  /** WS'den gelen çerçevelerin işlenmesi bitti. */
  async yerles(): Promise<void> {
    await this.#islem;
  }

  sonuclar(islemId: string): Extract<MacYuk, { tur: 'islem.sonuc' }>[] {
    return this.gelenler.filter((y): y is Extract<MacYuk, { tur: 'islem.sonuc' }> => y.tur === 'islem.sonuc' && y.islemId === islemId);
  }

  turler(): string[] {
    return this.gelenler.map((y) => y.tur);
  }
}

export interface UcOrtamSecenekleri {
  role?: Partial<RoleAyari>;
  soruIstemcisi?: SoruIstemcisi;
  fetchFn?: FetchFn;
  ek?: Partial<MobilKopruKurulumu>;
}

export type UcOrtam = Awaited<ReturnType<typeof ucOrtamKur>>;

/** Host köprüsü + gerçek röle; Mac anahtarı köprünün `mobil.anahtarHazirla`sından rölenin ROLE_MAC_ANAHTARI'na. */
export async function ucOrtamKur(sec: UcOrtamSecenekleri = {}) {
  const ag = new AgKesici();
  const sirlar = new BellekSirYazici();
  const k = kopruTestKur({
    yaml: { mobil: { etkin: false, roleUrl: 'http://127.0.0.1:9' } }, sirlar,
    ek: { dikis: { sirYazici: sirlar, mobil: { wsFabrikasi: ag.fabrika } }, ...sec.ek },
  });
  const { macAnahtari } = await k.rpc('mobil.anahtarHazirla') as { macAnahtari: string };
  const dizin = mkdtempSync(join(tmpdir(), 'cep-uctan-'));
  const loglar: string[] = [];
  const ayar: RoleAyari = {
    port: 0, adres: '127.0.0.1', veriDizini: dizin, macAnahtari, genelUrl: null, vapid: null,
    soruSaglayici: 'anthropic', anthropicAnahtari: null, geminiAnahtari: null, soruModel: 'claude-sonnet-5-5', gunlukTokenTavani: 100_000, soruCiktiTavani: 1024, soruSaatlik: 30,
    saatDilimi: 'Europe/Istanbul', pwaDizini: join(dizin, 'pwa-yok'), pushIzinliKokler: ['https://fcm.googleapis.com'],
    zarfEnBuyuk: 524_288, kuyrukEnCok: 1000, gelistirme: false, ...sec.role,
  };
  const roleAc = async (port: number): Promise<{ role: Role; port: number }> => {
    const role = roleKur({
      ayar: { ...ayar, port }, saat: k.zaman.saat, logYaz: (s) => loglar.push(s), zamanlayicilar: false,
      ...(sec.fetchFn === undefined ? {} : { fetchFn: sec.fetchFn }),
      ...(sec.soruIstemcisi === undefined ? {} : { soruIstemcisi: sec.soruIstemcisi }),
    });
    return { role, port: (await role.dinle()).port };
  };
  const ilk = await roleAc(0);
  let role = ilk.role;
  const port = ilk.port;
  const kok = `http://127.0.0.1:${port}`;
  const macKapanislari = (): number => loglar.filter((s) => s.includes('"olay":"ws.kapandi"') && s.includes('"yon":"mac"')).length;
  const telefonlar: Telefon[] = [];

  const o = {
    k, ag, dizin, loglar, kok, macAnahtari,
    get role(): Role { return role; },
    async telefon(): Promise<Telefon> {
      const t = await Telefon.kur(kok, k.zaman.saat);
      telefonlar.push(t);
      return t;
    },
    /** Mac çevrimiçi: köprü röleye bağlanır, kuyruğu boşaltır, canlıya geçer. */
    async macAc(): Promise<void> {
      k.yamlYaz({ ...k.yaml, mobil: { etkin: true, roleUrl: kok } });
      await k.kopru.tik({ simdi: k.zaman.simdi, acilis: false, uykudanDondu: false });
      await bekle(() => k.kopru.baglanti.durum === 'canli', 'köprü canlı');
      await k.kopru.bekle();
    },
    /** Mac uykuda: köprü kapanır; röle kapanışı görene kadar beklenir. */
    async macKapat(): Promise<void> {
      const once = macKapanislari();
      k.yamlYaz({ ...k.yaml, mobil: { etkin: false, roleUrl: kok } });
      k.kopru.baglanti.denetle();
      await bekle(() => macKapanislari() > once, 'röle Mac kapanışı');
    },
    macKapanislari,
    /** Aynı veri dizini ve portla röle yeniden başlar. */
    async roleYenidenBaslat(): Promise<void> {
      await role.kapat();
      ({ role } = await roleAc(port));
    },
    /** Rölenin kendi veritabanında sayım (salt okunur ikinci bağlantı). */
    say(sql: string, ...p: (string | number)[]): number {
      const db = new DatabaseSync(join(dizin, 'role.db'), { readOnly: true });
      try {
        return Number((db.prepare(sql).get(...p) as { n: number | bigint }).n);
      } finally {
        db.close();
      }
    },
    /** Rölenin dosyalarında (db, wal, shm) ve log satırlarında geçen kanaryalar. */
    kanaryaBul(kanaryalar: readonly string[]): string[] {
      const bulunan: string[] = [];
      for (const ad of readdirSync(dizin)) {
        if (!/\.db(-wal|-shm|-journal)?$/.test(ad)) continue;
        const icerik = readFileSync(join(dizin, ad));
        for (const kn of kanaryalar) {
          if (icerik.includes(Buffer.from(kn, 'utf8')) || icerik.includes(Buffer.from(kn, 'utf16le'))) bulunan.push(`${ad}:${kn}`);
        }
      }
      const log = loglar.join('\n');
      for (const kn of kanaryalar) if (log.includes(kn)) bulunan.push(`log:${kn}`);
      return bulunan;
    },
    async kapat(): Promise<void> {
      for (const t of telefonlar) t.wsKapat();
      k.kopru.baglanti.kapat();
      await role.kapat();
      await k.kopru.bekle();
      k.db.kapat();
      rmSync(dizin, { recursive: true, force: true });
    },
  };
  return o;
}

/** QR → katılım → SAS (iki ekranda aynı) → masaüstü onayı → telefon `etkin`. */
export async function eslestir(o: UcOrtam, tel: Telefon): Promise<void> {
  const b = await o.k.rpc('mobil.eslemeBaslat') as { eslemeId: string; qrMetni: string };
  const { yanit, sas } = await tel.katil(b.qrMetni);
  if (yanit.durum !== 202) throw new Error(`katil ${yanit.durum} ${yanit.metin}`);
  const durum = async () => o.k.rpc('mobil.eslemeDurum', { eslemeId: b.eslemeId }) as Promise<{ durum: string; sas?: string }>;
  await bekle(async () => (await durum()).durum === 'sas', 'SAS');
  if ((await durum()).sas !== sas) throw new Error('SAS uyuşmuyor');
  await o.k.rpc('mobil.eslemeOnayla', { eslemeId: b.eslemeId, sas });
  await bekle(async () => (await tel.eslemeDurumu(b.eslemeId)) === 'etkin', 'telefon etkin');
}

/** Telefon bu cihaza PIN oturumu açar (Mac çevrimiçi); `is.gonder` oturum ister. */
export async function oturumAc(o: UcOrtam, tel: Telefon): Promise<void> {
  const islemId = kimlikUret();
  await tel.gonder({ tur: 'oturum.ac', islemId, pin: PIN });
  await bekle(() => o.k.db.get<{ durum: string }>('SELECT durum FROM mobil_gelen WHERE islem_id = ?', islemId)?.durum === 'tamam', 'PIN oturumu');
  await o.k.kopru.bekle();
}
