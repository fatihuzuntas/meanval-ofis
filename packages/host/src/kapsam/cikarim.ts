import { randomUUID } from 'node:crypto';
import type { KosuTanimi } from '@ofis/contracts';
import type { Adaptor } from '../adapters/ortak/sozlesme.js';
import { jsonAyikla } from '../intake/cikarim.js';
import { sizintiVarMi, type MaskeliKimlikMetni } from '../kimlik/maske.js';
import type { KimlikSozlugu } from '../kimlik/sozluk.js';
import { modelCiktisiniSuz, type KapsamModelCiktisi } from './sema.js';
import { KAPSAM_SISTEM_TALIMATI, kapsamIstemi, type KapsamKalemTanimi } from './talimat.js';

export type KapsamFormNedeni = 'saglayici_yok' | 'limit' | 'hata' | 'gecersiz' | 'sizinti' | 'bos';
export type KapsamCikarimSonucu<K extends string = string> =
  | ({ tur: 'kapsam' } & KapsamModelCiktisi<K>)
  | { tur: 'form'; neden: KapsamFormNedeni };

export interface KapsamCikarimBagimliliklari<K extends string = string> {
  adaptor?: Pick<Adaptor, 'baslat'> | null;
  hesapId?: string | null;
  calisanId?: string | null;
  model?: string;
  // Bağlama adımı boş çalışma dizinini verir.
  cwd: string;
  kalemler: readonly KapsamKalemTanimi<K>[];
  maxBudgetUsd?: number;
}

export interface KapsamCikarimGirdisi {
  maskeli: MaskeliKimlikMetni;
  sozluk: KimlikSozlugu;
  /** Seçili müşterinin sıkı denetim terimleri (`sikiTerimler`); yoksa yalnız sözlük. */
  siki?: readonly string[];
}

const BOS_SOZLUK: KimlikSozlugu = new Map();

function yanitiOku(rapor: string): unknown {
  const govde = rapor.replace(/^\s*```(?:json)?\s*|\s*```\s*$/giu, '');
  try {
    return JSON.parse(govde);
  } catch {
    return jsonAyikla(govde);
  }
}

export class KapsamCikarimi<K extends string = string> {
  constructor(private readonly b: KapsamCikarimBagimliliklari<K>) {}

  async cikar({ maskeli, sozluk, siki = [] }: KapsamCikarimGirdisi): Promise<KapsamCikarimSonucu<K>> {
    const { adaptor, hesapId, calisanId, cwd, model, maxBudgetUsd, kalemler } = this.b;
    if (maskeli.metin.trim() === '') return { tur: 'form', neden: 'bos' };
    if (!adaptor || !hesapId || !calisanId) return { tur: 'form', neden: 'saglayici_yok' };
    if (kalemler.length === 0) return { tur: 'form', neden: 'gecersiz' };

    const kalemKodlari = kalemler.map(({ kod }) => kod);
    const ekTalimat = KAPSAM_SISTEM_TALIMATI;
    try {
      for (const tekrar of [false, true]) {
        const prompt = kapsamIstemi(kalemler, maskeli.metin, tekrar);
        // Sözlük ve sıkı denetim yalnız kullanıcı metninde: sabit iskelette (kalem tanımları, talimat) geçen genel
        // sözcük adlı bir proje yüzünden serbest metin modu kapanmasın. İskelet rakam ve desen için yine taranır.
        if (sizintiVarMi(maskeli.metin, sozluk, maskeli.esleme, siki)
          || sizintiVarMi(`${prompt}\n${ekTalimat}`, BOS_SOZLUK, maskeli.esleme)) return { tur: 'form', neden: 'sizinti' };

        const tanim: KosuTanimi = {
          runId: `kapsam-${randomUUID()}`, calisanId, hesapId, cwd, ekDizinler: [], model: model ?? 'haiku', effort: 'low',
          erisim: 'aracsiz', kalkan: false, prompt, ekTalimat,
          tavan: { maxTurns: 1, zamanAsimiDk: 2, ...(maxBudgetUsd === undefined ? {} : { maxBudgetUsd }) },
        };
        const yanit = await adaptor.baslat(tanim, () => undefined).bitti;
        if (yanit.durum === 'limitli') return { tur: 'form', neden: 'limit' };
        if (yanit.durum !== 'tamam') return { tur: 'form', neden: 'hata' };
        const sonuc = modelCiktisiniSuz(yanitiOku(yanit.rapor), maskeli.metin, kalemKodlari);
        if (sonuc === null) continue;
        if (sonuc.kalemler.length === 0 && sonuc.sorular.length === 0) return { tur: 'form', neden: 'bos' };
        return { tur: 'kapsam', ...sonuc };
      }
      return { tur: 'form', neden: 'gecersiz' };
    } catch {
      return { tur: 'form', neden: 'hata' };
    }
  }
}
