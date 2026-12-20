import { z } from 'zod';
import type { CoolifyPaneli } from '@ofis/contracts';
import type { Db } from '../../db.js';
import type { OlayYazici } from '../../olayYazici.js';
import type { OutboxDeposu } from '../../outbox/depo.js';
import type { OutboxPolitikasi } from '../../outbox/politika.js';

export interface M5BildirimBaglami {
  depo: OutboxDeposu;
  politika: OutboxPolitikasi;
  yazici: OlayYazici;
}

const FLAP_MS = 60_000;
const BASTIRMA_MS = 15 * 60_000;
const Saglik = z.enum(['saglikli', 'sagliksiz']);
const Gecis = z.strictObject({
  sabit: Saglik.nullable(),
  aday: Saglik.nullable(),
  adayAni: z.int().nonnegative(),
  sonSorun: z.int().nonnegative().nullable(),
  sorunDuyuruldu: z.boolean(),
});
const Kayit = z.array(z.tuple([z.string(), Gecis]));
type Gecis = z.infer<typeof Gecis>;

export class CoolifySaglikBildirimleri {
  constructor(private readonly db: Db, private readonly bildirim: M5BildirimBaglami) {}

  guncelle(hedef: string, panel: CoolifyPaneli, simdi: number): void {
    const onceki = this.#oku(hedef);
    const sonraki = new Map<string, Gecis>();
    for (const { uuid, saglik } of panel.uygulamalar) {
      const mevcut = onceki.get(uuid);
      if (saglik === 'saglikli' || saglik === 'sagliksiz') {
        sonraki.set(uuid, this.#gecis(panel, uuid, mevcut, saglik, simdi));
      } else if (mevcut) {
        sonraki.set(uuid, { ...mevcut, aday: null });
      }
    }
    this.#yaz(hedef, sonraki, simdi);
  }

  gozlemKesildi(hedef: string, simdi: number, yetkiKaybi: boolean): void {
    if (yetkiKaybi) {
      this.db.run("DELETE FROM env_snapshot WHERE kind = 'coolify_saglik' AND target = ?", hedef);
      return;
    }
    const kayit = this.#oku(hedef);
    if ([...kayit.values()].every(k => k.aday === null)) return;
    for (const k of kayit.values()) k.aday = null;
    this.#yaz(hedef, kayit, simdi);
  }

  #gecis(panel: CoolifyPaneli, uuid: string, k: Gecis | undefined, saglik: z.infer<typeof Saglik>, simdi: number): Gecis {
    if (!k) return { sabit: saglik, aday: null, adayAni: simdi, sonSorun: null, sorunDuyuruldu: false };
    if (k.sabit === saglik) return { ...k, aday: null };
    if (k.aday !== saglik) return { ...k, aday: saglik, adayAni: simdi };
    if (simdi - k.adayAni < FLAP_MS) return k;

    const sorun = saglik === 'sagliksiz';
    const gonder = sorun ? k.sonSorun === null || simdi - k.sonSorun >= BASTIRMA_MS : k.sorunDuyuruldu;
    const izin = gonder ? this.bildirim.politika.izin('telegram', 'coolify_unhealthy') : null;
    if (izin) {
      this.bildirim.depo.olaylaEkle(this.bildirim.yazici, {
        channel: 'telegram', topic: 'coolify_unhealthy', sensitivity: 'is', policyRevision: izin.revizyon,
        dedupeKey: `coolify:${panel.kurumId}:${panel.panelId}:${uuid}:${saglik}:${k.adayAni}`,
        refId: uuid, orgId: panel.kurumId, payload: { durum: saglik, panelId: panel.panelId, uygulamaId: uuid },
      }, simdi);
    }
    return {
      ...k, sabit: saglik, aday: null,
      sonSorun: sorun && izin ? simdi : k.sonSorun, sorunDuyuruldu: sorun && izin !== null,
    };
  }

  #oku(hedef: string): Map<string, Gecis> {
    const satir = this.db.get<{ data_json: string }>("SELECT data_json FROM env_snapshot WHERE kind = 'coolify_saglik' AND target = ?", hedef);
    if (!satir) return new Map();
    try {
      const sonuc = Kayit.safeParse(JSON.parse(satir.data_json));
      return new Map(sonuc.success ? sonuc.data : []);
    } catch {
      return new Map();
    }
  }

  #yaz(hedef: string, kayit: ReadonlyMap<string, Gecis>, simdi: number): void {
    this.db.run(`INSERT INTO env_snapshot(kind, target, observed_at, data_json) VALUES ('coolify_saglik', ?, ?, ?)
      ON CONFLICT(kind, target) DO UPDATE SET observed_at = excluded.observed_at, data_json = excluded.data_json`,
    hedef, simdi, JSON.stringify([...kayit]));
  }
}
