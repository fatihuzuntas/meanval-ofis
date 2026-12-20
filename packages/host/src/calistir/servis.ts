// ÇALIŞTIR servisi (plan §5, §22.4): profil algılama + önbellek (`env_snapshot`, kind='calistir'),
// port ataması, süreç yöneticisi ve Klonla-çalıştır. Sağlayıcı süreci başlatmaz (M2 kabul 12).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  CalistirProfiliSemasi, PaketYoneticisiSemasi,
  type CalistirComposePortlariSonucu, type CalistirLogSonucu, type CalistirProfili, type CalistirProfillerSonucu, type Olay, type PaketYoneticisi,
  type ProcDurumu, type RepoKlonlaCalistirParams, type RepoKlonlaCalistirSonucu,
} from '@ofis/contracts';
import { z } from 'zod';
import { EnvanterDeposu } from '../github/depo.js';
import { UzaktanIstekDeposu } from '../telegram/uzaktanIstekler.js';
import { surecOrtami } from '../surec/ortam.js';
import { varsayilanCalistirici, type KomutCalistirici } from '../surec/gozlem.js';
import { paketJsonOku, profilleriAlgila, profilleriBirlestir } from './algila.js';
import { composeCalisanPortlari } from './composePort.js';
import { klonla } from './klon.js';
import { sonSatirlar } from './log.js';
import { AYRILMIS_PORTLAR, portAta, tercihPortu } from './port.js';
import { baslatmaPlani, planlarAyni, uzaktanGuvenliMi, type BaslatmaPlani } from './uzaktanGuvenlik.js';
import { CalistirHatasi, SurecYoneticisi, type YoneticiSecenekleri } from './yonetici.js';

/** ofis.yaml'dan proje bilgisi (yol, port tabanı, elle profiller); host yapılandırmasından gelir. */
export interface ProjeBilgisi {
  kok: string;
  portTabani: number;
  elleProfiller: readonly CalistirProfili[];
}

export interface ServisSecenekleri extends Omit<YoneticiSecenekleri, 'profilBul' | 'degisti'> {
  projeCoz: (projeId: string) => ProjeBilgisi | null;
  /** Klonla-çalıştır kökü (yapılandırmadan); yoksa klon reddedilir. */
  klonKoku?: () => string | null;
  /** gh/git çalıştırıcısı (login kabuğu ortamı); testte enjekte edilir. */
  gitCalistir?: KomutCalistirici;
  olayYaz?: (olay: Olay) => void;
}

/** Telefondan (`/çalıştır`) başlatmada kuyruk içi yeniden doğrulama (bulgu 2). */
export interface UzaktanDogrulama {
  /** `uzaktanHazirlik`'te denetlenen sabit plan; kuyrukta değişmişse başlatılmaz. */
  plan: BaslatmaPlani;
  /** Uzaktan yetki (ofis.yaml) kuyrukta, başlatmadan hemen önce yeniden okunur. */
  yetkiVar: () => boolean;
  /** Masaüstü kartından onaylandı: beyaz liste yerine kullanıcının onayı geçer; plan ve yetki yine denetlenir. */
  masaustuOnayi?: boolean;
}

const OnbellekSemasi = z.object({
  kok: z.string().min(1),
  portTabani: z.int().min(1024).max(65535),
  paketYoneticisi: PaketYoneticisiSemasi.nullable(),
  profiller: z.array(CalistirProfiliSemasi),
  uyarilar: z.array(z.string()),
});
type Onbellek = z.infer<typeof OnbellekSemasi>;

/** Yapılandırmada olmayan (klonlanmış) proje için kararlı port tabanı: 5010-5890 (5000 AirPlay'e ayrılı). */
function klonPortTabani(projeId: string): number {
  let h = 0;
  for (const c of projeId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const taban = 5000 + 10 * (h % 90);
  return AYRILMIS_PORTLAR.has(taban) ? taban + 10 : taban;
}

export class CalistirServisi {
  readonly yonetici: SurecYoneticisi;
  /** Telefondan gelen, masaüstü onayı bekleyen `/çalıştır` istekleri (bellek içi, süreli). */
  readonly uzaktanIstekler: UzaktanIstekDeposu;
  readonly #s: ServisSecenekleri;
  readonly #calistir: KomutCalistirici;
  #baslatKuyrugu: Promise<unknown> = Promise.resolve();

  constructor(s: ServisSecenekleri) {
    this.#s = s;
    this.#calistir = s.calistir ?? varsayilanCalistirici();
    this.uzaktanIstekler = new UzaktanIstekDeposu({ ...(s.saat === undefined ? {} : { saat: s.saat }), olayYaz: o => s.olayYaz?.(o) });
    this.yonetici = new SurecYoneticisi({
      ...s,
      calistir: this.#calistir,
      profilBul: async (projeId, profilId) => {
        const b = await this.#bilgi(projeId, false).catch(() => null);
        const profil = b?.profiller.find(p => p.id === profilId);
        return b && profil ? { kok: b.kok, profil } : null;
      },
      degisti: d => this.#yayinla(d),
    });
  }

  #yayinla(d: ProcDurumu): void {
    if (this.#s.olayYaz === undefined) return;
    try {
      this.#s.olayYaz({
        type: 'calistir.durum', ts: Date.now(), projeId: d.projeId, procId: d.procId, profilId: d.profilId,
        durum: d.durum, port: d.port,
      });
    } catch {
      // olay yazımı yönetimi bozmaz
    }
  }

  #onbellekOku(projeId: string): (Onbellek & { zaman: number }) | null {
    const r = this.#s.db.get<{ data_json: string; observed_at: number }>(
      "SELECT data_json, observed_at FROM env_snapshot WHERE kind = 'calistir' AND target = ?", projeId);
    if (r === undefined) return null;
    try {
      const v = OnbellekSemasi.safeParse(JSON.parse(r.data_json));
      return v.success ? { ...v.data, zaman: r.observed_at } : null;
    } catch {
      return null;
    }
  }

  #onbellekYaz(projeId: string, o: Onbellek, zaman: number): void {
    this.#s.db.run(
      `INSERT INTO env_snapshot(kind, target, observed_at, data_json) VALUES ('calistir', ?, ?, ?)
       ON CONFLICT(kind, target) DO UPDATE SET observed_at = excluded.observed_at, data_json = excluded.data_json`,
      projeId, zaman, JSON.stringify(o));
  }

  /** Proje kökü, tabanı ve birleşik profiller (önbellekten ya da yeniden algılayarak). */
  async #bilgi(projeId: string, yenidenAlgila: boolean, kokZorla?: string): Promise<Onbellek & { zaman: number }> {
    const yaml = this.#s.projeCoz(projeId);
    const onceki = this.#onbellekOku(projeId);
    const kok = kokZorla ?? yaml?.kok ?? onceki?.kok;
    if (kok === undefined) throw new CalistirHatasi('bulunamadi', 'Proje yerelde değil');
    const taban = yaml?.portTabani ?? onceki?.portTabani ?? klonPortTabani(projeId);
    let o: Onbellek & { zaman: number };
    if (!yenidenAlgila && onceki !== null && onceki.kok === kok) {
      o = { ...onceki, portTabani: taban };
    } else {
      const a = await profilleriAlgila(kok);
      const zaman = Date.now();
      o = { kok, portTabani: taban, paketYoneticisi: a.paketYoneticisi, profiller: a.profiller, uyarilar: a.uyarilar, zaman };
      this.#onbellekYaz(projeId, o, zaman);
    }
    return { ...o, profiller: profilleriBirlestir(o.profiller, yaml?.elleProfiller ?? []) };
  }

  async profiller(projeId: string, yenidenAlgila = false): Promise<CalistirProfillerSonucu> {
    const b = await this.#bilgi(projeId, yenidenAlgila);
    return {
      projeId, paketYoneticisi: b.paketYoneticisi, profiller: b.profiller.slice(0, 64),
      uyarilar: b.uyarilar.slice(0, 32).map(u => u.slice(0, 300)), surecler: this.yonetici.liste(projeId),
      algilanmaZamani: b.zaman,
    };
  }

  /**
   * Başlatmalar sıraya girer: port ataması ve `proc` denetimi eşzamanlı iki çağrıda (masaüstü +
   * Telegram) aynı portu ya da aynı profili iki kez vermez; ikinci çağrı `zaten_calisiyor` alır.
   */
  baslat(projeId: string, profilId: string, uzaktan?: UzaktanDogrulama): Promise<ProcDurumu> {
    const is = this.#baslatKuyrugu.then(() => this.#baslat(projeId, profilId, uzaktan));
    this.#baslatKuyrugu = is.catch(() => undefined);
    return is;
  }

  async #baslat(projeId: string, profilId: string, uzaktan?: UzaktanDogrulama): Promise<ProcDurumu> {
    const b = await this.#bilgi(projeId, false);
    const k = b.profiller.findIndex(p => p.id === profilId);
    const profil = b.profiller[k];
    if (profil === undefined) throw new CalistirHatasi('bulunamadi', 'Profil bulunamadı');
    const atama = await portAta(tercihPortu(profil, k, b.portTabani), b.portTabani, profil.port?.sabit === true, {
      yonetilen: this.yonetici.yonetilenPortlar(), calistir: this.#calistir,
    });
    if (profil.port !== undefined && atama.port === null) throw new CalistirHatasi('bulunamadi', 'Boş port bulunamadı');
    if (uzaktan !== undefined) await uzaktanYenidenDogrula(b.kok, profil, uzaktan);
    return this.yonetici.baslat({ projeId, kok: b.kok, profil, port: atama.port, cakismalar: atama.cakismalar });
  }

  durdur(procId: string): Promise<ProcDurumu> {
    return this.yonetici.durdur(procId);
  }

  async yenidenBaslat(procId: string): Promise<ProcDurumu> {
    const d = await this.yonetici.durdur(procId);
    return this.baslat(d.projeId, d.profilId);
  }

  async log(procId: string, satir = 200): Promise<CalistirLogSonucu> {
    const yol = this.yonetici.logYolu(procId);
    if (yol === null) throw new CalistirHatasi('bulunamadi', 'Süreç kaydı yok');
    return { procId, ...(await sonSatirlar(yol, Math.min(Math.max(1, satir), 1000))) };
  }

  /** Tek tık: klonla → profil algıla → kurulum denetimi → başlat (plan §22.4). */
  async klonlaCalistir(p: RepoKlonlaCalistirParams): Promise<RepoKlonlaCalistirSonucu> {
    const kok = this.#s.klonKoku?.() ?? null;
    if (kok === null) return { durum: 'klon_hatasi', yerelYol: null, yeniKlon: false, hata: 'Klon kökü yapılandırılmamış' };
    const git = this.#s.gitCalistir ?? varsayilanCalistirici(
      surecOrtami(this.#s.ortam ?? process.env, { ek: { GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' } }), 600_000);
    const k = await klonla({ repo: p.repo, klonKoku: kok, calistir: git, ...(p.hedefAd !== undefined ? { hedefAd: p.hedefAd } : {}) });
    if (k.durum === 'cakisma') return { durum: 'cakisma', yerelYol: k.yol, yeniKlon: false, oneriAd: k.oneriAd, cakismaNedeni: k.neden };
    if (k.durum === 'klon_hatasi') return { durum: 'klon_hatasi', yerelYol: null, yeniKlon: false, hata: k.hata.slice(0, 500) };

    this.#envantereYaz(p.repo, k.yol);
    const b = await this.#bilgi(p.projeId, true, k.yol);
    const temel = { yerelYol: k.yol, yeniKlon: k.yeniKlon };
    const profil = p.profilId !== undefined ? b.profiller.find(x => x.id === p.profilId) : b.profiller.find(x => x.port !== undefined) ?? b.profiller[0];
    if (profil === undefined) return { durum: 'profil_yok', ...temel };
    const kurulum = await kurulumDenetle(join(k.yol, profil.cwd ?? '.'), k.yol, b.paketYoneticisi);
    if (kurulum !== null) return { durum: 'kurulum_gerekli', ...temel, kurulum };
    try {
      return { durum: 'calisiyor', ...temel, proc: await this.baslat(p.projeId, profil.id) };
    } catch (hata) {
      // Klon yerelde kalır; hata giderilip yeniden çalıştırılır (çift klon olmaz).
      return { durum: 'calistirma_hatasi', ...temel, hata: (hata instanceof Error ? hata.message : 'Başlatılamadı').slice(0, 500) };
    }
  }

  /**
   * Klon sonucu envantere yazılır (kusur 38): yeniden açılışta repo kartı `Yerel` görünür; YAML'da
   * olmayan repo kurum eşleme kartıyla YAML'a (yol + kurum) önerilir. Envanter hatası klonu bozmaz.
   */
  #envantereYaz(repo: string, yol: string): void {
    try {
      const r = this.#s.db.run("UPDATE repo_inventory SET local_path = ?, clone_state = 'local' WHERE normalized_full_name = ?",
        yol, repo.toLowerCase());
      if (r.changes === 0) new EnvanterDeposu(this.#s.db).tohumIceAktar([{ fullName: repo, roles: [], suggestedState: 'aktif', localPath: yol }]);
    } catch {
      // envanter tablosu yoksa ÇALIŞTIR etkilenmez
    }
  }

  /** M13 `/çalıştır` (plan §21.4): profil var mı, klon/kurulum/önkoşul gerekiyor mu. Yalnız okur. */
  async uzaktanHazirlik(projeId: string, profilId: string): Promise<{
    durum: 'hazir' | 'yerelde_degil' | 'profil_yok' | 'kurulum_gerekli' | 'onkosul'; profil?: CalistirProfili;
    /** Profil dizinindeki package.json betikleri (beyaz liste gövde denetimi için); yoksa null. */
    betikler?: Readonly<Record<string, string>> | null;
    /** Denetlenen sabit başlatma planı: `baslat`'a geçer, kuyrukta yeniden karşılaştırılır. */
    plan?: BaslatmaPlani;
  }> {
    const b = await this.#bilgi(projeId, false).catch(() => null);
    if (b === null || !existsSync(b.kok)) return { durum: 'yerelde_degil' };
    const profil = b.profiller.find(p => p.id === profilId);
    if (profil === undefined) return { durum: 'profil_yok' };
    const dizin = join(b.kok, profil.cwd ?? '.');
    const betikler = (await paketJsonOku(dizin))?.scripts ?? null;
    // Önkoşullu profil de sabit plan taşır: telefondan yürümez ama masaüstü kartından onaylanabilir.
    const plan = baslatmaPlani(b.kok, profil, betikler);
    if ((profil.onkosul?.length ?? 0) > 0) return { durum: 'onkosul', profil, betikler, plan };
    const kurulum = await kurulumDenetle(dizin, b.kok, b.paketYoneticisi);
    return { durum: kurulum === null ? 'hazir' : 'kurulum_gerekli', profil, betikler, plan };
  }

  /** M13 compose port eşlemesi (plan §5.2): `docker compose ps` ile gerçek yayın portları, salt okuma. */
  async composePortlari(procId: string): Promise<CalistirComposePortlariSonucu> {
    const d = this.yonetici.durum(procId);
    if (d === null) throw new CalistirHatasi('bulunamadi', 'Süreç kaydı yok');
    const b = await this.#bilgi(d.projeId, false).catch(() => null);
    const profil = b?.profiller.find(p => p.id === d.profilId);
    const observedAt = Date.now();
    if (b === null || profil?.tur !== 'docker-compose') return { procId, durum: 'compose_degil', eslemeler: [], observedAt };
    const kabuk = this.#s.kabukCalistir ?? varsayilanCalistirici(surecOrtami(this.#s.ortam ?? process.env), 20_000);
    const eslemeler = await composeCalisanPortlari(kabuk, b.kok, profil);
    return { procId, durum: eslemeler === null ? 'okunamadi' : 'okundu', eslemeler: eslemeler ?? [], observedAt };
  }

  sahiplen(): Promise<number> {
    return this.yonetici.sahiplen();
  }

  kapat(): void {
    this.yonetici.kapat();
  }
}

/**
 * Kuyruk içi uzaktan denetim (bulgu 2): yetki, plan (kök/cwd/komut/betik özeti) ve beyaz liste
 * başlatmadan hemen önce yeniden doğrulanır; biri tutmazsa başlatma yerine masaüstü kartı.
 */
async function uzaktanYenidenDogrula(kok: string, profil: CalistirProfili, u: UzaktanDogrulama): Promise<void> {
  const betikler = (await paketJsonOku(join(kok, profil.cwd ?? '.')))?.scripts ?? null;
  const beyazListe = u.masaustuOnayi === true || uzaktanGuvenliMi(profil.komut, betikler);
  if (!u.yetkiVar() || !planlarAyni(baslatmaPlani(kok, profil, betikler), u.plan) || !beyazListe) {
    throw new CalistirHatasi('plan_degisti', 'Uzaktan başlatma planı değişti; masaüstü onayı gerekiyor');
  }
}

/**
 * Bağımlılık/.env denetimi: kurulum gerekiyorsa görünen ayrı adım döner (otomatik kurulum yok).
 * `.env` içeriği okunmaz; yalnız varlığına bakılır.
 */
export async function kurulumDenetle(dizin: string, kok: string, pm: PaketYoneticisi | null): Promise<{ komut: string; nedenler: string[] } | null> {
  const nedenler: string[] = [];
  const paket = await paketJsonOku(dizin);
  const bagimlilikEksik = paket !== null && paket.bagimliliklar.size > 0
    && !existsSync(join(dizin, 'node_modules')) && !existsSync(join(kok, 'node_modules'));
  if (bagimlilikEksik) nedenler.push('Bağımlılıklar kurulu değil (node_modules yok)');
  for (const d of new Set([dizin, kok])) {
    const ornek = ['.env.example', '.env.sample', '.env.template'].find(a => existsSync(join(d, a)));
    if (ornek !== undefined && !existsSync(join(d, '.env')) && !existsSync(join(d, '.env.local'))) {
      nedenler.push(`.env eksik (${ornek} var)`);
    }
  }
  if (nedenler.length === 0) return null;
  return { komut: bagimlilikEksik ? `${pm ?? 'npm'} install` : '.env dosyasını örnekten oluştur', nedenler };
}
