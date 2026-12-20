// Netleştirme kümeleme (saf, union-find): yalnız kanıtlı kenarlar birleştirir:
// 1. Coolify uygulaması ↔ FQDN (kayıtlı alan)
// 2. Coolify uygulaması ↔ repo (git_repository → sahip/ad)
// 3. Klasör ↔ repo (repo_inventory.local_path veya .git/config origin; worktree → ana repo/klasör)
// 4. ofis.yaml projesi (yol ↔ repo ↔ canli.url ↔ canli.coolify)
// 5. Showcase müşterisi ↔ FQDN (hizmet_yansima.tanimlayici) ve onaylı musteri_bagi
// Ad benzerliği ve paylaşılan IP birleştirmez; yalnız `ilgiliOlabilir` listesine girer.
import type { NetlestirmeAdayTuru, NetlestirmeIlgili, NetlestirmeUyeKaniti, OfisYaml } from '@ofis/contracts';
import { gunFarki, istanbulGunu } from '../finans/tarih.js';
import { alanAdiNormalize, kayitliAlan } from '../kesif/alanAdi.js';
import { bagDegeriNormalize, repoNormalize } from '../musteri/bagDegeri.js';
import { bulutMu } from '../oneri/sahiplikSinyali.js';
import { kanitOzetiHesapla } from './kanit.js';
import type { YerelKlasorKaydi } from './klasorTara.js';
import { kumePuaniHesapla, siraKarsilastir, uyePuaniHesapla } from './puan.js';

export interface KumeleRepoGirdisi {
  normalizedFullName: string; owner: string; roles: readonly string[]; localPath: string | null; isArchived?: boolean;
}
export interface KumeleCoolifyGirdisi {
  panelId: string; uuid: string; ad: string | null; fqdnler: readonly string[]; repo: string | null; canli: boolean;
}
export interface KumeleKesifGirdisi {
  alan: string; fqdnler: readonly string[]; bitisGun: string | null; bitisKaynagi: 'rdap' | 'whois' | null;
  bitisDogrulamaAt: number | null; kayitSirketi: string | null; aKayitlari: readonly string[]; cname: string | null;
}
export interface KumeleHizmetGirdisi {
  id: string; musteriId: string; tur: string; tanimlayici: string | null; donemBitis: string;
  hesapSahibi: string; odeyen: string; yansitma: string; aktif: boolean;
}
export interface KumeleBagGirdisi {
  musteriId: string; tur: 'proje' | 'repo' | 'coolify_uygulama' | 'klasor' | 'fqdn' | 'panel';
  deger: string; durum: 'oneri' | 'onayli' | 'red';
}
export interface KumeleGirdisi {
  repolar: readonly KumeleRepoGirdisi[]; coolify: readonly KumeleCoolifyGirdisi[]; kesif: readonly KumeleKesifGirdisi[];
  klasorler: readonly YerelKlasorKaydi[]; hizmetler: readonly KumeleHizmetGirdisi[]; baglar: readonly KumeleBagGirdisi[];
  etkin: OfisYaml | null; yolCoz?: (yol: string) => string; githubHesap?: string | null; bugun?: string; saat?: () => number;
}
export interface KumeAdayi {
  anahtar: string; tur: NetlestirmeAdayTuru; kume: string; kanitOzeti: string; kanit: NetlestirmeUyeKaniti; siraPuani: number;
}
export interface KumeSonucu { kume: string; siraPuani: number; uyeler: KumeAdayi[]; ilgiliOlabilir: NetlestirmeIlgili[] }
export interface KumelemeCiktisi { adaylar: KumeAdayi[]; kumeler: KumeSonucu[] }

interface AdayDurumu { tur: NetlestirmeAdayTuru; kanit: NetlestirmeUyeKaniti; eslesmeler: Set<string>; showcaseEksik: boolean }

class UnionFind {
  readonly #ata = new Map<string, string>();
  ekle(x: string): void { if (!this.#ata.has(x)) this.#ata.set(x, x); }
  bul(x: string): string {
    this.ekle(x);
    let kok = x;
    while (this.#ata.get(kok) !== kok) kok = this.#ata.get(kok) ?? kok;
    for (let cur = x; cur !== kok; ) { const s = this.#ata.get(cur) ?? kok; this.#ata.set(cur, kok); cur = s; }
    return kok;
  }
  birlestir(a: string, b: string): void {
    const ka = this.bul(a);
    const kb = this.bul(b);
    if (ka !== kb) this.#ata.set(ka < kb ? kb : ka, ka < kb ? ka : kb);
  }
}

const bosKanit = (): NetlestirmeUyeKaniti => ({
  etiket: null, repo: null, fqdnler: [], yerelYol: null, panelId: null, uygulamaUuid: null, canli: false,
  bitisGun: null, bitisKaynagi: null, bitisDogrulamaAt: null, kayitSirketi: null, aKayitlari: [],
  musteriId: null, projeId: null, kurumId: null, ortakRepo: false, worktreeMi: false,
});

const repoA = (r: string): string => `repo:${r}`;
const fqdnA = (a: string): string => `fqdn:${a}`;
const coolifyA = (p: string, u: string): string => `coolify:${p}:${u}`;
const klasorA = (y: string): string => `klasor:${y}`;
const fqdnEkle = (k: NetlestirmeUyeKaniti, f: string): void => {
  if (!k.fqdnler.includes(f) && k.fqdnler.length < 32) k.fqdnler.push(f);
};

export function adKoku(anahtar: string, etiket: string | null): string | null {
  const ham = (etiket ?? anahtar.replace(/^(repo|fqdn|coolify|klasor):/, ''))
    .toLowerCase().replace(/^.*\//, '').replace(/\.(com|net|org|io|app|dev|tr|com\.tr|net\.tr|org\.tr)$/, '');
  const temiz = ham.replace(/[^a-z0-9]/g, '');
  return temiz.length >= 4 ? temiz : null;
}

/** Paylaşılan (bulut dışı) IP ve ad benzerliği üzerinden birleştirmeyen "ilgili olabilir" listesi. */
export function ilgiliOlabilirHesapla(
  hedefKume: string,
  hedefUyeler: readonly { anahtar: string; tur: NetlestirmeAdayTuru; kanit: NetlestirmeUyeKaniti }[],
  tumKumeler: ReadonlyMap<string, readonly { anahtar: string; tur: NetlestirmeAdayTuru; kanit: NetlestirmeUyeKaniti }[]>,
  cnameOku?: (anahtar: string) => string | null,
): NetlestirmeIlgili[] {
  const ipler = (uyeler: readonly { anahtar: string; kanit: NetlestirmeUyeKaniti }[]): Set<string> => new Set(
    uyeler.flatMap((u) => (u.kanit.aKayitlari.length > 0 && !bulutMu({ a: u.kanit.aKayitlari, cname: cnameOku?.(u.anahtar) ?? null })
      ? u.kanit.aKayitlari : [])),
  );
  const kokler = (uyeler: readonly { anahtar: string; kanit: NetlestirmeUyeKaniti }[]): Set<string> => new Set(
    uyeler.flatMap((u) => { const k = adKoku(u.anahtar, u.kanit.etiket); return k === null ? [] : [k]; }),
  );
  const benimIp = ipler(hedefUyeler);
  const benimKok = kokler(hedefUyeler);
  if (benimIp.size === 0 && benimKok.size === 0) return [];

  const sonuc: NetlestirmeIlgili[] = [];
  for (const [digerId, dUyeler] of tumKumeler) {
    if (digerId === hedefKume) continue;
    const digerIp = ipler(dUyeler);
    const ipEs = [...benimIp].some((ip) => digerIp.has(ip));
    const adEs = !ipEs && [...benimKok].some((k) => kokler(dUyeler).has(k));
    if (!ipEs && !adEs) continue;
    const bas = dUyeler[0];
    if (bas !== undefined) {
      sonuc.push({
        kume: digerId, anahtar: bas.anahtar, tur: bas.tur,
        neden: ipEs ? 'paylasilan_ip' : 'ad_benzerligi',
        etiket: (bas.kanit.etiket ?? bas.anahtar).slice(0, 300),
      });
    }
  }
  return sonuc.sort((a, b) => (a.kume < b.kume ? -1 : a.kume > b.kume ? 1 : 0)).slice(0, 50);
}

export function kumele(g: KumeleGirdisi): KumelemeCiktisi {
  const bugun = g.bugun ?? istanbulGunu((g.saat ?? Date.now)());
  const uf = new UnionFind();
  const adayMap = new Map<string, AdayDurumu>();
  const al = (anahtar: string, tur: NetlestirmeAdayTuru): AdayDurumu => {
    let k = adayMap.get(anahtar);
    if (k === undefined) { k = { tur, kanit: bosKanit(), eslesmeler: new Set(), showcaseEksik: false }; adayMap.set(anahtar, k); uf.ekle(anahtar); }
    return k;
  };
  const bagla = (a: string, b: string): void => {
    if (a === b) return;
    uf.birlestir(a, b);
    adayMap.get(a)?.eslesmeler.add(b);
    adayMap.get(b)?.eslesmeler.add(a);
  };

  // 1. Repolar
  const hesap = (g.githubHesap ?? g.etkin?.github?.hesap ?? '').toLowerCase();
  for (const r of g.repolar) {
    const norm = repoNormalize(r.normalizedFullName);
    if (norm === null) continue;
    const ak = repoA(norm);
    const kayit = al(ak, 'repo');
    kayit.kanit.repo = norm;
    kayit.kanit.etiket = norm;
    kayit.kanit.ortakRepo = kayit.kanit.ortakRepo || r.roles.some((x) => x === 'collaborator' || x === 'org')
      || (hesap !== '' && r.owner.toLowerCase() !== hesap);
    const y = r.localPath === null ? null : bagDegeriNormalize('klasor', r.localPath);
    if (y !== null) {
      kayit.kanit.yerelYol = y;
      const kl = al(klasorA(y), 'klasor');
      kl.kanit.yerelYol = y;
      kl.kanit.repo = norm;
      kl.kanit.etiket = kl.kanit.etiket ?? y.split('/').at(-1) ?? y;
      bagla(ak, klasorA(y));
    }
  }

  // 2. Yerel klasörler (worktree → ana klasör; origin → repo)
  for (const k of g.klasorler) {
    const kk = klasorA(k.yol);
    const kayit = al(kk, 'klasor');
    kayit.kanit.yerelYol = k.yol;
    kayit.kanit.etiket = k.ad;
    kayit.kanit.worktreeMi = kayit.kanit.worktreeMi || k.worktreeMi;
    if (k.originRepo !== null) {
      kayit.kanit.repo = k.originRepo;
      const rk = repoA(k.originRepo);
      const rK = al(rk, 'repo');
      rK.kanit.repo = k.originRepo;
      rK.kanit.etiket = rK.kanit.etiket ?? k.originRepo;
      bagla(kk, rk);
    }
    if (k.worktreeMi && k.anaKlasorYolu !== null) {
      const anaKk = klasorA(k.anaKlasorYolu);
      const ana = al(anaKk, 'klasor');
      ana.kanit.yerelYol = k.anaKlasorYolu;
      ana.kanit.etiket = ana.kanit.etiket ?? k.anaKlasorYolu.split('/').at(-1) ?? k.anaKlasorYolu;
      bagla(kk, anaKk);
    }
  }

  // 3. Coolify uygulamaları (↔ FQDN ve ↔ repo)
  for (const u of g.coolify) {
    const ck = coolifyA(u.panelId, u.uuid);
    const kayit = al(ck, 'coolify');
    kayit.kanit.panelId = u.panelId;
    kayit.kanit.uygulamaUuid = u.uuid;
    kayit.kanit.etiket = u.ad ?? u.uuid;
    kayit.kanit.canli = kayit.kanit.canli || u.canli;
    const norm = u.repo === null ? null : repoNormalize(u.repo);
    if (norm !== null) {
      kayit.kanit.repo = norm;
      const rK = al(repoA(norm), 'repo');
      rK.kanit.repo = norm;
      rK.kanit.etiket = rK.kanit.etiket ?? norm;
      bagla(ck, repoA(norm));
    }
    for (const f of u.fqdnler) {
      const nf = alanAdiNormalize(f);
      const alan = nf === null ? null : kayitliAlan(nf);
      if (nf !== null) fqdnEkle(kayit.kanit, nf);
      if (alan !== null) {
        const fk = fqdnA(alan);
        const fK = al(fk, 'fqdn');
        fK.kanit.etiket = alan;
        fqdnEkle(fK.kanit, nf ?? alan);
        bagla(ck, fk);
      }
    }
  }

  // 4. Keşif gözlemleri (FQDN)
  const cnameMap = new Map<string, string | null>();
  for (const d of g.kesif) {
    const alan = kayitliAlan(d.alan);
    if (alan === null) continue;
    const fk = fqdnA(alan);
    const kayit = al(fk, 'fqdn');
    kayit.kanit.etiket = alan;
    fqdnEkle(kayit.kanit, alan);
    for (const f of d.fqdnler) fqdnEkle(kayit.kanit, f);
    if (d.bitisGun !== null) kayit.kanit.bitisGun = d.bitisGun;
    if (d.bitisKaynagi !== null) kayit.kanit.bitisKaynagi = d.bitisKaynagi;
    if (d.bitisDogrulamaAt !== null) kayit.kanit.bitisDogrulamaAt = d.bitisDogrulamaAt;
    if (d.kayitSirketi !== null) kayit.kanit.kayitSirketi = d.kayitSirketi;
    kayit.kanit.aKayitlari = [...new Set(d.aKayitlari)].sort().slice(0, 16);
    cnameMap.set(fk, d.cname);
  }

  // 5. ofis.yaml projeleri (yol ↔ repo ↔ canli.url ↔ canli.coolify)
  const projeCapalari = new Map<string, string[]>();
  for (const [projeId, p] of Object.entries(g.etkin?.projeler ?? {})) {
    const capalar: string[] = [];
    const etiketle = (k: AdayDurumu, yedek: string): void => {
      k.kanit.projeId = projeId; k.kanit.kurumId = p.kurum; k.kanit.etiket = k.kanit.etiket ?? yedek;
    };
    const y = p.yol === undefined ? null : bagDegeriNormalize('klasor', g.yolCoz ? g.yolCoz(p.yol) : p.yol);
    if (y !== null) { const k = al(klasorA(y), 'klasor'); k.kanit.yerelYol = y; etiketle(k, p.ad ?? projeId); capalar.push(klasorA(y)); }
    const r = p.repoId == null ? null : repoNormalize(p.repoId);
    if (r !== null) { const k = al(repoA(r), 'repo'); k.kanit.repo = r; etiketle(k, r); capalar.push(repoA(r)); }
    for (const u of [p.canli?.url, p.canli?.demo]) {
      const f = u === undefined ? null : alanAdiNormalize(u);
      const alan = f === null ? null : kayitliAlan(f);
      if (alan !== null) { const k = al(fqdnA(alan), 'fqdn'); etiketle(k, alan); fqdnEkle(k.kanit, f ?? alan); capalar.push(fqdnA(alan)); }
    }
    if (p.canli?.coolify !== undefined) {
      const c = p.canli.coolify;
      const es = c.uuid !== undefined ? g.coolify.find((x) => x.panelId === c.panel && x.uuid === c.uuid)
        : c.uygulama !== undefined ? g.coolify.filter((x) => x.panelId === c.panel && x.ad === c.uygulama) : undefined;
      const sec = Array.isArray(es) ? (es.length === 1 ? es[0] : undefined) : es;
      const uuid = sec?.uuid ?? c.uuid;
      if (uuid !== undefined) {
        const ck = coolifyA(c.panel, uuid);
        const k = al(ck, 'coolify');
        k.kanit.panelId = c.panel; k.kanit.uygulamaUuid = uuid; etiketle(k, sec?.ad ?? p.ad ?? uuid); capalar.push(ck);
      }
    }
    for (let i = 1; i < capalar.length; i += 1) if (capalar[0] !== undefined && capalar[i] !== undefined) bagla(capalar[0], capalar[i]!);
    projeCapalari.set(projeId, capalar);
  }

  // 6. Showcase hizmetleri ve onaylı müşteri bağları (sanal `musteri:<id>` çapası)
  const musteriCapasi = (id: string): string => `musteri:${id}`;
  for (const h of g.hizmetler) {
    if (!h.aktif || h.tur !== 'alan_adi' || h.tanimlayici === null) continue;
    const f = alanAdiNormalize(h.tanimlayici);
    const alan = f === null ? null : kayitliAlan(f);
    if (alan === null) continue;
    const fk = fqdnA(alan);
    const k = al(fk, 'fqdn');
    k.kanit.etiket = alan;
    k.kanit.musteriId = k.kanit.musteriId ?? h.musteriId;
    if (k.kanit.bitisGun === null) k.kanit.bitisGun = h.donemBitis;
    if (h.hesapSahibi === 'bilinmiyor' || h.odeyen === 'bilinmiyor' || h.yansitma === 'dogrulanacak') k.showcaseEksik = true;
    fqdnEkle(k.kanit, f ?? alan);
    uf.birlestir(fk, musteriCapasi(h.musteriId));
    k.eslesmeler.add(musteriCapasi(h.musteriId));
  }
  for (const b of g.baglar) {
    if (b.durum !== 'onayli') continue;
    const mc = musteriCapasi(b.musteriId);
    const ekleBag = (ak: string): void => {
      const k = adayMap.get(ak);
      if (k !== undefined) { k.kanit.musteriId = k.kanit.musteriId ?? b.musteriId; k.eslesmeler.add(mc); }
      uf.birlestir(ak, mc);
    };
    if (b.tur === 'repo') { const r = repoNormalize(b.deger); if (r !== null) { al(repoA(r), 'repo').kanit.repo = r; ekleBag(repoA(r)); } }
    else if (b.tur === 'fqdn') {
      const f = alanAdiNormalize(b.deger); const a = f === null ? null : kayitliAlan(f);
      if (a !== null) { al(fqdnA(a), 'fqdn').kanit.etiket = a; ekleBag(fqdnA(a)); }
    } else if (b.tur === 'coolify_uygulama') {
      const [p, u] = b.deger.split(':');
      if (p !== undefined && u !== undefined) { const k = al(coolifyA(p, u), 'coolify'); k.kanit.panelId = p; k.kanit.uygulamaUuid = u; ekleBag(coolifyA(p, u)); }
    } else if (b.tur === 'klasor') {
      const y = bagDegeriNormalize('klasor', b.deger); if (y !== null) { al(klasorA(y), 'klasor').kanit.yerelYol = y; ekleBag(klasorA(y)); }
    } else if (b.tur === 'proje') { for (const c of projeCapalari.get(b.deger) ?? []) ekleBag(c); }
  }

  // Bileşenleri grupla (sanal `musteri:*` çapaları üye listesine girmez)
  const gruplar = new Map<string, string[]>();
  for (const anahtar of adayMap.keys()) {
    const kok = uf.bul(anahtar);
    const l = gruplar.get(kok) ?? [];
    l.push(anahtar);
    gruplar.set(kok, l);
  }
  const adaylar: KumeAdayi[] = [];
  const kumeHaritasi = new Map<string, KumeAdayi[]>();
  for (const uyeler of gruplar.values()) {
    uyeler.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const kumeId = uyeler[0];
    if (kumeId === undefined) continue;
    const liste: KumeAdayi[] = [];
    for (const anahtar of uyeler) {
      const kayit = adayMap.get(anahtar);
      if (kayit === undefined) continue;
      kayit.kanit.fqdnler.sort();
      const kalanGun = kayit.kanit.bitisGun === null ? null : gunFarki(kayit.kanit.bitisGun, bugun);
      const siraPuani = uyePuaniHesapla({
        kalanGun, canli: kayit.kanit.canli, showcaseEksik: kayit.showcaseEksik, ortakRepo: kayit.kanit.ortakRepo,
      });
      const kanitOzeti = kanitOzetiHesapla({ anahtar, tur: kayit.tur, kanit: kayit.kanit, eslesmeler: [...kayit.eslesmeler] });
      const aday: KumeAdayi = { anahtar, tur: kayit.tur, kume: kumeId, kanitOzeti, kanit: kayit.kanit, siraPuani };
      adaylar.push(aday);
      liste.push(aday);
    }
    kumeHaritasi.set(kumeId, liste);
  }

  const kumeler: KumeSonucu[] = [...kumeHaritasi.entries()].map(([kume, uyeler]) => ({
    kume, siraPuani: kumePuaniHesapla(uyeler.map((u) => u.siraPuani)), uyeler,
    ilgiliOlabilir: ilgiliOlabilirHesapla(kume, uyeler, kumeHaritasi, (a) => cnameMap.get(a) ?? null),
  }));
  kumeler.sort((a, b) => siraKarsilastir({ siraPuani: a.siraPuani, anahtar: a.kume }, { siraPuani: b.siraPuani, anahtar: b.kume }));
  adaylar.sort((a, b) => siraKarsilastir({ siraPuani: a.siraPuani, anahtar: a.anahtar }, { siraPuani: b.siraPuani, anahtar: b.anahtar }));
  return { adaylar, kumeler };
}
