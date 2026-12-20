// Test yardımcıları: Mac anahtarları, eşlenmiş bellek deposu, Mac zarfı, sahte röle (fetch), sahte WS, elle saat.
import {
  kimlikUret,
  MAC_KIMLIGI,
  ucAnahtariUret,
  zarfOlustur,
  type MacYuk,
  type UcAnahtari,
  type Zarf,
} from '@ofis/mobil-protokol';
import { cihazAnahtarlariUret, onbellekAnahtariUret } from '../src/cekirdek/anahtarlar.js';
import { BellekDepo, type CihazAnahtarlari } from '../src/cekirdek/depo.js';
import type { WsBenzeri, Zamanlayici } from '../src/cekirdek/roleIstemci.js';

export type MacAnahtarlari = { x: UcAnahtari; e: UcAnahtari };

export async function macKur(): Promise<MacAnahtarlari> {
  return { x: await ucAnahtariUret('X25519', true), e: await ucAnahtariUret('Ed25519', true) };
}

export const ROLE = 'https://cep.ornek.test';

export async function eslenmisDepo(mac: MacAnahtarlari): Promise<{ depo: BellekDepo; tel: CihazAnahtarlari; cihazId: string }> {
  const depo = new BellekDepo();
  const tel = await cihazAnahtarlariUret();
  const cihazId = kimlikUret();
  await depo.anahtarlarYaz(tel);
  await depo.eslemeYaz({
    cihazId,
    eslemeId: kimlikUret(),
    macX: mac.x.acik,
    macE: mac.e.acik,
    roleUrl: ROLE,
    durum: 'etkin',
    eslendi: 1,
  });
  await depo.onbellekAnahtariYaz(await onbellekAnahtariUret());
  return { depo, tel, cihazId };
}

export function macZarfi(
  mac: MacAnahtarlari,
  alici: { cihazId: string; telX: string },
  yuk: MacYuk,
  s: { sira: number; zaman: number; id?: string; gonderenEd?: UcAnahtari },
): Promise<Zarf> {
  return zarfOlustur({
    ...(s.id === undefined ? {} : { id: s.id }),
    yon: 'mt',
    gonderen: MAC_KIMLIGI,
    alici: alici.cihazId,
    sira: s.sira,
    zaman: s.zaman,
    bitis: s.zaman + 3_600_000,
    birlesim: null,
    canli: false,
    yuk,
    gonderenEd: (s.gonderenEd ?? mac.e).gizli,
    aliciX: alici.telX,
  });
}

export type KayitliIstek = { yontem: string; yol: string; basliklar: Record<string, string>; govde: string };
export type Isleyici = (i: KayitliIstek) => Response | Promise<Response>;

export function jsonYanit(govde: unknown, durum = 200): Response {
  return new Response(JSON.stringify(govde), { status: durum, headers: { 'Content-Type': 'application/json' } });
}

export function hataYanit(kod: string, durum: number): Response {
  return jsonYanit({ hata: { kod, mesaj: kod } }, durum);
}

/** Yöntem + yol (sorgusuz) eşlemeli sahte röle. */
export class SahteRole {
  readonly istekler: KayitliIstek[] = [];
  private readonly yollar = new Map<string, Isleyici>();

  yol(yontem: string, yol: string, isleyici: Isleyici): this {
    this.yollar.set(`${yontem} ${yol}`, isleyici);
    return this;
  }

  readonly fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const u = new URL(url);
    const basliklar: Record<string, string> = {};
    new Headers(init.headers).forEach((d, a) => {
      basliklar[a] = d;
    });
    const istek: KayitliIstek = {
      yontem: init.method ?? 'GET',
      yol: u.pathname + u.search,
      basliklar,
      govde: typeof init.body === 'string' ? init.body : '',
    };
    this.istekler.push(istek);
    const isleyici = this.yollar.get(`${istek.yontem} ${u.pathname}`);
    if (isleyici === undefined) return hataYanit('gecersiz_istek', 404);
    return isleyici(istek);
  };
}

/** Elle ilerletilen zamanlayıcı. */
export class ElleSaat implements Zamanlayici {
  simdi = 1_800_000_000_000;
  private sayac = 0;
  private readonly bekleyenler = new Map<number, { zaman: number; fn: () => void }>();

  readonly saat = (): number => this.simdi;

  setTimeout(fn: () => void, ms: number): unknown {
    this.sayac += 1;
    this.bekleyenler.set(this.sayac, { zaman: this.simdi + ms, fn });
    return this.sayac;
  }

  clearTimeout(id: unknown): void {
    this.bekleyenler.delete(id as number);
  }

  get bekleyenSayisi(): number {
    return this.bekleyenler.size;
  }

  /** Süreyi ilerletir ve zamanı gelenleri sırayla çalıştırır. */
  ilerle(ms: number): void {
    const hedef = this.simdi + ms;
    for (;;) {
      let enErken: [number, { zaman: number; fn: () => void }] | null = null;
      for (const g of this.bekleyenler) if (g[1].zaman <= hedef && (enErken === null || g[1].zaman < enErken[1].zaman)) enErken = g;
      if (enErken === null) break;
      this.bekleyenler.delete(enErken[0]);
      this.simdi = enErken[1].zaman;
      enErken[1].fn();
    }
    this.simdi = hedef;
  }
}

/** Sahte WebSocket: gönderilenleri tutar, sunucu çerçevesi ve kapanış tetikler. */
export class SahteWs implements WsBenzeri {
  readyState = 0;
  readonly gonderilenler: unknown[] = [];
  kapatildi: number | null = null;
  onopen: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;

  constructor(readonly url: string) {}

  send(veri: string): void {
    this.gonderilenler.push(JSON.parse(veri));
  }

  close(kod?: number): void {
    this.readyState = 3;
    this.kapatildi = kod ?? 1000;
  }

  ac(): void {
    this.readyState = 1;
    this.onopen?.({});
  }

  sunucudan(cerceve: unknown): void {
    this.onmessage?.({ data: JSON.stringify(cerceve) });
  }

  sunucuKapatti(kod: number): void {
    this.readyState = 3;
    this.onclose?.({ code: kod });
  }

  son(t: string): Record<string, unknown> | undefined {
    return [...this.gonderilenler].reverse().find((c) => (c as { t?: string }).t === t) as Record<string, unknown> | undefined;
  }
}

/** Mikro görev kuyruğunu boşaltır (async zincirleri için). */
export async function bosalt(tur = 10): Promise<void> {
  for (let i = 0; i < tur; i += 1) await new Promise<void>((coz) => setTimeout(coz, 0));
}

const PAKET_ZAMANI = 1_800_000_000_000;

export function bugunPaketi(modRev: number, ek: Partial<Extract<MacYuk, { tur: 'bugun.paket' }>> = {}): MacYuk {
  return {
    tur: 'bugun.paket',
    modRev,
    rev: 1,
    uretildi: PAKET_ZAMANI,
    gun: '2027-01-15',
    kayitModu: false,
    kasa: 'acik',
    isTtlSaat: 72,
    pushPlaniBitis: null,
    onaySayisi: 0,
    hatirlatmalar: [],
    yapilacaklar: [],
    rutinler: [],
    takvim: [{ sinif: 'saglik', id: 't1', baslangic: PAKET_ZAMANI, bitis: PAKET_ZAMANI + 1, tumGun: false, baslik: 'Kardiyoloji' }],
    vadeler: [],
    sayilar: { hatirlatma: 0, yapilacak: 0, takvim: 1, vade: 0 },
    ...ek,
  };
}
