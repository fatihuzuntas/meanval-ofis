import { randomUUID } from 'node:crypto';
import {
  HatirlatmaKanaliSemasi, HatirlatmaZamanlamasiSemasi, MacDilimSemasi,
  type HatirlatmaKanali, type HatirlatmaKaydetParams, type HatirlatmaZamanlamasi, type MacDilim,
} from '@ofis/contracts';
import { z } from 'zod';
import type { Db } from '../../db.js';
import { istanbulGunu } from '../../finans/tarih.js';
import { gunEkle, gunlukOzetAni } from '../../zamanlayici/gunluk.js';

export const SaglikSemasi = z.strictObject({ ad: z.string().trim().min(1), doz: z.string().optional(), not: z.string().optional() });
export const ZamanlamaSemasi = z.json();
const PlanSemasi = z.strictObject({
  dilim: MacDilimSemasi, zamanlama: ZamanlamaSemasi, saglik: SaglikSemasi, etkin: z.boolean().default(true),
});
const KayitliZamanlama = HatirlatmaZamanlamasiSemasi.extend({ baslangic: z.int().nonnegative().optional() });
const DenemeZamanlamasi = z.strictObject({ kanal: HatirlatmaKanaliSemasi, hedef: z.string() });

export type PlanGirdisi = z.input<typeof PlanSemasi>;
type Saglik = z.infer<typeof SaglikSemasi>;
type Deneme = z.infer<typeof DenemeZamanlamasi>;
type Zamanlama = z.infer<typeof KayitliZamanlama>;
export type PlanTakvimi = { id: string; dilim: MacDilim; etkin: boolean; olusturuldu: number } &
  ({ zamanlama: Zamanlama; deneme?: never } | { deneme: Deneme; zamanlama?: never });

type PlanSatiri = {
  id: string; slot: MacDilim; active: number; created_at: number; saglik_enc: Uint8Array; schedule_enc: Uint8Array;
};
type SifreliSutun = 'schedule_enc' | 'saglik_enc';
interface PlanKasa {
  db: Db;
  sifrele(sutun: SifreliSutun, id: string, veri: unknown): Uint8Array;
  coz<T>(sutun: SifreliSutun, id: string, veri: Uint8Array, sema: z.ZodType<T>): T;
}

const PLAN = 'SELECT id, slot, active, created_at, schedule_enc, saglik_enc FROM reminder_plan';
const DILIM_ADLARI: Record<MacDilim, string> = {
  sabah: 'Sabah', ogle: 'Öğle', aksam: 'Akşam', gece: 'Gece',
  ek1: 'Ek 1', ek2: 'Ek 2', ek3: 'Ek 3', ek4: 'Ek 4',
};

function temel(s: PlanSatiri) {
  return { id: s.id, dilim: s.slot, etkin: s.active === 1, olusturuldu: s.created_at };
}

function sinifla<T>(deger: T) {
  return { sinif: 'saglik' as const, deger };
}

export function hatirlatmaPlanDeposuKur(kasaAl: () => PlanKasa, eklendi: () => void) {
  function yaz(kasa: PlanKasa, id: string, g: PlanGirdisi, simdi: number): void {
    kasa.db.run(`
      INSERT INTO reminder_plan (id, slot, schedule_enc, saglik_enc, active, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET slot = excluded.slot, schedule_enc = excluded.schedule_enc,
        saglik_enc = excluded.saglik_enc, active = excluded.active
    `, id, g.dilim, kasa.sifrele('schedule_enc', id, g.zamanlama), kasa.sifrele('saglik_enc', id, g.saglik),
    Number(g.etkin ?? true), simdi);
  }

  function takvim(kasa: PlanKasa, s: PlanSatiri): PlanTakvimi | undefined {
    const ham = kasa.coz('schedule_enc', s.id, s.schedule_enc, ZamanlamaSemasi);
    const zamanlama = KayitliZamanlama.safeParse(ham);
    if (zamanlama.success) return { ...temel(s), zamanlama: zamanlama.data };
    const deneme = DenemeZamanlamasi.safeParse(ham);
    if (deneme.success) return { ...temel(s), deneme: deneme.data };
    return undefined;
  }

  function saglik(kasa: PlanKasa, s: PlanSatiri): Saglik {
    return kasa.coz('saglik_enc', s.id, s.saglik_enc, SaglikSemasi);
  }

  return {
    planEkle(girdi: PlanGirdisi): { id: string } {
      const sonuc = PlanSemasi.safeParse(girdi);
      if (!sonuc.success) throw new Error('Kişisel hatırlatma planı geçersiz');
      const id = randomUUID();
      yaz(kasaAl(), id, sonuc.data, Date.now());
      eklendi();
      return { id };
    },
    panelGorunumu() {
      const kasa = kasaAl();
      return kasa.db.all<PlanSatiri>(`${PLAN} ORDER BY created_at, id`).map(s => ({
        sinif: 'saglik' as const, ...temel(s), saglik: sinifla(saglik(kasa, s)),
        zamanlama: sinifla(kasa.coz('schedule_enc', s.id, s.schedule_enc, ZamanlamaSemasi)),
      }));
    },
    bildirimMetni(id: string, kanal: HatirlatmaKanali): string | undefined {
      if (kanal !== 'telegram' && kanal !== 'mac') throw new Error('Kişisel bildirim kanalı geçersiz');
      const s = kasaAl().db.get<{ slot: MacDilim }>('SELECT slot FROM reminder_plan WHERE id = ?', id);
      return s && `Hatırlatma · ${DILIM_ADLARI[MacDilimSemasi.parse(s.slot)]}`;
    },
    takvimler(): PlanTakvimi[] {
      const kasa = kasaAl();
      return kasa.db.all<PlanSatiri>(PLAN).flatMap(s => takvim(kasa, s) ?? []);
    },
    takvimAl(id: string): PlanTakvimi | undefined {
      const kasa = kasaAl();
      const s = kasa.db.get<PlanSatiri>(`${PLAN} WHERE id = ?`, id);
      return s && takvim(kasa, s);
    },
    adAl(id: string): string | undefined {
      const kasa = kasaAl();
      const s = kasa.db.get<PlanSatiri>(`${PLAN} WHERE id = ?`, id);
      return s && saglik(kasa, s).ad;
    },
    ornekSaglikAl(id: string) {
      const kasa = kasaAl();
      const s = kasa.db.get<{ planId: string; dilim: MacDilim; saglik_enc: Uint8Array }>(`
        SELECT f.plan_id AS planId, COALESCE(f.plan_slot, p.slot) AS dilim,
          COALESCE(f.plan_saglik_enc, p.saglik_enc) AS saglik_enc
        FROM reminder_fire f JOIN reminder_plan p ON p.id = f.plan_id WHERE f.id = ?
      `, id);
      if (!s) return undefined;
      return { ...kasa.coz('saglik_enc', s.planId, s.saglik_enc, SaglikSemasi), dilim: s.dilim };
    },
    kaydet(g: HatirlatmaKaydetParams, simdi: number): string | undefined {
      const kasa = kasaAl();
      return kasa.db.tx(() => {
        const eski = g.id === undefined ? undefined : kasa.db.get<PlanSatiri>(`${PLAN} WHERE id = ?`, g.id);
        const once = eski && takvim(kasa, eski);
        if (g.id !== undefined && (eski === undefined || once?.deneme !== undefined)) return undefined;
        const id = g.id ?? randomUUID();
        const planDegisti = once?.zamanlama?.saat !== g.zamanlama.saat || once.etkin !== g.etkin ||
          once.dilim !== g.dilim || JSON.stringify(once.zamanlama?.kanallar) !== JSON.stringify(g.zamanlama.kanallar);
        const baslangic = planDegisti ? simdi : once.zamanlama?.baslangic ?? once.olusturuldu;
        const { saat, kanallar } = g.zamanlama;
        const zamanlama = { saat, baslangic, ...(kanallar === undefined ? {} : { kanallar }) };
        yaz(kasa, id, { ...g, zamanlama }, simdi);
        if (planDegisti) kasa.db.run(`
          UPDATE reminder_fire SET status = 'atlandi', revision = revision + 1
          WHERE plan_id = ? AND status IN ('planlandi', 'ertelendi')
            AND COALESCE(next_notify_at, scheduled_for) > ?
        `, id, simdi);
        return id;
      });
    },
    sil(id: string): boolean {
      const kasa = kasaAl();
      return kasa.db.tx(() => {
        kasa.db.run('DELETE FROM action_token WHERE fire_id IN (SELECT id FROM reminder_fire WHERE plan_id = ?)', id);
        kasa.db.run('DELETE FROM reminder_fire WHERE plan_id = ?', id);
        return kasa.db.run('DELETE FROM reminder_plan WHERE id = ?', id).changes === 1;
      });
    },
    denemeKur(kanal: HatirlatmaKanali, hedef: string, simdi: number): string {
      const kasa = kasaAl();
      const planId = randomUUID();
      const id = randomUUID();
      kasa.db.tx(() => {
        yaz(kasa, planId, { dilim: 'sabah', zamanlama: { kanal, hedef }, saglik: { ad: 'Deneme' }, etkin: false }, simdi);
        kasa.db.run(`
          INSERT INTO reminder_fire (id, plan_id, scheduled_for, status, plan_slot, plan_saglik_enc)
          SELECT ?, id, ?, 'planlandi', slot, saglik_enc FROM reminder_plan WHERE id = ?
        `, id, simdi, planId);
      });
      return id;
    },
  };
}

export function sonraki(zamanlama: HatirlatmaZamanlamasi, esik: number): number {
  const [saat = 0, dakika = 0] = zamanlama.saat.split(':').map(Number);
  const gun = istanbulGunu(esik);
  const an = (tarih: string) => gunlukOzetAni(tarih) + ((saat - 9) * 60 + dakika) * 60_000;
  const bugun = an(gun);
  return bugun >= esik ? bugun : an(gunEkle(gun, 1));
}
