// Röle istemcisi: imzalı HTTP ve WS (el sıkışma, nabız, geri çekilme). fetch ve WebSocket enjekte edilir.
import {
  b64e,
  ed25519Imzala,
  geriCekilmeMs,
  HataGovdesiSemasi,
  istekImzala,
  NABIZ_ARALIGI_MS,
  NABIZ_YANIT_BEKLEME_MS,
  RoleCercevesiSemasi,
  utf8,
  WS_KAPANIS,
  WS_SURUMU,
  WS_YOLU,
  wsKanitMesaji,
  type IstemciCercevesi,
  type KriptoAnahtari,
  type RoleCercevesi,
} from '@ofis/mobil-protokol';
import type { z } from 'zod';

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;
export type Saat = () => number;
export type Kimlik = { cihazId: string; edGizli: KriptoAnahtari };

/** Röle HTTP hatası; `kod` röle kodu ya da yerel 'ag_hatasi' / 'gecersiz_yanit'. */
export class RoleHatasi extends Error {
  constructor(
    readonly kod: string,
    readonly durum: number,
  ) {
    super(kod);
    this.name = 'RoleHatasi';
  }
}

export function roleHatasiMi(h: unknown, kod?: string): h is RoleHatasi {
  return h instanceof RoleHatasi && (kod === undefined || h.kod === kod);
}

export type IstekSecenekleri = { govde?: unknown; imzali?: boolean; signal?: AbortSignal };

export class RoleHttp {
  constructor(
    private readonly kok: string,
    private readonly fetchFn: FetchFn,
    private readonly saat: Saat,
    private readonly kimlik: () => Promise<Kimlik | null>,
  ) {}

  /** Ham yanıt; 2xx dışı yanıt RoleHatasi fırlatır. */
  async istek(yontem: 'GET' | 'POST', yolVeSorgu: string, s: IstekSecenekleri = {}): Promise<Response> {
    const govde = s.govde === undefined ? '' : JSON.stringify(s.govde);
    const basliklar: Record<string, string> = {};
    if (s.govde !== undefined) basliklar['Content-Type'] = 'application/json';
    if (s.imzali !== false) {
      const k = await this.kimlik();
      if (k === null) throw new RoleHatasi('cihaz_yok', 0);
      const imza = await istekImzala({ yontem, yolVeSorgu, zaman: this.saat(), govde, cihazId: k.cihazId, edGizli: k.edGizli });
      Object.assign(basliklar, imza);
    }
    const init: RequestInit = { method: yontem, headers: basliklar, cache: 'no-store', credentials: 'omit' };
    if (yontem === 'POST') init.body = govde;
    if (s.signal !== undefined) init.signal = s.signal;
    let yanit: Response;
    try {
      yanit = await this.fetchFn(this.kok + yolVeSorgu, init);
    } catch (h) {
      if (h instanceof DOMException && h.name === 'AbortError') throw h;
      throw new RoleHatasi('ag_hatasi', 0);
    }
    if (yanit.ok) return yanit;
    let kod = 'ic_hata';
    try {
      const g = HataGovdesiSemasi.safeParse(await yanit.json());
      if (g.success) kod = g.data.hata.kod;
    } catch {
      // gövdesiz hata
    }
    throw new RoleHatasi(kod, yanit.status);
  }

  /** JSON yanıtı şemayla doğrular. */
  async json<T>(yontem: 'GET' | 'POST', yolVeSorgu: string, sema: z.ZodType<T>, s: IstekSecenekleri = {}): Promise<T> {
    const yanit = await this.istek(yontem, yolVeSorgu, s);
    let ham: unknown;
    try {
      ham = await yanit.json();
    } catch {
      throw new RoleHatasi('gecersiz_yanit', yanit.status);
    }
    const sonuc = sema.safeParse(ham);
    if (!sonuc.success) throw new RoleHatasi('gecersiz_yanit', yanit.status);
    return sonuc.data;
  }
}

/** WebSocket'in kullanılan alt kümesi (testte sahte). */
export interface WsBenzeri {
  readonly readyState: number;
  send(veri: string): void;
  close(kod?: number, neden?: string): void;
  onopen: ((e: unknown) => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e: { code: number }) => void) | null;
  onerror: ((e: unknown) => void) | null;
}
export type WsFabrikasi = (url: string) => WsBenzeri;

export type Zamanlayici = {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
};

export type WsDurumu = 'kapali' | 'baglaniyor' | 'dogrulaniyor' | 'canli' | 'bekliyor' | 'iptal';

export type WsOlaylari = {
  durum(d: WsDurumu): void;
  cerceve(c: RoleCercevesi): void;
};

export function wsAdresi(kok: string): string {
  return kok.replace(/^http/, 'ws') + WS_YOLU;
}

const ACIK = 1;

export class RoleWs {
  private ws: WsBenzeri | null = null;
  private durumu: WsDurumu = 'kapali';
  private deneme = 0;
  private yanitsiz = 0;
  private nabizId: unknown = null;
  private bekleId: unknown = null;
  private yenidenId: unknown = null;
  private durdu = true;

  constructor(
    private readonly kok: string,
    private readonly fabrika: WsFabrikasi,
    private readonly kimlik: Kimlik,
    private readonly olaylar: WsOlaylari,
    private readonly zaman: Zamanlayici,
    private readonly rastgele: () => number = Math.random,
  ) {}

  get durum(): WsDurumu {
    return this.durumu;
  }

  acikMi(): boolean {
    return this.durumu === 'canli' && this.ws?.readyState === ACIK;
  }

  baslat(): void {
    if (!this.durdu) return;
    this.durdu = false;
    this.baglan();
  }

  durdur(): void {
    this.durdu = true;
    this.temizle();
    this.ws?.close(1000, 'durdu');
    this.ws = null;
    this.durumAta('kapali');
  }

  /** Bekleme sırasında (ör. sayfa öne geldi) hemen bağlan. */
  simdiBaglan(): void {
    if (this.durdu || this.durumu !== 'bekliyor') return;
    this.deneme = 0;
    this.baglan();
  }

  gonder(c: IstemciCercevesi): boolean {
    if (!this.acikMi() || this.ws === null) return false;
    this.ws.send(JSON.stringify(c));
    return true;
  }

  private durumAta(d: WsDurumu): void {
    if (this.durumu === d) return;
    this.durumu = d;
    this.olaylar.durum(d);
  }

  private temizle(): void {
    for (const id of [this.nabizId, this.bekleId, this.yenidenId]) if (id !== null) this.zaman.clearTimeout(id);
    this.nabizId = this.bekleId = this.yenidenId = null;
  }

  private baglan(): void {
    this.temizle();
    this.durumAta('baglaniyor');
    let ws: WsBenzeri;
    try {
      ws = this.fabrika(wsAdresi(this.kok));
    } catch {
      this.yenidenPlanla();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.durumAta('dogrulaniyor');
      ws.send(JSON.stringify({ t: 'merhaba', rol: 'tel', kimlik: this.kimlik.cihazId, surum: WS_SURUMU }));
    };
    ws.onmessage = (e) => {
      if (this.ws === ws) void this.mesaj(ws, e.data);
    };
    ws.onclose = (e) => {
      if (this.ws === ws) this.kapandi(e.code);
    };
    ws.onerror = () => undefined;
  }

  private async mesaj(ws: WsBenzeri, veri: unknown): Promise<void> {
    if (typeof veri !== 'string') return;
    let ham: unknown;
    try {
      ham = JSON.parse(veri);
    } catch {
      return;
    }
    const s = RoleCercevesiSemasi.safeParse(ham);
    if (!s.success) return;
    const c = s.data;
    if (c.t === 'meydan') {
      const mesaj = wsKanitMesaji('tel', this.kimlik.cihazId, c.nonce, c.zaman);
      const imza = await ed25519Imzala(this.kimlik.edGizli, utf8(mesaj));
      if (this.ws === ws) ws.send(JSON.stringify({ t: 'kanit', imza: b64e(imza) }));
      return;
    }
    if (c.t === 'hazir') {
      this.deneme = 0;
      this.yanitsiz = 0;
      this.durumAta('canli');
      this.nabizPlanla();
    }
    if (c.t === 'nabiz.yanit') {
      this.yanitsiz = 0;
      if (this.bekleId !== null) this.zaman.clearTimeout(this.bekleId);
      this.bekleId = null;
      if (this.nabizId === null) this.nabizPlanla();
      return;
    }
    this.olaylar.cerceve(c);
  }

  private nabizPlanla(): void {
    this.nabizId = this.zaman.setTimeout(() => {
      this.nabizId = null;
      this.nabizGonder();
    }, NABIZ_ARALIGI_MS);
  }

  // Yanıt 10 sn gelmezse hemen bir daha; 2 ardışık yanıtsız nabızda yeniden bağlan.
  private nabizGonder(): void {
    if (this.ws === null || this.ws.readyState !== ACIK) return;
    this.ws.send(JSON.stringify({ t: 'nabiz', z: Date.now() }));
    this.bekleId = this.zaman.setTimeout(() => {
      this.bekleId = null;
      this.yanitsiz += 1;
      if (this.yanitsiz < 2) {
        this.nabizGonder();
        return;
      }
      const eski = this.ws;
      this.ws = null;
      eski?.close(4000, 'nabiz');
      this.kapandi(WS_KAPANIS.nabizZamanAsimi);
    }, NABIZ_YANIT_BEKLEME_MS);
  }

  private kapandi(kod: number): void {
    this.temizle();
    this.ws = null;
    if (this.durdu) {
      this.durumAta('kapali');
      return;
    }
    if (kod === WS_KAPANIS.cihazIptal) {
      this.durdu = true;
      this.durumAta('iptal');
      return;
    }
    this.yenidenPlanla();
  }

  private yenidenPlanla(): void {
    this.durumAta('bekliyor');
    const ms = geriCekilmeMs(this.deneme, this.rastgele());
    this.deneme += 1;
    this.yenidenId = this.zaman.setTimeout(() => {
      this.yenidenId = null;
      if (!this.durdu) this.baglan();
    }, ms);
  }
}

/** Tarayıcı WebSocket'ini WsBenzeri'ye sarar. */
export function tarayiciWsFabrikasi(url: string): WsBenzeri {
  const ws = new WebSocket(url);
  const sarmal: WsBenzeri = {
    get readyState() {
      return ws.readyState;
    },
    send: (veri) => ws.send(veri),
    close: (kod, neden) => ws.close(kod, neden),
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
  };
  ws.onopen = (e) => sarmal.onopen?.(e);
  ws.onmessage = (e) => sarmal.onmessage?.({ data: e.data });
  ws.onclose = (e) => sarmal.onclose?.({ code: e.code });
  ws.onerror = (e) => sarmal.onerror?.(e);
  return sarmal;
}
