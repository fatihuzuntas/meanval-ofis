import { createHash } from 'node:crypto';
import { redact, type MacTeslimDurumu } from '@ofis/contracts';
import type { MacKanali } from '../../bildirim/macKanali.js';
import type { NotlarServisi } from './servis.js';
import type { NotKasaErisimi } from './tipler.js';

const GECERLILIK_MS = 15 * 60_000;

export function notBildirimleriKur(k: {
  kasa: () => NotKasaErisimi | null;
  servis: NotlarServisi;
  mac: Pick<MacKanali, 'bagliMi' | 'sonucDinle'>;
  politikaIzinli?: () => boolean;
  notuGonder?: (yuk: { outboxId: string; metin: string }, gecerlilikBitisi: number) => MacTeslimDurumu;
  kayitModu: () => boolean;
}) {
  const bekleyenler = new Map<string, number>();
  const kapat = k.mac.sonucDinle((kimlik, sonuc) => {
    const vade = bekleyenler.get(kimlik);
    if (vade === undefined || !('gosterildi' in sonuc)) return;
    k.kasa()?.db.run('INSERT OR IGNORE INTO personal_item_bildirim(id, vade_ani) VALUES (?, ?)', kimlik, vade);
    bekleyenler.delete(kimlik);
  });
  return {
    tik(simdi: number) {
      const gonder = k.notuGonder;
      if (gonder === undefined || k.politikaIzinli?.() !== true || k.kayitModu() || !k.mac.bagliMi || !k.servis.etkinMi()) return;
      const db = k.kasa()?.db;
      if (db === undefined) return;
      const baslangic = simdi - GECERLILIK_MS;
      db.run('DELETE FROM personal_item_bildirim WHERE vade_ani < ?', baslangic - 86_400_000);
      for (const [kimlik, vade] of bekleyenler) if (vade < baslangic) bekleyenler.delete(kimlik);
      for (const not of k.servis.yaklasanlar(baslangic, GECERLILIK_MS)) {
        const kimlik = `not:${createHash('sha256').update(JSON.stringify([not.id, not.vadeAni])).digest('base64url')}`;
        if (db.get('SELECT 1 FROM personal_item_bildirim WHERE id = ?', kimlik)) continue;
        if (k.kayitModu() || !k.politikaIzinli()) return;
        const durum = gonder({ outboxId: kimlik, metin: redact(not.metin) }, not.vadeAni + GECERLILIK_MS);
        if (durum === 'iletildi') bekleyenler.set(kimlik, not.vadeAni);
      }
    },
    kapat,
  };
}
