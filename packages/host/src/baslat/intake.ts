// İş Kabul kompozisyonu (plan §20.1): araçsız Claude çıkarımı + kalıcı kayıt. Hesap yalnız
// yapılandırmadaki İş Kabul çalışanının hesabıdır; başka hesaba otomatik geçiş yoktur.
import { join } from 'node:path';
import type { OfisYaml } from '@ofis/contracts';
import type { Db } from '../db.js';
import { EK_IS_KALEMLERI, type EkIsCikarimi } from '../ekis/servis.js';
import type { OlayYazici } from '../olayYazici.js';
import { IntakeCikarimi, type CikarimGirdisi, type CikarimSonucu } from '../intake/cikarim.js';
import { IntakeKayit } from '../intake/kaydet.js';
import { m1aIntakeMetotlariKaydet } from '../intake/rpc.js';
import { IpcHatasi, type IpcSunucusu } from '../ipc/sunucu.js';
import { KapsamCikarimi } from '../kapsam/cikarim.js';
import type { OfisYamlBagi } from '../showcase/bag.js';
import type { ShowcaseIstemcisi } from '../showcase/istemci.js';
import { IntakeCiktilari } from '../showcase/kayitCiktilari.js';
import { ozelDizinHazirla, type OfisYollari } from '../yollar.js';
import type { AdaptorKaydi } from './adaptorler.js';

export interface IsKabulCalisani {
  calisanId: string;
  hesapId: string;
  model?: string;
}

/** `is-kabul` kimlikli ya da rolü "İş Kabul" olan Claude çalışanı; yoksa null (saglayici_yok). */
export function isKabulCalisaniBul(veri: OfisYaml | null): IsKabulCalisani | null {
  const adaylar = (veri?.calisanlar ?? []).filter((c) => c.saglayici === 'claude');
  const c = adaylar.find((x) => x.id === 'is-kabul') ??
    adaylar.find((x) => /iş kabul|is kabul/.test(x.rol.toLocaleLowerCase('tr')));
  if (c === undefined) return null;
  // Kota tasarruf kipi (normal/tasarruf) İş Kabul'da kullanılmaz: normal model seçilir.
  const model = typeof c.model === 'string' ? c.model : c.model?.normal;
  return { calisanId: c.id, hesapId: c.hesap, ...(model === undefined ? {} : { model }) };
}

export interface IntakeKurulumu {
  db: Db;
  yollar: OfisYollari;
  bag: OfisYamlBagi;
  crm: ShowcaseIstemcisi;
  adaptorler: AdaptorKaydi;
  /** M7 teslim olayı (verilmezse olay yazılmaz). */
  yazici?: Pick<OlayYazici, 'yaz'>;
  saat?: () => number;
}

/** İş Kabul → proje sorumlusu (çalışan kimliği = proje kimliği) teslim olayı (plan §16 M7). */
export function intakeTeslimYaz(yazici: Pick<OlayYazici, 'yaz'>, veri: OfisYaml | null, projeId: string, ts: number): void {
  const proje = veri?.projeler?.[projeId];
  if (proje === undefined) return;
  const calisanId = isKabulCalisaniBul(veri)?.calisanId ?? 'is-kabul';
  yazici.yaz({ type: 'intake.teslim', ts, calisanId, hedefCalisanId: projeId, projeId });
}

const SAGLAYICI_GEREKEN: ReadonlySet<string> = new Set(['intake.baslat', 'intake.yanitla']);

/** Yalnız serbest metin model çağırır; "Formla başla" ve form yanıtı (0 token) sağlayıcısız da çalışır. */
function mesajliMi(p: unknown): boolean {
  return typeof p === 'object' && p !== null && typeof (p as { mesaj?: unknown }).mesaj === 'string';
}

function saglayiciYok(): IpcHatasi {
  return new IpcHatasi('saglayici_yok', 'İş Kabul sağlayıcısı bağlı değil');
}

/**
 * Claude taşıyıcısı ya da İş Kabul çalışanı yoksa da kayıt kurulur: form yolu modelsiz sürer, serbest metin
 * `saglayici_yok` döner. Çalışan her çıkarımda onaylı yapılandırmadan çözülür (D5 index.ts:108).
 */
export async function intakeKur(k: IntakeKurulumu): Promise<IntakeKayit> {
  const adaptor = k.adaptorler.al('claude');
  // Araçsız profil hiçbir şey okumaz/yazmaz; yine de boş, özel bir çalışma dizini verilir.
  const cwd = join(k.yollar.veri, 'intake-bos');
  await ozelDizinHazirla(cwd);
  const ciktiKoku = join(k.yollar.veri, 'ciktilar', 'intake');
  const cikarim = {
    cikar(g: CikarimGirdisi): Promise<CikarimSonucu> {
      const calisan = isKabulCalisaniBul(k.bag.etkinYapilandirma());
      if (calisan === null || adaptor === null) return Promise.reject(saglayiciYok());
      return new IntakeCikarimi({
        adaptor, hesapId: calisan.hesapId, calisanId: calisan.calisanId, cwd,
        ...(calisan.model === undefined ? {} : { model: calisan.model }),
        ...(k.saat === undefined ? {} : { simdi: k.saat }),
      }).cikar(g);
    },
  };
  const yazici = k.yazici;
  return new IntakeKayit({
    db: k.db, crm: k.crm, config: k.bag, ciktilar: new IntakeCiktilari(ciktiKoku), cikarim,
    saglayiciHazir: () => adaptor !== null && isKabulCalisaniBul(k.bag.etkinYapilandirma()) !== null,
    ...(k.saat === undefined ? {} : { simdi: k.saat }),
    ...(yazici === undefined ? {} : {
      teslim: (projeId: string) => intakeTeslimYaz(yazici, k.bag.etkinYapilandirma(), projeId, (k.saat ?? Date.now)()),
    }),
  });
}

/**
 * Ek iş kapsam çıkarımı: İş Kabul çalışanının hesabı ve modeli, araçsız tek tur, boş özel çalışma dizini (ilk
 * çağrıda hazırlanır). Çalışan ya da Claude taşıyıcısı yoksa `form` (`saglayici_yok`); başka hesaba geçiş yok.
 */
export function ekIsCikarimKur(k: Pick<IntakeKurulumu, 'yollar' | 'bag' | 'adaptorler'>): EkIsCikarimi {
  const cwd = join(k.yollar.veri, 'ekis-bos');
  let hazir: Promise<void> | null = null;
  return {
    async cikar(g) {
      const adaptor = k.adaptorler.al('claude');
      const calisan = isKabulCalisaniBul(k.bag.etkinYapilandirma());
      if (adaptor === null || calisan === null) return { tur: 'form', neden: 'saglayici_yok' };
      try {
        await (hazir ??= ozelDizinHazirla(cwd));
      } catch {
        hazir = null;
        return { tur: 'form', neden: 'hata' };
      }
      return new KapsamCikarimi({
        adaptor, hesapId: calisan.hesapId, calisanId: calisan.calisanId, cwd, kalemler: EK_IS_KALEMLERI,
        ...(calisan.model === undefined ? {} : { model: calisan.model }),
      }).cikar(g);
    },
  };
}

/** M1a RPC'leri; sağlayıcı yokken serbest metinli sohbet `saglayici_yok` döner, form yolu ve kayıtlar çalışır. */
export function intakeMetotlariniKaydet(sunucu: IpcSunucusu, kayit: IntakeKayit, bag: OfisYamlBagi): void {
  const kapili = new Proxy(sunucu, {
    get(hedef, ad) {
      if (ad === 'metotKaydet') {
        const kaydet: IpcSunucusu['metotKaydet'] = (metod, isleyici, sec) => hedef.metotKaydet(metod,
          SAGLAYICI_GEREKEN.has(metod) ? (p, b) => {
            if (mesajliMi(p) && (!kayit.saglayiciHazir() || isKabulCalisaniBul(bag.etkinYapilandirma()) === null)) {
              throw saglayiciYok();
            }
            return isleyici(p, b);
          } : isleyici, sec);
        return kaydet;
      }
      const deger: unknown = Reflect.get(hedef, ad);
      return typeof deger === 'function' ? (deger as (...a: unknown[]) => unknown).bind(hedef) : deger;
    },
  });
  m1aIntakeMetotlariKaydet(kapili, kayit);
}
