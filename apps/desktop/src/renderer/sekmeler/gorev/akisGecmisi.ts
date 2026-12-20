// Görev akışı geçmişi: `gorev.akis` sayfaları (en yeniden geriye) ve canlı tamponla `id` üzerinden birleştirme.
// Geçmiş yalnız kartın yerel durumudur: kart kapanınca, kayıt modu, görev hassasiyeti ya da modRev değişince atılır.
import { useCallback, useEffect, useRef, useState } from 'react';
import { GorevAkisSonucuSemasi, kosuOlayTuruMu, type KayitliOlay } from '@ofis/contracts';
import { hataMetni, type RpcIstemcisi, type Sonuc } from '../../durum/istemci.js';

/** Bir görev için çekilecek en çok geçmiş olay. */
export const AKIS_GECMIS_TAVAN = 5000;
/** Sayfa boyu (host üst sınırı `GOREV_AKIS_EN_COK`). */
const SAYFA = 1000;

/** Canlı ve geçmiş olaylar: yalnız koşu olayları, id'ye göre tekil (canlı örnek kalır) ve artan sırada. */
export function akisOlaylariniBirlestir(canli: readonly KayitliOlay[], gecmis: readonly KayitliOlay[]): KayitliOlay[] {
  const tekil = new Map<number, KayitliOlay>();
  for (const o of [...canli, ...gecmis]) {
    if (kosuOlayTuruMu(o.type) && !tekil.has(o.id)) tekil.set(o.id, o);
  }
  return [...tekil.values()].sort((a, b) => a.id - b.id);
}

/**
 * `gorev.akis`'i sayfa sayfa çeker: `dahaVar` bitene ya da `AKIS_GECMIS_TAVAN`'a kadar. `null` → bayat modRev
 * yanıtı (at); hata olursa o ana kadar çekilenler de atılır.
 */
export async function akisGecmisiniCek(
  istemci: Pick<RpcIstemcisi, 'cagir'>,
  gorevId: string,
): Promise<Sonuc<KayitliOlay[]> | null> {
  const sayfalar: KayitliOlay[][] = [];
  let toplam = 0;
  let onceId: number | undefined;
  while (toplam < AKIS_GECMIS_TAVAN) {
    const sinir = Math.min(SAYFA, AKIS_GECMIS_TAVAN - toplam);
    const params = onceId === undefined ? { gorevId, sinir } : { gorevId, sinir, onceId };
    const s = await istemci.cagir('gorev.akis', params, GorevAkisSonucuSemasi);
    if (s === null || !s.ok) return s;
    const sayfa = s.veri.olaylar;
    sayfalar.unshift(sayfa);
    toplam += sayfa.length;
    // İmleç host'un taradığı en küçük id (boş sayfada da ilerler); ilerlemeyen imleç döngüyü bitirir.
    const sonraki = s.veri.sonrakiOnceId ?? sayfa[0]?.id;
    if (!s.veri.dahaVar || sonraki === undefined || (onceId !== undefined && sonraki >= onceId)) break;
    onceId = sonraki;
  }
  return { ok: true, veri: sayfalar.flat() };
}

interface GecmisDurumu {
  /** `gorevId` + kayıt modu + hassasiyet; eşleşmeyen durum yok sayılır (değişince geçmiş atılmış olur). */
  anahtar: string;
  yukleniyor: boolean;
  olaylar: readonly KayitliOlay[];
  hata: string | null;
  /** İstek anında canlı tamponun son id'si; tampon başı bunu geçince aradaki olaylar hiçbir kaynakta kalmaz. */
  kesit: number;
}

export interface AkisGecmisi {
  olaylar: readonly KayitliOlay[];
  yukleniyor: boolean;
  hata: string | null;
  /** Yüklendikten sonra canlı tampon geçmişin kesitini geçti: akışta boşluk olabilir, yeniden çekilmeli. */
  bayat: boolean;
  /** "Tümünü göster": geçmişi çeker (bayatsa yeniden); kayıt modunda hiçbir şey yapmaz. */
  iste: () => void;
}

/** Canlı olay tamponu (ofis geneli, artan id); yalnız uçları okunur. */
export interface CanliTampon {
  readonly olaylar: readonly KayitliOlay[];
}

const BOS: readonly KayitliOlay[] = [];

/** İki olay dizisi aynı kimlikleri aynı sırada mı taşıyor (olay id başına değişmez). */
export function ayniKimlikler(a: readonly KayitliOlay[], b: readonly KayitliOlay[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i]?.id !== b[i]?.id) return false;
  return true;
}

/** Kimlikleri değişmeyen diziyi önceki referansla döndürür (başka görevin olayı memo'yu bozmaz). */
export function useKararliOlaylar(olaylar: readonly KayitliOlay[]): readonly KayitliOlay[] {
  const [onceki, setOnceki] = useState(olaylar);
  if (ayniKimlikler(onceki, olaylar)) return onceki;
  setOnceki(olaylar);
  return olaylar;
}

export function useAkisGecmisi(
  istemci: RpcIstemcisi, gorevId: string, kayitModu: boolean, tampon?: CanliTampon, hassas = false,
): AkisGecmisi {
  const anahtar = `${gorevId}:${String(kayitModu)}:${String(hassas)}`;
  const [durum, setDurum] = useState<GecmisDurumu | null>(null);
  // Anahtar değişince (kayıt modu aç/kapa, görev hassaslaştı) geçmiş atılır; geri dönüşte eski geçmiş canlanmaz.
  const [sonAnahtar, setSonAnahtar] = useState(anahtar);
  if (sonAnahtar !== anahtar) {
    setSonAnahtar(anahtar);
    setDurum(null);
  }
  // Her kapanış/anahtar değişimi nesli artırır; eski neslin yanıtı yok sayılır.
  const nesil = useRef(0);
  useEffect(() => () => {
    nesil.current += 1;
  }, [anahtar]);

  const gecerli = durum !== null && durum.anahtar === anahtar ? durum : null;
  const yukleniyor = gecerli?.yukleniyor ?? false;
  const yuklendi = gecerli !== null && !gecerli.yukleniyor && gecerli.hata === null;
  const tamponBasi = tampon?.olaylar[0]?.id;
  const bayat = yuklendi && tamponBasi !== undefined && tamponBasi > gecerli.kesit + 1;
  const eskiOlaylar = gecerli?.olaylar ?? BOS;

  const iste = useCallback(() => {
    if (kayitModu || yukleniyor || (yuklendi && !bayat)) return;
    const benim = ++nesil.current;
    const rev = istemci.modRev;
    const kesit = tampon?.olaylar.at(-1)?.id ?? 0;
    // Yeniden çekerken eldeki geçmiş görünür kalır (akış boşalıp dolmaz).
    setDurum({ anahtar, yukleniyor: true, olaylar: eskiOlaylar, hata: null, kesit });
    void akisGecmisiniCek(istemci, gorevId).then((s) => {
      if (nesil.current !== benim) return;
      // İstek sürerken mod revizyonu ilerlediyse yanıt eski görünümdendir (ilk görülen revizyon ilerleme sayılmaz).
      if (s === null || (rev >= 0 && istemci.modRev !== rev)) {
        setDurum(null);
        return;
      }
      setDurum(s.ok
        ? { anahtar, yukleniyor: false, olaylar: s.veri, hata: null, kesit }
        : { anahtar, yukleniyor: false, olaylar: BOS, hata: hataMetni(s), kesit });
    });
  }, [anahtar, bayat, eskiOlaylar, gorevId, istemci, kayitModu, tampon, yukleniyor, yuklendi]);

  return { olaylar: eskiOlaylar, yukleniyor, hata: gecerli?.hata ?? null, bayat, iste };
}
