// Claude araçsız profille yapılandırılmış çıkarım (plan §20.1). Model çıktısı geçersizse bir kez yeniden
// istenir; yine geçersizse ya da Claude kullanılamıyorsa (limit/hata) taslak formu 0 token ile sürer.
// Başka hesabın kotası otomatik kullanılmaz: hesap çağıranın verdiği tek hesaptır.
import { randomUUID } from 'node:crypto';
import { IntakeSoruSemasi, redact, type IntakeSoru, type IntakeTaslagi, type KosuTanimi } from '@ofis/contracts';
import { z } from 'zod';
import type { Adaptor } from '../adapters/ortak/sozlesme.js';
import type { ModelGuncellemesi } from './kanit.js';
import { SISTEM_TALIMATI, istemUret, type IntakeMesaji } from './talimat.js';

const GuncellemeSemasi = z.strictObject({
  alan: z.string().min(1),
  deger: z.json().optional(),
  durum: z.enum(['dolu', 'sonra', 'uygulanmaz']),
  kanit: z.string().optional(),
});

export const ModelCiktisiSemasi = z.strictObject({
  guncellemeler: z.array(GuncellemeSemasi).max(60),
  sorular: z.array(IntakeSoruSemasi.extend({ soru: z.string().min(1).max(500) })).max(20),
  ozet: z.string().max(4000),
});
export type ModelCiktisi = z.infer<typeof ModelCiktisiSemasi>;

export type FormNedeni = 'limit' | 'hata' | 'gecersiz';
export type CikarimSonucu =
  | { tur: 'tamam'; guncellemeler: ModelGuncellemesi[]; sorular: IntakeSoru[]; ozet: string }
  | { tur: 'form'; neden: FormNedeni };

export interface CikarimBagimliliklari {
  adaptor: Pick<Adaptor, 'baslat'>;
  hesapId: string;
  calisanId: string;
  /** Plan: Haiku. */
  model?: string;
  /** Boş, yazılmayan çalışma dizini; araçsız profilde hiçbir şey okunmaz/yazılmaz. */
  cwd: string;
  simdi?: () => number;
  maxBudgetUsd?: number;
}

export interface CikarimGirdisi {
  taslak: IntakeTaslagi;
  gecmis: readonly IntakeMesaji[];
  sonMesaj: string;
}

type Tur = { durum: 'tamam'; rapor: string } | { durum: 'limitli' } | { durum: 'hata' };

/** Model çıktısından JSON nesnesini ayıklar (çit ve çevre metne dayanıklı). */
export function jsonAyikla(rapor: string): unknown {
  const govde = rapor.replace(/```(?:json)?/gi, '');
  const bas = govde.indexOf('{'), son = govde.lastIndexOf('}');
  if (bas < 0 || son <= bas) return undefined;
  try {
    return JSON.parse(govde.slice(bas, son + 1));
  } catch {
    return undefined;
  }
}

function sema(rapor: string): { ok: true; veri: ModelCiktisi } | { ok: false; hata: string } {
  const ham = jsonAyikla(rapor);
  if (ham === undefined) return { ok: false, hata: 'Çıktı geçerli bir JSON nesnesi değil.' };
  const s = ModelCiktisiSemasi.safeParse(ham);
  if (s.success) return { ok: true, veri: s.data };
  return { ok: false, hata: s.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || '(kök)'}: ${i.message}`).join('; ') };
}

export class IntakeCikarimi {
  constructor(private readonly b: CikarimBagimliliklari) {}

  async cikar(g: CikarimGirdisi): Promise<CikarimSonucu> {
    const simdi = (this.b.simdi ?? Date.now)();
    const istem = istemUret(g.taslak, g.gecmis, g.sonMesaj, simdi);
    const ilk = await this.kos(istem);
    if (ilk.durum === 'limitli') return { tur: 'form', neden: 'limit' };
    if (ilk.durum === 'hata') return { tur: 'form', neden: 'hata' };

    let sonuc = sema(ilk.rapor);
    if (!sonuc.ok) {
      const tekrar = `${istem}\n\nÖnceki çıktın geçersizdi (${sonuc.hata}). Yalnızca talimattaki biçimde, geçerli tek bir JSON nesnesi döndür.`;
      const ikinci = await this.kos(redact(tekrar));
      if (ikinci.durum === 'limitli') return { tur: 'form', neden: 'limit' };
      if (ikinci.durum === 'hata') return { tur: 'form', neden: 'hata' };
      sonuc = sema(ikinci.rapor);
      if (!sonuc.ok) return { tur: 'form', neden: 'gecersiz' };
    }
    const { guncellemeler, sorular, ozet } = sonuc.veri;
    return {
      tur: 'tamam',
      guncellemeler: guncellemeler.map((u) => ({
        alan: u.alan, durum: u.durum, kanit: u.kanit, ...(u.deger === undefined ? {} : { deger: u.deger }),
      })),
      sorular: sorular.map((s) => ({ alan: s.alan, soru: redact(s.soru) })),
      ozet: redact(ozet),
    };
  }

  private async kos(istem: string): Promise<Tur> {
    const b = this.b;
    const tanim: KosuTanimi = {
      runId: `intake-${randomUUID()}`, calisanId: b.calisanId, hesapId: b.hesapId,
      cwd: b.cwd, ekDizinler: [], model: b.model ?? 'haiku', effort: 'low',
      erisim: 'aracsiz', kalkan: false, prompt: istem, ekTalimat: SISTEM_TALIMATI,
      tavan: { maxTurns: 1, zamanAsimiDk: 2, ...(b.maxBudgetUsd === undefined ? {} : { maxBudgetUsd: b.maxBudgetUsd }) },
    };
    try {
      const sonuc = await b.adaptor.baslat(tanim, () => undefined).bitti;
      if (sonuc.durum === 'limitli') return { durum: 'limitli' };
      if (sonuc.durum !== 'tamam') return { durum: 'hata' };
      return { durum: 'tamam', rapor: sonuc.rapor };
    } catch {
      return { durum: 'hata' };
    }
  }
}
