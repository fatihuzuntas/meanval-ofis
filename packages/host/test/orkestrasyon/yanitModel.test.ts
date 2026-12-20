import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROFIL_DOSYASI, profilOku } from '../../src/orkestrasyon/profil.js';
import { bekle, durum, geciciDizin, kayit, kur, SahteAdaptor, type Kurulum, type SahteSenaryo } from './yardimci.js';

let dizin: string;
let k: Kurulum | undefined;
beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true, maxRetries: 5 });
});

const tamam = (): SahteSenaryo => ({ oturumId: 'o1', olaylar: [{ type: 'started' }, { type: 'done', rapor: 'Tamamlandı.' }] });

async function bitmisGorev(adaptor: SahteAdaptor) {
  k = await kur(dizin, kayit(adaptor));
  await k.servis.baslat();
  const s = await k.servis.olustur({ calisanId: adaptor.id === 'codex' ? 'kukla' : 'yazar', prompt: 'iş', effort: 'medium' });
  await bekle(() => k!.servis.depo.gorev(s.gorevId)?.status === 'bitti');
  return s;
}

describe('gorev.yanitla model ve effort', () => {
  it.each([
    { saglayici: 'claude', model: 'opus', effort: 'xhigh', hesapId: 'claude-ana' },
    { saglayici: 'codex', model: 'gpt-6.2-sol', effort: 'high', hesapId: 'codex-ana' },
  ] as const)('$saglayici yeni profil yazar ve eski profili bayt bayt korur', async ({ saglayici, model, effort, hesapId }) => {
    const adaptor = new SahteAdaptor(saglayici, tamam);
    const s = await bitmisGorev(adaptor);
    const kosular = k!.servis.kosularDizini;
    const eskiYol = join(kosular, s.kosuId, PROFIL_DOSYASI);
    const eski = await readFile(eskiYol);
    const y = await k!.servis.yanitla({ gorevId: s.gorevId, mesaj: 'Bu şekilde devam et', model, effort: 'xhigh' });
    expect(y.oncekiKosuId).toBe(s.kosuId);
    expect(y.kosuId).not.toBe(s.kosuId);
    expect(await readFile(eskiYol)).toEqual(eski);
    expect(await profilOku(kosular, y.kosuId)).toMatchObject({ saglayici, hesapId, model, effort });
    await bekle(() => durum(k!.db, y.kosuId) === 'bitti');
    expect(k!.servis.depo.kosu(y.kosuId)).toMatchObject({ attempt: 2, provider: saglayici, account_id: hesapId, session_id: 'o1', model });
    expect(adaptor.tanimlar[1]).toMatchObject({ resumeSessionId: 'o1', hesapId, model, effort });
  });

  it('komutla model veya effort birlikte gönderilemez', async () => {
    const s = await bitmisGorev(new SahteAdaptor('claude', tamam));
    for (const secim of [{ model: 'opus' }, { effort: 'xhigh' }] as const) {
      await expect(k!.servis.yanitla({ gorevId: s.gorevId, mesaj: '/compact', ...secim })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    }
    expect(k!.db.get('SELECT COUNT(*) AS n FROM run')).toEqual({ n: 1 });
  });

  it('model ve effort verilmezse yeni profil eskiyle derin eşittir', async () => {
    const s = await bitmisGorev(new SahteAdaptor('claude', tamam));
    const eski = await profilOku(k!.servis.kosularDizini, s.kosuId);
    expect(eski).not.toBeNull();
    const y = await k!.servis.yanitla({ gorevId: s.gorevId, mesaj: 'Devam et' });
    expect(await profilOku(k!.servis.kosularDizini, y.kosuId)).toEqual(eski);
  });
});
