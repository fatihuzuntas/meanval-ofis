// Röle testleri için ortak yardımcılar: geçici dizin, sahte saat, gerçek WS istemcisi (127.0.0.1:0),
// imzalı HTTP isteği ve uçtan uca eşleme.
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import {
  b64e,
  ed25519Imzala,
  istekImzala,
  katilimOlustur,
  kimlikUret,
  rastgeleBaytlar,
  RoleCercevesiSemasi,
  ucAnahtariUret,
  utf8,
  wsKanitMesaji,
  zarfOlustur,
  type KriptoAnahtari,
  type MacYuk,
  type RoleCercevesi,
  type TelYuk,
  type UcAnahtari,
  type Zarf,
} from '@ofis/mobil-protokol';
import type { RoleAyari } from '../src/ayar.js';
import { roleKur, type Role, type RoleKurulumu } from '../src/sunucu.js';

export const SIMDI = 1_800_000_000_000;
export type Uc = { x: UcAnahtari; e: UcAnahtari };

export async function ucUret(): Promise<Uc> {
  return { x: await ucAnahtariUret('X25519'), e: await ucAnahtariUret('Ed25519') };
}

export function geciciDizin(on = 'role-test-'): string {
  return mkdtempSync(join(tmpdir(), on));
}

export function pwaDiziniKur(): string {
  const dizin = geciciDizin('role-pwa-');
  writeFileSync(join(dizin, 'index.html'), '<!doctype html><title>Meanval Cep</title>');
  writeFileSync(join(dizin, 'sw.js'), 'self.addEventListener("push", () => {});');
  writeFileSync(join(dizin, 'manifest.webmanifest'), '{"name":"Meanval Cep"}');
  mkdirSync(join(dizin, 'assets'));
  writeFileSync(join(dizin, 'assets', 'uygulama-abc.js'), 'console.log(1);');
  return dizin;
}

export function ayarYap(dizin: string, macAnahtari: string | null, ek: Partial<RoleAyari> = {}): RoleAyari {
  return {
    port: 0,
    adres: '127.0.0.1',
    veriDizini: dizin,
    macAnahtari,
    genelUrl: null,
    vapid: null,
    soruSaglayici: 'anthropic',
    anthropicAnahtari: null,
    geminiAnahtari: null,
    soruModel: 'claude-sonnet-5-5',
    gunlukTokenTavani: 100_000,
    soruCiktiTavani: 1024,
    soruSaatlik: 30,
    saatDilimi: 'Europe/Istanbul',
    pwaDizini: join(dizin, 'pwa-yok'),
    pushIzinliKokler: ['https://fcm.googleapis.com'],
    zarfEnBuyuk: 524_288,
    kuyrukEnCok: 1000,
    guvenilirVekil: 0,
    gelistirme: false,
    ...ek,
  };
}

export type Ortam = {
  role: Role;
  port: number;
  saat: { simdi: number };
  mac: Uc;
  dizin: string;
  loglar: string[];
  ayar: RoleAyari;
  kurulum: Omit<RoleKurulumu, 'ayar'>;
};

export async function ortamKur(
  ek: Partial<RoleAyari> = {},
  kurulum: Omit<RoleKurulumu, 'ayar' | 'saat' | 'logYaz'> = {},
  mac?: Uc,
): Promise<Ortam> {
  const m = mac ?? (await ucUret());
  const dizin = ek.veriDizini ?? geciciDizin();
  const saat = { simdi: SIMDI };
  const loglar: string[] = [];
  const ayar = ayarYap(dizin, m.e.acik, ek);
  const tamKurulum = { ...kurulum, saat: () => saat.simdi, logYaz: (s: string) => loglar.push(s), zamanlayicilar: false };
  const role = roleKur({ ayar, ...tamKurulum });
  const { port } = await role.dinle();
  return { role, port, saat, mac: m, dizin, loglar, ayar, kurulum: tamKurulum };
}

/** Aynı veri diziniyle röleyi kapatıp yeniden açar. */
export async function yenidenAc(o: Ortam): Promise<Ortam> {
  await o.role.kapat();
  const role = roleKur({ ayar: { ...o.ayar, port: 0 }, ...o.kurulum });
  const { port } = await role.dinle();
  return { ...o, role, port };
}

export class TestIstemci {
  readonly soket: WebSocket;
  readonly mesajlar: RoleCercevesi[] = [];
  readonly kapanis: Promise<number>;
  #dinleyiciler: Array<() => void> = [];

  constructor(soket: WebSocket) {
    this.soket = soket;
    soket.on('message', (veri) => {
      const c = RoleCercevesiSemasi.parse(JSON.parse(String(veri)));
      this.mesajlar.push(c);
      for (const d of this.#dinleyiciler) d();
    });
    this.kapanis = new Promise((coz) => soket.on('close', (kod) => coz(kod)));
  }

  static ac(port: number, basliklar: Record<string, string> = {}): Promise<TestIstemci> {
    const soket = new WebSocket(`ws://127.0.0.1:${port}/v1/ws`, { headers: basliklar });
    const istemci = new TestIstemci(soket);
    return new Promise((coz, reddet) => {
      soket.once('open', () => coz(istemci));
      soket.once('error', reddet);
    });
  }

  gonder(c: unknown): void {
    this.soket.send(JSON.stringify(c));
  }

  /** Türü eşleşen ilk iletiyi kuyruktan çıkarır; gelmezse hata. */
  bekle<T extends RoleCercevesi['t']>(
    t: T,
    kosul: (c: Extract<RoleCercevesi, { t: T }>) => boolean = () => true,
    ms = 3000,
  ): Promise<Extract<RoleCercevesi, { t: T }>> {
    return new Promise((coz, reddet) => {
      const bak = (): boolean => {
        const i = this.mesajlar.findIndex((m) => m.t === t && kosul(m as Extract<RoleCercevesi, { t: T }>));
        if (i < 0) return false;
        const [m] = this.mesajlar.splice(i, 1);
        coz(m as Extract<RoleCercevesi, { t: T }>);
        return true;
      };
      if (bak()) return;
      const zaman = setTimeout(() => {
        this.#dinleyiciler = this.#dinleyiciler.filter((d) => d !== dinleyici);
        reddet(new Error(`${t} gelmedi; gelenler: ${this.mesajlar.map((m) => m.t).join(',')}`));
      }, ms);
      const dinleyici = () => {
        if (bak()) {
          clearTimeout(zaman);
          this.#dinleyiciler = this.#dinleyiciler.filter((d) => d !== dinleyici);
        }
      };
      this.#dinleyiciler.push(dinleyici);
    });
  }

  /** Sunucu bu bağlantıdaki önceki çerçeveleri işledi (sıralı işleme). */
  async esitle(): Promise<void> {
    const z = Math.floor(Math.random() * 1e9);
    this.gonder({ t: 'nabiz', z });
    await this.bekle('nabiz.yanit', (c) => c.z === z);
  }

  kapat(): void {
    this.soket.close();
  }
}

/** merhaba → meydan → kanit → hazir. */
export async function elSikis(
  port: number,
  rol: 'mac' | 'tel',
  kimlik: string,
  edGizli: KriptoAnahtari,
): Promise<TestIstemci> {
  const i = await TestIstemci.ac(port);
  i.gonder({ t: 'merhaba', rol, kimlik, surum: 1 });
  const meydan = await i.bekle('meydan');
  const imza = await ed25519Imzala(edGizli, utf8(wsKanitMesaji(rol, kimlik, meydan.nonce, meydan.zaman)));
  i.gonder({ t: 'kanit', imza: b64e(imza) });
  await i.bekle('hazir');
  return i;
}

export type HttpYaniti = { durum: number; govde: unknown; metin: string; basliklar: Headers };

export async function istek(
  port: number,
  g: {
    yontem?: string;
    yol: string;
    govde?: unknown;
    imza?: { cihazId: string; edGizli: KriptoAnahtari; zaman: number };
    basliklar?: Record<string, string>;
  },
): Promise<HttpYaniti> {
  const yontem = g.yontem ?? (g.govde === undefined ? 'GET' : 'POST');
  const metinGovde = g.govde === undefined ? '' : JSON.stringify(g.govde);
  const basliklar: Record<string, string> = { ...(g.govde === undefined ? {} : { 'Content-Type': 'application/json' }) };
  if (g.imza !== undefined) {
    Object.assign(basliklar, await istekImzala({ yontem, yolVeSorgu: g.yol, govde: metinGovde, ...g.imza }));
  }
  Object.assign(basliklar, g.basliklar ?? {});
  const yanit = await fetch(`http://127.0.0.1:${port}${g.yol}`, {
    method: yontem,
    headers: basliklar,
    ...(yontem === 'GET' || yontem === 'HEAD' ? {} : { body: metinGovde }),
  });
  const metin = await yanit.text();
  let govde: unknown;
  try {
    govde = JSON.parse(metin);
  } catch {
    govde = null;
  }
  return { durum: yanit.status, govde, metin, basliklar: yanit.headers };
}

export type Telefon = Uc & { id: string };

/** Uçtan uca eşleme: esleme.ac → katil → esleme.katilim → esleme.onayla. */
export async function telefonEsle(o: Ortam, macWs: TestIstemci): Promise<Telefon> {
  const tel = await ucUret();
  const id = kimlikUret();
  const eslemeId = kimlikUret();
  macWs.gonder({ t: 'esleme.ac', eslemeId, bitis: o.saat.simdi + 300_000 });
  await macWs.esitle();
  const qr = { v: 1 as const, r: `http://127.0.0.1:${o.port}`, e: eslemeId, k: b64e(rastgeleBaytlar(16)), x: o.mac.x.acik, s: o.mac.e.acik };
  const katilim = await katilimOlustur({ qr, cihazId: id, telX: tel.x.acik, telE: tel.e.acik, telEdGizli: tel.e.gizli, zaman: o.saat.simdi });
  const yanit = await istek(o.port, { yol: '/v1/esleme/katil', govde: katilim });
  if (yanit.durum !== 202) throw new Error(`katil ${yanit.durum} ${yanit.metin}`);
  await macWs.bekle('esleme.katilim', (c) => c.katilim.cihazId === id);
  macWs.gonder({ t: 'esleme.onayla', eslemeId, cihazId: id });
  await macWs.esitle();
  return { ...tel, id };
}

export function isYuku(metin = 'README düzelt'): TelYuk {
  return { tur: 'is.gonder', islemId: kimlikUret(), metin, kaynak: 'elle' };
}

let siraSayaci = 1;

export function telZarfi(o: Ortam, tel: Telefon, ek: { yuk?: TelYuk; bitis?: number; zaman?: number; id?: string } = {}): Promise<Zarf> {
  const zaman = ek.zaman ?? o.saat.simdi;
  return zarfOlustur({
    yon: 'tm', gonderen: tel.id, alici: 'mac', sira: siraSayaci++, zaman,
    bitis: ek.bitis ?? zaman + 3_600_000, birlesim: null, canli: false, yuk: ek.yuk ?? isYuku(),
    gonderenEd: tel.e.gizli, aliciX: o.mac.x.acik, ...(ek.id === undefined ? {} : { id: ek.id }),
  });
}

export function macZarfi(
  o: Ortam,
  tel: Telefon,
  ek: { yuk?: MacYuk; birlesim?: string | null; canli?: boolean } = {},
): Promise<Zarf> {
  return zarfOlustur({
    yon: 'mt', gonderen: 'mac', alici: tel.id, sira: siraSayaci++, zaman: o.saat.simdi,
    bitis: o.saat.simdi + 3_600_000, birlesim: ek.birlesim ?? null, canli: ek.canli ?? false,
    yuk: ek.yuk ?? { tur: 'kayit.modu', modRev: 1, acik: false }, gonderenEd: o.mac.e.gizli, aliciX: tel.x.acik,
  });
}
