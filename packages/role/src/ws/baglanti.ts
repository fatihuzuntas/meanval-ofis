// Tek WS bağlantısı (mobil-uygulama §7): merhaba → meydan → kanit (10 sn) → hazir; nabız; sıralı işleme.
import type { WebSocket } from 'ws';
import {
  b64e,
  ed25519Dogrula,
  IstemciCercevesiSemasi,
  KANIT_SURESI_MS,
  NABIZ_SESSIZLIK_MS,
  rastgeleBaytlar,
  utf8,
  WS_KAPANIS,
  wsKanitMesaji,
  type IstemciCercevesi,
  type RoleCercevesi,
  type RoleHataKodu,
} from '@ofis/mobil-protokol';

export type Rol = 'mac' | 'tel';

/** Kimlik denetimi sonucu: Ed25519 açık anahtarı ya da kapanış kodu. */
export type KimlikSonucu = { edAcik: string } | { kapanis: number };

/** Doğrulanmış bağlantıya gelen çerçeve: zarf çerçevesi ham taşınır (şema kabulde denetlenir). */
export type GelenCerceve = IstemciCercevesi | { t: 'zarf'; zarf: unknown };

export type BaglantiKancalari = {
  saat: () => number;
  kimlikBul(rol: Rol, kimlik: string): KimlikSonucu;
  hazir(b: WsBaglantisi): void;
  cerceve(b: WsBaglantisi, c: GelenCerceve): Promise<void>;
  kapandi(b: WsBaglantisi): void;
};

type Asama = 'merhaba' | 'kanit' | 'hazir' | 'kapali';

function nesneMi(d: unknown): d is Record<string, unknown> {
  return typeof d === 'object' && d !== null && !Array.isArray(d);
}

export class WsBaglantisi {
  readonly #soket: WebSocket;
  readonly #k: BaglantiKancalari;
  readonly #acildi: number;
  #asama: Asama = 'merhaba';
  #rol: Rol | null = null;
  #kimlik: string | null = null;
  #nonce = '';
  #meydanZamani = 0;
  #sonGorulme: number;
  #sira: Promise<void> = Promise.resolve();

  constructor(soket: WebSocket, k: BaglantiKancalari) {
    this.#soket = soket;
    this.#k = k;
    this.#acildi = k.saat();
    this.#sonGorulme = this.#acildi;
    soket.on('message', (veri, ikili) => {
      if (ikili) {
        this.kapat(WS_KAPANIS.gecersizCerceve, 'ikili');
        return;
      }
      const metin = Array.isArray(veri)
        ? Buffer.concat(veri).toString('utf8')
        : Buffer.isBuffer(veri)
          ? veri.toString('utf8')
          : Buffer.from(veri).toString('utf8');
      // Çerçeveler sırayla işlenir (teslim sırası korunur).
      this.#sira = this.#sira.then(() => this.#isle(metin)).catch(() => this.kapat(1011, 'ic_hata'));
    });
    soket.on('close', () => {
      const oncekiHazir = this.#asama === 'hazir';
      this.#asama = 'kapali';
      if (oncekiHazir) this.#k.kapandi(this);
    });
    soket.on('error', () => this.kapat(1011, 'hata'));
  }

  get rol(): Rol | null {
    return this.#rol;
  }

  get kimlik(): string | null {
    return this.#kimlik;
  }

  get hazirMi(): boolean {
    return this.#asama === 'hazir';
  }

  gonder(c: RoleCercevesi): boolean {
    if (this.#asama === 'kapali' || this.#soket.readyState !== this.#soket.OPEN) return false;
    this.#soket.send(JSON.stringify(c));
    return true;
  }

  hata(kod: RoleHataKodu, id?: string): void {
    this.gonder(id === undefined ? { t: 'hata', kod } : { t: 'hata', kod, id });
  }

  kapat(kod: number, neden = ''): void {
    if (this.#asama === 'kapali') return;
    const oncekiHazir = this.#asama === 'hazir';
    this.#asama = 'kapali';
    try {
      this.#soket.close(kod, neden.slice(0, 60));
    } catch {
      this.#soket.terminate();
    }
    if (oncekiHazir) this.#k.kapandi(this);
  }

  /** Zaman denetimi: kanıt süresi ve nabız sessizliği. */
  zamanDenetle(simdi: number): void {
    if (this.#asama === 'merhaba' || this.#asama === 'kanit') {
      if (simdi - this.#acildi > KANIT_SURESI_MS) this.kapat(WS_KAPANIS.kimlikDogrulanamadi, 'kanit_suresi');
    } else if (this.#asama === 'hazir' && simdi - this.#sonGorulme > NABIZ_SESSIZLIK_MS) {
      this.kapat(WS_KAPANIS.nabizZamanAsimi, 'nabiz');
    }
  }

  async #isle(metin: string): Promise<void> {
    if (this.#asama === 'kapali') return;
    this.#sonGorulme = this.#k.saat();
    let ham: unknown;
    try {
      ham = JSON.parse(metin);
    } catch {
      this.kapat(WS_KAPANIS.gecersizCerceve, 'json');
      return;
    }
    if (!nesneMi(ham) || typeof ham.t !== 'string') {
      this.kapat(WS_KAPANIS.gecersizCerceve, 'cerceve');
      return;
    }
    if (this.#asama === 'hazir' && ham.t === 'zarf') {
      const anahtarlar = Object.keys(ham);
      if (anahtarlar.length !== 2 || !('zarf' in ham)) {
        this.hata('gecersiz_istek');
        return;
      }
      await this.#k.cerceve(this, { t: 'zarf', zarf: ham.zarf });
      return;
    }
    const sema = IstemciCercevesiSemasi.safeParse(ham);
    if (!sema.success) {
      if (this.#asama === 'hazir') this.hata('gecersiz_istek');
      else this.kapat(WS_KAPANIS.gecersizCerceve, 'sema');
      return;
    }
    const c = sema.data;
    if (this.#asama === 'merhaba') return this.#merhaba(c);
    if (this.#asama === 'kanit') return this.#kanit(c);
    if (c.t === 'merhaba' || c.t === 'kanit') {
      this.hata('gecersiz_istek');
      return;
    }
    await this.#k.cerceve(this, c);
  }

  #merhaba(c: IstemciCercevesi): void {
    if (c.t !== 'merhaba') {
      this.kapat(WS_KAPANIS.kimlikDogrulanamadi, 'merhaba_bekleniyordu');
      return;
    }
    this.#rol = c.rol;
    this.#kimlik = c.kimlik;
    this.#nonce = b64e(rastgeleBaytlar(32));
    this.#meydanZamani = this.#k.saat();
    this.#asama = 'kanit';
    this.gonder({ t: 'meydan', nonce: this.#nonce, zaman: this.#meydanZamani });
  }

  async #kanit(c: IstemciCercevesi): Promise<void> {
    const rol = this.#rol;
    const kimlik = this.#kimlik;
    if (c.t !== 'kanit' || rol === null || kimlik === null) {
      this.kapat(WS_KAPANIS.kimlikDogrulanamadi, 'kanit_bekleniyordu');
      return;
    }
    const sonuc = this.#k.kimlikBul(rol, kimlik);
    if ('kapanis' in sonuc) {
      this.kapat(sonuc.kapanis, 'kimlik');
      return;
    }
    const mesaj = utf8(wsKanitMesaji(rol, kimlik, this.#nonce, this.#meydanZamani));
    const gecerli = await ed25519Dogrula(sonuc.edAcik, c.imza, mesaj).catch(() => false);
    if (!gecerli) {
      this.kapat(WS_KAPANIS.kimlikDogrulanamadi, 'imza');
      return;
    }
    if (this.#asama !== 'kanit') return;
    this.#asama = 'hazir';
    this.#sonGorulme = this.#k.saat();
    this.#k.hazir(this);
  }
}
