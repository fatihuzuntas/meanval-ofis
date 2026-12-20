// Finans yenileme hata geçmişi: çözülmüşleri ayırır, aynı mesajı tek satıra toplar.
import type { FinansHataKaydi } from '@ofis/contracts';

export interface HataGrubu {
  kod: string;
  mesaj: string;
  /** Grubun en yeni hatası. */
  zamanMs: number;
  adet: number;
}

/** Son başarılı yenilemeden eski hatalar çözülmüş sayılır; kalanlar mesaja göre gruplanır, en yeni önce. */
export function hataOzeti(hatalar: readonly FinansHataKaydi[], sonBasariMs: number | null): { gruplar: HataGrubu[]; cozulmus: number } {
  const acik = hatalar.filter((h) => sonBasariMs === null || h.zamanMs > sonBasariMs);
  const harita = new Map<string, HataGrubu>();
  for (const h of acik) {
    const anahtar = `${h.kod}\u0000${h.mesaj}`;
    const g = harita.get(anahtar);
    if (g === undefined) harita.set(anahtar, { kod: h.kod, mesaj: h.mesaj, zamanMs: h.zamanMs, adet: 1 });
    else { g.adet += 1; if (h.zamanMs > g.zamanMs) g.zamanMs = h.zamanMs; }
  }
  const gruplar = [...harita.values()].sort((a, b) => b.zamanMs - a.zamanMs);
  return { gruplar, cozulmus: hatalar.length - acik.length };
}
