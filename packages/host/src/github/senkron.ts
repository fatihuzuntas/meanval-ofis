// GitHub envanter senkron orkestrasyonu ve 6 saatlik zamanlayıcı (plan §22.1-§22.4, M2 kabul 1-4, 6, 11-12).
// Sağlayıcı süreci BAŞLATMAZ; yalnız salt-okuma gh CLI ve salt-okuma git remote kullanır.
import { randomUUID } from 'node:crypto';
import {
  EKSIK_SENKRON_ETIKETI,
  type EnvanterListeParams,
  type EnvanterListeSonucu,
  type EnvanterSenkronParams,
  type EnvanterSenkronSonucu,
  type HizSiniri,
  type Olay,
  type OfisYaml,
  type SenkronHatasi,
  type SenkronOzeti,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import type { OlayYazici } from '../olayYazici.js';
import { EnvanterDeposu } from './depo.js';
import {
  projeEslemeKur,
  varsayilanGitRemoteOku,
  yerelProjeHaritasiKur,
  type GitRemoteOkuyucu,
} from './eslestir.js';
import { GhIstemcisi, type GhCalistirici } from './ghIstemci.js';
import { envanterKartlariniOku } from './kartlar.js';
import { katkilariTopla } from './katki.js';
import { orgleriTara } from './org.js';
import {
  envanterBirlestir,
  kapsamFarkiHesapla,
  type EnvanterPartisi,
} from './tekillestir.js';
import { eksikRepolariDogrula, githubRepoMu } from './uzlastirma.js';

export const VARSAYILAN_SENKRON_SAAT = 6;
const SAAT_MS = 60 * 60 * 1000;
const BIR_YIL_MS = 365 * 24 * 60 * 60 * 1000;
const ILK_GERI_CEKILME_MS = 60_000;
const EN_COK_GERI_CEKILME_MS = 60 * 60 * 1000;

export interface EnvanterServisSecenekleri {
  db: Db;
  istemci?: GhIstemcisi;
  ghCalistirici?: GhCalistirici;
  yapilandirmaAl?: () => OfisYaml | null;
  remoteOku?: GitRemoteOkuyucu;
  yayinci?: Pick<OlayYazici, 'yaz'>;
  /** ofis.yaml `github.senkronSaat` yoksa varsayılan 6 saat. */
  senkronSaat?: number;
  hesap?: string;
  saat?: () => number;
}

export class EnvanterServisi {
  readonly depo: EnvanterDeposu;
  readonly #db: Db;
  readonly #istemci: GhIstemcisi;
  readonly #yapilandirmaAl: () => OfisYaml | null;
  readonly #remoteOku: GitRemoteOkuyucu;
  readonly #yayinci: Pick<OlayYazici, 'yaz'> | undefined;
  readonly #varsayilanSaat: number;
  readonly #varsayilanHesap: string | null;
  readonly #saat: () => number;
  #zamanlayici: NodeJS.Timeout | null = null;
  #aktifSenkron: Promise<EnvanterSenkronSonucu> | null = null;
  #sonrakiIzinliMs = 0;
  #ardisikHata = 0;
  #kapali = false;

  constructor(sec: EnvanterServisSecenekleri) {
    this.#db = sec.db;
    this.depo = new EnvanterDeposu(sec.db);
    this.#istemci = sec.istemci ?? new GhIstemcisi(sec.ghCalistirici ? { calistirici: sec.ghCalistirici } : {});
    this.#yapilandirmaAl = sec.yapilandirmaAl ?? (() => null);
    this.#remoteOku = sec.remoteOku ?? varsayilanGitRemoteOku;
    this.#yayinci = sec.yayinci;
    const saat = sec.senkronSaat ?? VARSAYILAN_SENKRON_SAAT;
    if (!Number.isFinite(saat) || saat <= 0) throw new RangeError('senkronSaat pozitif olmalıdır');
    this.#varsayilanSaat = saat;
    this.#varsayilanHesap = sec.hesap ?? null;
    this.#saat = sec.saat ?? Date.now;
  }

  get calisiyor(): boolean {
    return this.#zamanlayici !== null;
  }

  kurumlarAl(): OfisYaml['kurumlar'] | undefined {
    return this.#yapilandirmaAl()?.kurumlar;
  }

  get aralikMs(): number {
    const yamlSaat = this.#yapilandirmaAl()?.github?.senkronSaat;
    const saat = yamlSaat !== undefined && yamlSaat > 0 ? yamlSaat : this.#varsayilanSaat;
    return Math.round(saat * SAAT_MS);
  }

  /** Açılışta senkron dener ve `github.senkronSaat` (varsayılan 6 saat) aralıklı zamanlayıcıyı başlatır. */
  baslat(): Promise<EnvanterSenkronSonucu> {
    this.#kapali = false;
    if (this.#zamanlayici === null) {
      this.#zamanlayici = setInterval(() => {
        void this.#arkaPlanTiki();
      }, this.aralikMs);
      this.#zamanlayici.unref();
    }
    return this.#arkaPlanTiki();
  }

  durdur(): void {
    this.#kapali = true;
    if (this.#zamanlayici !== null) {
      clearInterval(this.#zamanlayici);
      this.#zamanlayici = null;
    }
  }

  /** Tek seferlik senkron; eşzamanlı çağrılar aynı aktif işlemi paylaşır. */
  senkron(params?: EnvanterSenkronParams): Promise<EnvanterSenkronSonucu> {
    if (this.#aktifSenkron !== null) return this.#aktifSenkron;
    const is = this.#senkronIc(params ?? {}).finally(() => {
      this.#aktifSenkron = null;
    });
    this.#aktifSenkron = is;
    return is;
  }

  /** Yerel DB + ofis.yaml eşleşmeleri üzerinden filtreli envanter listesi döner (ağ yok). */
  async liste(params?: EnvanterListeParams): Promise<EnvanterListeSonucu> {
    const p = params ?? {};
    const { kayitlar, kartlar } = await envanterKartlariniOku(
      this.depo, this.#yapilandirmaAl(), this.#remoteOku, this.#varsayilanHesap,
    );

    const sonSenkron = this.depo.sonSenkron();
    const eksikSenkron = sonSenkron?.eksikSenkron ?? false;
    const eksikSenkronEtiketi = sonSenkron?.eksikSenkronEtiketi ?? (eksikSenkron ? EKSIK_SENKRON_ETIKETI : null);

    const nonForkToplam = kayitlar.filter((k) => !k.metadata.isFork).length;
    const forkToplam = kayitlar.length - nonForkToplam;
    const ortusmeSayisi = kayitlar.filter(
      (k) => (['owner', 'org_member', 'collaborator'] as const).filter((r) => k.roles.includes(r)).length > 1,
    ).length;
    const kapsamFarki =
      sonSenkron?.kapsamFarki ??
      kapsamFarkiHesapla({
        hamToplam:
          kayitlar.filter((k) => k.roles.includes('owner')).length +
          kayitlar.filter((k) => k.roles.includes('org_member')).length +
          kayitlar.filter((k) => k.roles.includes('collaborator')).length,
        tekilToplam: kayitlar.length,
        nonForkToplam,
        forkToplam,
        ortusmeSayisi,
      });

    const forkDahil = p.forkDahil ?? true;
    const aramaKucuk = p.arama?.trim().toLowerCase();
    const ogeler = kartlar.filter((k) => {
      if (!forkDahil && k.isFork) return false;
      if (p.sahip && k.owner.toLowerCase() !== p.sahip.toLowerCase()) return false;
      if (p.rol && !k.roles.includes(p.rol)) return false;
      if (p.yerlesim === 'yerel' && k.rozetler.yerlesim !== 'yerel') return false;
      if (p.yerlesim === 'uzak' && k.rozetler.yerlesim !== 'uzak') return false;
      if (p.kurumId && k.kurumId !== p.kurumId) return false;
      if (p.atanmamis === true && k.kurumKaynagi !== 'atanmamis') return false;
      if (p.durum && k.effectiveState !== p.durum) return false;
      if (p.yalnizKatkili === true && k.katkilar.length === 0) return false;
      if (aramaKucuk && !k.normalizedFullName.includes(aramaKucuk) && !k.owner.toLowerCase().includes(aramaKucuk)) return false;
      return true;
    });

    return { ogeler, toplamSayi: kayitlar.length, sonSenkron, eksikSenkron, eksikSenkronEtiketi, kapsamFarki };
  }

  async #arkaPlanTiki(): Promise<EnvanterSenkronSonucu> {
    if (this.#kapali || this.#saat() < this.#sonrakiIzinliMs) {
      const son = this.depo.sonSenkron();
      if (son) return { senkron: son, toplamKayit: this.depo.tumRepolar().length };
    }
    return this.senkron({ elle: false });
  }

  async #senkronIc(params: NonNullable<EnvanterSenkronParams>): Promise<EnvanterSenkronSonucu> {
    const baslangicMs = this.#saat();
    const senkronId = randomUUID();
    const yaml = this.#yapilandirmaAl();
    const kapsamlar = new Set(yaml?.github?.kapsam ?? ['owner', 'org', 'collaborator', 'contributions', 'forks']);
    if (params.katkilariDahilEt === true) kapsamlar.add('contributions');
    if (params.katkilariDahilEt === false) kapsamlar.delete('contributions');
    const kapsamEtiketi = [...kapsamlar].join(',') || 'kapsam-yok';
    this.depo.senkronBaslat(senkronId, kapsamEtiketi, baslangicMs);

    const partiler: EnvanterPartisi[] = [];
    const hatalar: SenkronHatasi[] = [];
    const kisitliOrgler = new Set<string>();
    const bosOrgler = new Set<string>();
    const sayfaBilgisi: Record<string, number[]> = {};
    let hizSiniri: HizSiniri | null = null;
    const hamAffiliation = { owner: 0, orgMember: 0, collaborator: 0 };

    const hesap = yaml?.github?.hesap ?? this.#varsayilanHesap ?? (await this.#istemci.oturumBilgisi()).hesap ?? 'viewer';

    // 1. Birincil envanter: REST GET /user/repos (affiliation bazlı)
    const affSorgulari = [
      { anahtar: 'owner', param: 'owner', rol: 'owner', aktif: kapsamlar.has('owner') },
      { anahtar: 'orgMember', param: 'organization_member', rol: 'org_member', aktif: kapsamlar.has('org') },
      { anahtar: 'collaborator', param: 'collaborator', rol: 'collaborator', aktif: kapsamlar.has('collaborator') },
    ] as const;

    for (const s of affSorgulari) {
      if (!s.aktif) continue;
      const res = await this.#istemci.apiSayfali(`user/repos?affiliation=${s.param}&visibility=all&per_page=100`);
      if (!res.ok) {
        hatalar.push({ kapsam: `user/repos:${s.param}`, kod: res.kod, httpDurum: res.httpDurum, mesaj: res.mesaj, zamanMs: this.#saat() });
        continue;
      }
      sayfaBilgisi[s.param] = res.sayfalar.map((sf) => sf.length);
      const repolar = res.ogeler.filter(githubRepoMu);
      if (repolar.length !== res.ogeler.length || res.kip === 'empty') {
        hatalar.push({ kapsam: `user/repos:${s.param}`, kod: 'gecersiz_yanit', httpDurum: null,
          mesaj: 'Repo sayfası eksik veya geçersiz', zamanMs: this.#saat() });
      }
      hamAffiliation[s.anahtar] = repolar.length;
      partiler.push({ kapsam: `user/repos:${s.param}`, rolIpucu: s.rol, repolar });
    }

    // 2. Örgütler, SSO ve boş örgüt denetimi
    if (kapsamlar.has('org')) {
      hizSiniri = await orgleriTara(this.#istemci, this.#saat, partiler, hatalar, kisitliOrgler, bosOrgler, sayfaBilgisi);
    }

    // 3. İki katmanlı katkı boru hattı
    let katkilar: Awaited<ReturnType<typeof katkilariTopla>>['katkilar'] = [];
    let katkiKisitli = false;
    if (kapsamlar.has('contributions')) {
      const katkiSonuc = await katkilariTopla({
        istemci: this.#istemci,
        hesap,
        baslangicIso: new Date(baslangicMs - BIR_YIL_MS).toISOString(),
        bitisIso: new Date(baslangicMs).toISOString(),
        saat: this.#saat,
      });
      if (katkiSonuc.kesfedilenRepolar.length > 0) {
        partiler.push({ kapsam: 'graphql:contributions', rolIpucu: 'contributor', repolar: katkiSonuc.kesfedilenRepolar });
      }
      katkilar = katkiSonuc.katkilar;
      katkiKisitli = katkiSonuc.ozelKatkiKisitli;
      hatalar.push(...katkiSonuc.hatalar);
    }

    if (affSorgulari.every((s) => s.aktif)) {
      const taslak = envanterBirlestir({ mevcut: this.depo.tumRepolar(), partiler, gozlemMs: this.#saat(), hesap });
      const eksikler = taslak.kayitlar.filter((k) => k.metadata.accessUnverified &&
        (kapsamlar.has('contributions') || k.roles.some((r) => r !== 'contributor')));
      await eksikRepolariDogrula(this.#istemci, eksikler, partiler, hatalar, this.#saat);
    }
    const yerelHarita = await yerelProjeHaritasiKur(this.#yapilandirmaAl(), this.#remoteOku);
    const bitisMs = this.#saat();
    const ozet = this.#db.tx((): SenkronOzeti => {
      const mevcut = this.depo.tumRepolar();
      const birlesik = envanterBirlestir({ mevcut, partiler, hatalar, gozlemMs: bitisMs, hesap, hamAffiliation });
      this.depo.repolariKaydet(birlesik.kayitlar);
      this.depo.katkilariKaydet(katkilar, bitisMs);

      const esle = projeEslemeKur(birlesik.kayitlar, yerelHarita);
      const yerelSayisi = birlesik.kayitlar.filter(
        (k) => esle(k)?.yol || (k.cloneState === 'local' && k.localPath !== null),
      ).length;
      const eksikSenkron = birlesik.kapsam !== 'complete' || katkiKisitli || kisitliOrgler.size > 0;
      const hicVeriGelmedi = partiler.every((p) => p.repolar.length === 0) && hatalar.length > 0;
      const durum = hicVeriGelmedi ? 'error' : eksikSenkron ? 'partial' : 'complete';
      const sonuc: SenkronOzeti = {
        id: senkronId,
        kapsam: kapsamEtiketi,
        durum,
        baslangicMs,
        bitisMs,
        eksikSenkron,
        eksikSenkronEtiketi: eksikSenkron ? EKSIK_SENKRON_ETIKETI : null,
        sayilar: {
          toplamTekil: birlesik.istatistik.toplamTekil,
          nonFork: birlesik.istatistik.nonFork,
          fork: birlesik.istatistik.fork,
          arsivliGithub: birlesik.istatistik.arsivliGithub,
          yerel: yerelSayisi,
          uzak: birlesik.istatistik.toplamTekil - yerelSayisi,
          dogrulanamayan: birlesik.istatistik.dogrulanamayan,
          yeniAdlandirma: birlesik.istatistik.yeniAdlandirma,
          yinelenme: birlesik.istatistik.yinelenme,
          affiliation: birlesik.istatistik.affiliation,
        },
        kapsamFarki: birlesik.kapsamFarki,
        kisitliOrgler: [...kisitliOrgler].sort(),
        bosOrgler: [...bosOrgler].sort(),
        hizSiniri,
        hatalar,
        sonBasariliMs: durum === 'complete' ? bitisMs : this.depo.sonBasariliSenkronMs(),
      };
      this.depo.senkronTamamla(sonuc, { sayfalar: sayfaBilgisi });
      return sonuc;
    });
    this.#geriCekilmeGuncelle(hatalar, hizSiniri, bitisMs);
    this.#olayYayinla(ozet, bitisMs);
    return { senkron: ozet, toplamKayit: ozet.sayilar.toplamTekil };
  }

  #geriCekilmeGuncelle(hatalar: readonly SenkronHatasi[], hizSiniri: HizSiniri | null, simdiMs: number): void {
    if (hatalar.length === 0) {
      this.#ardisikHata = 0;
      this.#sonrakiIzinliMs = 0;
      return;
    }
    this.#ardisikHata += 1;
    if (hatalar.some((h) => h.kod === 'kota') && hizSiniri?.sifirlamaMs && hizSiniri.sifirlamaMs > simdiMs) {
      this.#sonrakiIzinliMs = hizSiniri.sifirlamaMs;
      return;
    }
    this.#sonrakiIzinliMs = simdiMs + Math.min(ILK_GERI_CEKILME_MS * 2 ** (this.#ardisikHata - 1), EN_COK_GERI_CEKILME_MS);
  }

  #olayYayinla(ozet: SenkronOzeti, ts: number): void {
    if (!this.#yayinci) return;
    const olay: Olay = {
      type: 'inventory.sync',
      ts,
      durum: ozet.durum,
      sayi: ozet.sayilar.toplamTekil,
      eksikSenkron: ozet.eksikSenkron,
      hataSayisi: ozet.hatalar.length,
    };
    this.#yayinci.yaz(olay);
  }
}

export function envanterServisiKur(sec: EnvanterServisSecenekleri): EnvanterServisi {
  return new EnvanterServisi(sec);
}
