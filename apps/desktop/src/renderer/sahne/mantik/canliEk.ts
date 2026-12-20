// Bulgu 10: sahne yeniden kurulunca uygulama portu ve ipucu hapları modelin (devraldığı) proje durumundan yazılır.
import type { SahneModeli } from '@ofis/sahne-model';

export function canliEkleriYukle(
  model: SahneModeli, projeIdleri: readonly string[], uygulamalar: Map<string, number>, ipuclari: Map<string, string>,
): void {
  uygulamalar.clear();
  ipuclari.clear();
  for (const id of projeIdleri) {
    const p = model.proje(id);
    if (p?.uygulamaPort != null) uygulamalar.set(id, p.uygulamaPort);
    if (p?.ipucu != null) ipuclari.set(id, p.ipucu);
  }
}
