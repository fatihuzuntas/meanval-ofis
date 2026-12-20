// Orkestrasyon motoru (plan §11.3, §3.2): kuyruk → yuva → koşu → görev sonu. Açılışta senkron kurtarma
// (yarım koşular interrupted), `baslat()`ta doğrulanmış yetim grupları sonlandırma ve pompalama.
// Limitte bekleyen koşu yalnız AYNI hesap/profille ve en çok 2 yeniden denemeyle sürer (§9.2).
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import type { GorevDurumu, KosuKayitDurumu, KosuNedeni, Olay, OfisYaml } from '@ofis/contracts';
import type { AdaptorKaydi } from '../baslat/adaptorler.js';
import type { Db } from '../db.js';
import type { KaynakKoruma } from '../kaynak/izleyici.js';
import { eylemDepoyuTutuyor } from '../kalkan/oneri.js';
import { BeklemeDefteri, kotaKapisiTuru, type LimitBeklemeTuru } from './bekleme.js';
import { GorevDeposu, type KosuSatiri } from './depo.js';
import {
  acilisKurtar, DEVAM_PROMPTU, EN_COK_DENEME, otomatikDenemeSayisi, otomatikDevamMi, yetimGruplariSonlandir,
} from './devam.js';
import { kosuBaslat, type CalisanKosu, type KosuKancalari } from './kosu.js';
import { claudeEsikleri, HesapKotasi } from './kota.js';
import { bitmisKancalariTemizle } from './kancaTemizligi.js';
import { Kuyruk, kuyrukKarari, sinirlariCoz, type KuyrukOgesi } from './kuyruk.js';
import { configHash, profilOku, profilYaz, tarayiciliProfil, yanitProfili, yetenekProfiliJson, type SabitProfil } from './profil.js';
import type { GrupSonlandirmaSecenekleri } from './surecKaydi.js';
import { depoAnahtari, terminalKuyrukOgeleri, terminalYuvalari } from '../terminal/yuva.js';
import { devamYanitiYaz, yanitOku, yanitPromptu } from './yanit.js';

export interface MotorSecenekleri {
  db: Db;
  olayYaz: (o: Olay) => void;
  etkin: () => OfisYaml | null;
  configOzeti?: () => string | null;
  adaptorler: AdaptorKaydi;
  veriDizini: string;
  kancalar?: KosuKancalari;
  saat?: () => number;
  log?: (satir: string) => void;
  idUret?: () => string;
  /** Limit devam denetimi aralığı (varsayılan 60 sn). */
  tikMs?: number;
  zamanAsimiPayiMs?: number;
  grupSonlandirma?: GrupSonlandirmaSecenekleri;
  /** ofis.yaml yolu; kurum bilgisi bu dizinden okunur. */
  ofisYamlYolu?: string;
  /** Disk/bellek koruması (yoksa testlerde devre dışı). */
  kaynak?: KaynakKoruma;
}

/** Adımın son koşusu bitince (zincir bağlantısı, §11.2). */
export interface AdimSonu {
  gorevId: string;
  adimId: string;
  runId: string;
  durum: KosuKayitDurumu;
  neden: KosuNedeni;
  rapor: string; soru?: boolean; // soru: ajan seçenekli soru sorup durdu (zincir ilerlemez)
}

export interface YeniKosuGirdisi {
  gorevId: string;
  adimId: string;
  deneme: number;
  profil: SabitProfil;
  oturumId: string | null;
}

export class OrkestraMotoru {
  readonly depo: GorevDeposu;
  readonly kota: HesapKotasi;
  readonly kosularDizini: string;
  /** Zamanlayıcının son bekleme kararı (öneri 6): görev kartı bunu okur, yeniden hesaplamaz. */
  readonly bekleme = new BeklemeDefteri();
  protected readonly o: MotorSecenekleri;
  protected readonly saat: () => number;
  protected readonly log: (satir: string) => void;
  readonly #kuyruk = new Kuyruk();
  /** Yuva tutan (seçilmiş) öğeler; `onay_bekliyor` olanlar sayımda düşülür. */
  readonly #yuvalar = new Map<string, KuyrukOgesi>();
  readonly #calisanlar = new Map<string, CalisanKosu>();
  readonly #kesilenler: KosuSatiri[];
  /** Limit sonrası devamı hazırlanan koşular (tik yarışına karşı). */
  readonly #devamda = new Set<string>();
  #acik = false;
  #tik: NodeJS.Timeout | null = null;
  /** Kapanışta beklenen arka plan işleri (yürütme, limit devamı, kanca temizliği). */
  readonly #suren = new Set<Promise<unknown>>();
  #temizlik: Promise<void> | null = null;
  readonly #adimDinleyicileri: Array<(a: AdimSonu) => void | Promise<void>> = [];

  constructor(o: MotorSecenekleri) {
    this.o = o;
    this.saat = o.saat ?? Date.now;
    this.log = o.log ?? (() => undefined);
    this.depo = new GorevDeposu(o.db);
    this.kosularDizini = join(o.veriDizini, 'kosular');
    this.kota = new HesapKotasi(o.db, this.saat, (hesapId, durum, limitBitis) => this.olay({
      type: 'hesap.durum', ts: this.saat(), hesapId, durum, ...(limitBitis === null ? {} : { limitBitis }),
    }));
    // Senkron kurtarma: RPC'ler kaydolmadan ve yeni koşu başlamadan önce.
    this.#kesilenler = acilisKurtar(this.depo, (ev) => this.olay(ev), this.saat);
    terminalYuvalari(o.db).motorBagla(() => [...this.#yuvalar.values()]); // seçilmiş ama DB'de kuyrukta olanlar dahil
    for (const k of this.depo.durumdakiKosular(['kuyrukta'])) {
      const adim = this.depo.kosuGorevi(k.id)?.adim;
      // Sabit profil okununcaya dek temkinli: yazan (ve Claude'da tarayıcılı) koşu sayılır.
      if (adim !== undefined) this.#kuyruk.ekle(this.#oge(k, adim.employee_id, true));
    }
  }

  protected yeniId(): string {
    return this.o.idUret?.() ?? randomUUID();
  }

  protected olay(o: Olay): void {
    try {
      this.o.olayYaz(o);
    } catch {
      this.log('orkestrasyon olayı yazılamadı');
    }
  }

  #oge(k: Pick<KosuSatiri, 'id' | 'provider' | 'account_id' | 'cwd'>, calisanId: string, yazar: boolean): KuyrukOgesi {
    return { runId: k.id, calisanId, saglayici: k.provider, hesapId: k.account_id, cwd: depoAnahtari(k.cwd), yazar, tarayici: k.provider === 'claude' };
  }

  get kesilenSayisi(): number {
    return this.#kesilenler.length;
  }

  get aktifSayisi(): number { return this.#calisanlar.size; }
  get kuyrukSayisi(): number { return this.#kuyruk.ogeler.length; }

  /** Bind sonrası: doğrulanmış yetim grupları sonlandırır, kuyruğu ve limit denetimini açar. */
  async baslat(): Promise<void> {
    if (this.#acik) return;
    const olen = await yetimGruplariSonlandir(this.kosularDizini, this.#kesilenler, this.o.grupSonlandirma)
      .catch(() => [] as string[]);
    if (olen.length > 0) this.log(`orkestrasyon: ${olen.length} kesik koşunun süreç grubu sonlandırıldı`);
    await this.#kancalariTemizle();
    this.#acik = true;
    this.#tik = setInterval(() => {
      this.limitDenetle();
      this.pompala(); // kademe dinleyicisi kaçarsa kaynak beklemesi takılı kalmaz
      this.#izle(this.#kancalariTemizle());
    }, this.o.tikMs ?? 60_000);
    this.#tik.unref();
    this.limitDenetle();
    this.pompala();
  }

  /** Kapanış: koşan işler `interrupted` (oturumla devam edilebilir). */
  async durdur(): Promise<void> {
    this.#acik = false;
    if (this.#tik !== null) clearInterval(this.#tik);
    this.#tik = null;
    await Promise.all([...this.#calisanlar.values()].map((c) => c.durdur('interrupted')));
    // Süren yürütme/devam/temizlik işleri (görev sonu yazımı dahil) DB kapanmadan biter.
    while (this.#suren.size > 0) await Promise.allSettled([...this.#suren]);
  }

  #izle(is: Promise<unknown>): void {
    const p = is.catch(() => undefined).finally(() => this.#suren.delete(p));
    this.#suren.add(p);
  }

  /**
   * Yetim temizliğinden sonra (D6/D7): bitmiş koşunun süreç grubu kalmadığı pid kaydıyla
   * doğrulanınca kanca dizini silinir. Kayıtsız ya da canlı grup dizini korunur (kancasız push yok).
   */
  #kancalariTemizle(): Promise<void> {
    this.#temizlik ??= bitmisKancalariTemizle(this.o.veriDizini, this.kosularDizini, this.depo, this.log)
      .finally(() => { this.#temizlik = null; });
    return this.#temizlik;
  }

  /** Profil dosyası + task/step/run satırları zaten yazılmışsa kuyruğa alır. */
  protected kosuEkle(g: YeniKosuGirdisi, runId: string): void {
    const p = g.profil;
    this.depo.kosuEkle({
      id: runId, adimId: g.adimId, deneme: g.deneme, saglayici: p.saglayici, hesapId: p.hesapId, model: p.model,
      cwd: p.cwd, configHash: configHash(p), yetenekProfili: yetenekProfiliJson(p), kurumId: p.kurumId, oturumId: g.oturumId,
    });
  }

  protected async profilSabitle(runId: string, p: SabitProfil): Promise<void> {
    await profilYaz(this.kosularDizini, runId, p);
  }

  protected kuyrugaAl(runId: string, p: SabitProfil, kuyrukta?: (sira: number) => void): void {
    this.#kuyruk.ekle({
      runId, calisanId: p.calisanId, saglayici: p.saglayici, hesapId: p.hesapId, cwd: depoAnahtari(p.cwd), yazar: p.erisim === 'tam', tarayici: tarayiciliProfil(p),
    });
    kuyrukta?.(this.#kuyruk.ogeler.length);
    this.pompala();
  }

  /** Kuyruktan çıkarır (başlamamışsa true). */
  protected kuyruktanCikar(runId: string): boolean {
    return this.#kuyruk.cikar(runId);
  }

  protected calisan(runId: string): CalisanKosu | undefined {
    return this.#calisanlar.get(runId);
  }

  /** Adım koşusu bitince çağrılır (görev sonu işlendikten sonra). */
  adimSonuDinle(fn: (a: AdimSonu) => void | Promise<void>): void {
    this.#adimDinleyicileri.push(fn);
  }

  /** Kuyrukta bekleyen koşunun 1'den başlayan sırası; başladıysa/yoksa null. */
  kuyrukSirasi(runId: string): number | null {
    const i = this.#kuyruk.ogeler.findIndex((o) => o.runId === runId);
    return i < 0 ? null : i + 1;
  }

  onayCoz(runId: string, reqId: string, izin: boolean): boolean {
    return this.#calisanlar.get(runId)?.onayCoz(reqId, izin) ?? false;
  }

  /** Claude haftalık kullanımı tüm Claude hesaplarında biliniyor ve tasarruf eşiği altında mı. */
  protected claudeTasarrufAltinda(veri: OfisYaml | null): boolean {
    const hesaplar = (veri?.hesaplar ?? []).filter((h) => h.saglayici === 'claude');
    const esik = claudeEsikleri(veri).tasarrufEsigi;
    return hesaplar.length > 0 && hesaplar.every((h) => {
      const k = this.kota.haftalik(h.id);
      return k !== null && k < esik;
    });
  }

  pompala(): void {
    if (!this.#acik) return;
    const veri = this.o.etkin();
    const sinirlar = sinirlariCoz({ sinirlar: veri?.sinirlar, claudeTasarrufAltinda: this.claudeTasarrufAltinda(veri) });
    const aktif = [...terminalKuyrukOgeleri(this.o.db), ...[...this.#yuvalar.values()].map(y => {
      const onayBekliyor = this.depo.kosu(y.runId)?.status === 'onay_bekliyor';
      this.#calisanlar.get(y.runId)?.gitOnayiBekliyor(this.depo.gitOnayiBekliyor(y.runId));
      return { ...y, onayBekliyor };
    })]; // canlı terminal aynı depo/Chrome yuvasını tutar
    const kaynakEngeli = this.o.kaynak?.bellekKritikMi() === true || this.o.kaynak?.diskKritikMi() === true;
    const karar = kuyrukKarari(this.#kuyruk.ogeler, aktif, sinirlar, h => this.kota.uygunMu(h),
      cwd => eylemDepoyuTutuyor(this.o.db, cwd), kaynakEngeli);
    this.bekleme.kuyrukKaydet(karar);
    for (const oge of karar.secilen) {
      this.#kuyruk.cikar(oge.runId);
      this.#yuvalar.set(oge.runId, oge);
      this.#izle(this.#yurut(oge).finally(() => {
        this.#yuvalar.delete(oge.runId);
        this.#calisanlar.delete(oge.runId);
        this.pompala();
      }));
    }
  }

  async #yurut(oge: KuyrukOgesi): Promise<void> {
    const k = this.depo.kosu(oge.runId);
    const g = this.depo.kosuGorevi(oge.runId);
    if (k === undefined || g === undefined || k.status !== 'kuyrukta') return;
    const profil = await profilOku(this.kosularDizini, k.id);
    if (!this.#acik || this.o.kaynak?.bellekKritikMi() === true || this.o.kaynak?.diskKritikMi() === true || eylemDepoyuTutuyor(this.o.db, oge.cwd)) {
      this.#kuyruk.ekle(oge);
      return;
    }
    // Otomatik devam kuyrukta beklerken kota kapısı kapanmış olabilir: tıklamasız başlamaz (§9.3).
    if (otomatikDevamMi(this.depo, this.kosularDizini, k.id) && this.otomatikDevamEngeli?.(k) === true) {
      if (this.depo.kuyruktanBeklemeye(k.id)) {
        this.log('otomatik devam kota kapısında bekletildi');
        this.olay({
          type: 'adim.hata', ts: this.saat(), gorevId: g.gorevId, adimId: g.adim.id, runId: k.id, calisanId: g.adim.employee_id,
          ...(g.adim.project_id === null ? {} : { projeId: g.adim.project_id }), durum: 'limit_bekliyor', neden: 'limitli',
        });
      }
      return;
    }
    if (!this.depo.kosuBaslatmayiAl(k.id)) return;
    const adaptor = profil === null ? null : this.o.adaptorler.al(profil.saglayici);
    if (profil === null || adaptor === null) {
      this.#basarisiz(k, g.gorevId, profil === null ? 'Koşu profili okunamadı' : 'Sağlayıcı kayıtlı değil');
      return;
    }
    if (profil.hesapDizini === undefined && (profil.saglayici === 'claude' || profil.saglayici === 'codex')
      && this.o.configOzeti !== undefined && (profil.configOzeti === null || profil.configOzeti !== this.o.configOzeti())) {
      this.#basarisiz(k, g.gorevId, 'Eski koşunun hesap dizini artık doğrulanamıyor');
      return;
    }
    const resume = k.session_id ?? undefined;
    const yanit = resume === undefined ? null : await yanitOku(this.kosularDizini, k.id);
    const calisan = kosuBaslat({
      depo: this.depo, kota: this.kota, olayYaz: (ev) => this.olay(ev), kosularDizini: this.kosularDizini,
      ciktilarDizini: join(this.o.veriDizini, 'ciktilar'), saat: this.saat, log: this.log,
      depoBosMu: () => !eylemDepoyuTutuyor(this.o.db, oge.cwd) &&
        ![...this.#yuvalar.values()].some(y => y.runId !== oge.runId && y.cwd === oge.cwd),
      ...(this.o.kancalar === undefined ? {} : { kancalar: this.o.kancalar }),
      ...(this.o.zamanAsimiPayiMs === undefined ? {} : { zamanAsimiPayiMs: this.o.zamanAsimiPayiMs }),
      ...(this.o.ofisYamlYolu === undefined ? {} : { ofisKoku: dirname(this.o.ofisYamlYolu) }),
    }, {
      runId: k.id, gorevId: g.gorevId, adimId: g.adim.id, deneme: k.attempt, profil, adaptor,
      prompt: resume === undefined ? g.adim.instruction : yanit === null ? DEVAM_PROMPTU : yanitPromptu(yanit, profil.saglayici),
      ...(resume === undefined ? {} : { resumeSessionId: resume }), ...(yanit === null ? {} : { yanit }),
    }, () => this.pompala());
    this.#calisanlar.set(k.id, calisan);
    if (k.attempt === 1) this.gorevOlayi('gorev.basladi', g.gorevId, profil, 'suruyor');
    const son = await calisan.bitti;
    this.#gorevSonu(g.gorevId, k.id, profil, son.durum, son.neden);
    const bilgi: AdimSonu = { gorevId: g.gorevId, adimId: g.adim.id, runId: k.id, durum: son.durum, neden: son.neden, rapor: son.rapor, soru: son.soru === true };
    for (const fn of this.#adimDinleyicileri) {
      try {
        // Beklenir: zincirin sonraki adımı kapanıştan önce kuyruğa yazılır (DB açıkken).
        await fn(bilgi);
      } catch {
        this.log('adım sonu dinleyicisi başarısız');
      }
    }
  }

  #basarisiz(k: KosuSatiri, gorevId: string, mesaj: string): void {
    this.log(`koşu başlatılamadı: ${mesaj}`);
    this.depo.kosuBitti(k.id, { durum: 'hata', bitis: this.saat() });
    this.depo.gorevDurumu(gorevId, 'hata');
    const adim = this.depo.kosuGorevi(k.id)?.adim;
    this.olay({ type: 'gorev.hata', ts: this.saat(), gorevId, runId: k.id, calisanId: adim?.employee_id ?? '?', durum: 'hata', neden: 'hata' });
  }

  protected gorevOlayi(type: 'gorev.basladi' | 'gorev.bitti' | 'gorev.iptal' | 'gorev.hata', gorevId: string, p: SabitProfil,
    durum: GorevDurumu, neden?: KosuNedeni): void {
    this.olay({
      type, ts: this.saat(), gorevId, calisanId: p.calisanId, ...(p.projeId === null ? {} : { projeId: p.projeId }),
      durum, ...(neden === undefined ? {} : { neden }),
    });
  }

  /** Görev durumu yalnız adımın en son koşusu için güncellenir. */
  #gorevSonu(gorevId: string, runId: string, p: SabitProfil, durum: KosuKayitDurumu, neden: KosuNedeni): void {
    const adim = this.depo.gorevinAdimi(gorevId);
    if (adim === undefined || this.depo.sonKosu(adim.id)?.id !== runId) return;
    if (durum === 'limit_bekliyor') return; // görev sürer; limit kalkınca aynı hesapla devam
    const [gDurum, tur]: [GorevDurumu, 'gorev.bitti' | 'gorev.iptal' | 'gorev.hata'] = durum === 'bitti' ? ['bitti', 'gorev.bitti']
      : durum === 'iptal' ? ['iptal', 'gorev.iptal'] : ['hata', 'gorev.hata'];
    this.depo.gorevDurumu(gorevId, gDurum);
    this.gorevOlayi(tur, gorevId, p, gDurum, neden);
  }

  /** Otomatik devamı tutan kota kapısı (ofisDur, günlük tavan); servis uygular, yoksa serbest. */
  protected otomatikDevamEngeli?(k: KosuSatiri): boolean;
  /**
   * Limiti kalkan hesabın bekleyen koşuları devam eder; deneme hakkı biten hata olur. Hak yalnız limit kaynaklı
   * (otomatik) devamlarla sayılır: elle `kosu.devam` ya da "kaldığı yerden" hakkı tüketmez. Kapı kapalıysa koşu bekler.
   */
  limitDenetle(): void {
    if (!this.#acik || this.o.kaynak?.diskKritikMi() === true) return;
    const limit = new Map<string, LimitBeklemeTuru>();
    for (const k of this.depo.durumdakiKosular(['limit_bekliyor'])) {
      if (!this.kota.uygunMu(k.account_id)) { limit.set(k.id, 'limitli'); continue; }
      const g = this.depo.kosuGorevi(k.id);
      if (g === undefined) continue;
      if (k.session_id === null || otomatikDenemeSayisi(this.depo, this.kosularDizini, k) >= EN_COK_DENEME - 1) {
        this.depo.kosuDurumu(k.id, 'hata');
        this.depo.gorevDurumu(g.gorevId, 'hata');
        this.olay({ type: 'gorev.hata', ts: this.saat(), gorevId: g.gorevId, runId: k.id, calisanId: g.adim.employee_id, durum: 'hata', neden: 'denemeBitti' });
        continue;
      }
      if (this.otomatikDevamEngeli?.(k) === true) limit.set(k.id, kotaKapisiTuru(this.kota.haftalik(k.account_id), this.o.etkin()));
      if (this.#devamda.has(k.id) || limit.has(k.id)) continue;
      this.#devamda.add(k.id);
      this.#izle(this.devamKosusu(k, 'otomatik').catch(() => this.log('limit sonrası devam başlatılamadı'))
        .finally(() => this.#devamda.delete(k.id)));
    }
    this.bekleme.limitKaydet(limit);
  }

  /**
   * Aynı sabit profille (hesap/sağlayıcı/model/cwd) oturumdan devam koşusu oluşturur. `otomatik` (limit sonrası,
   * tıklamasız) neden kalıcı işaretlenir: deneme hakkı ve kuyruktan çıkıştaki kota kapısı buna bakar.
   */
  protected async devamKosusu(k: KosuSatiri, neden: 'otomatik' | 'elle', mesaj?: string, ekler?: string[], profilEz?: SabitProfil): Promise<{ gorevId: string; runId: string }> {
    const g = this.depo.kosuGorevi(k.id);
    // Oturum sürerken ilk görseller yeniden gönderilmez (yanitProfili, profil.ts); oturumsuz baştan koşu onları korur.
    const profil = await (profilEz === undefined ? profilOku(this.kosularDizini, k.id) : Promise.resolve(profilEz)).then(p => p && (mesaj === undefined && k.session_id === null ? p : yanitProfili(p, ekler)));
    if (g === undefined || profil === null) throw new Error('Devam için profil yok');
    const runId = this.yeniId();
    await this.profilSabitle(runId, profil);
    const yanitli = await devamYanitiYaz(this.kosularDizini, k, runId, mesaj); // bitmiş göreve yanıt (yanit.ts)
    this.o.db.tx(() => {
      if (this.depo.kosu(k.id)?.status !== k.status || this.depo.sonKosu(k.step_id)?.id !== k.id) {
        throw new Error('Koşu durumu değişti');
      }
      // Eski koşu artık sonuncu değil; limit denetimi onu yeniden seçmez.
      if (k.status === 'limit_bekliyor') this.depo.kosuDurumu(k.id, 'interrupted');
      this.kosuEkle({ gorevId: g.gorevId, adimId: g.adim.id, deneme: k.attempt + 1, profil, oturumId: k.session_id }, runId);
      if (neden === 'otomatik') this.depo.otomatikDevamIsaretle(runId);
      if (yanitli) this.depo.adimDurumu(g.adim.id, 'kuyrukta');
      this.depo.gorevDurumu(g.gorevId, 'suruyor');
    });
    this.gorevOlayi('gorev.basladi', g.gorevId, profil, 'suruyor');
    this.kuyrugaAl(runId, profil, sira => this.olay({
      type: 'adim.kuyrukta', ts: this.saat(), gorevId: g.gorevId, adimId: g.adim.id, runId, calisanId: profil.calisanId,
      ...(profil.projeId === null ? {} : { projeId: profil.projeId }), durum: 'kuyrukta', sira,
    }));
    return { gorevId: g.gorevId, runId };
  }
}
