import {
  CoolifyYazmaHazirlaParamsSemasi, CoolifyYazmaKarariParamsSemasi, OrtamYenileParamsSemasi,
  type CoolifyYazmaKarti, type HijyenRaporu, type OfisYaml,
} from '@ofis/contracts';
import { OpakAdlar, type OpakTur } from '../../cikis/opakAd.js';
import type { IpcSunucusu } from '../../ipc/sunucu.js';
import { IpcHatasi } from '../../ipc/tipler.js';
import { coolifyKayitGorunumu } from './kayitGorunumu.js';
import type { OrtamlarServisi } from './servis.js';
import { CoolifyYazmaHatasi, type CoolifyYazmaServisi } from './yazma.js';

/** Kayıt modu görünümü için (verilmezse süzgeç yok; yalnız birim testleri). */
export interface OrtamKayitModu {
  acik: () => boolean;
  etkin: () => OfisYaml | null;
  /** Serbest kimliğin kararlı takma adı (KayitModu.opakAd); verilmezse çağrı başına opak ad. */
  opakAd?: (tur: OpakTur, gercek: string) => string;
}

/** Takma ad çözücüsü: bağlı değilse çağrı başına yeni (yine opak, fail-closed) kayıt. */
export function opakAdCozucu(kayit: OrtamKayitModu): (tur: OpakTur, gercek: string) => string {
  if (kayit.opakAd !== undefined) return kayit.opakAd;
  const yerel = new OpakAdlar();
  return (tur, gercek) => yerel.ad(tur, gercek, null);
}

/**
 * Kayıt modu hijyen görünümü (W10a): MCP sunucu adı opak takma ada iner, uyarının dosya yolu ve
 * satırı düşer, hesap kimliği opaklaşır. Proje kimliği çıkışta sunum()'dan geçer.
 */
export function hijyenKayitGorunumu(h: HijyenRaporu, kayit: OrtamKayitModu): HijyenRaporu {
  const opak = opakAdCozucu(kayit);
  return {
    ...h,
    mcp: h.mcp.map((m) => ({ ...m, ad: opak('mcp', `${m.saglayici}:${m.ad}`) })),
    uyarilar: h.uyarilar.map((u) => ({
      ...u, yol: null, satir: null, hesapId: u.hesapId === null ? null : opak('hesap', u.hesapId),
    })),
  };
}

export function ortamlarMetotlariKaydet(
  sunucu: Pick<IpcSunucusu, 'metotKaydet'>, servis: OrtamlarServisi, kayit?: OrtamKayitModu,
): void {
  sunucu.metotKaydet('ortam.yenile', async (p) => {
    const sonuc = OrtamYenileParamsSemasi.safeParse(p ?? {});
    if (!sonuc.success) throw new IpcHatasi('gecersiz_istek', 'Ortam filtreleri geçersiz');
    const yanit = await servis.yenile(sonuc.data.kurumId);
    // Uzak uygulama adı/FQDN/kimliği, MCP adı ve uyarı yolları kayıt modunda host'tan çıkmaz (D8, W10a).
    if (kayit?.acik() !== true) return yanit;
    return { ...yanit, coolify: coolifyKayitGorunumu(yanit.coolify, kayit.etkin()), hijyen: hijyenKayitGorunumu(yanit.hijyen, kayit) };
  });
}

/** Kayıt modunda kart uzak uygulama adını/deploy kimliğini taşımaz; eşlenmemiş uuid gizlenir. */
function yazmaKartiGorunumu(k: CoolifyYazmaKarti, kayit?: OrtamKayitModu): CoolifyYazmaKarti {
  if (kayit?.acik() !== true) return k;
  const eslenen = Object.values(kayit.etkin()?.projeler ?? {}).some(p => p.canli?.coolify?.uuid === k.uuid);
  return { ...k, uygulamaAd: null, deploymentUuid: null, uuid: eslenen ? k.uuid : 'gizli' };
}

/** M13 Coolify yazma kartı: yalnız `ui` rolü (masaüstü) çağırır; ajan/kanca/Telegram yolu yok. */
export function coolifyYazmaMetotlariKaydet(
  sunucu: Pick<IpcSunucusu, 'metotKaydet'>, yazma: CoolifyYazmaServisi, kayit?: OrtamKayitModu,
): void {
  const sar = async (fn: () => CoolifyYazmaKarti | Promise<CoolifyYazmaKarti>): Promise<CoolifyYazmaKarti> => {
    try {
      return yazmaKartiGorunumu(await fn(), kayit);
    } catch (hata) {
      if (hata instanceof IpcHatasi) throw hata;
      if (hata instanceof CoolifyYazmaHatasi) throw new IpcHatasi(`coolify_${hata.kod}`, hata.message);
      throw new IpcHatasi('coolify_hata', 'Coolify yazma kartı işlenemedi');
    }
  };
  sunucu.metotKaydet('coolify.yazmaHazirla', (p) => sar(() => {
    const s = CoolifyYazmaHazirlaParamsSemasi.safeParse(p);
    if (!s.success) throw new IpcHatasi('gecersiz_istek', 'Coolify yazma isteği geçersiz');
    return yazma.hazirla(s.data);
  }));
  sunucu.metotKaydet('coolify.yazmaKarar', (p) => sar(() => {
    const s = CoolifyYazmaKarariParamsSemasi.safeParse(p);
    if (!s.success) throw new IpcHatasi('gecersiz_istek', 'Coolify yazma kararı geçersiz');
    return yazma.karar(s.data.kartId, s.data.onay);
  }));
}
