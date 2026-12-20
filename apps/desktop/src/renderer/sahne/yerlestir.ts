// Kare başına karakter yerleşimi (denetçiden ayrıldı): yürüyen yol üstünde, oturan yerinde (masa, kanepe,
// okuma masası, kahve köşesi ya da girişteki ziyaretçi terminali). Laptop ekranı durum rengini alır.
import { Vector3 } from 'three';
import { ziyaretciMi } from '@ofis/sahne-model';
import type { Gosterim, SahneYonetmeni } from '@ofis/sahne-model';
import type { Nokta, Yer, Yerlesim } from '@ofis/yerlesim';
import { ortamPozu } from './mantik/ortam.js';
import { pariltiOrani } from './mantik/parilti.js';
import { pozHareketliMi, pozParametreleri, type PozParam } from './mantik/poz.js';
import { ekranHareketliMi, ekranRengi, karakterVaryanti } from './mantik/renk.js';
import { kahveNoktasi, karakterYeri } from './mantik/yol.js';
import type { ZiyaretciYeri } from './mantik/ziyaretci.js';
import { ornekRengi } from './kur/kume.js';
import type { OfisNesneleri } from './kur/ofis.js';
import type { Yuruyusler } from './yuruyusler.js';

/** Boş ziyaretçi terminalinin ekranı (mobilya kurulumundaki laptop ekranı rengi). */
const BOS_EKRAN = 0x2c3846;

export interface YerlestirBaglami {
  readonly nesneler: OfisNesneleri;
  readonly yonetmen: SahneYonetmeni;
  readonly yuruyenler: Yuruyusler;
  /** Hedef yerleşim (kahve köşesi). */
  readonly yerlesim: Yerlesim;
  /** Çizilen yerleşim (geçişte ara). */
  readonly cizim: Yerlesim;
  readonly ziyaretciYerleri: readonly ZiyaretciYeri[];
  readonly basNoktalari: Map<string, Vector3>;
  /** Laptop ekranı örneği → son yazılan renk (gereksiz GPU yazımı yok). */
  readonly ekranSon: Map<number, number>;
  readonly saniye: number;
  /** Boşta ortam jestleri (azaltılmış hareket tercihinde kapalı). */
  readonly ortamJestleri?: boolean;
}

type OturmaYeri = Yer | (Nokta & { readonly yon: number; readonly id?: string });

function oturmaYeri(b: YerlestirBaglami, id: string, g: Gosterim): OturmaYeri | undefined {
  if (g.konum === 'kahve') return kahveNoktasi(b.yerlesim, id);
  if (g.konum === 'giris') return b.ziyaretciYerleri.find((z) => z.id === id);
  if (g.konum === 'okuma') return b.cizim.yerler.find((r) => r.tur === 'okuma');
  const yer = karakterYeri(b.cizim, id);
  return yer && yer.tur !== 'raf-kutu' && yer.tur !== 'kart' ? yer : undefined;
}

function ekranYaz(b: YerlestirBaglami, ekran: number | undefined, renk: number): void {
  if (ekran === undefined || b.ekranSon.get(ekran) === renk) return;
  b.ekranSon.set(ekran, renk);
  ornekRengi(b.nesneler.mobilya.laptopEkran, ekran, renk);
}

/** Masada balonsuz boştaki karaktere ortam jesti; aksi hâlde poz aynen. Kare isteğini değiştirmez (nefes tiki). */
function oturmaPozu(b: YerlestirBaglami, id: string, g: Gosterim, p: PozParam): PozParam {
  if (b.ortamJestleri !== true || g.durum !== 'bosta' || g.konum !== 'masa' || g.balon !== null) return p;
  const ek = ortamPozu(id, b.saniye);
  return ek === null ? p : { ...p, ...ek };
}

/** Tüm karakterleri yerleştirir; sürekli kare gerektiren hareket varsa true. */
export function karakterleriYerlestir(b: YerlestirBaglami, aktifBaslangic: boolean): boolean {
  const k = b.nesneler.karakterler;
  const saat = b.yonetmen.saat;
  const laptop = b.nesneler.mobilya.laptopIndeksi;
  let aktif = aktifBaslangic;
  for (const id of k.idler) {
    const g = b.yonetmen.karakter(id);
    const yer = g && g.konum !== 'gizli' ? oturmaYeri(b, id, g) : undefined;
    const w = g && g.konum !== 'gizli' ? b.yuruyenler.konum(id, saat) : undefined;
    if (!g || (!w && !yer)) {
      k.gizle(id);
      k.parla(id, 0);
      b.basNoktalari.delete(id);
      // Ayrılan ziyaretçinin terminal ekranı söner.
      if (ziyaretciMi(id)) ekranYaz(b, laptop.get(id), BOS_EKRAN);
      continue;
    }
    const faz = karakterVaryanti(id).faz;
    // Çalışan yanıp söner (yürürken de); nabız sürekli kare ister.
    const oran = pariltiOrani(g.durum, b.saniye, b.ortamJestleri === false);
    k.parla(id, oran);
    aktif ||= oran > 0 && b.ortamJestleri !== false;
    const bas = b.basNoktalari.get(id) ?? new Vector3();
    b.basNoktalari.set(id, bas);
    if (w) {
      const poz = w.kutu || g.poz === 'kutu-tasir' ? 'kutu-tasir' : 'yuruyor';
      k.yerlestir(id, w.x, w.z, w.yon, pozParametreleri(poz, b.saniye, faz), bas);
      continue;
    }
    if (!yer) continue;
    const poz = g.poz === 'yuruyor' || g.poz === 'kutu-tasir' ? 'oturur' : g.poz;
    k.yerlestir(id, yer.x, yer.z, yer.yon, oturmaPozu(b, id, g, pozParametreleri(poz, b.saniye, faz)), bas);
    aktif ||= pozHareketliMi(poz) || ekranHareketliMi(g.ekran) || g.balon !== null;
    if (yer.id !== undefined) ekranYaz(b, laptop.get(yer.id), ekranRengi(g.ekran, b.saniye));
  }
  k.bitir();
  return aktif;
}
