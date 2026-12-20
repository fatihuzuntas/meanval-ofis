// Salt-okuma `calisan.liste` RPC'si: kfinans alıcı, not.ata ve Composer çalışan seçicileri.
// Yalnız kimlik, takma ad, sağlayıcı, hesap kimliği ve Claude hesabının saklanmış model listesi (yoklama
// tetiklemez) döner. Kayıt modunda gerçek adlar takma adla değişir,
// kimlikler olaylarla aynı eşlemeden geçer (kusur 2, F6: çalışan `tamTakma ?? opak`, hesap opak) ve kişisel
// kanat sahnedeki gibi dışlanır (kusur 32).
import {
  CalisanListeParamsSemasi,
  type CalisanListeOgesi,
  type CalisanListeSonucu,
  type HesapListeOgesi,
  type ModelSecenegi,
  type OfisYaml,
} from '@ofis/contracts';
import { sunumAraclari } from '../cikis/cikis.js';
import type { KayitModu } from '../cikis/kayitModu.js';
import { IpcHatasi, type IpcSunucusu } from './sunucu.js';

/** Kayıt modunda kimliğin opak takma adı (`KayitModu.sozlukDisiAd`); mod kapalıysa null. */
export type OpakKimlik = (tur: 'hesap' | 'calisan', gercek: string) => string;
/** Hesabın son yoklamada saklanan model listesi (`HesapKotasi.modeller`); yoksa null. */
export type SaklanmisModeller = (hesapId: string) => ModelSecenegi[] | null;

const KISISEL_KURUM = 'kisisel';
// baslat/sahne.ts `kisiselSuz` ile aynı kural: kişisel kanattaki proje yalnız ortak yan binadaysa kalır.
const YAN_BINA: ReadonlySet<string> = new Set(['gecici', 'beklemede', 'arsiv']);

/** Yapılandırmadan salt-okuma çalışan ve hesap listesi üretir; kayıt modunda gerçek ad/kimlik ve model listesi süzülür. */
export function calisanListesiOlustur(
  veri: OfisYaml | null, opak: OpakKimlik | null, modeller: SaklanmisModeller | null = null,
): CalisanListeSonucu {
  if (veri === null) return { calisanlar: [], hesaplar: [] };
  const kayitModu = opak !== null;
  const hesapAdi = (id: string): string => (opak === null ? id : opak('hesap', id));

  const hesaplar: HesapListeOgesi[] = (veri.hesaplar ?? []).map((h, i) => {
    // Model listesini yalnız Claude yoklaması yazar; başka sağlayıcıda kalmış eski satır gösterilmez.
    const m = kayitModu || modeller === null || h.saglayici !== 'claude' ? null : modeller(h.id);
    return {
      id: hesapAdi(h.id),
      takmaAd: kayitModu ? `Hesap ${i + 1}` : (h.etiket ?? h.id),
      saglayici: h.saglayici,
      ...(m === null || m.length === 0 ? {} : { modeller: m }),
    };
  });
  const hesapIds = new Set((veri.hesaplar ?? []).map((h) => h.id));
  const hesapId = (id: string): string => (hesapIds.has(id) || !kayitModu ? hesapAdi(id) : 'hesap-0');

  const kisiselOdalar = new Set((veri.odalar ?? []).filter((o) => o.kurum === KISISEL_KURUM).map((o) => o.id));
  const calisanlar: CalisanListeOgesi[] = [];
  let no = 0;

  for (const c of veri.calisanlar ?? []) {
    if (kayitModu && kisiselOdalar.has(c.oda)) continue;
    no += 1;
    calisanlar.push({
      id: opak === null ? c.id : opak('calisan', c.id),
      takmaAd: kayitModu ? `Çalışan ${no}` : c.rol,
      saglayici: c.saglayici,
      hesapId: hesapId(c.hesap),
      tur: c.tur ?? 'rol',
      ...(c.mcpProfili === undefined ? {} : { mcpProfili: c.mcpProfili }),
    });
  }

  for (const [projeId, proje] of Object.entries(veri.projeler ?? {})) {
    if (proje.sorumlu === undefined) continue;
    const kisiselKanat = proje.kurum === KISISEL_KURUM || (proje.oda !== undefined && kisiselOdalar.has(proje.oda));
    if (kayitModu && kisiselKanat && !YAN_BINA.has(proje.durum ?? 'aktif')) continue;
    no += 1;
    calisanlar.push({
      id: opak === null ? projeId : opak('calisan', projeId),
      takmaAd: kayitModu ? (proje.takmaAd ?? `Çalışan ${no}`) : (proje.ad ?? proje.takmaAd ?? projeId),
      saglayici: proje.sorumlu.saglayici,
      hesapId: hesapId(proje.sorumlu.hesap),
      tur: 'proje',
    });
  }

  return { calisanlar, hesaplar };
}

/**
 * Çıkış hattının olay eşlemesiyle aynı kimlik: çalışan (proje sorumlusu dahil) `tamTakma ?? opak('calisan')`,
 * hesap her zaman opak `hesap-N`. Sözlük yalnız çalışan eşlenirken okunur; yoksa fırlatır (fail-closed).
 */
export function kayitKimligi(mod: KayitModu): OpakKimlik {
  let a: ReturnType<typeof sunumAraclari> | undefined;
  return (tur, gercek) => {
    if (tur === 'hesap') return mod.sozlukDisiAd('hesap', gercek);
    a ??= sunumAraclari(mod);
    return a.tamTakma(gercek) ?? a.opak('calisan', gercek);
  };
}

export function calisanListeMetoduKaydet(
  sunucu: IpcSunucusu, etkin: () => OfisYaml | null, modeller: SaklanmisModeller | null = null,
): void {
  sunucu.metotKaydet('calisan.liste', (params) => {
    const p = CalisanListeParamsSemasi.safeParse(params ?? {});
    if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
    const mod = sunucu.kayitModu;
    return calisanListesiOlustur(etkin(), mod.acik ? kayitKimligi(mod) : null, modeller);
  }, { roller: ['ui'] });
}
