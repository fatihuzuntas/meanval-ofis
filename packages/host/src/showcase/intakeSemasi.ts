// S7 §6 POST gövdesi. Kuruş ofiste tam sayı, HTTP sınırında ondalık dizgedir.
import { IntakeTarihSemasi, ParaBirimiSemasi } from '@ofis/contracts';
import { z } from 'zod';

const Anahtar = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/);
const Tarih = IntakeTarihSemasi;
const Tutar = z.string().regex(/^(?:\d{1,11}\.\d{2}|100000000000\.00)$/);
const Metin = (en: number) => z.string().min(1).max(en);
const BosMetin = (en: number) => z.string().max(en).nullable();

export const ShowcaseIntakeSemasi = z.strictObject({
  mutation_key: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:._-]{7,199}$/),
  revision: z.int().min(1).max(1_000_000),
  intent: z.enum(['teklif_hazirla', 'is_kabul', 'append_proposal_payments']),
  customer: z.discriminatedUnion('mode', [
    z.strictObject({ mode: z.literal('existing'), id: z.uuid() }),
    z.strictObject({
      mode: z.literal('new'), slug: z.string().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
      name: Metin(200), company: BosMetin(200), email: BosMetin(320), phone: BosMetin(50),
      description: BosMetin(5000),
    }),
  ]),
  proposal: z.strictObject({
    title: Metin(300), description: BosMetin(100_000), publish: z.boolean(),
    total_price: Tutar.nullable(), currency: ParaBirimiSemasi, valid_until: Tarih.nullable(),
    sections: z.array(z.strictObject({ title: Metin(300) })).max(200),
    examples: z.array(z.strictObject({
      title: Metin(300), url: z.url({ protocol: /^https?$/ }).max(2000),
    })).max(200),
  }),
  project: z.strictObject({ start_date: Tarih.nullable(), end_date: Tarih.nullable(), technical_notes: BosMetin(20_000) }).nullable(),
  payments: z.array(z.strictObject({
    key: Anahtar, amount: Tutar, currency: ParaBirimiSemasi, due_date: Tarih, description: BosMetin(500),
  })).max(120),
  services: z.array(z.strictObject({
    key: Anahtar, type: z.enum(['alan_adi', 'sunucu', 'bakim']), label: Metin(200),
    provider: BosMetin(200), period_start: Tarih.nullable(), period_end: Tarih,
    amount: Tutar.nullable(), currency: ParaBirimiSemasi,
  })).max(50),
});
export type ShowcaseIntake = z.infer<typeof ShowcaseIntakeSemasi>;
