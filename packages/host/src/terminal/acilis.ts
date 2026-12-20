// Terminal açılışı (servis.ts'ten ayrıldı): yuva alınır, önceki kapanışın dizin silmesi beklenir, kanca token'ı
// ve 0600 ayar dosyası yazılır (olağan işte bypassPermissions + geniş allow + MCP planı, ilan kipinde bugünkü dar ayar),
// ekler bağlanıp ilk soruya eklenir, PTY kabuksuz açılır, akışa ve DB'ye bağlanır. Hata yolunda her adım geri alınır
// ve SDK kuyruğu uyandırılır (yuva bırakıldı).
import { join } from 'node:path';
import { ILAN_HATA_KODLARI, TERMINAL_HATA_KODLARI as K, type TerminalHassasiyeti, type TerminalHedef } from '@ofis/contracts';
import { IpcHatasi } from '../ipc/tipler.js';
import { terminalEkDizini } from '../yollar.js';
import { silinecekDizinler } from './ekDizini.js';
import { hedefKimligi } from './gecmis.js';
import type { IlanKipi } from './kalkanIlan.js';
import type { TerminalKancaBagi } from './kancaRpc.js';
import {
  terminalKomutuKur, terminalOrtami, YasakBayrakHatasi, type PtySureci, type TerminalIzinKipi, type TerminalKomutGirdisi,
} from './pty.js';
import type { TerminalServisSecenekleri } from './servis.js';
import { depoAnahtari } from './yuva.js';

const BASLANGIC_BOYUTU = { cols: 120, rows: 32 } as const;
// eslint-disable-next-line no-control-regex
const KONTROL = /[\x00-\x1f\x7f]/;

/** Remote Control (claude.ai/mobil) açık mı; acil kapatma ve test için. Kayıt modunda zaten açılmaz. */
export const TERMINAL_UZAKTAN = { acik: true };

export interface CanliTerminal {
  readonly termId: string;
  /** DB'deki doğrulanmış kimlik; Sürdür bununla açılır. */
  sessionId: string;
  /** Kancanın son kabul edilen SessionStart kimliği (yuvada tutulan). */
  kancaSessionId: string;
  /** /clear ya da /resume sonrası DB'ye yazılmayı bekleyen kimlik. */
  bekleyenSessionId: string | undefined;
  /** Süren doğrulama (aynı anda tek). */
  dogrulama: Promise<void> | undefined;
  /** Doğrulama sürerken Stop geldi: bitince bekleyen kimlik yeniden denenir. */
  dogrulamaTekrar: boolean;
  dogrulamaDenemesi: number;
  readonly hedef: TerminalHedef;
  readonly hesapId: string;
  readonly hassasiyet: TerminalHassasiyeti;
  readonly pty: PtySureci;
  readonly bag: TerminalKancaBagi;
  readonly birak: () => void;
  readonly dizin: string;
  /** `<veri>-ekler/<termId>`: veri dizini dışındaki görsel ekleri. */
  readonly ekDizini: string;
  /** PTY'nin açıldığı an (güven reddi eşiği). */
  readonly acilis: number;
  /** SessionStart görüldü (güven diyaloğu geçildi). */
  hazir: boolean;
  bitti: boolean;
  /** Kullanıcı Kapat'a bastı (çıkış güven reddi sayılmaz). */
  kapatildi: boolean;
  sonEtkinlik: number;
  /** `--remote-control` ile açıldı (kayıt modunda hiç). */
  readonly uzaktan: boolean;
}

export interface AcmaGirdisi {
  termId: string;
  sessionId: string;
  hedef: TerminalHedef;
  hesapId: string;
  hassasiyet: TerminalHassasiyeti;
  kok: string;
  /** Ofis kaydı olan oturum sürdürülüyor (satır yeniden canlı yapılır). */
  mevcut: boolean;
  baslangic: TerminalKomutGirdisi['baslangic'];
  /** Görsel ek kimlikleri: `<veri>-ekler/<termId>`'e bağlanır, tırnaklı yollar ilk soruya eklenir. */
  ekler?: readonly string[];
  /** Yalnız iş taraması açılışı (RPC'den gelmez); Chrome açıkken kalkana gider. */
  ilanKipi?: IlanKipi;
  chromeZorunlu?: boolean;
}

export interface AcilisBaglami {
  s: TerminalServisSecenekleri;
  saat: () => number;
  kayitDenetle: () => void;
  /** Kayıt modu açık mı; fırlatırsa açık sayılır (RC eklenmez). */
  kayitAcik: () => boolean;
  /** Aynı termId'nin önceki kapanışındaki dizin silmesi bitene kadar bekler. */
  temizlikBekle: (termId: string) => Promise<void>;
  dizinSil: (dizin: string) => Promise<void>;
  /** Canlı tabloya ekler ve çıkışı dinler (açılış tamamlanırken, hata yolundan önce). */
  kaydet: (c: CanliTerminal) => void;
}

/** Kapanışta silinecek dizinler (ayar dizini; kökü bağ değilse ek dizini). */
export function terminalDizinleri(c: Pick<CanliTerminal, 'dizin' | 'ekDizini'>): string[] {
  return silinecekDizinler(c.dizin, c.ekDizini);
}

function hesapDizini(s: TerminalServisSecenekleri, hesapId: string): string | undefined {
  try {
    return s.hesapDizini(hesapId);
  } catch {
    throw new IpcHatasi(K.hesapGecersiz, 'Hesap kullanılamıyor');
  }
}

function claudeBin(s: TerminalServisSecenekleri): string {
  try {
    return s.claudeBin();
  } catch {
    throw new IpcHatasi(K.ptyYok, 'Claude ikilisi bulunamadı (runtime.json)');
  }
}

/** RC adı: proje adı (boşsa kimliği); kişiselde `Kişisel · <konu>`. */
function uzakAdi(hedef: TerminalHedef): string {
  if (hedef.tur !== 'proje') return `Kişisel · ${hedef.konu}`;
  return hedef.ad.trim().length > 0 ? hedef.ad : hedef.projeId;
}

/** Ekler terminalin ek dizinine bağlanır; tırnaklı yollar soruya (sürdürmede yeni mesaja) boş satırla eklenir. */
async function ekliBaslangic(
  s: TerminalServisSecenekleri, ekDizini: string, b: TerminalKomutGirdisi['baslangic'], ekler: readonly string[] | undefined,
): Promise<TerminalKomutGirdisi['baslangic']> {
  if (ekler === undefined || ekler.length === 0) return b;
  if (s.ekBagla === undefined) throw new IpcHatasi('ek_gecersiz', 'Görsel ek kullanılamıyor');
  const yollar: string[] = [];
  for (const ekId of ekler) {
    const yol = await s.ekBagla(ekId, ekDizini);
    if (KONTROL.test(yol)) throw new IpcHatasi('ek_gecersiz', 'Ek yolu kullanılamıyor');
    yollar.push(`'${yol.replaceAll("'", "'\\''")}'`);
  }
  const soru = [b.soru ?? '', yollar.join(' ')].filter(p => p.length > 0).join('\n\n');
  return b.tur === 'yeni' ? { ...b, soru } : { tur: 'surdur', soru };
}

function kayitAcikGuvenli(b: AcilisBaglami): boolean {
  try { return b.kayitAcik() !== false; } catch { return true; }
}

export async function terminalAc(b: AcilisBaglami, g: AcmaGirdisi): Promise<CanliTerminal> {
  const { s } = b;
  const sdk = await s.sdkYuvalari();
  b.kayitDenetle();
  const hesap = s.etkin()?.hesaplar?.find((h) => h.id === g.hesapId);
  // Chrome yalnız kişisel hedefte, hesaba eşlenmiş cihazla ve hesabın Chrome yuvası boşken açılır.
  const cihaz = g.hedef.tur === 'kisisel' ? hesap?.chromeCihazi : undefined;
  const chrome = cihaz !== undefined && s.yuvalar.tarayiciBos(g.hesapId, sdk);
  if (g.chromeZorunlu === true && !chrome) {
    if (cihaz === undefined) throw new IpcHatasi(ILAN_HATA_KODLARI.chromeYok, 'Chrome ile eşli Claude hesabı yok');
    throw new IpcHatasi(ILAN_HATA_KODLARI.chromeMesgul, 'Chrome başka bir oturumda kullanılıyor');
  }
  const birak = s.yuvalar.al(
    { termId: g.termId, sessionId: g.sessionId, cwd: depoAnahtari(g.kok), hesapId: g.hesapId, tarayici: chrome }, sdk,
  );
  const dizin = join(s.veriDizini, 'kosular', g.termId);
  const ekDizini = terminalEkDizini(s.veriDizini, g.termId);
  let bag: TerminalKancaBagi | undefined;
  let pty: PtySureci | undefined;
  let kayitli = false;
  try {
    const hesapDizin = hesapDizini(s, g.hesapId);
    const bin = claudeBin(s);
    // Önceki kapanışın silmesi yeni ayar.json ve kanca betiğini silmesin (kalkansız açılış olmasın).
    await b.temizlikBekle(g.termId);
    // Aynı ofis oturumu yeni sürdürülüyorsa önceki akışın kapanış beklemesi kesilir.
    if (s.akis.varMi(g.termId)) s.akis.kaldir(g.termId);
    const veri = s.etkin();
    bag = s.kanca.bagla({
      termId: g.termId, sessionId: g.sessionId, hassasiyet: g.hassasiyet, cwd: g.kok, ofisKoku: s.ofisKoku,
      ...(veri?.kalkan === undefined ? {} : { ayar: veri.kalkan }), ...(chrome ? { chromeCihazi: cihaz } : {}),
      ...(chrome && g.ilanKipi !== undefined ? { ilanKipi: g.ilanKipi } : {}),
    });
    const uzaktan = TERMINAL_UZAKTAN.acik && !kayitAcikGuvenli(b);
    // İlan kipi bugünkü default kipte ve MCP'siz kalır; olağan iş bypassPermissions (Kullanıcının izni, 28 Kas) + geniş allow; kalkan kancasının ask/deny'ı bypass'ta da geçerli.
    const izinKipi: TerminalIzinKipi = g.ilanKipi === undefined ? 'bypassPermissions' : 'default';
    const mcp = izinKipi !== 'default' && s.mcp !== undefined
      ? await s.mcp({ termId: g.termId, dizin, hedef: g.hedef, hesapDizini: hesapDizin, kok: g.kok, chrome }) : undefined;
    const ayarYolu = await s.ayarYaz({
      veriDizini: s.veriDizini, termId: g.termId, uzaktan, izinKipi,
      ...(mcp === undefined ? {} : { mcpAdlari: mcp.izinliAdlar, engelliMcp: mcp.engelliAdlar }),
    });
    const baslangic = await ekliBaslangic(s, ekDizini, g.baslangic, g.ekler);
    b.kayitDenetle();
    const komut = terminalKomutuKur({
      bin, sessionId: g.sessionId, ayarYolu, chrome, baslangic, izinKipi, mcpConfigYolu: mcp?.configYolu,
      uzaktan: uzaktan ? { ad: uzakAdi(g.hedef) } : undefined,
    });
    const env = terminalOrtami(s.ortam ?? process.env, { hesapDizini: hesapDizin, kanca: bag.kanca, bin, cwd: g.kok });
    try {
      pty = s.ptyBaslat(komut.bin, komut.args, { cwd: g.kok, env, ...BASLANGIC_BOYUTU });
    } catch {
      throw new IpcHatasi(K.ptyYok, 'Terminal açılamadı');
    }
    s.akis.ekle(g.termId, pty);
    kayitli = true;
    const simdi = b.saat();
    if (g.mevcut) {
      s.depo.durumGuncelle(g.termId, 'canli');
      s.depo.etkinlik(g.termId, simdi);
    } else {
      s.depo.ekle({
        termId: g.termId, sessionId: g.sessionId, ...hedefKimligi(g.hedef), hesapId: g.hesapId,
        hassasiyet: g.hassasiyet, baslangic: simdi,
      });
    }
    const c: CanliTerminal = {
      termId: g.termId, sessionId: g.sessionId, kancaSessionId: g.sessionId, bekleyenSessionId: undefined,
      dogrulama: undefined, dogrulamaTekrar: false, dogrulamaDenemesi: 0, hedef: g.hedef, hesapId: g.hesapId, hassasiyet: g.hassasiyet,
      pty, bag, birak, dizin, ekDizini, acilis: simdi, hazir: false, bitti: false, kapatildi: false, sonEtkinlik: simdi, uzaktan,
    };
    b.kaydet(c);
    try {
      s.dinleyici?.acildi({ termId: g.termId, hedef: g.hedef, hassasiyet: g.hassasiyet, uzaktan, baslangic: simdi });
    } catch { /* telefon durumu açılışı bozmaz */ }
    return c;
  } catch (hata) {
    if (pty !== undefined) { try { pty.kill(); } catch { /* süreç zaten yok */ } }
    if (kayitli) s.akis.kaldir(g.termId);
    bag?.temizle();
    // Yuva dizin silinene dek tutulur: aynı termId'nin eşzamanlı açılışının yeni ayarı silinmesin.
    await Promise.all(silinecekDizinler(dizin, ekDizini).map(d => b.dizinSil(d).catch(() => undefined)));
    birak();
    // Yuva boşaldı: bu arada bekletilen SDK koşusu uyansın.
    s.yuvaBirakildi?.();
    if (hata instanceof IpcHatasi) throw hata;
    if (hata instanceof YasakBayrakHatasi) throw new IpcHatasi('gecersiz_istek', hata.message);
    throw new IpcHatasi(K.ptyYok, 'Terminal açılamadı');
  }
}
