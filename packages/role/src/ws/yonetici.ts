// WS yöneticisi (mobil-uygulama §7, §11): kimlik başına tek bağlantı (4409), varlık (`karsi`),
// bekleyen zarf partileri, Mac'e özel denetim çerçeveleri.
import type { WebSocket } from 'ws';
import { MAC_CERCEVE_TURLERI, MAC_KIMLIGI, WS_KAPANIS, type IstemciCercevesi, type RoleCercevesi } from '@ofis/mobil-protokol';
import type { CihazDeposu } from '../cihaz/depo.js';
import type { EslemeServisi } from '../cihaz/esleme.js';
import { ayarOkuDb, ayarYazDb, type RoleDb } from '../db.js';
import { roleHatasiMi, RoleHatasi } from '../http/yanit.js';
import type { KuyrukDeposu } from '../kuyruk/depo.js';
import type { Iletici, TeslimServisi } from '../kuyruk/teslim.js';
import type { Logcu } from '../log.js';
import type { PushZamanlayici } from '../push/zamanlayici.js';
import { WsBaglantisi, type GelenCerceve, type KimlikSonucu, type Rol } from './baglanti.js';

export type YoneticiBagimliliklari = {
  db: RoleDb;
  macAnahtari: string | null;
  cihazlar: CihazDeposu;
  esleme: EslemeServisi;
  kuyruk: KuyrukDeposu;
  teslim: TeslimServisi;
  push: PushZamanlayici;
  saat: () => number;
  log: Logcu;
};

type Varlik = { cevrimici: boolean; sonGorulme: number | null };
type SoruCercevesi = Extract<IstemciCercevesi, { t: 'soru.kabul' | 'soru.ret' | 'soru.parca' | 'soru.bitti' }>;
/** Mac-önce soru yolu (MacSoruYolu). */
export type SoruBaglantisi = { cerceve(c: SoruCercevesi): void; macKapandi(): void };

export class WsYonetici implements Iletici {
  readonly #b: YoneticiBagimliliklari;
  readonly #baglantilar = new Map<string, WsBaglantisi>();
  readonly #tumu = new Set<WsBaglantisi>();
  readonly #sonGorulme = new Map<string, number>();
  /** Bağlantı başına boşaltma imleci: aynı turdaki ardışık `bekleyenler` aynı zarfları yinelemez. */
  readonly #imlecler = new WeakMap<WsBaglantisi, number>();
  #soru: SoruBaglantisi | null = null;

  constructor(b: YoneticiBagimliliklari) {
    this.#b = b;
    const kayitli = ayarOkuDb(b.db, 'mac_son_gorulme');
    if (kayitli !== null) this.#sonGorulme.set(MAC_KIMLIGI, Number(kayitli));
  }

  /** Yükseltilmiş soketi yönetime alır. */
  baglan(soket: WebSocket): void {
    const b = new WsBaglantisi(soket, {
      saat: this.#b.saat,
      kimlikBul: (rol, kimlik) => this.#kimlikBul(rol, kimlik),
      hazir: (x) => this.#hazir(x),
      cerceve: (x, c) => this.#cerceve(x, c),
      kapandi: (x) => this.#kapandi(x),
    });
    this.#tumu.add(b);
    soket.on('close', () => this.#tumu.delete(b));
  }

  #kimlikBul(rol: Rol, kimlik: string): KimlikSonucu {
    if (rol === 'mac') {
      return this.#b.macAnahtari === null ? { kapanis: WS_KAPANIS.kimlikDogrulanamadi } : { edAcik: this.#b.macAnahtari };
    }
    const c = this.#b.cihazlar.getir(kimlik);
    if (c === null || c.durum === 'bekliyor') return { kapanis: WS_KAPANIS.kimlikDogrulanamadi };
    if (c.durum === 'iptal') return { kapanis: WS_KAPANIS.cihazIptal };
    return { edAcik: c.edPub };
  }

  soruBagla(d: SoruBaglantisi): void {
    this.#soru = d;
  }

  cevrimiciMi(kimlik: string): boolean {
    return this.#baglantilar.get(kimlik)?.hazirMi === true;
  }

  gonder(kimlik: string, c: RoleCercevesi): boolean {
    const b = this.#baglantilar.get(kimlik);
    return b !== undefined && b.hazirMi && b.gonder(c);
  }

  /** Bir kimliğin bağlantısını kapatır (cihaz iptali: 4403). */
  kimlikKapat(kimlik: string, kod: number): void {
    this.#baglantilar.get(kimlik)?.kapat(kod, 'iptal');
  }

  macVarligi(): Varlik {
    return { cevrimici: this.cevrimiciMi(MAC_KIMLIGI), sonGorulme: this.#sonGorulme.get(MAC_KIMLIGI) ?? null };
  }

  #telVarligi(): Varlik {
    const c = this.#b.cihazlar.etkinCihaz();
    if (c === null) return { cevrimici: false, sonGorulme: null };
    return { cevrimici: this.cevrimiciMi(c.id), sonGorulme: this.#sonGorulme.get(c.id) ?? null };
  }

  /** Karşı tarafa varlık değişimini bildirir. */
  #karsiBildir(rol: Rol): void {
    if (rol === 'tel') {
      const v = this.#telVarligi();
      this.gonder(MAC_KIMLIGI, { t: 'karsi', cevrimici: v.cevrimici, sonGorulme: v.sonGorulme });
      return;
    }
    const c = this.#b.cihazlar.etkinCihaz();
    if (c === null) return;
    const v = this.macVarligi();
    this.gonder(c.id, { t: 'karsi', cevrimici: v.cevrimici, sonGorulme: v.sonGorulme });
  }

  #hazir(b: WsBaglantisi): void {
    const kimlik = b.kimlik;
    const rol = b.rol;
    if (kimlik === null || rol === null) return;
    const eski = this.#baglantilar.get(kimlik);
    this.#baglantilar.set(kimlik, b);
    if (eski !== undefined && eski !== b) eski.kapat(WS_KAPANIS.baskaOturum, 'baska_oturum');
    const simdi = this.#b.saat();
    this.#sonGorulme.set(kimlik, simdi);
    const karsi = rol === 'mac' ? this.#telVarligi() : this.macVarligi();
    b.gonder({ t: 'hazir', karsi, zaman: simdi });
    this.#b.log('ws.hazir', { kimlik, yon: rol });
    this.#b.teslim.suresiDolanBildir(kimlik);
    if (rol === 'mac') {
      for (const katilim of this.#b.esleme.bekleyenKatilimlar(simdi)) b.gonder({ t: 'esleme.katilim', katilim });
    }
    this.#karsiBildir(rol);
  }

  #kapandi(b: WsBaglantisi): void {
    const kimlik = b.kimlik;
    const rol = b.rol;
    if (kimlik === null || rol === null || this.#baglantilar.get(kimlik) !== b) return;
    this.#baglantilar.delete(kimlik);
    const simdi = this.#b.saat();
    this.#sonGorulme.set(kimlik, simdi);
    if (rol === 'mac') ayarYazDb(this.#b.db, 'mac_son_gorulme', String(simdi));
    this.#b.log('ws.kapandi', { kimlik, yon: rol });
    if (rol === 'mac') this.#soru?.macKapandi();
    this.#karsiBildir(rol);
  }

  async #cerceve(b: WsBaglantisi, c: GelenCerceve): Promise<void> {
    const kimlik = b.kimlik;
    const rol = b.rol;
    if (kimlik === null || rol === null) return;
    if (MAC_CERCEVE_TURLERI.has(c.t as never) && rol !== 'mac') {
      b.hata('yetkisiz');
      return;
    }
    try {
      await this.#isle(b, rol, kimlik, c);
    } catch (h) {
      const kod = roleHatasiMi(h) ? h.kod : 'ic_hata';
      if (!roleHatasiMi(h)) this.#b.log('ws.ic_hata', { kimlik, yon: rol });
      b.hata(kod, c.t === 'zarf' ? zarfKimligi(c.zarf) : undefined);
    }
  }

  async #isle(b: WsBaglantisi, rol: Rol, kimlik: string, c: GelenCerceve): Promise<void> {
    const simdi = this.#b.saat();
    switch (c.t) {
      case 'zarf': {
        const id = await this.#b.teslim.kabul(c.zarf, { rol, kimlik }, simdi);
        b.gonder({ t: 'alindi', id });
        return;
      }
      case 'teslim':
        this.#b.kuyruk.teslim(kimlik, c.idler);
        return;
      case 'bekleyenler': {
        const { zarflar, kalan, sonNo } = this.#b.kuyruk.bekleyenler(kimlik, c.en, simdi, this.#imlecler.get(b) ?? 0);
        // Kalan yoksa tur bitti: teslim edilmeyenler sonraki turda baştan yeniden verilir.
        if (kalan === 0) this.#imlecler.delete(b);
        else this.#imlecler.set(b, sonNo);
        for (const zarf of zarflar) b.gonder({ t: 'zarf', zarf });
        b.gonder({ t: 'bekleyen.bitti', kalan });
        return;
      }
      case 'nabiz':
        b.gonder({ t: 'nabiz.yanit', z: c.z });
        return;
      case 'esleme.ac':
        this.#b.esleme.ac(c.eslemeId, c.bitis, simdi);
        return;
      case 'esleme.onayla':
        // Eski cihazların bağlantıları iptal kancasıyla 4403 ile kapanır.
        this.#b.esleme.onayla(c.eslemeId, c.cihazId, simdi);
        this.#b.log('esleme.onaylandi', { kimlik: c.cihazId });
        return;
      case 'esleme.reddet':
        this.#b.esleme.reddet(c.eslemeId, simdi);
        return;
      case 'cihaz.iptal':
        if (this.#b.cihazlar.getir(c.cihazId) === null) throw new RoleHatasi('cihaz_yok');
        this.#b.cihazlar.iptalEt(c.cihazId, simdi);
        this.#b.log('cihaz.iptal', { kimlik: c.cihazId });
        return;
      case 'push.plan':
        this.#b.push.planAl(c.cihazId, c.ogeler, c.ufukBitis, simdi);
        return;
      case 'push.simdi':
        await this.#b.push.simdiAl(c.cihazId, c.oge, simdi);
        return;
      case 'soru.kabul':
      case 'soru.ret':
      case 'soru.parca':
      case 'soru.bitti':
        this.#soru?.cerceve(c);
        return;
      default:
        b.hata('gecersiz_istek');
    }
  }

  /** Kısa tik: kanıt süresi ve nabız sessizliği. */
  zamanDenetle(): void {
    const simdi = this.#b.saat();
    for (const b of this.#tumu) b.zamanDenetle(simdi);
  }

  kapat(): void {
    for (const b of this.#tumu) b.kapat(1001, 'kapaniyor');
    this.#tumu.clear();
    this.#baglantilar.clear();
  }
}

function zarfKimligi(ham: unknown): string | undefined {
  if (typeof ham !== 'object' || ham === null || !('id' in ham)) return undefined;
  const id = (ham as { id: unknown }).id;
  return typeof id === 'string' && /^[A-Za-z0-9_-]{22}$/.test(id) ? id : undefined;
}
