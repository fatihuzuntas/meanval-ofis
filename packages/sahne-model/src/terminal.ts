import type { TerminalAracKategorisi, TerminalSahneCercevesi } from '@ofis/contracts';
import { gosterim, type GorselDurum, type Gosterim } from './gorsel.js';

export type TerminalIstasyonu = 'masaEkrani' | 'sunucuDolabi' | 'kutuphane' | 'chromeKosesi' | 'santral' | 'beyazTahta';

export type TerminalSahneGirdisi = Pick<TerminalSahneCercevesi, 'termId' | 'olay'> & {
  /** Proje kimliği veya kişisel masa için `kisisel`. */
  readonly hedefProjeId: string;
  readonly ts?: number;
  /** Renderer'ın listeden kurduğu başlangıç karesi; kimliği kancadan değil DB'den gelmiş olabilir. */
  readonly baslangic?: true;
};

export interface TerminalSahneKarakteri {
  readonly karakterId: string;
  readonly ad: string;
  readonly gosterim: Gosterim;
}

export interface TerminalSahneOturumu extends TerminalSahneKarakteri {
  readonly sessionId: string;
  readonly hedefProjeId: string;
  readonly istasyon: TerminalIstasyonu | null;
  readonly altAjanlar: ReadonlyMap<string, TerminalSahneKarakteri>;
  readonly ts: number;
  /** Oturum başlangıç karesinden kuruldu; ilk farklı kimlikli kanca olayı kimliği düzeltir. */
  readonly kimlikVarsayim?: boolean;
}

export type TerminalSahneDurumu = ReadonlyMap<string, TerminalSahneOturumu>;

const ARACLAR: Readonly<Record<TerminalAracKategorisi, {
  istasyon: TerminalIstasyonu; durum: GorselDurum; kategori: string; eylem: string;
}>> = {
  dosya: { istasyon: 'masaEkrani', durum: 'okuyor', kategori: 'dosya', eylem: 'dosya okuyor' },
  arama: { istasyon: 'masaEkrani', durum: 'ariyor', kategori: 'arama', eylem: 'kodda arıyor' },
  kabuk: { istasyon: 'sunucuDolabi', durum: 'komut', kategori: 'kabuk', eylem: 'komut çalıştırıyor' },
  web: { istasyon: 'kutuphane', durum: 'ariyor', kategori: 'web', eylem: 'web' },
  tarayici: { istasyon: 'chromeKosesi', durum: 'ariyor', kategori: 'tarayıcı', eylem: 'tarayıcı' },
  mcp: { istasyon: 'santral', durum: 'ariyor', kategori: 'MCP', eylem: 'MCP' },
  altAjan: { istasyon: 'masaEkrani', durum: 'dusunuyor', kategori: 'yardımcı', eylem: 'yardımcı çağırıyor' },
  plan: { istasyon: 'beyazTahta', durum: 'dusunuyor', kategori: 'plan', eylem: 'plan yapıyor' },
  diger: { istasyon: 'masaEkrani', durum: 'dusunuyor', kategori: 'araç', eylem: 'araç kullanıyor' },
};

const YAZMA_ARACLARI = /^(Edit|MultiEdit|Write|NotebookEdit|apply_patch|write_file|replace|delete_file)$/i;
const COOLIFY = /^coolify(?:$|[-_])/i;
const BOSTA = { istasyon: null, gosterim: gosterim('bosta', 'masa') } as const;

function aracGorunumu(olay: TerminalSahneGirdisi['olay']): Pick<TerminalSahneOturumu, 'istasyon' | 'gosterim'> {
  const tur = olay.kategori ?? 'diger';
  const arac = ARACLAR[tur];
  // Özel oturumda hedef yoktur. Araç adından hedef türetilmez.
  const hedef = olay.hedef?.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim() ?? '';
  // Kod noktasıyla kısalt; vekil çift ortadan bölünmesin.
  const harfler = Array.from(hedef);
  const kisa = harfler.length > 48 ? `${harfler.slice(0, 47).join('').trimEnd()}…` : hedef;
  const yaziyor = tur === 'dosya' && YAZMA_ARACLARI.test(olay.aracAdi ?? '');
  const istasyon = tur === 'mcp' && COOLIFY.test(hedef) ? 'sunucuDolabi' : arac.istasyon;
  const eylem = yaziyor ? 'dosya yazıyor' : arac.eylem;
  const balon = kisa === '' ? arac.kategori : tur === 'mcp' ? `${kisa}'a bağlanıyor` : `${eylem}: ${kisa}`;
  return { istasyon, gosterim: gosterim(yaziyor ? 'yaziyor' : arac.durum, 'masa', balon) };
}

function oturumKur({ termId, hedefProjeId, olay, baslangic }: TerminalSahneGirdisi): Omit<TerminalSahneOturumu, 'ts'> {
  return {
    ...BOSTA, karakterId: `terminal:${termId}`, ad: 'Sen + Claude', sessionId: olay.sessionId, hedefProjeId, altAjanlar: new Map(),
    ...(baslangic === true && olay.olay === 'SessionStart' ? { kimlikVarsayim: true } : {}),
  };
}

/** Varsayılan kimlikli oturum ilk kanca olayıyla kimliğini doğrular ya da benimser. */
function kimlikDuzelt(onceki: TerminalSahneOturumu | undefined, sessionId: string): TerminalSahneOturumu | null | undefined {
  if (!onceki) return undefined;
  if (onceki.kimlikVarsayim !== true) return onceki.sessionId === sessionId ? onceki : null;
  return { ...onceki, sessionId, kimlikVarsayim: false };
}

/** Terminal karelerini önceki durumu değiştirmeden işler. Damga yoksa verilen saati okur. */
export function terminalSahnesi(
  durum: TerminalSahneDurumu,
  cerceve: TerminalSahneGirdisi & ({ readonly ts: number } | { readonly saat: () => number }),
): TerminalSahneDurumu {
  const { termId, olay } = cerceve;
  const kayitli = durum.get(termId);
  // SessionStart dışındaki başka oturum karesi atılır; varsayılan kimlik ise benimsenir (/resume).
  const onceki = olay.olay === 'SessionStart' ? kayitli : kimlikDuzelt(kayitli, olay.sessionId);
  if (onceki === null) return durum;
  if (olay.olay === 'SessionEnd') {
    if (!onceki) return durum;
    const yeni = new Map(durum);
    yeni.delete(termId);
    return yeni;
  }

  // Abone ilk kare olarak oturum ortasındaki bir etkinliği alabilir.
  const oturum = olay.olay === 'SessionStart' ? oturumKur(cerceve) : onceki ?? oturumKur(cerceve);
  let degisim: Partial<Pick<TerminalSahneOturumu, 'istasyon' | 'gosterim' | 'altAjanlar'>>;
  switch (olay.olay) {
    case 'SessionStart':
      degisim = BOSTA;
      break;
    case 'UserPromptSubmit':
      degisim = { istasyon: null, gosterim: gosterim('dusunuyor', 'masa') };
      break;
    case 'PreToolUse':
      if (oturum.gosterim.durum === 'onay_bekliyor') return durum;
      degisim = aracGorunumu(olay);
      break;
    case 'PermissionRequest':
      degisim = {
        istasyon: olay.kategori === undefined ? oturum.istasyon : aracGorunumu(olay).istasyon,
        gosterim: gosterim('onay_bekliyor', 'masa', '! İzin bekliyor'),
      };
      break;
    case 'PostToolUse':
    case 'PostToolUseFailure':
    case 'Stop':
      if (!onceki) return durum;
      degisim = BOSTA;
      break;
    case 'SubagentStart': {
      const ajanId = olay.ajanId;
      if (!ajanId || oturum.altAjanlar.has(ajanId)) return durum;
      const altAjanlar = new Map(oturum.altAjanlar);
      altAjanlar.set(ajanId, {
        karakterId: `${oturum.karakterId}:altAjan:${ajanId}`, ad: 'Yardımcı', gosterim: gosterim('dusunuyor', 'masa'),
      });
      degisim = { altAjanlar };
      break;
    }
    case 'SubagentStop': {
      const ajanId = olay.ajanId;
      if (!ajanId || !oturum.altAjanlar.has(ajanId)) return durum;
      const altAjanlar = new Map(oturum.altAjanlar);
      altAjanlar.delete(ajanId);
      degisim = { altAjanlar };
      break;
    }
    case 'Notification':
      // Girdi ya da izin bekleyişi; izin bekleyişinin daha açık balonu korunur.
      if (!onceki || oturum.gosterim.durum === 'onay_bekliyor') return durum;
      degisim = { istasyon: oturum.istasyon, gosterim: gosterim('onay_bekliyor', 'masa', '! Seni bekliyor') };
      break;
  }
  const yeni = new Map(durum);
  const ts = 'saat' in cerceve ? (cerceve.ts ?? cerceve.saat()) : cerceve.ts;
  yeni.set(termId, { ...oturum, ...degisim, ts });
  return yeni;
}
