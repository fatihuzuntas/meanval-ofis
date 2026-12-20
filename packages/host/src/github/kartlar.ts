import type { OfisYaml } from '@ofis/contracts';
import type { EnvanterDeposu } from './depo.js';
import { projeEslemeKur, repoKartiOlustur, yerelProjeHaritasiKur, type GitRemoteOkuyucu } from './eslestir.js';

export async function envanterKartlariniOku(
  depo: EnvanterDeposu, yaml: OfisYaml | null, remoteOku?: GitRemoteOkuyucu, varsayilanHesap?: string | null,
) {
  const eslemeler = await yerelProjeHaritasiKur(yaml, remoteOku);
  const kayitlar = depo.tumRepolar();
  const esle = projeEslemeKur(kayitlar, eslemeler);
  const katkilar = depo.katkilarHaritasi();
  const hesap = yaml?.github?.hesap ?? varsayilanHesap ?? null;
  return {
    kayitlar,
    kartlar: kayitlar.map((kayit) =>
      repoKartiOlustur({ kayit, katkilar: katkilar.get(kayit.id) ?? [], yaml, yerel: esle(kayit), hesap })),
  };
}
