// Görev servisi (plan §11.1 "Kime", §9.2-§9.3): RPC işlemleri motorun üstünde. Doğrudan görev
// router çağırmaz; açık yetenek seçimi yalnız "hazır" ise başlar. ofisDur/günlük tavan üstünde elle
// görev "yine de çalıştır" ister. Limitte hesap/sağlayıcı değiştirilmez; devam aynı profille sürer.
import { existsSync } from 'node:fs';
import { mkdir, realpath } from 'node:fs/promises';
import {
  CodexKosuAyariSemasi, GOREV_HATA_KODLARI as K, redact, SaglayiciIdSemasi, type KosuHariciYapSonucu, type OfisYaml, type TasiyiciYetenekleri,
  type CalisanHesapAtaParams, type CalisanHesapAtaSonucu, type GorevDevamEtParams, type GorevIptalParams, type GorevYanitlaParams,
  type GorevIptalSonucu, type GorevOlusturParams, type GorevOlusturSonucu, type HesapYoklaParams,
  type HesapYoklaSonucu, type KosuBaslatmaSonucu, type KosuDevamParams, type KosuHariciYapParams,
  type GorevMesajParams, type GorevMesajSonucu, type GorevYonlendirParams, type GorevYonlendirSonucu,
} from '@ofis/contracts';
import { hesapDiziniCoz } from '../baslat/adaptorler.js';
import type { RuntimeBinleri } from '../adapters/ortak/saglayiciTipi.js';
import { EkServisi } from '../ekler/servis.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { SAGLAYICILAR } from '../saglayicilar.js';
import type { OfisYamlBagi } from '../showcase/bag.js';
import { calisanCoz, calisanKlasoru, modelSec, type CalisanCozumu } from './cozum.js';
import type { AdimSatiri, KosuSatiri } from './depo.js';
import { devamEdilebilir, hariciKomutKur, resumeKomutuYaz } from './devam.js';
import { calisanHesapAta } from './hesapAta.js';
import { komutAyristir, komutDogrula, komutHedefiDogrula } from './komut.js';
import { claudeEsikleri } from './kota.js';
import { OrkestraMotoru, type MotorSecenekleri } from './motor.js';
import { kayitliPlanOku } from './plan.js';
import { profilOku, type SabitProfil } from './profil.js';
import { claudeProfilAyari, etkinEffort, profilDegistir, yetenekKapilariniUygula, type ProfilDegisimi, type YetenekKapilari } from './profilDegisim.js';
import type { YetenekKosulu } from './yetenekKapisi.js';
import { gorevTavaniCoz, gunBaslangici, gunlukTavanAsildi } from './tavan.js';
import { terminalDevamKaynagi } from './terminalDevam.js';
import { gorevMesaj, gorevYonlendir, profilSecimi } from './yonlendir.js';

export interface OrkestraSecenekleri extends MotorSecenekleri {
  /** ofis.yaml yolu: çalışan klasörü (`calisanlar/<id>`) bunun yanındadır. */
  ofisYamlYolu: string;
  /** calisan.hesapAta yazım bağı; yoksa `config_yok`. */
  bag?: OfisYamlBagi | null;
  /** kosu.hariciYap için ikili yolları. */
  runtime?: RuntimeBinleri | null;
  /** Açık yetenek kapısı (M3-Y); verilmezse yetenekli görev başlatılmaz (probe'suz "hazır" yok). */
  yetenekOnKosulu?: (yetenekId: string, profil: SabitProfil) => Promise<YetenekKosulu>;
  /** Blender profilli çalışan kapısı (`blender_3d` probe kaydı); verilmezse Blender profilli koşu başlamaz. */
  blenderKapisi?: (profil: SabitProfil) => YetenekKosulu;
}

function hostCommitAcik(veri: OfisYaml | null): boolean {
  const codex = veri && 'codex' in veri ? veri.codex : null;
  return CodexKosuAyariSemasi.safeParse(codex ?? {}).data?.hostCommit ?? true;
}

function tasiyiciSec(y: TasiyiciYetenekleri): TasiyiciYetenekleri {
  const { kosuIciOnay, aracOlaylari, resume, usage, kotaYuzdesi, osSandbox } = y;
  return { kosuIciOnay, aracOlaylari, resume, usage, kotaYuzdesi, osSandbox };
}

export class OrkestraServisi extends OrkestraMotoru {
  readonly #s: OrkestraSecenekleri;
  readonly #yonlendirmeler = new Set<string>();
  readonly ekler: EkServisi;

  constructor(s: OrkestraSecenekleri) {
    super(s);
    this.#s = s;
    this.ekler = new EkServisi(s.db, s.veriDizini, this.saat, this.log);
  }

  /** Claude ofisDur ve günlük tavan engeli (yoksa null). */
  #kotaEngeli(saglayici: string, hesapId: string): typeof K.ofisDur | typeof K.gunlukTavan | null {
    if (saglayici !== 'claude') return null;
    const veri = this.#s.etkin();
    const haftalik = this.kota.haftalik(hesapId);
    if (haftalik !== null && haftalik >= claudeEsikleri(veri).ofisDur) return K.ofisDur;
    if (gunlukTavanAsildi(veri, this.depo.harcama('claude', gunBaslangici(this.saat())))) return K.gunlukTavan;
    return null;
  }

  #diskDenetle(): void { if (this.#s.kaynak?.diskKritikMi()) throw new IpcHatasi(K.diskDolu, 'Disk kritik düzeyde dolu; yeni koşu başlatılamaz'); }

  /** Claude ofisDur ve günlük tavan kapısı (rutin/GM için ayrıca bloklayıcıdır; elle görevde tıklama). */
  #kotaKapisi(saglayici: string, hesapId: string, yine: boolean | undefined): void {
    if (yine === true) return;
    const engel = this.#kotaEngeli(saglayici, hesapId);
    if (engel === K.ofisDur) throw new IpcHatasi(K.ofisDur, 'Claude haftalık kullanımı ofisDur eşiğinin üstünde; "yine de çalıştır" gerekli');
    if (engel === K.gunlukTavan) throw new IpcHatasi(K.gunlukTavan, 'Günlük Claude tavanı aşıldı; "yine de çalıştır" gerekli');
  }

  /** §9.3: limit sonrası otomatik devam tıklamasızdır; ofisDur/tavan üstünde koşu `limit_bekliyor` kalır. */
  protected override otomatikDevamEngeli(k: KosuSatiri): boolean {
    return this.#kotaEngeli(k.provider, k.account_id) !== null;
  }

  /** Çözümden sabit profil (model/effort/tavan/taşıyıcı/yetenek). */
  async #profil(
    c: CalisanCozumu, elleModel: string | undefined, yetenek: string | undefined, elleEffort: GorevOlusturParams['effort'],
  ): Promise<SabitProfil> {
    const adaptor = this.#s.adaptorler.al(c.saglayici);
    if (adaptor === null) throw new IpcHatasi(K.saglayiciYok, 'Sağlayıcı bu makinede kayıtlı değil');
    const veri = this.#s.etkin();
    const haftalik = c.saglayici === 'claude' ? this.kota.haftalik(c.hesapId) : null;
    const tasarrufta = haftalik !== null && haftalik >= claudeEsikleri(veri).tasarrufEsigi;
    const model = modelSec(c.model, elleModel, tasarrufta);
    if (model === null) throw new IpcHatasi(K.modelYok, 'Çalışanın modeli tanımlı değil');
    const hesap = veri?.hesaplar?.find(h => h.id === c.hesapId && h.saglayici === c.saglayici);
    if (!hesap) throw new IpcHatasi(K.hesapYok, 'Çalışanın sağlayıcı hesabı bulunamadı');
    const dizin = hesapDiziniCoz(veri, c.hesapId);
    if (dizin === undefined && hesap.home !== 'varsayilan') throw new IpcHatasi(K.hesapYok, 'Çalışanın hesap dizini geçersiz');
    const p: SabitProfil = {
      surum: 1, calisanId: c.calisanId, projeId: c.projeId, kurumId: c.kurumId, saglayici: c.saglayici,
      hesapId: c.hesapId, model, erisim: c.erisim, kalkan: c.kalkan, cwd: c.cwd, ekDizinler: c.ekDizinler,
      effort: etkinEffort(c.saglayici, elleEffort ?? c.effort),
      hesapDizini: dizin === undefined ? null : await realpath(dizin).catch(() => dizin),
      ...(c.saglayici === 'codex' ? { hostCommit: hostCommitAcik(veri) } : {}),
      ...(c.saglayici === 'claude' ? { claude: claudeProfilAyari(veri, c.calisanId, c.projeId) } : {}),
      tavan: gorevTavaniCoz(veri, model, c.zamanAsimiDk), configOzeti: this.#s.configOzeti?.() ?? null,
      yetenekProfili: { tasiyici: tasiyiciSec(adaptor.yetenekler), yetenek: null },
    };
    await yetenekKapilariniUygula(p, yetenek, this.#yetenekKapilari(veri));
    return p;
  }

  #yetenekKapilari(veri: OfisYaml | null): YetenekKapilari {
    const { db, yetenekOnKosulu, blenderKapisi } = this.#s;
    return { db, veri, saat: this.saat, ...(yetenekOnKosulu && { yetenekOnKosulu }), ...(blenderKapisi && { blenderKapisi }) };
  }

  async #cozumVeProfil(
    calisanId: string, projeId: string | undefined, model?: string, yetenek?: string, effort?: GorevOlusturParams['effort'],
  ): Promise<SabitProfil> {
    const c = calisanCoz(this.#s.etkin(), calisanId, projeId, this.#s.ofisYamlYolu, this.#s.db);
    if (c.projeId === null && c.cwd === calisanKlasoru(this.#s.ofisYamlYolu, calisanId)) {
      await mkdir(c.cwd, { recursive: true, mode: 0o700 });
    }
    return this.#profil(c, model, yetenek, effort);
  }

  #kuyrukOlayi(gorevId: string, adimId: string, runId: string, p: SabitProfil, sira: number): void {
    this.olay({
      type: 'adim.kuyrukta', ts: this.saat(), gorevId, adimId, runId, calisanId: p.calisanId,
      ...(p.projeId === null ? {} : { projeId: p.projeId }), durum: 'kuyrukta', sira,
    });
  }

  /** `txIcinde`: görevle aynı işlemde (rutin bağı); `kokeni: 'ui'` yalnız UI `gorev.olustur` (finans doğrudan yazım şartı). */
  async olustur(p: GorevOlusturParams, ek: { txIcinde?: (gorevId: string) => void; kokeni?: 'ui' } = {}): Promise<GorevOlusturSonucu> {
    if (p.sensitivity === 'finans') throw new IpcHatasi('gecersiz_istek', 'Finans sorusu paylaşım izni ile açılır');
    this.#diskDenetle();
    this.ekler.kayitModunuDogrula(p.ekler?.length ?? 0);
    const profil = await this.#cozumVeProfil(p.calisanId, p.projeId, p.model, p.yetenek, p.effort);
    this.#kotaKapisi(profil.saglayici, profil.hesapId, p.yineDeCalistir);
    const gorevId = this.yeniId();
    const adimId = this.yeniId();
    const runId = this.yeniId();
    // Prompt sır taşıyabilir: DB'ye ve adaptöre redaksiyonlu metin gider.
    const prompt = redact(p.prompt);
    await this.ekler.goreveBagla(gorevId, p.ekler, async (bag) => {
      if (bag !== undefined) profil.ekler = bag.yollar;
      await this.profilSabitle(runId, profil);
      this.#s.db.tx(() => {
        const hassasiyet = profil.claude?.mcpProfili === 'finans' ? 'ozel' : p.sensitivity ?? (bag && 'ozel');
        this.depo.gorevEkle(gorevId, prompt, profil.calisanId, this.saat(), hassasiyet);
        bag?.bagla();
        this.depo.adimEkle(adimId, gorevId, profil.calisanId, profil.projeId, prompt);
        this.kosuEkle({ gorevId, adimId, deneme: 1, profil, oturumId: null }, runId);
        ek.txIcinde?.(gorevId);
        if (ek.kokeni === 'ui') this.#s.db.run("INSERT INTO env_snapshot VALUES ('gorev_kokeni', ?, ?, '{\"kokeni\":\"ui\"}')", gorevId, this.saat());
      });
    });
    this.olay({
      type: 'gorev.olustu', ts: this.saat(), gorevId, calisanId: profil.calisanId,
      ...(profil.projeId === null ? {} : { projeId: profil.projeId }), durum: 'suruyor',
    });
    this.kuyrugaAl(runId, profil, sira => this.#kuyrukOlayi(gorevId, adimId, runId, profil, sira));
    return { gorevId, kosuId: runId, durum: this.depo.kosu(runId)?.status ?? 'kuyrukta' };
  }

  iptal(p: GorevIptalParams): GorevIptalSonucu {
    const gorev = this.depo.gorev(p.gorevId);
    if (gorev === undefined) throw new IpcHatasi(K.gorevYok, 'Görev bulunamadı');
    const adim = this.depo.gorevinDevamAdimi(p.gorevId);
    const kosu = adim === undefined ? undefined : this.depo.sonKosu(adim.id);
    if (gorev.status !== 'suruyor' || kosu === undefined) return { iptal: false, durum: gorev.status };
    const calisan = this.calisan(kosu.id);
    if (calisan !== undefined) {
      // Durdurma arka planda; görev olayı koşu bitince yazılır.
      void calisan.durdur('iptal');
    } else if (['kuyrukta', 'limit_bekliyor'].includes(kosu.status)) {
      this.kuyruktanCikar(kosu.id);
      this.depo.kosuBitti(kosu.id, { durum: 'iptal', bitis: this.saat() });
      this.depo.adimDurumu(kosu.step_id, 'iptal');
      this.olay({ type: 'gorev.iptal', ts: this.saat(), gorevId: p.gorevId, runId: kosu.id, calisanId: gorev.target, durum: 'iptal', neden: 'iptal' });
    }
    this.depo.gorevDurumu(p.gorevId, 'iptal');
    return { iptal: true, durum: 'iptal' };
  }

  /** "Kaldığı yerden" (§11.2): adımı GÜNCEL yapılandırmayla yeni koşu olarak kuyruğa alır. */
  async devamEt(p: GorevDevamEtParams): Promise<KosuBaslatmaSonucu> {
    this.ekler.gorevIcinDogrula(p.gorevId);
    const gorev = this.depo.gorev(p.gorevId);
    if (gorev?.sensitivity === 'finans') throw new IpcHatasi(K.devamEdilemez, 'Finans koşusu tek çağrıdır');
    // Zincirde bitmemiş ilk adım (§11.2); tek adımlı görevde tek adım.
    const adim = this.depo.gorevinDevamAdimi(p.gorevId);
    if (gorev === undefined || adim === undefined) throw new IpcHatasi(K.gorevYok, 'Görev bulunamadı');
    const onceki = this.depo.sonKosu(adim.id);
    if (gorev.status === 'bitti' || (onceki !== undefined && ['kuyrukta', 'basliyor', 'calisiyor', 'onay_bekliyor'].includes(onceki.status))) {
      throw new IpcHatasi(K.devamEdilemez, 'Görev bitmiş ya da hâlâ sürüyor');
    }
    const eskiProfil = onceki && await profilOku(this.kosularDizini, onceki.id);
    const yetenek = eskiProfil?.yetenekProfili.yetenek?.id ?? kayitliPlanOku(this.depo.plan(p.gorevId))?.adimlar[adim.idx]?.yetenek;
    if (onceki && !eskiProfil && yetenek === undefined) {
      throw new IpcHatasi(K.devamEdilemez, 'Eski koşu profili okunamadı');
    }
    return this.adimKuyrugaAl(p.gorevId, adim, { ...(yetenek === undefined ? {} : { yetenek }), ...(p.yineDeCalistir === undefined ? {} : { yineDeCalistir: p.yineDeCalistir }) });
  }

  /** Adımı yeni koşu olarak kuyruğa alır (devam ve zincir, M6); `diskBekle`: zincir adımı disk kritikte reddedilmez, kuyrukta bekler. */
  async adimKuyrugaAl(
    gorevId: string, adim: AdimSatiri, sec: { yetenek?: string; yineDeCalistir?: boolean; diskBekle?: true } = {},
  ): Promise<KosuBaslatmaSonucu> {
    if (sec.diskBekle !== true) this.#diskDenetle();
    if (this.depo.gorev(gorevId)?.sensitivity === 'finans') throw new IpcHatasi(K.devamEdilemez, 'Finans koşusu tek çağrıdır');
    const onceki = this.depo.sonKosu(adim.id);
    const profil = await this.#cozumVeProfil(adim.employee_id, adim.project_id ?? undefined, undefined, sec.yetenek);
    this.#kotaKapisi(profil.saglayici, profil.hesapId, sec.yineDeCalistir);
    const ekler = this.ekler.gorevYollari(gorevId);
    if (ekler.length > 0) profil.ekler = ekler;
    const runId = this.yeniId();
    await this.profilSabitle(runId, profil);
    this.#s.db.tx(() => {
      // Profil hazırlanırken aynı adım için başka koşu eklendiyse (çift onay/devam) ikincisi düşer.
      if (this.depo.sonKosu(adim.id)?.id !== onceki?.id) throw new IpcHatasi(K.devamEdilemez, 'Adım için koşu zaten kuyrukta');
      if (onceki?.status === 'limit_bekliyor') this.depo.kosuDurumu(onceki.id, 'interrupted');
      this.kosuEkle({ gorevId, adimId: adim.id, deneme: (onceki?.attempt ?? 0) + 1, profil, oturumId: null }, runId);
      this.depo.adimDurumu(adim.id, 'kuyrukta');
      this.depo.gorevDurumu(gorevId, 'suruyor');
    });
    if (onceki !== undefined) this.gorevOlayi('gorev.basladi', gorevId, profil, 'suruyor');
    this.kuyrugaAl(runId, profil, sira => this.#kuyrukOlayi(gorevId, adim.id, runId, profil, sira));
    return { gorevId, kosuId: runId, oncekiKosuId: onceki?.id ?? null, durum: this.depo.kosu(runId)?.status ?? 'kuyrukta' };
  }

  /** Kesilen koşuyu oturum kimliğiyle, SABİT profille (aynı hesap/sağlayıcı/model) sürdürür. */
  async kosuDevam(p: KosuDevamParams): Promise<KosuBaslatmaSonucu> {
    const k = this.depo.kosu(p.kosuId);
    if (k === undefined) throw new IpcHatasi(K.kosuYok, 'Koşu bulunamadı');
    const gorev = this.depo.kosuGorevi(k.id);
    if (gorev !== undefined) this.ekler.gorevIcinDogrula(gorev.gorevId);
    if (this.depo.kosuHassasiyeti(k.id) === 'finans') throw new IpcHatasi(K.devamEdilemez, 'Finans koşusu tek çağrıdır');
    const id = SaglayiciIdSemasi.safeParse(k.provider);
    const adaptor = id.success ? this.#s.adaptorler.al(id.data) : null;
    if (!devamEdilebilir(k) || adaptor?.yetenekler.resume !== true || this.depo.sonKosu(k.step_id)?.id !== k.id) {
      throw new IpcHatasi(K.devamEdilemez, 'Bu koşu oturumdan sürdürülemez');
    }
    return this.#oturumdanSurdur(k, p.yineDeCalistir);
  }

  /**
   * Bitmiş göreve yanıt: ajan soru sorup bittiyse kullanıcının mesajı aynı oturuma gider. Hedef görevin en son koşusudur
   * (zincir soru soran adımda durduysa o adım); sabit profil, hesap ve kota kapısı "kaldığı yerden" ile aynı.
   */
  async yanitla(p: GorevYanitlaParams): Promise<KosuBaslatmaSonucu> {
    this.ekler.gorevIcinDogrula(p.gorevId);
    const ekler = p.ekler?.length ? p.ekler : undefined;
    const gorev = this.depo.gorev(p.gorevId);
    const k = this.depo.gorevSonKosusu(p.gorevId);
    if (gorev === undefined) throw new IpcHatasi(K.gorevYok, 'Görev bulunamadı');
    if (gorev.sensitivity === 'finans') throw new IpcHatasi(K.devamEdilemez, 'Finans koşusu tek çağrıdır');
    if (k === undefined) throw new IpcHatasi(K.devamEdilemez, 'Görev hiç çalışmadı; yanıtlanacak konuşma yok');
    if (k.status === 'external') throw new IpcHatasi(K.devamEdilemez, 'Konuşma Terminal\'de sürdürüldü; yeni iş olarak gönder');
    if (!['bitti', 'hata', 'iptal'].includes(gorev.status) || !['bitti', 'hata', 'iptal', 'interrupted'].includes(k.status)) {
      throw new IpcHatasi(K.devamEdilemez, 'Görev hâlâ sürüyor; bitince yanıt yazılabilir');
    }
    const degisim = profilSecimi(p);
    const mesaj = redact(p.mesaj);
    if (degisim !== undefined && (komutAyristir(p.mesaj) !== null || komutAyristir(mesaj) !== null)) {
      throw new IpcHatasi('gecersiz_istek', 'Komutla birlikte model veya effort seçilemez');
    }
    const id = SaglayiciIdSemasi.safeParse(k.provider);
    const adaptor = id.success ? this.#s.adaptorler.al(id.data) : null;
    if (k.session_id === null || adaptor?.yetenekler.resume !== true) {
      throw new IpcHatasi(K.devamEdilemez, 'Bu görevin konuşması sürdürülemez; yeni iş olarak gönder');
    }
    // Slash komutu: sağlayıcı koşunun sabit kaydından; yalnız Claude, izin listesi ve bitmiş görevin son adımı.
    if (komutDogrula(p.mesaj, adaptor.id)) {
      if (ekler !== undefined) throw new IpcHatasi('gecersiz_istek', 'Komut yanıtına görsel eklenemez');
      komutHedefiDogrula(this.#s.db, { gorevDurumu: gorev.status, kosu: k, sonAdimId: this.depo.gorevinAdimi(p.gorevId)?.id });
    }
    if (ekler !== undefined) this.ekler.yuklemeleriDogrula(ekler);
    return this.#oturumdanSurdur(k, p.yineDeCalistir, mesaj, degisim, ekler);
  }

  async #oturumKapisi(k: KosuSatiri, yineDeCalistir: boolean | undefined, yanit: boolean): Promise<SabitProfil | null> {
    this.#diskDenetle();
    // Sabit profilin hesabı yapılandırmadan kalkmış ya da dizini silinmişse sürdürülmez (silinen dizin yeniden oluşmasın).
    const profil = await profilOku(this.kosularDizini, k.id);
    const hesapVar = this.#s.etkin()?.hesaplar?.some((h) => h.id === k.account_id && h.saglayici === k.provider) ?? false;
    if (!hesapVar || (typeof profil?.hesapDizini === 'string' && !existsSync(profil.hesapDizini))) {
      throw new IpcHatasi(K.devamEdilemez, yanit
        ? 'Koşunun hesabı artık yok; yeni iş olarak gönder' : 'Koşunun hesabı artık yok; görevi "kaldığı yerden" sürdürün');
    }
    this.#kotaKapisi(k.provider, k.account_id, yineDeCalistir);
    return profil;
  }

  /** Oturum kapısı, isteğe bağlı yeni profil (model/effort), sonra aynı oturumdan devam (isteğe bağlı mesaj ve ekle). */
  async #oturumdanSurdur(k: KosuSatiri, yine?: boolean, mesaj?: string, degisim?: ProfilDegisimi, ekIdleri?: string[]): Promise<KosuBaslatmaSonucu> {
    const eski = await this.#oturumKapisi(k, yine, mesaj !== undefined);
    let profil: SabitProfil | undefined;
    if (degisim !== undefined) {
      if (eski === null) throw new IpcHatasi(K.devamEdilemez, 'Koşu profili okunamadı');
      profil = await profilDegistir(eski, degisim, this.#yetenekKapilari(this.#s.etkin())) ?? undefined;
    }
    const surdur = async (yollar?: string[]): Promise<KosuBaslatmaSonucu> => {
      try {
        const { gorevId, runId } = await this.devamKosusu(k, 'elle', mesaj, yollar, profil);
        return { gorevId, kosuId: runId, oncekiKosuId: k.id, durum: this.depo.kosu(runId)?.status ?? 'kuyrukta' };
      } catch {
        throw new IpcHatasi(K.devamEdilemez, 'Koşu profili okunamadı');
      }
    };
    if (ekIdleri === undefined) return surdur();
    const hedef = this.depo.kosuGorevi(k.id)?.gorevId;
    if (hedef === undefined) throw new IpcHatasi(K.devamEdilemez, 'Koşunun görevi bulunamadı');
    // Ekli görev özeldir (koşu başında okunur); koşu açılamazsa bağ ve yükseliş geri alınır.
    return this.ekler.goreveEkle(hedef, ekIdleri, surdur);
  }

  yonlendir(p: GorevYonlendirParams): Promise<GorevYonlendirSonucu> {
    return gorevYonlendir(p, {
      depo: this.depo, ekler: this.ekler, kilitler: this.#yonlendirmeler, adaptorler: this.#s.adaptorler,
      calisan: (id) => this.calisan(id), yanitla: (istek) => this.yanitla(istek),
      oturumKapisi: (k, yine) => this.#oturumKapisi(k, yine, true),
      profilDegistir: (eski, degisim) => profilDegistir(eski, degisim, this.#yetenekKapilari(this.#s.etkin())),
      devam: (k, mesaj, profil) => this.devamKosusu(k, 'elle', mesaj, undefined, profil),
    });
  }

  mesaj(p: GorevMesajParams): GorevMesajSonucu {
    return gorevMesaj(p, { depo: this.depo, ekler: this.ekler, calisan: (id) => this.calisan(id) });
  }

  /** Kesilen koşuyu kullanıcıya bırakır: `external` + resume.command; uygunsa gömülü terminal kaynağı (terminalDevam). */
  async hariciYap(p: KosuHariciYapParams): Promise<KosuHariciYapSonucu> {
    const k = this.depo.kosu(p.kosuId);
    if (k === undefined) throw new IpcHatasi(K.kosuYok, 'Koşu bulunamadı');
    if (this.depo.kosuHassasiyeti(k.id) === 'finans') throw new IpcHatasi(K.devamEdilemez, 'Finans koşusu tek çağrıdır');
    if (!['interrupted', 'limit_bekliyor', 'hata', 'iptal'].includes(k.status)) {
      throw new IpcHatasi(K.devamEdilemez, 'Yalnız kesilmiş ya da bitmiş koşu harici yapılabilir');
    }
    let komutDosyasi: string | null = null;
    const runtime = this.#s.runtime ?? null;
    const id = k.provider;
    const profil = await profilOku(this.kosularDizini, k.id);
    if (k.session_id !== null && runtime !== null && (id === 'claude' || id === 'codex' || id === 'agy')) {
      let bin: string | null;
      try {
        bin = SAGLAYICILAR[id].bin(runtime);
      } catch {
        bin = null;
      }
      const home = profil?.hesapDizini === undefined ? hesapDiziniCoz(this.#s.etkin(), k.account_id) : profil.hesapDizini ?? undefined;
      const komut = bin === null ? null : hariciKomutKur(id, bin, k.session_id, home);
      if (komut !== null) komutDosyasi = await resumeKomutuYaz(this.kosularDizini, k, komut).catch(() => null);
    }
    this.depo.kosuDurumu(k.id, 'external');
    // Limitte bekleyen görev ofisin takibinden çıkar: süresiz "sürüyor" kalmaz, "kaldığı yerden" açık kalır.
    const g = this.depo.kosuGorevi(k.id);
    if (g !== undefined && this.depo.gorev(g.gorevId)?.status === 'suruyor' && this.depo.sonKosu(k.step_id)?.id === k.id) {
      this.depo.gorevDurumu(g.gorevId, 'hata');
      this.olay({
        type: 'gorev.hata', ts: this.saat(), gorevId: g.gorevId, runId: k.id, calisanId: g.adim.employee_id,
        ...(g.adim.project_id === null ? {} : { projeId: g.adim.project_id }), durum: 'hata', neden: 'interrupted',
      });
    }
    return { kosuId: k.id, durum: 'external', komutDosyasi, ...terminalDevamKaynagi(k, profil, this.depo, this.#s, this.ekler.kayitModuAcik) };
  }

  hesapAta(p: CalisanHesapAtaParams): Promise<CalisanHesapAtaSonucu> {
    return calisanHesapAta(this.#s.bag ?? null, p);
  }

  /** Token harcamayan yoklama: Codex app-server, Claude get_usage + son olay, agy `-p /usage` ve `/credits`. */
  async hesapYokla(p: HesapYoklaParams): Promise<HesapYoklaSonucu> {
    const veri = this.#s.etkin();
    const hesaplar = (veri?.hesaplar ?? []).filter((h) => p.hesapId === undefined || h.id === p.hesapId);
    if (p.hesapId !== undefined && hesaplar.length === 0) throw new IpcHatasi(K.hesapYok, 'Hesap bulunamadı');
    await Promise.all(hesaplar.map(async (h) => {
      const adaptor = this.#s.adaptorler.al(h.saglayici);
      const d = adaptor === null
        ? { hesapId: h.id, durum: 'kurulumYok' as const, not: 'ikili bulunamadı' }
        : await adaptor.yokla(h.id).catch(() => ({ hesapId: h.id, durum: 'bilinmiyor' as const }));
      this.kota.yoklamaYaz(h.id, d, h.saglayici !== 'codex');
    }));
    this.limitDenetle();
    this.pompala();
    return { hesaplar: hesaplar.map((h) => this.kota.gorunum(h.id, h.saglayici, veri)) };
  }
}
