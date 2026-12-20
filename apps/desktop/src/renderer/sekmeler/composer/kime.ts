// Composer "Kime" mantığı (plan §11.1, §13): Genel müdür (router), açık yetenek ya da doğrudan çalışan.
// Renderer yalnız kimlik/metin gönderir; yetenek seçimi hazır değilse seçenek pasif ve gerekçeli görünür.
import type { CalisanListeSonucu, Effort, ModelSecenegi, YetenekSatiri } from '@ofis/contracts';
import { gorevBaslatilabilirMi, pasifGerekce } from '../yetenek/yetenekGosterim.js';

export type KimeSecimi =
  | { tur: 'gm' }
  | { tur: 'yetenek'; id: string }
  | { tur: 'calisan'; id: string };

export const GM_DEGERI = 'gm';
export const GM_ETIKETI = 'Genel müdür karar versin';
// `gorev.olustur` şemasıyla aynı; Claude SDK değerleri `claude-fable-5-2[1m]` gibi köşeli ek taşıyabilir.
const MODEL_DESENI = /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,127}$/;

export function kimeDegeri(s: KimeSecimi): string {
  return s.tur === 'gm' ? GM_DEGERI : `${s.tur}:${s.id}`;
}

export function kimeAyristir(deger: string): KimeSecimi {
  const i = deger.indexOf(':');
  if (i < 0) return { tur: 'gm' };
  const tur = deger.slice(0, i);
  const id = deger.slice(i + 1);
  if (id === '') return { tur: 'gm' };
  return tur === 'yetenek' ? { tur: 'yetenek', id } : tur === 'calisan' ? { tur: 'calisan', id } : { tur: 'gm' };
}

export interface YetenekSecenegi {
  id: string;
  ad: string;
  pasif: boolean;
  gerekce: string | null;
}

/** Kullanılabilir yetenekler önce; uyumsuz olanlar gerekçesiyle pasif (plan §11.1 son kural). */
export function yetenekSecenekleri(satirlar: readonly YetenekSatiri[]): YetenekSecenegi[] {
  return satirlar
    .map((s): YetenekSecenegi => {
      const ok = gorevBaslatilabilirMi(s);
      return { id: s.id, ad: s.ad, pasif: !ok, gerekce: ok ? null : pasifGerekce(s) };
    })
    .sort((a, b) => Number(a.pasif) - Number(b.pasif));
}

/** Düşünme seçici: boş = varsayılan (çalışan ayarı ya da modelin kendisi). */
export const EFFORT_SECENEKLERI: readonly { deger: Effort | ''; etiket: string }[] = [
  { deger: '', etiket: 'Varsayılan' },
  { deger: 'low', etiket: 'Düşük' },
  { deger: 'medium', etiket: 'Orta' },
  { deger: 'high', etiket: 'Yüksek' },
  { deger: 'xhigh', etiket: 'Çok yüksek' },
  { deger: 'max', etiket: 'En yüksek' },
];

/** Model listesi biliniyorsa ve seçilen model effort düzeyini desteklemiyorsa false; bilinmiyorsa true. */
export function effortDesteklenir(
  modeller: readonly { deger: string; effortlar?: readonly string[] | undefined }[] | null, model: string, effort: Effort | '',
): boolean {
  if (effort === '' || modeller === null) return true;
  const effortlar = modeller.find((m) => m.deger === model)?.effortlar;
  return effortlar === undefined || effortlar.includes(effort);
}

/** Çalışanın hesabının son yoklamada saklanan model listesi (`calisan.liste`); bilinmiyorsa null. */
export function calisanModelleri(kadro: CalisanListeSonucu | null, calisanId: string): ModelSecenegi[] | null {
  const hesapId = kadro?.calisanlar.find((c) => c.id === calisanId)?.hesapId;
  // "default" SDK'nın takma adı; boş kutu zaten varsayılan demek, öneride gösterilmez.
  const modeller = (hesapId === undefined ? undefined : kadro?.hesaplar.find((h) => h.id === hesapId)?.modeller)
    ?.filter((m) => m.deger !== 'default');
  return modeller === undefined || modeller.length === 0 ? null : modeller;
}

export function modelGecerliMi(model: string): boolean {
  return model === '' || MODEL_DESENI.test(model);
}

/** Elle işin bilinçli SDK kaçışı ("Planla (arka planda)" / "Arka planda") açıklaması. */
export const ARKA_PLAN_ACIKLAMASI = 'Genel müdür planlar, işi çalışanlara böler; terminal açılmaz';
/** Aynı kaçış doğrudan Claude çalışanına: plan yok, çalışan işi kendisi yürütür. */
export const CALISAN_ARKA_PLAN_ACIKLAMASI = 'Çalışan arka planda yürütür; terminal açılmaz';
export const arkaPlanAciklamasi = (gm: boolean) => (gm ? ARKA_PLAN_ACIKLAMASI : CALISAN_ARKA_PLAN_ACIKLAMASI);

export interface GonderimIstegi {
  metot: 'gm.planla' | 'gorev.olustur';
  params: Record<string, unknown>;
}

export interface GonderimGirdisi {
  secim: KimeSecimi;
  prompt: string;
  projeId: string;
  model: string;
  /** Boş = varsayılan; yalnız doğrudan çalışan görevinde gönderilir. */
  effort?: Effort | '';
  yine: boolean;
}

/** Doğrudan çalışan `gorev.olustur`, GM ve yetenek rotası `gm.planla` ile gider. */
export function gonderimIstegi(g: GonderimGirdisi): GonderimIstegi {
  const prompt = g.prompt.trim();
  const proje = g.projeId === '' ? {} : { projeId: g.projeId };
  const yine = g.yine ? { yineDeCalistir: true } : {};
  if (g.secim.tur === 'calisan') {
    return {
      metot: 'gorev.olustur',
      params: { calisanId: g.secim.id, prompt, ...proje, ...(g.model === '' ? {} : { model: g.model }),
        ...(g.effort === undefined || g.effort === '' ? {} : { effort: g.effort }), ...yine },
    };
  }
  return {
    metot: 'gm.planla',
    params: { prompt, ...proje, ...(g.secim.tur === 'yetenek' ? { yetenek: g.secim.id } : {}), ...yine },
  };
}
