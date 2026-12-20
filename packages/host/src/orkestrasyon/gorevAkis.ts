// `gorev.akis` (yalnız `ui`): tek görevin koşu olayları ofis.db'den, en yeniden geriye sayfalı, artan sırada.
// Renderer olay tamponu ofis geneli son 500 olayı tutar; uzun koşunun akışı buradan yeniden kurulur.
// Her olay abonelik çerçevesiyle aynı çıkış görünümünden geçer (kayıt modu dahil); süzülemezse fail-closed.
import {
  GOREV_AKIS_SONUC_SOZLESMESI, GOREV_AKIS_VARSAYILAN_SINIR, GorevAkisParamsSemasi, KayitliOlaySemasi,
  KOSU_OLAY_TURLERI, kosuOlayTuruMu, redact, type GorevAkisParams, type GorevAkisSonucu, type KayitliOlay,
  type KosuOlayi,
} from '@ofis/contracts';
import { olayCikisi, SUZGEC_HATASI } from '../cikis/cikis.js';
import type { KayitModu } from '../cikis/kayitModu.js';
import type { Db } from '../db.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { hassasOlay } from './kosu.js';

interface OlaySatiri {
  id: number;
  payload: string;
}

/** Sayfanın JSON bütçesi: main'in 1 MB satır sınırının (MAKS_SATIR_BAYT) altında, zarfa pay kalır. */
export const GOREV_AKIS_BAYT_BUTCESI = 768 * 1024;
/** Tek olay bu boyu aşarsa üst düzey metin alanları kırpılır; kırpılmış hâli de aşarsa olay atlanır. */
export const TEK_OLAY_BAYT = 64 * 1024;
const KIRPILMIS_KARAKTER = 8000;
/** Gövde okuma öbeği: bütçe dolunca kalan gövdeler belleğe hiç alınmaz. */
export const GOVDE_OBEGI = 50;

const TUR_YERLERI = KOSU_OLAY_TURLERI.map(() => '?').join(', ');
// Önce yalnız kimlikler: koşular step.task_id + run_adim(step_id) indeksinden, olaylar UNIQUE(run_id, seq)
// indeksinden. Sıralayıcı yalnız id taşır, payload okunmaz; payload ikinci adımda birincil anahtarla gelir.
const TABAN_SQL = `SELECT e.id FROM event e
  WHERE e.run_id IN (SELECT r.id FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id = ?)
    AND e.type IN (${TUR_YERLERI})`;
export const SON_SQL = `${TABAN_SQL} ORDER BY e.id DESC LIMIT ?`;
export const ONCE_SQL = `${TABAN_SQL} AND e.id < ? ORDER BY e.id DESC LIMIT ?`;

/** olayYazici geçmiş okumasıyla aynı: şemaya uymayan satır atlanır. */
function satirdanOlay(s: OlaySatiri): KayitliOlay | null {
  let ham: unknown;
  try {
    ham = JSON.parse(s.payload);
  } catch {
    return null;
  }
  const sonuc = KayitliOlaySemasi.safeParse(typeof ham === 'object' && ham !== null ? { ...ham, id: s.id } : null);
  return sonuc.success && kosuOlayTuruMu(sonuc.data.type) ? sonuc.data : null;
}

/**
 * Hassas görevde (ozel/finans) olay DB'ye zaten içeriksiz yazılır; yazım kuralından eski ya da görev sonradan
 * hassaslaştıysa (ekli yanıt) `is` döneminden kalan satırlar için okumada da aynı boşaltma ve işaret uygulanır.
 */
function hassasBosalt(olay: KayitliOlay): KayitliOlay {
  // Koşu türü süzüldü: kayıtlı koşu olayı KosuOlayi'nin alanlarını taşır, `id` kopyada korunur.
  return { ...hassasOlay(olay as KosuOlayi), hassas: true, id: olay.id } as KayitliOlay;
}

function bayt(o: unknown): number {
  return Buffer.byteLength(JSON.stringify(o), 'utf8');
}

/** Tek başına çok büyük olay: uzun üst düzey metinler kırpılır; yine sığmazsa null. */
function sigdir(olay: KayitliOlay): KayitliOlay | null {
  if (bayt(olay) <= TEK_OLAY_BAYT) return olay;
  const kopya: Record<string, unknown> = { ...olay };
  for (const [ad, deger] of Object.entries(kopya)) {
    if (typeof deger === 'string' && deger.length > KIRPILMIS_KARAKTER) kopya[ad] = `${deger.slice(0, KIRPILMIS_KARAKTER)}…`;
  }
  return bayt(kopya) <= TEK_OLAY_BAYT ? kopya as KayitliOlay : null;
}

/** Gövdeler en yeniden geriye, öbek öbek; tüketici durunca sonraki öbek okunmaz. */
function* govdeler(db: Db, idler: readonly number[]): Generator<OlaySatiri> {
  for (let i = 0; i < idler.length; i += GOVDE_OBEGI) {
    const obek = idler.slice(i, i + GOVDE_OBEGI);
    const yer = obek.map(() => '?').join(', ');
    const harita = new Map<number, string>();
    for (const s of db.all<OlaySatiri>(`SELECT id, payload FROM event WHERE id IN (${yer})`, ...obek)) harita.set(s.id, s.payload);
    for (const id of obek) yield { id, payload: harita.get(id) ?? '' };
  }
}

export function gorevAkisiOku(db: Db, mod: KayitModu, p: GorevAkisParams): GorevAkisSonucu {
  const hassasiyet = db.get<{ sensitivity: string }>('SELECT sensitivity FROM task WHERE id = ?', p.gorevId)?.sensitivity;
  if (hassasiyet === undefined) return { olaylar: [], dahaVar: false };
  // Kayıt modunda hassas görev abonelikte hiç satır üretmez (§26.2); geçmiş de aynı (fail-closed).
  if (mod.acik && hassasiyet !== 'is') return { olaylar: [], dahaVar: false };
  const sinir = p.sinir ?? GOREV_AKIS_VARSAYILAN_SINIR;
  const idSatirlari = p.onceId === undefined
    ? db.all<{ id: number }>(SON_SQL, p.gorevId, ...KOSU_OLAY_TURLERI, sinir + 1)
    : db.all<{ id: number }>(ONCE_SQL, p.gorevId, ...KOSU_OLAY_TURLERI, p.onceId, sinir + 1);
  let dahaVar = idSatirlari.length > sinir;
  const idler = idSatirlari.slice(0, sinir).map(s => s.id);
  // En yeniden geriye; bütçe dolunca durur ve dahaVar döner. İmleç taranan (dönen ya da atlanan) en küçük id:
  // tüm olaylar atlansa da sonraki sayfa ilerler.
  const yeniden: KayitliOlay[] = [];
  let toplam = 0;
  let taranan: number | undefined;
  for (const satir of govdeler(db, idler)) {
    const olay = satirdanOlay(satir);
    const cikis = olay === null ? null : olayCikisi(hassasiyet === 'is' ? olay : hassasBosalt(olay), mod);
    if (olay !== null && cikis === null) throw new IpcHatasi(SUZGEC_HATASI.kod, redact(SUZGEC_HATASI.mesaj));
    const sigan = cikis === null ? null : sigdir(cikis);
    if (sigan !== null) {
      const boy = bayt(sigan) + 1;
      if (toplam + boy > GOREV_AKIS_BAYT_BUTCESI && yeniden.length > 0) {
        dahaVar = true;
        break;
      }
      toplam += boy;
      yeniden.push(sigan);
    }
    taranan = satir.id;
  }
  return { olaylar: yeniden.reverse(), dahaVar, ...(dahaVar && taranan !== undefined ? { sonrakiOnceId: taranan } : {}) };
}

export function gorevAkisMetoduKaydet(sunucu: Pick<IpcSunucusu, 'metotKaydet' | 'kayitModu'>, db: Db): void {
  sunucu.metotKaydet('gorev.akis', params => {
    const p = GorevAkisParamsSemasi.safeParse(params);
    if (!p.success) throw new IpcHatasi('gecersiz_istek', redact('Parametreler geçersiz'));
    return gorevAkisiOku(db, sunucu.kayitModu, p.data);
  }, { roller: ['ui'], sonuc: GOREV_AKIS_SONUC_SOZLESMESI });
}
