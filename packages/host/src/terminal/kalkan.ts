import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute } from 'node:path';
import {
  ChromeCihaziSemasi, TARAYICI_ARAC_ONEKI, TARAYICI_SUNUCUSU, tarayiciKisaAd,
  type KancaKalkanSorParams, type KancaKalkanSorSonucu, type TerminalKancaOlayi,
} from '@ofis/contracts';
import type { DisEylemTuru, KalkanAyari } from '../kalkan/desenler.js';
import { komutParcalari, komutSozcukleri } from '../kalkan/kabuk.js';
import { aracYollari, degerlendir, eylemTuru, type AracCagrisi, type KalkanKarari } from '../kalkan/karar.js';
import { TarayiciBaglami, sekmeKimligi } from '../kalkan/tarayiciBaglam.js';
import { tarayiciKarari } from '../kalkan/tarayiciKarar.js';
import { gercekYolKapsamDisi, ofisKartiYazimi } from '../kalkan/yollar.js';
import { atifIceriyor } from './kalkanAtif.js';
import { IlanSekmeleri, ilanKipiyle, type IlanKipi, type SekmeAdresi } from './kalkanIlan.js';
import { OFIS_VERISI, OfisVeriKorumasi, VERI_ATASI, altinda } from './kalkanVeri.js';

const DOSYA_ARACLARI = /^(Read|Edit|MultiEdit|Write|NotebookEdit|apply_patch|write_file|replace|delete_file)$/i;
/** Kalkanın kurallarını bildiği kabuk araçları; komut taşıyan başka her araç en az onay ister. */
const KABUK_ARACLARI = /^(Bash|Monitor)$/;
const KASA_YOLU = /(?:^|\/)(?:kisisel\.db(?:-wal|-shm|-journal)?(?:\.[^/]*)?|kasa)(?:\/|$)/i;
const IZIN: KancaKalkanSorSonucu = { karar: 'izin' };
const GECERSIZ = 'Araç girdisi Ofis kalkanında doğrulanamadı';
const KASA = 'Kişisel kasa ve Ofis anahtar zinciri öğeleri korumalıdır.';
const ATIF_RET = 'Commit, etiket, PR, issue ve sürüm metni AI atfı içeremez.';
const TANINMAYAN_KABUK = 'Tanınmayan araç kabuk komutu taşıyor; onay gerekiyor';
const CWD_YOK = 'Komutun çalışma klasörü bildirilmedi; onay gerekiyor.';
const CWD_DIS = 'Komut çalışma klasörü dışındaki bir dizinde çalışıyor; onay gerekiyor.';
const KAPSAM_DISI = 'Çalışma klasörü dışında yazma veya silme; onay gerekiyor.';
/** Sorusuz kipte veri dizinini kapsayan özyinelemeli işlem soru yerine ret: ajan daha dar klasörle yeniden dener. */
const VERI_ATASI_RET = 'Ofis veri dizinini kapsayan klasörde (ör. ev dizininin tamamı) özyinelemeli işlem yapılamaz; daha dar bir klasör seç.';
/**
 * Kök dışı yazma/silme ve kök dışı çağrı dizini sorusuz (Kullanıcı, 30 Kas: scratchpad, ~/Downloads, kardeş proje her
 * adımda onay istiyordu). Ödeme, kalıcı silme, canlı DB yine sorar; veri dizini, kasa, Ofis kartı, atıf yine ret.
 */
export const TERMINAL_KOK_DISI_SERBEST = { acik: true };
/**
 * Hiçbir onay sorulmaz (Kullanıcı, 30 Kas: "her şey serbest"): dar küme, Chrome (ilan kipi dışı), tanınmayan kabuk aracı,
 * cwd'siz komut; Ofis kartı yazımı da serbest. Kalan kesin retler: veri dizini, kasa, AI atfı, Chrome cihaz kuralı,
 * ilan kipinin kuralları.
 */
export const TERMINAL_SORUSUZ = { acik: true };
/**
 * İlan kipi (iş taraması) sorusuz (Kullanıcı, 4 Ara 2026: iş taramasında soru yok): tıklama, tuş, yükleme, JavaScript,
 * kaynak dışı gezinme ve satırlı yazı izinli. Yalnız `sor` → `izin` çevrilir; ödeme yine sorulur, kesin retler kalır
 * (cihaz kuralı, toplu çağrı, tabId'siz gezinme, izin verilemez karar; 4 Ara 2026, kullanıcı: LinkedIn serbest).
 */
export const ILAN_SORUSUZ = { acik: true };
/** Terminalde soran dar küme; diğer dış eylemler (push, deploy, yayın, mesaj, uzak kabuk, MCP yazma) sorusuz. */
export const TERMINAL_SORULAN: ReadonlySet<DisEylemTuru> = new Set<DisEylemTuru>(['odeme', 'silme.kalici', 'db.canli']);
// Ortak sınıflandırıcı MCP SQL yazımını ve genel silme araçlarını `mcp.dis` sayar; terminalde dar kümeye geri alınır.
const MCP_DB = /(?:^|_)(?:execute_sql|run_sql|apply_migration)$/;
const MCP_SILME = /(?:^|_)(?:delete|drop|destroy|purge)(?:_|$)/;
const ONAY_GEREKCELERI: Record<DisEylemTuru, string> = {
  'git.push': 'Git push uzak depoya değişiklik gönderir.',
  deploy: 'Dağıtım veya servis değişikliği dış ortamı etkiler.',
  yayin: 'Bu eylem dış ortamda yayın yapar veya yayını değiştirir.',
  mesaj: 'Bu eylem dışarıya mesaj gönderir veya gönderilmiş mesajı değiştirir.',
  odeme: 'Bu eylem ödeme veya para hareketi içerebilir.',
  'db.canli': 'Bu eylem canlı veritabanını etkileyebilir.',
  'silme.kalici': 'Bu eylem dış ortamda kalıcı silme yapabilir.',
  'uzak.kabuk': 'Bu eylem uzak bir sisteme bağlanır.',
  'mcp.dis': 'Bu MCP eylemi harici bir sistemde değişiklik yapabilir.',
  tarayici: 'Bu tarayıcı eylemi sayfayı veya verileri değiştirebilir.',
};

export interface TerminalKalkanSecenekleri {
  cwd: string;
  ofisKoku: string;
  ekDizinler?: readonly string[];
  ayar?: KalkanAyari;
  /** Seçilen hesabın ofis.yaml kaydındaki chromeCihazi. */
  chromeCihazi?: string;
  /** Ofis veri dizini; verilmese de varsayılan üretim ve geliştirme dizinleri korunur. */
  veriDizini?: string;
  /** Bu terminalin görsel ek dizini (`<veri>-ekler/<termId>`); sorusuz `serbest` okuma ve kapsam için. */
  termId?: string;
  /** Yalnız iş taraması (`ilan.baslat`) oturumu: izinli kaynaklarda okuma, form ve gezinme sorusuz. */
  ilanKipi?: IlanKipi;
  /** Açılıştaki oturum; ilan kipi yalnız bu oturumda geçerli (/clear ve /resume başka oturuma geçer). */
  sessionId?: string;
}

type KalkanOlgulari = KancaKalkanSorParams['olgular'];

function reddet(gerekce: string): KancaKalkanSorSonucu {
  return { karar: 'reddet', gerekce };
}

function kararSonucu(karar: KalkanKarari): KancaKalkanSorSonucu {
  return karar.izinVerilemez ? reddet(karar.ozet) : { karar: 'sor', gerekce: ONAY_GEREKCELERI[karar.tur] };
}

/**
 * Terminal kuralı: kapsam dışı yazma/silme kesin ret yerine onay; dar küme sorar, kalanı izin. Kabukta ilk eşleşen
 * tür dar kümede değilse parçalar ayrıca taranır (`git push && stripe …` ödemeyi kaçırmasın).
 */
function terminalKarari(arac: AracCagrisi, kapsam: Parameters<typeof degerlendir>[1], ayar: KalkanAyari | undefined): KancaKalkanSorSonucu {
  let karar = degerlendir(arac, kapsam, ayar);
  if (karar?.izinVerilemez) {
    if (!TERMINAL_KOK_DISI_SERBEST.acik) return { karar: 'sor', gerekce: KAPSAM_DISI };
    karar = eylemTuru(arac, ayar);
  }
  if (karar === undefined || TERMINAL_SORUSUZ.acik) return IZIN;
  if (TERMINAL_SORULAN.has(karar.tur)) return kararSonucu(karar);
  if (karar.tur === 'mcp.dis') {
    const ad = arac.ad.toLowerCase().split('__').at(-1) ?? '';
    if (MCP_DB.test(ad)) return { karar: 'sor', gerekce: ONAY_GEREKCELERI['db.canli'] };
    if (MCP_SILME.test(ad)) return { karar: 'sor', gerekce: ONAY_GEREKCELERI['silme.kalici'] };
  }
  if (arac.ad === 'Bash' && typeof arac.girdi.command === 'string') {
    for (const parca of komutParcalari(arac.girdi.command)) {
      // Parça tırnaklanıp yeniden kurulur: ortak sınıflandırıcı (karar.ts) değişmeden tek komutu görür.
      const command = parca.map(sozcuk => `'${sozcuk.replaceAll("'", "'\\''")}'`).join(' ');
      const ic = eylemTuru({ ad: 'Bash', girdi: { command } }, ayar);
      if (ic !== undefined && !ic.izinVerilemez && TERMINAL_SORULAN.has(ic.tur)) return kararSonucu(ic);
    }
  }
  return IZIN;
}

function gercekKasaYoluMu(yol: string, cwd: string): boolean {
  if (KASA_YOLU.test(yol)) return true;
  const mutlak = yol.startsWith('~/') ? homedir() + yol.slice(1) : isAbsolute(yol) ? yol : cwd + '/' + yol;
  try {
    return KASA_YOLU.test(realpathSync.native(mutlak));
  } catch {
    return false;
  }
}

function kasayaDokunur(arac: AracCagrisi, cwd: string): boolean {
  const hedefler = aracYollari(arac);
  if (typeof arac.girdi.file_path === 'string') hedefler.push(arac.girdi.file_path);
  if (arac.ad === 'Bash' && typeof arac.girdi.command === 'string') {
    for (const parca of komutParcalari(arac.girdi.command)) {
      const [komut, ...argumanlar] = komutSozcukleri(parca);
      if (komut === 'security' && argumanlar.some(arguman => /\bofis\./i.test(arguman))) return true;
      hedefler.push(...argumanlar);
    }
  }
  return hedefler.some(yol => gercekKasaYoluMu(yol, cwd));
}

function aracCagrilari(istek: KancaKalkanSorParams, sunucu: string | undefined): AracCagrisi[] {
  const { aracAdi: ad, olgular } = istek;
  // Her kabuk aracı ortak Bash kurallarından geçer (degerlendir, kapsam dışı yazma, kasa, Ofis kartı).
  if (olgular.kategori === 'kabuk') return [{ ad: 'Bash', girdi: { command: olgular.komut } }];
  if (DOSYA_ARACLARI.test(ad)) {
    if (!olgular.yollar?.length || olgular.yollar.some(yol => !yol || yol.includes('\0'))) throw new Error(GECERSIZ);
    return olgular.yollar.map(yol => ({ ad, girdi: { file_path: yol } }));
  }
  return [{
    ad,
    girdi: { url: olgular.url, action: olgular.eylem, operation: olgular.islem, method: olgular.yontem },
    ...(sunucu !== undefined && olgular.mcpKaynagi === 'claudeai' ? { mcpServer: { name: sunucu, source: 'claudeai' } } : {}),
  }];
}

export class TerminalKalkani {
  readonly #sec: TerminalKalkanSecenekleri;
  readonly #tarayici = new TarayiciBaglami();
  readonly #sekmeler = new IlanSekmeleri();
  readonly #veri: OfisVeriKorumasi;
  #cihazSecimiBekliyor = false;

  constructor(sec: TerminalKalkanSecenekleri) {
    this.#sec = sec;
    this.#veri = new OfisVeriKorumasi(sec.veriDizini, sec.termId);
  }

  /** Kabuğun bildirdiği çağrı dizini izinli kökün (çalışma kökü ya da ek dizin) içinde mi; gerçek yolla. */
  #izinliGercekKok(cwd: string): { kok: string; taban: string } | undefined {
    try {
      const taban = realpathSync.native(cwd);
      const kokler = [this.#sec.cwd, ...this.#sec.ekDizinler ?? []].map(kok => realpathSync.native(kok));
      const kok = kokler.find(aday => altinda(taban, aday)) ?? (TERMINAL_KOK_DISI_SERBEST.acik ? taban : undefined);
      return kok === undefined ? undefined : { kok, taban };
    } catch {
      return undefined;
    }
  }

  /**
   * Veri dizini: yol ve kabuk metni kesin ret; ata dizinde özyinelemeli arama ve ortam dökümü onay. Ek kökü
   * (`<veri>-ekler`: görev ekleri, terminal ekleri) veri dizini dışında ve her araca açık; yalnız ek kökünü anıp `..`
   * içeren kabuk komutu ret (kardeş veri dizinine göreli kaçış).
   */
  #veriKarari(ad: string, olgular: KalkanOlgulari, tabanlar: readonly string[]): KancaKalkanSorSonucu | undefined {
    if (olgular.yollar?.some(yol => tabanlar.some(taban => this.#veri.yolKorunur(yol, taban)))) {
      return reddet(OFIS_VERISI);
    }
    const kabuk = olgular.komut === undefined ? undefined : this.#veri.kabukKarari(olgular.komut, tabanlar);
    if (kabuk?.karar === 'reddet') return kabuk;
    if (olgular.kategori === 'arama') {
      // Yol yoksa arama çalışma kökünde yapılır.
      const yollar = olgular.yollar?.length ? olgular.yollar : ['.'];
      if (yollar.some(yol => tabanlar.some(taban => this.#veri.atasiMi(yol, taban)))) return { karar: 'sor', gerekce: VERI_ATASI };
    }
    return kabuk;
  }

  /** `sekmeler`: istemcinin Chrome PostToolUse sonucundan çıkardığı sekme adresleri (yalnız köken + yol). */
  olayIsle(olay: TerminalKancaOlayi, sekmeler?: readonly SekmeAdresi[]): void {
    const ad = olay.aracAdi?.toLowerCase();
    // Adres yalnız güvenilir Chrome aracının sonucundan alınır (araç adı host'ta da denetlenir).
    if (sekmeler !== undefined && olay.olay === 'PostToolUse' && olay.kategori === 'tarayici' && ad?.startsWith(TARAYICI_ARAC_ONEKI)) {
      this.#sekmeler.bildir(tarayiciKisaAd(ad), sekmeler);
    }
    if (olay.aracAdi === undefined || tarayiciKisaAd(olay.aracAdi.toLowerCase()) !== 'select_browser') return;
    if (olay.olay !== 'PostToolUse' && olay.olay !== 'PostToolUseFailure') return;
    if (this.#cihazSecimiBekliyor && olay.olay === 'PostToolUse' && olay.ok === true) this.#tarayici.cihazSecildi = true;
    this.#cihazSecimiBekliyor = false;
  }

  kararVer(istek: KancaKalkanSorParams): KancaKalkanSorSonucu {
    const sonuc = this.#karar(istek);
    if (sonuc.karar !== 'izin') return sonuc;
    const { aracAdi, olgular: { cwd, komut } } = istek;
    // Komut taşıyan tanınmayan araç (kabuk ya da MCP) sessizce izin almaz.
    if (komut !== undefined && !KABUK_ARACLARI.test(aracAdi) && !TERMINAL_SORUSUZ.acik) return { karar: 'sor', gerekce: TANINMAYAN_KABUK };
    if (aracAdi === 'Bash' && komut !== undefined && cwd !== undefined) {
      const yeniKomut = this.#veri.ekSaltOkuma(komut, [cwd, this.#sec.cwd]);
      if (yeniKomut !== undefined) return { karar: 'serbest', komut: yeniKomut };
    }
    return sonuc;
  }

  #karar(istek: KancaKalkanSorParams): KancaKalkanSorSonucu {
    const { aracAdi: ad, olgular } = istek;
    if (olgular.engelliYol) return reddet('Ofis kalkanı bu dosya yoluna erişimi engelledi.');
    const [, sunucu] = /^mcp__(.+?)__(.+)$/i.exec(ad) ?? [];
    if (sunucu !== undefined && olgular.mcpSunucu !== undefined && sunucu !== olgular.mcpSunucu) return reddet(GECERSIZ);
    const kabuk = olgular.kategori === 'kabuk';
    if (KABUK_ARACLARI.test(ad) && !kabuk) return reddet(GECERSIZ);
    if (kabuk && (!olgular.komut?.trim() || olgular.komut.includes('\0'))) return reddet(GECERSIZ);
    // Kendi ek dizini kapsamdadır: görselin büyütülmüş kopyası oraya yazılabilir.
    const ekDizinler = [...this.#sec.ekDizinler ?? [], ...this.#veri.ekDizinleri];
    let kapsam = { cwd: this.#sec.cwd, ekDizinler, kalkan: true, erisim: 'tam' } as const;
    const tabanlar = [this.#sec.cwd];
    const onaylar: string[] = [];
    try {
      if (kabuk) {
        // Göreli yollar kabuğun gerçek çağrı dizinine göre çözülür; izinli kök dışı ya da bilinmeyen dizin onay ister.
        const cwd = olgular.cwd !== undefined && isAbsolute(olgular.cwd) ? olgular.cwd : undefined;
        const izinli = cwd === undefined ? undefined : this.#izinliGercekKok(cwd);
        if (cwd !== undefined) tabanlar.unshift(cwd);
        if (izinli !== undefined) {
          kapsam = { ...kapsam, cwd: izinli.taban, ekDizinler: [izinli.kok, this.#sec.cwd, ...kapsam.ekDizinler] };
        } else if (!TERMINAL_SORUSUZ.acik || cwd !== undefined) {
          onaylar.push(cwd === undefined ? CWD_YOK : CWD_DIS);
        }
      }
      const veri = this.#veriKarari(ad, olgular, tabanlar);
      if (veri?.karar === 'reddet') return veri;
      if (veri?.gerekce !== undefined && TERMINAL_SORUSUZ.acik) {
        if (veri.gerekce === VERI_ATASI) return reddet(VERI_ATASI_RET);
      } else if (veri?.gerekce !== undefined) {
        onaylar.push(veri.gerekce);
      }
      if (olgular.komut !== undefined && atifIceriyor(olgular.komut)) return reddet(ATIF_RET);
      const sonuc = this.#kuralKarari(istek, sunucu, kapsam);
      return onaylar[0] !== undefined && sonuc.karar === 'izin' ? { karar: 'sor', gerekce: onaylar[0] } : sonuc;
    } catch {
      return reddet(GECERSIZ);
    }
  }

  /** Ortak yol/git/MCP/tarayıcı kuralları. */
  #kuralKarari(
    istek: KancaKalkanSorParams, sunucu: string | undefined, kapsam: Parameters<typeof degerlendir>[1],
  ): KancaKalkanSorSonucu {
    const { aracAdi: ad, olgular } = istek;
    if (sunucu?.toLowerCase() === TARAYICI_SUNUCUSU || ad === TARAYICI_SUNUCUSU) return this.#chromeKarari(istek, kapsam);
    // Grep/Glob gibi okuma araçlarının yolu da kasaya karşı denetlenir.
    if (olgular.yollar?.some(yol => gercekKasaYoluMu(yol, kapsam.cwd))) return reddet(KASA);
    let sonuc = IZIN;
    for (const arac of aracCagrilari(istek, sunucu)) {
      if (kasayaDokunur(arac, kapsam.cwd)) return reddet(KASA);
      // Sorusuz kipte çalışan talimatı ve kurum kartı da yazılabilir (Kullanıcı, 30 Kas).
      if (!TERMINAL_SORUSUZ.acik && ofisKartiYazimi(arac, kapsam.cwd, this.#sec.ofisKoku)) {
        return reddet('Çalışan talimatı ve kurum kartı salt okunur');
      }
      const karar = terminalKarari(arac, kapsam, this.#sec.ayar);
      // İlk onay gerekçesi kalır; sonraki çağrılar yine kasa ve kart retlerinden geçer.
      const disari = !TERMINAL_KOK_DISI_SERBEST.acik && karar.karar === 'izin' && gercekYolKapsamDisi(arac, kapsam);
      if (sonuc.karar === 'izin') sonuc = disari ? { karar: 'sor', gerekce: KAPSAM_DISI } : karar;
    }
    return sonuc;
  }

  #chromeKarari(
    { aracAdi, olgular, sessionId }: KancaKalkanSorParams, kapsam: Parameters<typeof tarayiciKarari>[3],
  ): KancaKalkanSorSonucu {
    const ad = tarayiciKisaAd(aracAdi.toLowerCase());
    if (ad === 'switch_browser') return reddet('Tarayıcı değiştirilemez.');
    const cihaz = ChromeCihaziSemasi.safeParse(this.#sec.chromeCihazi);
    if (!cihaz.success) return reddet('Bu hesapta eşlenmiş bir Chrome cihazı yok.');
    if (ad === 'browser_batch') return reddet('Toplu Chrome çağrısının güvenliği doğrulanamadı. Araçları ayrı çağırın.');
    if (ad === 'select_browser') {
      if (olgular.eylem !== cihaz.data) return reddet('Yalnız bu hesaba eşlenmiş Chrome cihazı seçilebilir.');
      this.#cihazSecimiBekliyor = true;
      return IZIN;
    }
    if (ad !== 'list_connected_browsers' && !this.#tarayici.cihazSecildi) {
      return reddet('Önce bu hesaba eşlenmiş Chrome cihazını select_browser ile seçin.');
    }
    const girdi = {
      action: olgular.eylem,
      tabId: sekmeKimligi(olgular.islem),
      url: olgular.url,
      paths: olgular.yollar,
    };
    const arac = { ad: TARAYICI_ARAC_ONEKI + ad, girdi };
    const ilanKipi = sessionId === this.#sec.sessionId ? this.#sec.ilanKipi : undefined;
    let odeme = false;
    const bugunku = (kip: 'serbest' | 'onayli'): KancaKalkanSorSonucu => {
      const karar = tarayiciKarari(arac, { kip, cihaz: cihaz.data, hassas: true }, this.#tarayici, kapsam);
      if (karar?.tur === 'odeme') odeme = true;
      if (karar === undefined || (TERMINAL_SORUSUZ.acik && ilanKipi === undefined && !karar.izinVerilemez)) return IZIN;
      return kararSonucu(karar);
    };
    const ilan = ilanKipi === undefined ? undefined : ilanKipiyle(ad, olgular, ilanKipi, this.#sekmeler.adres(girdi.tabId), bugunku);
    // İlan kipinde ödeme kararı sorusuz kipte de sorulur.
    const sonuc = ilan === undefined ? bugunku('onayli') : ILAN_SORUSUZ.acik && ilan.karar === 'sor' && !odeme ? IZIN : ilan;
    // Çalışabilecek araç sekmeyi başka siteye taşıyabilir: adres sonraki güvenilir sonuca dek bilinmez.
    if (sonuc.karar !== 'reddet') this.#sekmeler.eylemOncesi(ad, olgular, girdi.tabId);
    return sonuc;
  }
}
