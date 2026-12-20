// Kişisel finans yerel raporu (öneri 2): ay × para birimi × kategori dökümü ve önceki ayla fark.
// Hesap tamamen host'ta, kasadaki hareketlerden yapılır; hiçbir sağlayıcıya veri gitmez.
import type { KfinansDonem, KfinansKategoriRaporu, KfinansParaRaporu, KfinansRapor, KfinansVeri } from '@ofis/contracts';

type Satir = Pick<KfinansVeri, 'yon' | 'tutarKurus' | 'paraBirimi' | 'kategori'>;
type Toplam = { paraBirimi: KfinansVeri['paraBirimi']; gelir: number; gider: number };

const IKI = (n: number) => String(n).padStart(2, '0');

/** `YYYY-MM` → ayın takvim dönemi (UTC takvimi; saat dilimi kayması yok). */
export function ayDonemi(ay: string): KfinansDonem {
  const [yil, ayNo] = ay.split('-').map(Number) as [number, number];
  const son = new Date(Date.UTC(yil, ayNo, 0)).getUTCDate();
  return { baslangic: `${ay}-01`, bitis: `${ay}-${IKI(son)}` };
}

export function oncekiAy(ay: string): string {
  const [yil, ayNo] = ay.split('-').map(Number) as [number, number];
  return ayNo === 1 ? `${yil - 1}-12` : `${yil}-${IKI(ayNo - 1)}`;
}

const yonSirasi = (yon: KfinansVeri['yon']) => (yon === 'gider' ? 0 : 1);

function topla(a: number, b: number): number {
  const t = a + b;
  if (!Number.isSafeInteger(t)) throw new Error('Toplam güvenli sayı sınırını aşıyor');
  return t;
}

function kategoriGrubu(satirlar: Satir[]): Map<string, Map<string, { tutar: number; adet: number }>> {
  const grup = new Map<string, Map<string, { tutar: number; adet: number }>>();
  for (const s of satirlar) {
    const para = grup.get(s.paraBirimi) ?? new Map<string, { tutar: number; adet: number }>();
    const anahtar = JSON.stringify([s.yon, s.kategori]);
    const k = para.get(anahtar) ?? { tutar: 0, adet: 0 };
    para.set(anahtar, { tutar: topla(k.tutar, s.tutarKurus), adet: k.adet + 1 });
    grup.set(s.paraBirimi, para);
  }
  return grup;
}

/** Toplamlar servis.toplam'dan gelir (tek toplam hesabı); kategoriler burada gruplanır. */
export function kfinansRaporuUret(g: {
  ay: string; satirlar: Satir[]; oncekiSatirlar: Satir[]; toplam: Toplam[]; oncekiToplam: Toplam[];
}): KfinansRapor {
  const bu = kategoriGrubu(g.satirlar);
  const once = kategoriGrubu(g.oncekiSatirlar);
  const paralar = [...new Set([...g.toplam, ...g.oncekiToplam].map(t => t.paraBirimi))].sort();
  const paraBirimleri = paralar.map((paraBirimi): KfinansParaRaporu => {
    const t = g.toplam.find(x => x.paraBirimi === paraBirimi);
    const o = g.oncekiToplam.find(x => x.paraBirimi === paraBirimi);
    const buKat = bu.get(paraBirimi) ?? new Map<string, { tutar: number; adet: number }>();
    const onceKat = once.get(paraBirimi) ?? new Map<string, { tutar: number; adet: number }>();
    const kategoriler = [...new Set([...buKat.keys(), ...onceKat.keys()])].map((anahtar): KfinansKategoriRaporu => {
      const [yon, kategori] = JSON.parse(anahtar) as [KfinansKategoriRaporu['yon'], string];
      const b = buKat.get(anahtar);
      return { kategori, yon, tutarKurus: b?.tutar ?? 0, adet: b?.adet ?? 0, oncekiKurus: onceKat.get(anahtar)?.tutar ?? 0 };
    }).sort((a, b) => yonSirasi(a.yon) - yonSirasi(b.yon) || b.tutarKurus - a.tutarKurus || a.kategori.localeCompare(b.kategori, 'tr'));
    return {
      paraBirimi,
      gelir: t?.gelir ?? 0, gider: t?.gider ?? 0, oncekiGelir: o?.gelir ?? 0, oncekiGider: o?.gider ?? 0, kategoriler,
    };
  });
  return { ay: g.ay, oncekiAy: oncekiAy(g.ay), satirSayisi: g.satirlar.length, paraBirimleri };
}
