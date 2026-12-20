import type {
  CoolifyPaneli, IpucuYanitlaParams, OfisYaml, ProjeDurumu, ProjeDurumDegistirParams, ProjeDurumDegistirSonucu,
  ProjeGecisKaynagi, ProjeTanimi, ProjeYolAyarlaParams, ProjeYolAyarlaSonucu, YasamIpucu,
} from '@ofis/contracts';
import { dugumuGuncelle } from '../config/belgeMaskesi.js';
import { ConfigYazimHatasi, type ConfigYazici } from '../config/yazici.js';
import type { ConfigYukleyici } from '../config/yukleyici.js';
import type { Db } from '../db.js';
import { EnvanterDeposu } from '../github/depo.js';
import { varsayilanGitRemoteOku, type GitRemoteOkuyucu } from '../github/eslestir.js';
import { envanterKartlariniOku } from '../github/kartlar.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { OlayYazici } from '../olayYazici.js';
import {
  bekleyenGecisOku, bekleyenGecisSil, bekleyenGecisYaz, eskiIpuclariniSil, ipucuBul, ipucuEngelli, ipucunuYanitla,
  sonGecisDurumlari, sonGorevBitisi, sonIpucu, type Gecis,
} from './depo.js';
import { canliKur } from './canli.js';
import { githubPushlari, projeyiDegerlendir } from './etkinlik.js';
import { gitEtkinligi, projeKoku, type GitGozlemi } from './git.js';
import { gitGozlemiTazele } from './gitGozlemiTazele.js';
import { GUN_MS, TARAMA_ARALIGI_MS, projeDurumu, yasamEsikleri } from './kurallar.js';
import { panoKur } from './pano.js';
import { uzlastirmaGizle, uzlastirmaKur } from './uzlastirma.js';
import {
  bosKlasorleriGeriAl, envanterYerelYolu, projeKlasoruOlustur, projeYoluCoz, projeYoluHazirla,
} from './yol.js';

type Yukleyici = Pick<ConfigYukleyici, 'etkinYapilandirma' | 'onayliYapilandirma' | 'onayliOzetDegeri' | 'yukle'>;
export interface YasamSecenekleri {
  db: Db;
  olaylar: Pick<OlayYazici, 'onayYaz'>;
  dosyaYolu: string;
  yazici: ConfigYazici;
  yukleyici: Yukleyici;
  /** Uygulama veri dizini (`proje.yolAyarla` bunu proje klasörü olarak yasaklar). */
  veriDizini?: string;
  /** Testler için ev dizini geçersiz kılma (varsayılan `os.homedir()`). */
  ev?: string;
  simdi?: () => number;
  gitOku?: (yol: string) => Promise<GitGozlemi | null>;
  remoteOku?: GitRemoteOkuyucu;
  taramaHatasi?: () => void;
  /** Mevcut Coolify gözlemi (ortamlar.coolifyDurumu; snapshot okuması, ağ yok). Yoksa sağlık "gözlenmedi". */
  coolifyGozlemi?: () => CoolifyPaneli[];
}

export class YasamServisi {
  readonly #gozlemler = new Map<string, { yol: string; git: GitGozlemi | null }>();
  readonly #durumlar = new Map<string, ProjeDurumu>();
  #pushlar = new Map<string, number>();
  #kuyruk: Promise<unknown> = Promise.resolve();
  #tarama: Promise<void> | null = null;
  #zamanlayici: NodeJS.Timeout | null = null;
  #durdu = false;
  #bekleyenGecis: Gecis | null;

  constructor(private readonly sec: YasamSecenekleri) {
    this.#bekleyenGecis = bekleyenGecisOku(sec.db);
    this.#bekleyeniKaydet(true);
    // Kapalıyken YAML'da değişen durum son kayıtlı geçişle karşılaştırılır; geçmişsiz proje yalnız belleğe alınır.
    const son = sonGecisDurumlari(sec.db);
    for (const [id, proje] of Object.entries(this.#ayar()?.projeler ?? {})) this.#durumlar.set(id, son.get(id) ?? projeDurumu(proje));
    this.#yamlGecisleriniKaydet();
  }

  baslat(): void {
    if (this.#zamanlayici !== null) return;
    this.#durdu = false;
    const tara = () => void this.tara().catch(() => this.sec.taramaHatasi?.());
    this.#zamanlayici = setInterval(tara, TARAMA_ARALIGI_MS);
    this.#zamanlayici.unref();
    tara();
  }

  async kapat(): Promise<void> {
    this.#durdu = true;
    if (this.#zamanlayici !== null) clearInterval(this.#zamanlayici);
    this.#zamanlayici = null;
    await this.#tarama?.catch(() => undefined);
    await this.#kuyruk;
    this.#bekleyeniKaydet();
  }

  /** Onaylı dış düzenlemeden sonra çağrılır. */
  ayarDegisti(): Promise<void> {
    return this.#sirala(() => this.#yamlGecisleriniKaydet());
  }

  tara(): Promise<void> {
    if (this.#durdu) return Promise.resolve();
    this.#tarama ??= this.#tara().finally(() => { this.#tarama = null; });
    return this.#tarama;
  }

  async #tara(): Promise<void> {
    const gozlemler = new Map<string, { yol: string; git: GitGozlemi | null }>();
    const baslangic = new Map(this.#gozlemler);
    for (const [id, proje] of Object.entries(this.#ayar()?.projeler ?? {})) {
      if (this.#durdu) return;
      const yol = proje.yol ? projeKoku(proje.yol, this.sec.dosyaYolu) : envanterYerelYolu(this.sec.db, proje.repoId);
      if (!yol) continue;
      gozlemler.set(id, { yol, git: await (this.sec.gitOku ?? gitEtkinligi)(yol) });
    }
    const pushlar = await githubPushlari(this.sec.db, this.#ayar(), (yol) => this.#uzakOku(yol));
    await this.#sirala(() => {
      if (this.#durdu) return;
      this.#yamlGecisleriniKaydet();
      // Tarama sürerken kabulde tazelenen gözlem daha yenidir; ezilmez.
      for (const id of new Set([...this.#gozlemler.keys(), ...gozlemler.keys()])) {
        if (this.#gozlemler.get(id) !== baslangic.get(id)) continue;
        const gozlem = gozlemler.get(id);
        if (gozlem) this.#gozlemler.set(id, gozlem);
        else this.#gozlemler.delete(id);
      }
      this.#pushlar = pushlar;
      const paneller = this.#coolifyGozlemi(this.#ayar());
      for (const [id, proje] of Object.entries(this.#ayar()?.projeler ?? {})) {
        const simdi = this.#simdi();
        const oneri = this.#oner(id, proje, simdi, paneller).oneri;
        // Eski kural setinden kalan açık kartlar güncel öneriyle değişir.
        eskiIpuclariniSil(this.sec.db, id, oneri?.kural ?? null);
        if (oneri === null) continue;
        const arsivMs = yasamEsikleri(this.#ayar()?.yasamDongusu).arsiv * GUN_MS;
        if (ipucuEngelli(this.sec.db, id, oneri.kural, projeDurumu(proje), simdi, arsivMs)) continue;
        this.sec.olaylar.onayYaz({ type: 'proje.ipucu', ts: simdi, projeId: id, kural: oneri.kural }, (db) => {
          db.run('INSERT INTO lifecycle_hint(project_id, rule, created_at) VALUES (?, ?, ?)', id, oneri.kural, simdi);
        });
      }
    });
  }

  pano(gizli: boolean) {
    return this.#sirala(() => {
      this.#yamlGecisleriniKaydet();
      const ayar = this.#ayar();
      const envanter = new EnvanterDeposu(this.sec.db);
      // Açılacak adres ve panel yalnız onaylı YAML'dan: bekleyen düzenlemenin serbest alanı dış bağlantı olmaz.
      const onayli = this.sec.yukleyici.onayliYapilandirma();
      const paneller = this.#coolifyGozlemi(onayli);
      const degerPanelleri = this.#coolifyGozlemi(ayar);
      return panoKur(ayar, gizli, (id, proje) => {
        const onayliProje = onayli?.projeler && Object.hasOwn(onayli.projeler, id) ? onayli.projeler[id] : undefined;
        const klasor = projeYoluCoz(proje, this.sec.dosyaYolu, this.sec.db);
        return {
          git: this.#git(id, proje), ipucu: this.#aktifIpucu(id, proje, degerPanelleri), klonlu: klonluMu(envanter, proje),
          canli: onayliProje ? canliKur(onayliProje, onayli, paneller, gizli) : null,
          yol: gizli ? null : klasor.yol,
          klasorDurumu: klasor.durum,
        };
      });
    });
  }

  uzlastirma(gizli: () => boolean) {
    return this.#sirala(async () => {
      const ayar = this.#ayar();
      const envanter = new EnvanterDeposu(this.sec.db);
      const { kartlar } = await envanterKartlariniOku(envanter, ayar, (yol) => this.#uzakOku(yol));
      const sonuc = uzlastirmaKur(ayar, kartlar, (id, proje) => ({
        git: this.#git(id, proje), sonGorev: sonGorevBitisi(this.sec.db, id),
      }));
      return gizli() ? uzlastirmaGizle(sonuc, ayar) : sonuc;
    });
  }

  durumDegistir(p: ProjeDurumDegistirParams): Promise<ProjeDurumDegistirSonucu> {
    return this.#sirala(() => this.#degistir(p, 'kullanici'));
  }

  yolAyarla(p: ProjeYolAyarlaParams): Promise<ProjeYolAyarlaSonucu> {
    return this.#sirala(async () => {
      this.#yamlGecisleriniKaydet();
      const ayar = this.#ayar();
      const beklenenOzet = this.sec.yukleyici.onayliOzetDegeri();
      if (!ayar || beklenenOzet === null) throw new IpcHatasi('config_yok', 'Onaylı yapılandırma bulunamadı');
      if (!this.#proje(p.projeId)) throw new IpcHatasi('proje_bulunamadi', 'Onaylı proje bulunamadı');
      const plan = projeYoluHazirla({
        projeId: p.projeId,
        yol: p.yol,
        olustur: p.olustur === true,
        ayar,
        ofisYamlYolu: this.sec.dosyaYolu,
        ...(this.sec.veriDizini === undefined ? {} : { veriDizini: this.sec.veriDizini }),
        db: this.sec.db,
        ...(this.sec.ev === undefined ? {} : { ev: this.sec.ev }),
      });
      const gercekYol = await projeKlasoruOlustur(plan);
      try {
        await this.sec.yazici.belgeGuncelle(this.sec.dosyaYolu, (doc) => {
          if (!doc.hasIn(['projeler', p.projeId])) {
            throw new IpcHatasi('proje_bulunamadi', 'Onaylı proje bulunamadı');
          }
          dugumuGuncelle(doc, ['projeler', p.projeId, 'yol'], gercekYol);
        }, { beklenenOzet });
      } catch (hata) {
        if (plan.olustur) await bosKlasorleriGeriAl(plan.hedef, plan.ilkEksik);
        if (hata instanceof IpcHatasi) throw hata;
        if (hata instanceof ConfigYazimHatasi) {
          throw new IpcHatasi('proje_yaml_yazilamadi', 'Yapılandırma geçersiz veya diskte bekleyen değişiklik var');
        }
        throw hata;
      }
      const yukleme = await this.sec.yukleyici.yukle('ic');
      if (yukleme.durum !== 'hazir') {
        throw new IpcHatasi('proje_yaml_yuklenemedi', 'Yazılan yapılandırma doğrulanamadı');
      }
      return { projeId: p.projeId, yol: gercekYol, klasorDurumu: 'var', olusturuldu: plan.olustur };
    });
  }

  ipucuYanitla(p: IpucuYanitlaParams): Promise<{ yanitlandi: boolean }> {
    return this.#sirala(async () => {
      this.#yamlGecisleriniKaydet();
      const ipucu = ipucuBul(this.sec.db, p.ipucuId);
      if (!ipucu || ipucu.answer !== null) return { yanitlandi: false };
      const ayar = this.#ayar();
      const onayOzeti = this.sec.yukleyici.onayliOzetDegeri();
      const proje = this.#proje(ipucu.project_id);
      if (proje && p.yanit === 'kabul') {
        await gitGozlemiTazele(this.#gozlemler, ipucu.project_id, proje, this.sec);
        // Okuma sürerken tanım değiştiyse kanıt eski tanıma aittir.
        if (this.#ayar() !== ayar || this.sec.yukleyici.onayliOzetDegeri() !== onayOzeti) return { yanitlandi: false };
      }
      const aktif = proje && this.#aktifIpucu(ipucu.project_id, proje, this.#coolifyGozlemi(this.#ayar()));
      if (!aktif || aktif.id !== p.ipucuId) return { yanitlandi: false };
      if (p.yanit === 'kabul') {
        if (!aktif.hedefler.includes(p.durum)) throw new IpcHatasi('gecersiz_istek', 'Öneri için geçersiz hedef');
        const s = await this.#degistir({ projeId: ipucu.project_id, durum: p.durum }, 'oneri', p.ipucuId, onayOzeti);
        return { yanitlandi: s.degisti };
      }
      const erteleme = yasamEsikleri(this.#ayar()?.yasamDongusu).erteleme;
      ipucunuYanitla(this.sec.db, p.ipucuId, p.yanit, p.yanit === 'ertele' ? this.#simdi() + erteleme * GUN_MS : null);
      return { yanitlandi: true };
    });
  }

  async #degistir(
    p: ProjeDurumDegistirParams, kaynak: ProjeGecisKaynagi, ipucuId?: number, onayOzeti?: string | null,
  ): Promise<ProjeDurumDegistirSonucu> {
    this.#yamlGecisleriniKaydet();
    if (this.#bekleyenGecis) {
      const yukleme = await this.sec.yukleyici.yukle('ic');
      this.#bekleyeniKaydet(yukleme.durum === 'hazir');
      this.#yamlGecisleriniKaydet();
      if (this.#bekleyenGecis) throw new IpcHatasi('proje_yaml_yuklenemedi', 'Önceki yazım henüz doğrulanamadı');
    }
    const proje = this.#proje(p.projeId);
    const beklenenOzet = this.sec.yukleyici.onayliOzetDegeri();
    if (!proje || beklenenOzet === null) throw new IpcHatasi('proje_bulunamadi', 'Onaylı proje bulunamadı');
    // Öneri doğrulandığı onaylı tanım değiştiyse yazılmaz.
    if (onayOzeti !== undefined && beklenenOzet !== onayOzeti) {
      throw new IpcHatasi('proje_durum_degisti', 'Projenin tanımı değişti. Panoyu yenileyin.');
    }
    const onceki = projeDurumu(proje);
    if (onceki === p.durum) return { degisti: false, durum: onceki };
    if (p.oncekiDurum !== undefined && onceki !== p.oncekiDurum) {
      throw new IpcHatasi('proje_durum_degisti', 'Projenin durumu değişti. Panoyu yenileyin.');
    }
    const zaman = this.#simdi();
    const gecici = yasamEsikleri(this.#ayar()?.yasamDongusu).gecici;
    const bitisMs = zaman + gecici * GUN_MS;
    if (p.durum === 'gecici' && bitisMs > 8.64e15) throw new IpcHatasi('proje_gecici_bitis', 'Geçici bitiş tarihi aralık dışında');
    const geciciBitis = p.durum === 'gecici' ? new Date(bitisMs).toISOString() : null;
    const gecis = { projeId: p.projeId, onceki, durum: p.durum, kaynak, zaman,
      ...(ipucuId === undefined ? {} : { ipucuId }) };
    bekleyenGecisYaz(this.sec.db, gecis);
    this.#bekleyenGecis = gecis;
    try {
      await this.sec.yazici.projeDurumuDegistir(this.sec.dosyaYolu, p.projeId, p.durum, { beklenenOzet, geciciBitis });
    } catch (hata) {
      bekleyenGecisSil(this.sec.db);
      this.#bekleyenGecis = null;
      if (hata instanceof ConfigYazimHatasi) {
        throw new IpcHatasi('proje_yaml_yazilamadi', 'Yapılandırma geçersiz veya diskte bekleyen değişiklik var');
      }
      throw hata;
    }
    const yukleme = await this.sec.yukleyici.yukle('ic');
    const etkin = this.#proje(p.projeId);
    if (!etkin || projeDurumu(etkin) !== p.durum || yukleme.durum !== 'hazir') {
      throw new IpcHatasi('proje_yaml_yuklenemedi', 'Yazılan yapılandırma doğrulanamadı');
    }
    this.#bekleyeniKaydet();
    return { degisti: true, durum: p.durum };
  }

  #bekleyeniKaydet(ayariKesinlesmis = false): void {
    const gecis = this.#bekleyenGecis;
    if (!gecis) return;
    const proje = this.#proje(gecis.projeId);
    if (proje && projeDurumu(proje) === gecis.durum) this.#gecisKaydet(gecis, true);
    else if (ayariKesinlesmis && this.#ayar()) bekleyenGecisSil(this.sec.db);
    else return;
    this.#bekleyenGecis = null;
  }

  #yamlGecisleriniKaydet(): void {
    this.#bekleyeniKaydet();
    const ayar = this.#ayar();
    if (!ayar) return;
    const projeler = ayar.projeler ?? {};
    for (const [id, proje] of Object.entries(projeler)) {
      const onceki = this.#durumlar.get(id);
      const durum = projeDurumu(proje);
      if (onceki !== undefined && onceki !== durum) {
        this.#gecisKaydet({ projeId: id, onceki, durum, kaynak: 'yaml', zaman: this.#simdi() });
      } else {
        this.#durumlar.set(id, durum);
      }
    }
    for (const id of this.#durumlar.keys()) {
      if (!Object.hasOwn(projeler, id)) this.#durumlar.delete(id);
    }
  }

  #gecisKaydet(g: Gecis, bekleyen = false): void {
    this.sec.olaylar.onayYaz({
      type: 'proje.durum', ts: g.zaman, projeId: g.projeId, oncekiDurum: g.onceki, durum: g.durum, kaynak: g.kaynak,
    }, (db) => {
      db.run('INSERT INTO project_transition(project_id, from_status, to_status, at, source) VALUES (?, ?, ?, ?, ?)',
        g.projeId, g.onceki, g.durum, g.zaman, g.kaynak);
      if (g.ipucuId !== undefined) ipucunuYanitla(db, g.ipucuId, 'kabul', null);
      if (bekleyen) bekleyenGecisSil(db);
    });
    this.#durumlar.set(g.projeId, g.durum);
  }

  /** Kabul anında da çağrılır: kanıt yeniden denetlenir. */
  #aktifIpucu(id: string, proje: ProjeTanimi, paneller: CoolifyPaneli[] | null): YasamIpucu | null {
    const { oneri, kanit } = this.#oner(id, proje, this.#simdi(), paneller);
    if (!oneri) return null;
    const satir = sonIpucu(this.sec.db, id, oneri.kural);
    if (!satir || satir.answer !== null) return null;
    return { id: satir.id, projeId: id, kural: oneri.kural, olusturuldu: satir.created_at, hedefler: oneri.hedefler, kanit };
  }

  #oner(id: string, proje: ProjeTanimi, simdi: number, paneller: CoolifyPaneli[] | null) {
    return projeyiDegerlendir({
      db: this.sec.db, projeId: id, proje, ayar: this.#ayar(), git: this.#git(id, proje),
      pushedAt: this.#pushlar.get(id) ?? null, paneller, simdi,
    });
  }

  #uzakOku(yol: string): Promise<string | null> {
    return (this.sec.remoteOku ?? varsayilanGitRemoteOku)(projeKoku(yol, this.sec.dosyaYolu));
  }

  #git(id: string, proje: ProjeTanimi): GitGozlemi | null {
    const gozlem = this.#gozlemler.get(id);
    const yol = proje.yol ? projeKoku(proje.yol, this.sec.dosyaYolu) : envanterYerelYolu(this.sec.db, proje.repoId);
    return gozlem && yol && gozlem.yol === yol ? gozlem.git : null;
  }

  #ayar(): OfisYaml | null { return this.sec.yukleyici.etkinYapilandirma(); }

  /** Coolify eşlemeli proje yoksa gözlem okunmaz; okuma hatası kartı düşürmez, sağlık "gözlenmedi" kalır. */
  #coolifyGozlemi(ayar: OfisYaml | null): CoolifyPaneli[] | null {
    const oku = this.sec.coolifyGozlemi;
    if (oku === undefined || !Object.values(ayar?.projeler ?? {}).some(p => p.canli?.coolify)) return null;
    try {
      return oku();
    } catch {
      return null;
    }
  }

  #proje(id: string): ProjeTanimi | undefined {
    const projeler = this.#ayar()?.projeler;
    return projeler && Object.hasOwn(projeler, id) ? projeler[id] : undefined;
  }

  #simdi(): number { return (this.sec.simdi ?? Date.now)(); }

  #sirala<T>(is: () => T | Promise<T>): Promise<T> {
    const sonuc = this.#kuyruk.then(is);
    this.#kuyruk = sonuc.catch(() => undefined);
    return sonuc;
  }
}

/** Klonla-çalıştır envantere yerel yol yazar (calistir/servis.ts); YAML yolu yoksa pano bunu okur. */
function klonluMu(envanter: EnvanterDeposu, proje: ProjeTanimi): boolean {
  if (proje.yol || !proje.repoId) return false;
  try {
    const repo = envanter.repoBul(proje.repoId);
    return repo?.cloneState === 'local' && Boolean(repo.localPath);
  } catch {
    // envanter tablosu yoksa pano YAML'a göre kalır
    return false;
  }
}

export function yasamServisiKur(sec: YasamSecenekleri): YasamServisi {
  return new YasamServisi(sec);
}
