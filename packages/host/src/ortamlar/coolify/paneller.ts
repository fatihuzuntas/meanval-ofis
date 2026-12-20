import { createHash } from 'node:crypto';
import { CoolifyPaneliSemasi, type CoolifyPaneli, type CoolifySorun, type OfisYaml } from '@ofis/contracts';
import { FetchSarmal } from '../../ag/fetchSarmal.js';
import type { Db } from '../../db.js';
import { deploylariAyristir, uygulamalariAyristir } from './ayristir.js';
import { CoolifyIstemcisi, CoolifyOkumaHatasi, DEPLOY_SORGUSU } from './istemci.js';
import { CoolifySaglikBildirimleri, type M5BildirimBaglami } from './saglik.js';

type Panel = NonNullable<NonNullable<OfisYaml['ortamlar']>['coolify']>[number];
type Ag = Pick<FetchSarmal, 'cagir' | 'hedefTemelUrl'>;

interface PanelSayaci {
  sonraki: number;
  hata: number;
  sonHata?: CoolifyOkumaHatasi['kod'] | undefined;
  /** Son okuma sorunu (yalnız bellekte; başarıda temizlenir). */
  sorun?: CoolifySorun | undefined;
  /** Sunucunun Retry-After ile istediği bekleme; elle Yenile de buna uyar. */
  sunucuBekleme: number;
  eski: boolean;
  istek?: Promise<void> | undefined;
}
export interface CoolifySecenekleri {
  db: Db;
  etkin: () => OfisYaml | null;
  sirOku: (ad: string) => string | null | Promise<string | null>;
  saat?: () => number;
  fetchSarmalKur?: (panel: { id: string; url: string }) => Ag;
  bildirim?: M5BildirimBaglami;
}

const SAKIN_MS = 60_000;
const ETKIN_MS = 15_000;
const HATA_TAVANI_MS = 10 * 60_000;

function panelAnahtari(p: Panel): string {
  return createHash('sha256').update(JSON.stringify([p.id, p.kurum, p.url, p.sir])).digest('hex');
}

function incelenmedi(panel: Panel): CoolifyPaneli {
  return {
    panelId: panel.id, kurumId: panel.kurum, source: 'coolify', confidence: 'unknown', stale: false,
    surum: null, durum: 'incelenmedi', observedAt: null, uygulamalar: [],
  };
}

function aktifMi(panel: CoolifyPaneli): boolean {
  return panel.uygulamalar.some(u => u.sonDeploy?.deploymentStatus === 'in_progress' || u.sonDeploy?.deploymentStatus === 'queued');
}

export class CoolifyPanelleri {
  readonly #saat: () => number;
  readonly #sayaclar = new Map<string, PanelSayaci>();
  readonly #saglik: CoolifySaglikBildirimleri | undefined;

  constructor(private readonly s: CoolifySecenekleri) {
    this.#saat = s.saat ?? Date.now;
    if (s.bildirim) this.#saglik = new CoolifySaglikBildirimleri(s.db, s.bildirim);
  }

  #paneller(kurumId?: string): Panel[] {
    return (this.s.etkin()?.ortamlar?.coolify ?? []).filter(p => kurumId === undefined || p.kurum === kurumId);
  }

  #etkinMi(hedef: string): boolean {
    return this.#paneller().some(p => panelAnahtari(p) === hedef);
  }

  #oku(hedef: string): CoolifyPaneli | null {
    const satir = this.s.db.get<{ data_json: string }>("SELECT data_json FROM env_snapshot WHERE kind = 'coolify' AND target = ?", hedef);
    if (!satir) return null;
    try {
      const sonuc = CoolifyPaneliSemasi.safeParse(JSON.parse(satir.data_json));
      return sonuc.success ? sonuc.data : null;
    } catch {
      return null;
    }
  }

  durum(kurumId?: string): CoolifyPaneli[] {
    const simdi = this.#saat();
    return this.#paneller(kurumId).map(panel => {
      const hedef = panelAnahtari(panel);
      const kayit = this.#oku(hedef);
      const sayac = this.#sayaclar.get(hedef);
      const sorun = sayac?.sorun ?? null;
      if (kayit?.observedAt == null) return { ...incelenmedi(panel), sorun };
      const aralik = aktifMi(kayit) ? this.#aktifAralik() : SAKIN_MS;
      return { ...kayit, sorun, stale: sayac?.eski === true || simdi - kayit.observedAt > aralik * 2 };
    });
  }

  #aktifAralik(): number {
    const sn = this.s.etkin()?.simdi?.deployAktifSn;
    return sn === undefined ? ETKIN_MS : sn * 1000;
  }

  async tik(kurumId?: string, elle = false): Promise<boolean> {
    const simdi = this.#saat();
    const paneller = this.#paneller();
    const etkin = new Set(paneller.map(panelAnahtari));
    for (const hedef of this.#sayaclar.keys()) {
      if (!etkin.has(hedef)) this.#sayaclar.delete(hedef);
    }
    const istekler: Promise<void>[] = [];
    for (const panel of paneller) {
      if (kurumId !== undefined && panel.kurum !== kurumId) continue;
      const hedef = panelAnahtari(panel);
      const sayac = this.#sayaclar.get(hedef) ?? { sonraki: 0, hata: 0, eski: false, sunucuBekleme: 0 };
      if (sayac.istek) {
        istekler.push(sayac.istek);
      } else if ((elle && simdi >= sayac.sunucuBekleme) || simdi >= sayac.sonraki) {
        this.#sayaclar.set(hedef, sayac);
        sayac.istek = this.#yenile(panel, hedef, sayac).finally(() => { sayac.istek = undefined; });
        istekler.push(sayac.istek);
      }
    }
    await Promise.all(istekler);
    return istekler.length > 0;
  }

  async #yenile(panel: Panel, hedef: string, sayac: PanelSayaci): Promise<void> {
    let kayit: CoolifyPaneli;
    try {
      kayit = await this.#topla(panel, hedef);
    } catch (hata) {
      if (!this.#etkinMi(hedef)) return;
      const kod = hata instanceof CoolifyOkumaHatasi ? hata.kod : 'erisilemedi';
      const sil = kod === 'yetki' || kod === 'desteklenmiyor';
      const simdi = this.#saat();
      if (sil) this.s.db.run("DELETE FROM env_snapshot WHERE kind = 'coolify' AND target = ?", hedef);
      this.#saglik?.gozlemKesildi(hedef, simdi, sil);
      sayac.eski = true;
      sayac.sonHata = kod;
      sayac.sorun = hata instanceof CoolifyOkumaHatasi
        ? { neden: hata.neden, httpDurum: hata.httpDurum, zaman: simdi }
        : { neden: 'erisilemedi', httpDurum: null, zaman: simdi };
      sayac.hata = Math.min(sayac.hata + 1, 6);
      const bekleme = hata instanceof CoolifyOkumaHatasi ? hata.beklemeMs : 0;
      sayac.sunucuBekleme = simdi + bekleme;
      sayac.sonraki = simdi + Math.max(bekleme, Math.min(HATA_TAVANI_MS, SAKIN_MS * 2 ** (sayac.hata - 1)));
      return;
    }
    if (!this.#etkinMi(hedef)) return;
    const simdi = kayit.observedAt ?? this.#saat();
    const eski = this.#oku(hedef);
    if (eski?.observedAt != null && simdi - eski.observedAt > 2 * SAKIN_MS) {
      this.#saglik?.gozlemKesildi(hedef, simdi, false);
    }
    this.#saglik?.guncelle(hedef, kayit, simdi);
    this.s.db.run(`INSERT INTO env_snapshot(kind, target, observed_at, data_json) VALUES ('coolify', ?, ?, ?)
      ON CONFLICT(kind, target) DO UPDATE SET observed_at = excluded.observed_at, data_json = excluded.data_json`,
    hedef, simdi, JSON.stringify(kayit));
    sayac.hata = 0;
    sayac.sonHata = undefined;
    sayac.sorun = undefined;
    sayac.sunucuBekleme = 0;
    sayac.eski = false;
    sayac.sonraki = simdi + (aktifMi(kayit) ? this.#aktifAralik() : SAKIN_MS);
  }

  async #topla(panel: Panel, hedef: string): Promise<CoolifyPaneli> {
    // Eski .ro YAML referansı aynı paneli seçer; Keychain adı her zaman kanoniktir.
    const sirAdi = `ofis.coolify.${panel.id}`;
    if ((panel.sir !== sirAdi && panel.sir !== `${sirAdi}.ro`) || sirAdi.length > 125) throw new CoolifyOkumaHatasi('yetki');
    let token: string | undefined;
    try {
      token = (await this.s.sirOku(sirAdi))?.trim();
    } catch {
      throw new CoolifyOkumaHatasi('yetki');
    }
    if (!token) throw new CoolifyOkumaHatasi('yetki', 0, 'anahtar_yok');
    if (!/^[!-~]+$/.test(token) || token.length > 4096) throw new CoolifyOkumaHatasi('yetki');
    const ag = this.s.fetchSarmalKur?.(panel) ?? new FetchSarmal({ coolifyPanelleri: [panel], varsayilanTelegram: false });
    const istemci = new CoolifyIstemcisi(ag, panel.id, token, this.#saat, () => this.#etkinMi(hedef));
    const surum = await istemci.surumOku();
    const uygulamalar = uygulamalariAyristir(await istemci.oku('/api/v1/applications'), token);
    if (!uygulamalar) throw new CoolifyOkumaHatasi('erisilemedi');

    // Bir panelin salt-okuma sorguları sıralı gider ve hız sınırında durur.
    const eslemeler = Object.values(this.s.etkin()?.projeler ?? {}).flatMap(p =>
      p.kurum === panel.kurum && p.canli?.coolify?.panel === panel.id ? [p.canli.coolify] : []);
    const hedefler = uygulamalar.filter(u => eslemeler.some(e => e.uuid ? e.uuid === u.uuid
      : e.uygulama != null && e.uygulama === u.ad && uygulamalar.filter(a => a.ad === u.ad).length === 1));
    for (const u of eslemeler.length > 0 ? hedefler : uygulamalar) {
      const deploylar = deploylariAyristir(await istemci.oku(`/api/v1/deployments/applications/${u.uuid}`, DEPLOY_SORGUSU), token);
      if (!deploylar) throw new CoolifyOkumaHatasi('erisilemedi');
      u.deployIncelendi = true;
      u.sonDeploy = deploylar.find(d => d.deploymentStatus === 'in_progress' || d.deploymentStatus === 'queued') ?? deploylar[0] ?? null;
    }
    return {
      ...incelenmedi(panel), durum: 'incelendi', confidence: 'verified', observedAt: this.#saat(), surum, uygulamalar,
    };
  }
}
