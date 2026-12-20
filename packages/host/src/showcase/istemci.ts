import { z } from 'zod';
import { AgHatasi, type FetchSarmal } from '../ag/fetchSarmal.js';
import { SHOWCASE_OKUMA_ANAHTARI, SHOWCASE_YAZMA_ANAHTARI, type ShowcaseAnahtarSaglayici } from './anahtar.js';
import { ShowcaseFinansYanitSemasi, type ShowcaseFinansYaniti } from './finansSemasi.js';
import type { ShowcaseIntake } from './intakeSemasi.js';

const Id = z.uuid();
const Kalem = z.object({ key: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/), id: Id });
const Makbuz = z.object({
  request_id: Id, receipt_id: Id, mutation_key: z.string(), replay: z.boolean(), created_at: z.iso.datetime(),
  result: z.object({
    customer_id: Id, customer_created: z.boolean(), proposal_id: Id, project_detail_id: Id.nullable(),
    section_ids: z.array(Id), example_ids: z.array(Id), payments: z.array(Kalem), services: z.array(Kalem),
  }),
});
const Hata = z.object({
  code: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), request_id: Id.optional(),
  details: z.object({ existing_customer_id: Id.optional(), project_detail_id: Id.optional() }).optional(),
});
export type ShowcaseMakbuz = z.infer<typeof Makbuz>;

export type ShowcaseSonuc<T> =
  | { ok: true; veri: T }
  | { ok: false; kod: string; httpDurum?: number; istekId?: string; tekrarSonraSn?: number;
      belirsiz: boolean; erisimYok: boolean; ayrinti?: z.infer<typeof Hata>['details'] };

function makbuzEslesir(makbuz: ShowcaseMakbuz, g: ShowcaseIntake): boolean {
  const r = makbuz.result;
  const anahtarlar = (dizi: readonly { key: string }[]) => dizi.map(k => k.key).sort().join(',');
  return makbuz.mutation_key === g.mutation_key &&
    r.customer_created === (g.customer.mode === 'new') &&
    (g.customer.mode !== 'existing' || r.customer_id === g.customer.id) &&
    (g.intent === 'is_kabul' ? r.project_detail_id !== null : r.project_detail_id === null) &&
    r.section_ids.length === g.proposal.sections.length && r.example_ids.length === g.proposal.examples.length &&
    anahtarlar(r.payments) === anahtarlar(g.payments) && anahtarlar(r.services) === anahtarlar(g.services);
}

export interface ShowcaseIstemciSecenekleri {
  ag: FetchSarmal;
  anahtarlar: ShowcaseAnahtarSaglayici;
  zamanAsimiMs?: number;
}

export class ShowcaseIstemcisi {
  constructor(private readonly sec: ShowcaseIstemciSecenekleri) {}

  hedef(): string | null {
    try {
      const hedef = this.sec.ag.hedefTemelUrl('showcase');
      return new URL(hedef).origin === hedef && hedef.startsWith('https://') ? hedef : null;
    } catch {
      return null;
    }
  }

  finansGetir(): Promise<ShowcaseSonuc<ShowcaseFinansYaniti>> {
    return this.#cagir('/api/office/v1/finance-summary', ShowcaseFinansYanitSemasi);
  }

  async intakeYaz(govde: ShowcaseIntake, yazimGecerliMi: () => boolean): Promise<ShowcaseSonuc<ShowcaseMakbuz>> {
    const sonuc = await this.#cagir('/api/office/v1/intakes', Makbuz, { govde, yazimGecerliMi });
    if (sonuc.ok && !makbuzEslesir(sonuc.veri, govde)) {
      return { ok: false, kod: 'gecersiz_makbuz', belirsiz: true, erisimYok: false };
    }
    return sonuc;
  }

  async #cagir<T>(yol: string, sema: z.ZodType<T>, yazim?: {
    govde: ShowcaseIntake; yazimGecerliMi: () => boolean;
  }): Promise<ShowcaseSonuc<T>> {
    const hedef = this.hedef();
    if (hedef === null) return { ok: false, kod: 'crm_erisim_yok', belirsiz: false, erisimYok: true };
    let token: string | null;
    try {
      token = await this.sec.anahtarlar.oku(yazim ? SHOWCASE_YAZMA_ANAHTARI : SHOWCASE_OKUMA_ANAHTARI);
    } catch {
      token = null;
    }
    if (!token || !/^[A-Za-z0-9._~+/-]{1,512}={0,2}$/.test(token)) {
      return { ok: false, kod: 'crm_anahtar_yok', belirsiz: false, erisimYok: true };
    }
    if (yazim && !yazim.yazimGecerliMi()) {
      return { ok: false, kod: 'onizleme_bayat', belirsiz: false, erisimYok: false };
    }

    let yanit: Response;
    try {
      yanit = await this.sec.ag.cagir(hedef + yol, {
        yontem: yazim ? 'POST' : 'GET',
        basliklar: { accept: 'application/json', ...(yazim ? { 'content-type': 'application/json' } : {}) },
        sirBasliklari: { authorization: `Bearer ${token}` },
        sirHedefi: 'showcase', zamanAsimiMs: this.sec.zamanAsimiMs ?? 15_000,
        ...(yazim ? { govde: JSON.stringify(yazim.govde), gonderimGecerliMi: yazim.yazimGecerliMi } : {}),
      });
    } catch (e) {
      if (e instanceof AgHatasi && e.kod === 'GONDERIM_GECERSIZ') {
        return { ok: false, kod: 'onizleme_bayat', belirsiz: false, erisimYok: false };
      }
      const gonderilmedi = e instanceof AgHatasi && e.kod !== 'ISTEK_HATASI';
      const zamanAsimi = e instanceof Error && /timeout|timed out|aborted/i.test(e.message);
      return { ok: false, kod: zamanAsimi ? 'zaman_asimi' : 'ag_hatasi',
        belirsiz: !!yazim && !gonderilmedi, erisimYok: true };
    }

    const veri: unknown = await yanit.json().catch(() => null);
    if (!yanit.ok) {
      const hata = Hata.safeParse(veri);
      const kod = hata.data?.code;
      const istekId = hata.data?.request_id;
      const tekrarSonraSn = Number(yanit.headers.get('retry-after'));
      const durum = yanit.status;
      return {
        ok: false, kod: kod && kod !== token ? kod : 'crm_http_hatasi', httpDurum: durum,
        ...(istekId && istekId !== token ? { istekId } : {}),
        ...(Number.isSafeInteger(tekrarSonraSn) && tekrarSonraSn > 0 ? { tekrarSonraSn } : {}),
        ...(hata.data?.details ? { ayrinti: hata.data.details } : {}),
        belirsiz: !!yazim && durum >= 500, erisimYok: [401, 403, 429, 503].includes(durum),
      };
    }
    const dogru = sema.safeParse(veri);
    if (!dogru.success || (yazim ? ![200, 201].includes(yanit.status) : yanit.status !== 200)) {
      return { ok: false, kod: 'gecersiz_yanit', belirsiz: !!yazim, erisimYok: false };
    }
    return { ok: true, veri: dogru.data };
  }
}
