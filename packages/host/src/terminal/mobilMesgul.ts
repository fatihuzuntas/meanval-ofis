// Gömülü terminalin meşgul durumu (telefon için): açık araçlar, sıradaki mesajlar, Stop-kancası döngüsü, teslim
// sorunu. Saf: zamanlayıcı ve IO yok; mobilDurum.ts dönen etkiye göre sayaç kurar/iptal eder ve `yanitta`'yı yazar.
import type { TerminalKancaOlayi } from '@ofis/contracts';

/** Boşta yazılan mesaj için UserPromptSubmit bu süre içinde gelmezse teslim sorunu. */
export const TESLIM_BEKLEME_MS = 8_000;
/** Son kullanıcı girdisinden beri stop_hook_active ile gelen Stop sayısı bu eşikte döngü sayılır. */
export const DONGU_AKTIF_STOP = 2;
/** Araç olayı ya da kullanıcı girdisi olmadan art arda Stop sayısı bu eşikte döngü sayılır. */
export const DONGU_ARDISIK_STOP = 3;
/** Döngüde bu süre hiç kanca olayı gelmezse döngü bitmiş sayılır. */
export const DONGU_SESSIZLIK_MS = 90_000;
/** Açık araç telefona bu süreden sonra duyurulur. */
export const ACIK_ARAC_BILDIRIM_MS = 60_000;
/** Yalnız son olay anı ilerlediyse en çok bu aralıkta bir bildirim. */
export const SON_OLAY_BILDIRIM_MS = 60_000;
/** Bellekte tutulan açık araç üst sınırı (aşılırsa en eski düşer). */
export const ACIK_ARAC_EN_COK = 16;
/** Telefona giden sıra sayısı üst sınırı (protokol TERMINAL_SIRADA_EN_COK ile aynı). */
const SIRADA_EN_COK = 9;

export interface AcikArac { ad: string | undefined; baslangic: number }

export interface MesgulKaydi {
  sonOlay?: number;
  /** PreToolUse görülmüş, PostToolUse gelmemiş araçlar; en eski başta. */
  araclar: AcikArac[];
  /** Claude meşgulken Enter ile yazılmış, henüz işlenmemiş mesaj sayısı (0..9). */
  sirada: number;
  /** Boşta Enter yazıldı, UserPromptSubmit bekleniyor. */
  turBekleyen: boolean;
  /** Sıradaki Enter iş girişinden (teslimBekle('mesaj')) geliyor; teslim sayacı izli kurulur. */
  teslimIzli: boolean;
  aktifStop: number;
  ilerlemesizStop: number;
  dongude: boolean;
  teslimSorunu: boolean;
  /** İlk SessionStart görüldü, henüz tur yok: CLI girdi bekliyor, Enter boşta sayılır. */
  acilisBosta: boolean;
}

/** Terminalin olay anındaki hâli (mobilDurum'dan). */
export interface MesgulHal { hazir: boolean; onayda: boolean; yanitta: boolean }

/** mobilDurum'un uygulayacağı yan etkiler: `yanitta` yazımı, teslim sayacı (kur: izli/izsiz), döngü sessizlik sayacı. */
export interface MesgulEtki {
  yanitta?: boolean;
  teslim?: 'iptal' | { izli: boolean };
  dongu?: 'iptal' | 'kur';
}

export interface MesgulGorunum {
  sonOlay?: number;
  acikArac?: { ad: string; baslangic: number };
  sirada?: number;
  dongu?: true;
  teslimSorunu?: true;
}

export function bosMesgul(): MesgulKaydi {
  return {
    araclar: [], sirada: 0, turBekleyen: false, teslimIzli: false, aktifStop: 0, ilerlemesizStop: 0,
    dongude: false, teslimSorunu: false, acilisBosta: false,
  };
}

/** Telefona gidecek araç adı: MCP araçları tek ad, tanınmayan biçim 'Araç'. */
export function aracEtiketi(aracAdi: string | undefined): string {
  if (aracAdi === undefined) return 'Araç';
  if (/^mcp__/.test(aracAdi)) return 'MCP';
  return /^[A-Za-z0-9_.-]{1,40}$/.test(aracAdi) ? aracAdi : 'Araç';
}

export const mesgulMu = (h: MesgulHal): boolean => h.hazir && !h.onayda && !h.yanitta;
export const bostaMi = (h: MesgulHal): boolean => h.hazir && !h.onayda && h.yanitta;
/** Boşta ya da açılıştan beri tur görmemiş (promptsuz açılan terminal ilk Stop'a dek `yanitta` değildir). */
const girdiBekliyor = (m: MesgulKaydi, h: MesgulHal): boolean => bostaMi(h) || (m.acilisBosta && h.hazir && !h.onayda);

/** Telefon görünümü; açık araç yalnız ACIK_ARAC_BILDIRIM_MS'i doldurduysa. */
export function mesgulGorunumu(m: MesgulKaydi, an: number): MesgulGorunum {
  const eski = m.araclar[0];
  return {
    ...(m.sonOlay === undefined ? {} : { sonOlay: m.sonOlay }),
    ...(eski !== undefined && an - eski.baslangic >= ACIK_ARAC_BILDIRIM_MS
      ? { acikArac: { ad: aracEtiketi(eski.ad), baslangic: eski.baslangic } } : {}),
    ...(m.sirada > 0 ? { sirada: Math.min(m.sirada, SIRADA_EN_COK) } : {}),
    ...(m.dongude ? { dongu: true as const } : {}),
    ...(m.teslimSorunu ? { teslimSorunu: true as const } : {}),
  };
}

/** Bildirim karşılaştırması için görünen alanlar (sonOlay hariç). */
export function gorunumAnahtari(m: MesgulKaydi, an: number): string {
  const gorunen = mesgulGorunumu(m, an);
  delete gorunen.sonOlay;
  return JSON.stringify(gorunen);
}

function donguSifirla(m: MesgulKaydi): void {
  m.aktifStop = 0;
  m.ilerlemesizStop = 0;
  m.dongude = false;
}

/** Kanca olayı (SessionStart ve bayat SessionEnd mobilDurum'da elenir). */
export function mesgulOlay(m: MesgulKaydi, olay: TerminalKancaOlayi, an: number): MesgulEtki {
  m.sonOlay = an;
  switch (olay.olay) {
    case 'PreToolUse': {
      m.araclar.push({ ad: olay.aracAdi, baslangic: an });
      if (m.araclar.length > ACIK_ARAC_EN_COK) m.araclar.shift();
      m.ilerlemesizStop = 0;
      m.turBekleyen = false;
      m.acilisBosta = false;
      // Alarmdan sonra tur ilerliyor (ör. Stop kancası sürdürüyordu): mesaj kaybolmadı, kuyrukta.
      if (m.teslimSorunu) { m.teslimSorunu = false; m.sirada = Math.max(m.sirada, 1); }
      // PreToolUse onayı çözmez: paralel aracın ya da alt ajanın PreToolUse'u açık diyaloğa Enter yazdırırdı.
      return { teslim: 'iptal' };
    }
    case 'PostToolUse':
    case 'PostToolUseFailure': {
      for (let i = m.araclar.length - 1; i >= 0; i -= 1) {
        if (m.araclar[i]!.ad === olay.aracAdi) { m.araclar.splice(i, 1); break; }
      }
      m.ilerlemesizStop = 0;
      // Kuyruktaki mesaj tur ortasında ek olarak işlenince UserPromptSubmit gelmeyebilir.
      if (m.araclar.length === 0) m.sirada = 0;
      // Döngüde araç açıkken sessizlik sayılmaz; son araç kapanınca sayaç yeniden kurulur.
      return m.dongude && m.araclar.length === 0 ? { dongu: 'kur' } : {};
    }
    case 'UserPromptSubmit':
      m.araclar = [];
      donguSifirla(m);
      m.teslimSorunu = false;
      m.acilisBosta = false;
      if (m.turBekleyen) m.turBekleyen = false;
      else m.sirada = 0;
      return { teslim: 'iptal', dongu: 'iptal' };
    case 'Stop':
      return stopIsle(m, olay);
    case 'SessionEnd':
      Object.assign(m, bosMesgul(), { sonOlay: an });
      return { teslim: 'iptal', dongu: 'iptal' };
    default:
      return {};
  }
}

function stopIsle(m: MesgulKaydi, olay: TerminalKancaOlayi): MesgulEtki {
  m.araclar = [];
  m.acilisBosta = false;
  m.ilerlemesizStop += 1;
  if (olay.stopKancasiEtkin === true) m.aktifStop += 1;
  if (m.aktifStop >= DONGU_AKTIF_STOP || m.ilerlemesizStop >= DONGU_ARDISIK_STOP) {
    // Döngü: Claude yeniden başlatılıyor; satır 'Yanıt bekliyor' olmaz.
    m.dongude = true;
    let teslim: MesgulEtki['teslim'];
    if (m.turBekleyen || m.teslimSorunu) {
      m.sirada = Math.max(m.sirada, 1);
      m.turBekleyen = false;
      m.teslimSorunu = false;
      teslim = 'iptal';
    }
    return { yanitta: false, dongu: 'kur', ...(teslim === undefined ? {} : { teslim }) };
  }
  m.dongude = false;
  m.sirada = 0;
  // Stop kancasıyla sürdürülen tur bitti: arada verilen alarm yanlıştı (CLI çalışıyordu, mesaj kuyruktaydı).
  if (olay.stopKancasiEtkin === true) m.teslimSorunu = false;
  return { yanitta: true, dongu: 'iptal' };
}

/**
 * SessionStart: ilk (ya da yeni oturum kimliği) ise açılış boşluğu işaretlenir. Aynı oturumun SessionStart'ı
 * (compact) CLI'nin meşgul olduğunu gösterir: alarm kalkar (kuyruktaki mesaj ardından UPS ile işlenir). Bekleyen
 * tur ve sayacı olduğu gibi kalır (Enter `/compact`'ın kendisi olabilir).
 */
export function mesgulOturumBasi(m: MesgulKaydi, an: number, ilk: boolean): void {
  m.sonOlay = an;
  if (ilk) m.acilisBosta = true;
  else m.teslimSorunu = false;
}

/** PTY girdisi: Enter (`enter`) ya da tek Esc (`esc`); hâl girdi işlenmeden önce okunur. */
export function mesgulGirdi(m: MesgulKaydi, tur: 'enter' | 'esc', h: MesgulHal): MesgulEtki {
  if (tur === 'esc') {
    m.araclar = [];
    donguSifirla(m);
    return { dongu: 'iptal' };
  }
  if (!girdiBekliyor(m, h)) {
    if (mesgulMu(h)) m.sirada = Math.min(m.sirada + 1, SIRADA_EN_COK);
    return {};
  }
  m.acilisBosta = false;
  m.turBekleyen = true;
  m.teslimSorunu = false;
  m.aktifStop = 0;
  m.ilerlemesizStop = 0;
  const izli = m.teslimIzli;
  m.teslimIzli = false;
  return { teslim: { izli } };
}

/** İş girişi bildirimi: 'mesaj' Enter'dan hemen önce, 'kesme' metinsiz durdurda Esc'ten sonra. */
export function mesgulTeslimBekle(m: MesgulKaydi, neden: 'mesaj' | 'kesme', h: MesgulHal): MesgulEtki {
  if (!h.hazir || h.onayda) return {};
  if (neden === 'mesaj') {
    if (girdiBekliyor(m, h)) m.teslimIzli = true;
    return {};
  }
  return m.sirada > 0 ? { teslim: { izli: true } } : {};
}

/** Cep'in "Kes ve işlet"te gördüğü tur: en eski açık aracın başlangıcı ve/veya döngü. */
export interface DurdurKosulu { acikArac?: number | undefined; dongu?: true | undefined }

/** Koşullu durdur: tur hâlâ meşgul (onay ve yanıt beklemesi yok) ve verilen her alan aynı. Boş koşul tutmaz. */
export function durdurKosuluTutar(m: MesgulKaydi, h: MesgulHal, kosul: DurdurKosulu): boolean {
  if (!mesgulMu(h) || (kosul.acikArac === undefined && kosul.dongu === undefined)) return false;
  if (kosul.acikArac !== undefined && m.araclar[0]?.baslangic !== kosul.acikArac) return false;
  return kosul.dongu === undefined || m.dongude;
}

/** Teslim sayacı doldu: boşa döner; izliyse teslim sorunu işaretlenir. */
export function teslimDoldu(m: MesgulKaydi, izli: boolean): void {
  m.turBekleyen = false;
  if (!izli) return;
  m.teslimSorunu = true;
  m.sirada = 0;
}

/** Döngü sessizlik sayacı doldu (arada olay yoksa): döngü biter, sıra boşalır. */
export function donguBitti(m: MesgulKaydi): void {
  donguSifirla(m);
  m.sirada = 0;
}
