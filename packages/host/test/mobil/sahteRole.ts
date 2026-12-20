// Bellek içi sahte röle (mobil-uygulama §7): protokol çerçevelerini gerçek kriptoyla konuşan WS
// fabrikası, sahte telefon ve köprü test kurulumu. Ağ yok; zamanlayıcı elle ilerletilir.
import {
  b64d, b64e, ed25519Dogrula, IstemciCercevesiSemasi, kimlikUret, p256AcikIceAktar, pkcs8IceAktar, rastgeleBaytlar,
  ucAnahtariUret, utf8, utf8Coz, webPushAnahtarTuret, wsKanitMesaji, zarfAc, zarfBitisi, zarfOlustur,
  type AnahtarCifti, type IstemciCercevesi, type MacYuk, type RoleCercevesi, type TelYuk, type UcAnahtari, type Zarf,
} from '@ofis/mobil-protokol';
import type { FinansGorunumu, OfisYaml } from '@ofis/contracts';
import { vi } from 'vitest';
import type { WsFabrikasi, WsOlaylari } from '../../src/ag/wsSarmal.js';
import { BellekSirYazici } from '../../src/baglanti/sirYazici.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { dbAc, type Db } from '../../src/db.js';
import type { Isleyici } from '../../src/ipc/tipler.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { mobilKopruKur, type MobilKopruKurulumu } from '../../src/mobil/index.js';
import type { KayitliOlay } from '../../src/olayYazici.js';
import { pinOzetiUret } from '../../src/telegram/pin.js';

export const ROLE_URL = 'https://role.ornek.test';
export const PIN = '4820';
export const BASLANGIC = Date.parse('2026-11-23T08:00:00Z');

/** Elle ilerletilen zamanlayıcı (saat ile birlikte). */
export class SahteZaman {
  simdi = BASLANGIC;
  #isler: { an: number; fn: () => void; id: number }[] = [];
  #sayac = 0;

  sonra = (ms: number, fn: () => void): (() => void) => {
    const id = ++this.#sayac;
    this.#isler.push({ an: this.simdi + ms, fn, id });
    return () => { this.#isler = this.#isler.filter((i) => i.id !== id); };
  };

  saat = (): number => this.simdi;

  /** Zamanı ilerletir, vadesi gelen işleri sırayla çalıştırır. */
  async ilerle(ms: number): Promise<void> {
    const hedef = this.simdi + ms;
    for (;;) {
      const sonraki = this.#isler.filter((i) => i.an <= hedef).sort((a, b) => a.an - b.an)[0];
      if (sonraki === undefined) break;
      this.#isler = this.#isler.filter((i) => i.id !== sonraki.id);
      this.simdi = Math.max(this.simdi, sonraki.an);
      sonraki.fn();
      await akit();
    }
    this.simdi = hedef;
  }
}

/** Mikro/makro görevlerin (WebCrypto dahil) yerleşmesi. */
export async function akit(tur = 5): Promise<void> {
  for (let i = 0; i < tur; i++) await new Promise((coz) => setImmediate(coz));
}

export class SahteRole {
  macEd: string | null = null;
  readonly cerceveler: IstemciCercevesi[] = [];
  readonly hamlar: string[] = [];
  readonly kuyrukTm: Zarf[] = [];
  readonly gelenMt: Zarf[] = [];
  readonly teslimler: string[] = [];
  readonly kapanislar: number[] = [];
  baglantiSayisi = 0;
  bekleyenIstekleri = 0;
  nabizYanitla = true;
  /** Mac zarfı reddi (ör. `zaman_disi`, `kuyruk_dolu`): `alindi` yerine kimlikli `hata`. */
  mtRet: string | null = null;
  /** Denetim çerçevesi reddi (ör. `esleme.onayla` → `esleme_suresi_doldu`): kimliksiz `hata` döner. */
  readonly ret = new Map<string, string>();
  karsi = { cevrimici: true, sonGorulme: null as number | null };
  /** `teslim` geldiği anda çağrılır (kalıcı yazım sırası denetimi). */
  teslimde: ((idler: readonly string[]) => void) | null = null;
  /** `bekleyenler` isteği (bağlantıdaki sıra no, 1'den) yanıtlanmasın mı (sayfa ortasında kopma testi). */
  bekleyenTut: ((no: number) => boolean) | null = null;
  /** Kuyruk sıra numarası (röle `zarf.no` gibi; imleç bununla ilerler). */
  readonly #no = new Map<string, number>();
  #sonNo = 0;
  #aktif: { olaylar: WsOlaylari; nonce: string; zaman: number; kapali: boolean; imlec: number; istek: number } | null = null;

  constructor(readonly saat: () => number) {}

  get bagli(): boolean {
    return this.#aktif !== null && !this.#aktif.kapali;
  }

  #yolla(c: RoleCercevesi): void {
    const a = this.#aktif;
    if (a === null || a.kapali) return;
    setImmediate(() => { if (!a.kapali) a.olaylar.mesaj(JSON.stringify(c)); });
  }

  /** Röle bağlantıyı kapatır. */
  kapat(kod: number): void {
    const a = this.#aktif;
    if (a === null || a.kapali) return;
    a.kapali = true;
    setImmediate(() => a.olaylar.kapandi(kod));
  }

  /** Telefon zarfı: rölede bekler; Mac canlıysa hemen iletilir. */
  tmEkle(zarf: Zarf, canliIlet = true): void {
    this.kuyrukTm.push(zarf);
    this.#no.set(zarf.id, ++this.#sonNo);
    if (canliIlet && this.bagli) this.#yolla({ t: 'zarf', zarf });
  }

  katilimGonder(katilim: Extract<RoleCercevesi, { t: 'esleme.katilim' }>['katilim']): void {
    this.#yolla({ t: 'esleme.katilim', katilim });
  }

  turler(): string[] {
    return this.cerceveler.map((c) => c.t);
  }

  readonly fabrika: WsFabrikasi = (url, olaylar) => {
    if (url !== 'wss://role.ornek.test/v1/ws') throw new Error(`beklenmeyen url ${url}`);
    this.baglantiSayisi++;
    const a = { olaylar, nonce: b64e(rastgeleBaytlar(32)), zaman: this.saat(), kapali: false, imlec: 0, istek: 0 };
    this.#aktif = a;
    setImmediate(() => olaylar.acildi());
    return {
      gonder: (metin) => {
        if (a.kapali) return false;
        this.hamlar.push(metin);
        void this.#al(metin, a);
        return true;
      },
      kapat: (kod = 1000) => {
        if (a.kapali) return;
        a.kapali = true;
        this.kapanislar.push(kod);
        setImmediate(() => olaylar.kapandi(kod));
      },
    };
  };

  async #al(metin: string, a: { nonce: string; zaman: number; imlec: number; istek: number }): Promise<void> {
    const c = IstemciCercevesiSemasi.parse(JSON.parse(metin));
    this.cerceveler.push(c);
    switch (c.t) {
      case 'merhaba':
        this.#yolla({ t: 'meydan', nonce: a.nonce, zaman: a.zaman });
        return;
      case 'kanit': {
        const ok = this.macEd !== null && await ed25519Dogrula(this.macEd, c.imza, utf8(wsKanitMesaji('mac', 'mac', a.nonce, a.zaman)));
        if (!ok) this.kapat(4401);
        else this.#yolla({ t: 'hazir', karsi: this.karsi, zaman: this.saat() });
        return;
      }
      case 'zarf':
        this.gelenMt.push(c.zarf);
        if (this.mtRet !== null) this.#yolla({ t: 'hata', kod: this.mtRet, id: c.zarf.id } as RoleCercevesi);
        else if (!c.zarf.canli) this.#yolla({ t: 'alindi', id: c.zarf.id });
        return;
      case 'teslim':
        this.teslimde?.(c.idler);
        this.teslimler.push(...c.idler);
        for (const id of c.idler) {
          const i = this.kuyrukTm.findIndex((z) => z.id === id);
          if (i >= 0) this.kuyrukTm.splice(i, 1);
        }
        return;
      case 'bekleyenler': {
        // Gerçek röle gibi (role/src/ws/yonetici.ts): bağlantı başına imleç teslimden bağımsız ilerler; `kalan = 0`
        // turu bitirir ve imleç sıfırlanır (teslim edilmeyenler sonraki turda baştan).
        this.bekleyenIstekleri++;
        if (this.bekleyenTut?.(++a.istek) === true) return;
        const sec = this.kuyrukTm.filter((z) => (this.#no.get(z.id) ?? 0) > a.imlec).slice(0, c.en);
        const son = sec.at(-1);
        const sonNo = son === undefined ? a.imlec : (this.#no.get(son.id) ?? a.imlec);
        const kalan = this.kuyrukTm.filter((z) => (this.#no.get(z.id) ?? 0) > sonNo).length;
        a.imlec = kalan === 0 ? 0 : sonNo;
        for (const zarf of sec) this.#yolla({ t: 'zarf', zarf });
        this.#yolla({ t: 'bekleyen.bitti', kalan });
        return;
      }
      case 'nabiz':
        if (this.nabizYanitla) this.#yolla({ t: 'nabiz.yanit', z: c.z });
        return;
      default: {
        const kod = this.ret.get(c.t);
        if (kod !== undefined) this.#yolla({ t: 'hata', kod } as RoleCercevesi);
        return;
      }
    }
  }
}

/** Gerçek anahtarlı sahte telefon. */
export class SahteTelefon {
  readonly id = kimlikUret();
  #sira = 0;
  constructor(readonly x: UcAnahtari, readonly ed: UcAnahtari) {}

  static async kur(): Promise<SahteTelefon> {
    return new SahteTelefon(await ucAnahtariUret('X25519'), await ucAnahtariUret('Ed25519'));
  }

  zarf(yuk: TelYuk, macX: string, zaman: number, sira?: number): Promise<Zarf> {
    return zarfOlustur({
      yon: 'tm', gonderen: this.id, alici: 'mac', sira: sira ?? ++this.#sira, zaman,
      bitis: zarfBitisi('tm', zaman), birlesim: null, canli: false, yuk, gonderenEd: this.ed.gizli, aliciX: macX,
    });
  }

  async ac(zarf: Zarf, macEd: string, simdi: number): Promise<MacYuk> {
    const a = await zarfAc(zarf, { aliciXGizli: this.x.gizli, aliciXAcik: this.x.acik, gonderenEdAcik: macEd, simdi });
    return a.yuk as MacYuk;
  }
}

/** Sahte olay yayıncısı (olay.abone kalıbı). */
export class SahteYayinci {
  readonly #aboneler = new Set<(o: KayitliOlay) => void>();
  #id = 0;
  abone(_son: number, fn: (o: KayitliOlay) => void): () => void {
    this.#aboneler.add(fn);
    return () => this.#aboneler.delete(fn);
  }
  sonOlayId(): number {
    return this.#id;
  }
  yay(o: Record<string, unknown>): void {
    const olay = { ...o, id: ++this.#id } as unknown as KayitliOlay;
    for (const fn of this.#aboneler) fn(olay);
  }
  get aboneSayisi(): number {
    return this.#aboneler.size;
  }
}

export type TestKurulumu = ReturnType<typeof kopruTestKur>;

export function kopruTestKur(sec: { yaml?: Partial<OfisYaml>; db?: Db; sirlar?: BellekSirYazici; ek?: Partial<MobilKopruKurulumu> } = {}) {
  const zaman = new SahteZaman();
  const db = sec.db ?? dbAc(':memory:');
  if (sec.db === undefined) migrationUygula(db);
  const sirlar = sec.sirlar ?? new BellekSirYazici();
  sirlar.degerler.set('ofis.telegram.pin', pinOzetiUret(PIN));
  const role = new SahteRole(zaman.saat);
  const mod = new KayitModu({ takmaAdlar: () => ({ Kanarya: 'Proje A' }) });
  const yayinci = new SahteYayinci();
  const metotlar = new Map<string, Isleyici>();
  let yaml: OfisYaml = {
    surum: 4, ofis: { ad: 'T' }, kurumlar: { meanval: { ad: 'Meanval' } },
    projeler: { kanarya: { kurum: 'meanval', ad: 'Kanarya', calistir: [{ id: 'dev', ad: 'Dev', komut: 'pnpm dev' }] } },
    mobil: { etkin: true, roleUrl: ROLE_URL },
    ...sec.yaml,
  } as OfisYaml;
  let gorevNo = 0;
  const gm = {
    // İkinci argüman (oturumsuz iş için `planOnayiZorla`) çağrı kaydında denetlenir.
    planla: vi.fn(async (...a: [p: { prompt: string }, ek?: { planOnayiZorla?: boolean }]) => {
      const [p] = a;
      const gorevId = `gorev-${++gorevNo}`;
      db.run("INSERT INTO task(id, created_at, source, prompt, target, status) VALUES (?, ?, 'kullanici', ?, 'gm', 'planlaniyor')",
        gorevId, zaman.simdi, p.prompt);
      return { tur: 'gorev' as const, gorevId, kaynak: 'router' as const, durum: 'planlaniyor' as const, ozet: null, adimlar: [], routerCagrisi: 0 };
    }),
    onayla: vi.fn(async () => ({ tur: 'gm_kapali' as const, neden: 'hesap_yok' as const, routerCagrisi: 0 })),
  };
  const calistir = {
    profiller: vi.fn(async () => ({ profiller: [{ id: 'dev' }] })),
    baslat: vi.fn(async () => ({})),
    uzaktanHazirlik: vi.fn(),
    uzaktanIstekler: { liste: () => [] },
  };
  const log = vi.fn();
  const kalkan = { onayCoz: vi.fn() };
  const tg = { pinKilidi: { denetle: vi.fn() } };
  const kurulum = {
    db, sunucu: { metotKaydet: (ad: string, fn: Isleyici) => { metotlar.set(ad, fn); } },
    yazici: yayinci, kayitModu: mod, etkin: () => yaml,
    sirOku: (ad: string) => sirlar.degerler.get(ad) ?? null,
    dikis: { sirYazici: sirlar, mobil: { wsFabrikasi: role.fabrika } },
    yollar: { gelistirme: false }, hatirlatma: null, kasa: { al: () => null }, kisiselMk: null,
    gm, calistir, kalkan,
    m5: { ortamlar: { coolifyDurumu: () => [] } }, tg,
    showcase: { finans: { gorunumAl: () => null as unknown as FinansGorunumu } },
    hesapRutin: { rutin: { liste: () => ({ rutinler: [] }) } },
    log, saat: zaman.saat, zamanlayici: zaman, rastgele: () => 0.5,
    ...sec.ek,
  } as unknown as MobilKopruKurulumu;
  const kopru = mobilKopruKur(kurulum);
  const rpc = async (ad: string, p: unknown = {}): Promise<unknown> => {
    const fn = metotlar.get(ad);
    if (fn === undefined) throw new Error(`kayıtsız ${ad}`);
    return fn(p, undefined as never);
  };
  return {
    zaman, db, sirlar, role, mod, yayinci, metotlar, gm, calistir, kalkan, tg, log, kopru, rpc,
    yamlYaz(y: OfisYaml) { yaml = y; },
    get yaml() { return yaml; },
    /** Anahtar üretir, röleye tanıtır, cihazı doğrudan etkinleştirir, bağlanıp canlıya geçer. */
    async hazirla(tel?: SahteTelefon): Promise<{ macEd: string; macX: string; tel: SahteTelefon }> {
      const t = tel ?? await SahteTelefon.kur();
      const { macAnahtari } = await rpc('mobil.anahtarHazirla') as { macAnahtari: string };
      role.macEd = macAnahtari;
      db.run(`INSERT INTO mobil_cihaz(id, ed_pub, x_pub, durum, eslendi_at) VALUES (?, ?, ?, 'etkin', ?)
        ON CONFLICT(id) DO NOTHING`, t.id, t.ed.acik, t.x.acik, zaman.simdi);
      const anahtar = await kopruAnahtari(sirlar);
      return { macEd: macAnahtari, macX: anahtar, tel: t };
    },
    /** Telefon bu cihaza PIN oturumu açar (zarf canlı iletilir; köprü bağlı olmalı). */
    async oturumAc(tel: SahteTelefon, macX: string): Promise<void> {
      const islemId = kimlikUret();
      role.tmEkle(await tel.zarf({ tur: 'oturum.ac', islemId, pin: PIN }, macX, zaman.simdi));
      for (let i = 0; i < 300; i++) {
        if (db.get<{ durum: string }>('SELECT durum FROM mobil_gelen WHERE islem_id = ?', islemId)?.durum === 'tamam') break;
        await akit(2);
      }
      await kopru.bekle();
    },
    /** Köprü tikini çalıştırıp canlıya geçişi bekler. */
    async baglan(): Promise<void> {
      await kopru.tik({ simdi: zaman.simdi, acilis: false, uykudanDondu: false });
      // `canli` boşaltma (anlık görünümler, push planı) bitince yazılır; WebCrypto iş parçacığı havuzunda
      // çalıştığından yük altında tur sayısı değil gerçek süre sınırı. Canlı olmadan dönülmez: köprü tiki
      // `canli` değilken hiçbir şey yapmaz.
      const son = Date.now() + 10_000;
      while (kopru.baglanti.durum !== 'canli') {
        if (Date.now() > son) throw new Error(`köprü canlıya geçmedi (${kopru.baglanti.durum})`);
        await akit(2);
      }
      await kopru.bekle();
      await akit(5);
    },
    /** Telefon yükünü röleye koyar, `islem.sonuc`unu bekler. */
    async isle(tel: SahteTelefon, macX: string, macEd: string, y: TelYuk & { islemId: string }): Promise<Extract<MacYuk, { tur: 'islem.sonuc' }>> {
      role.tmEkle(await tel.zarf(y, macX, zaman.simdi));
      for (let i = 0; i < 400; i++) {
        const s = (await this.yukler(tel, macEd)).find((x): x is Extract<MacYuk, { tur: 'islem.sonuc' }> => x.tur === 'islem.sonuc' && x.islemId === y.islemId);
        if (s !== undefined) return s;
        await akit(2);
      }
      throw new Error('sonuç gelmedi');
    },
    /** Mac'e giden zarfları telefon anahtarıyla açar. */
    async yukler(tel: SahteTelefon, macEd: string): Promise<MacYuk[]> {
      const sonuc: MacYuk[] = [];
      for (const z of role.gelenMt) if (z.alici === tel.id) sonuc.push(await tel.ac(z, macEd, zaman.simdi));
      return sonuc;
    },
  };
}

/** Keychain'deki Mac X25519 açık anahtarı (sahte telefon zarfı için). */
async function kopruAnahtari(sirlar: BellekSirYazici): Promise<string> {
  const pkcs8 = sirlar.degerler.get('ofis.mobil.mac.x25519');
  if (pkcs8 === undefined) throw new Error('Mac X anahtarı yok');
  return (await pkcs8IceAktar(pkcs8, 'X25519')).acik;
}

export type PushAboneligi = { ua: AnahtarCifti; uaAcik: Uint8Array<ArrayBuffer>; auth: Uint8Array<ArrayBuffer> };

/** Cihaza sahte Web Push aboneliği yazar (bağlanmadan önce). */
export async function pushAboneligiYaz(db: Db, cihazId: string): Promise<PushAboneligi> {
  const ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as AnahtarCifti;
  const uaAcik = new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey));
  const auth = rastgeleBaytlar(16);
  db.run('UPDATE mobil_cihaz SET push_endpoint = ?, push_p256dh = ?, push_auth = ? WHERE id = ?',
    'https://fcm.googleapis.com/fcm/send/x', b64e(uaAcik), b64e(auth), cihazId);
  return { ua, uaAcik, auth };
}

/** Telefon tarayıcısı gibi push gövdesini çözer. */
export async function pushCoz(a: PushAboneligi, govdeB64: string): Promise<Record<string, unknown>> {
  const govde = b64d(govdeB64);
  const idlen = govde[20] ?? 0;
  const asAcik = new Uint8Array(govde.subarray(21, 21 + idlen));
  const { cek, nonce } = await webPushAnahtarTuret({
    gizli: a.ua.privateKey, karsiAcik: await p256AcikIceAktar(asAcik), auth: a.auth, uaAcik: a.uaAcik, asAcik,
    tuz: new Uint8Array(govde.subarray(0, 16)),
  });
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const duz = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aes, new Uint8Array(govde.subarray(21 + idlen))));
  let son = duz.length - 1;
  while (son > 0 && duz[son] === 0) son--;
  return JSON.parse(utf8Coz(duz.subarray(0, son))) as Record<string, unknown>;
}
