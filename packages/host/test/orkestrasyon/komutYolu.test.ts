// Yanıt yolundaki slash komutu servis düzeyinde: sağlayıcı koşunun kaydından, izin listesi, hedef koşu kapısı;
// sıkıştırma bilgisi gerçek olay yazıcısından sayılarıyla geçer.
import { rm } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bekle, durum, geciciDizin, kayit, kur, SahteAdaptor, type Kurulum } from './yardimci.js';

let dizin: string;
let k: Kurulum | undefined;
beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true });
});

const soru = { sorular: [{ soru: 'Hangi renk?', coklu: false, secenekler: [{ etiket: 'Mavi' }, { etiket: 'Kırmızı' }] }] };
const kosuSayisi = () => k!.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM run')?.n;

async function bitmisGorev(adaptor: SahteAdaptor, calisanId = 'yazar'): Promise<{ gorevId: string; kosuId: string }> {
  k = await kur(dizin, kayit(adaptor));
  await k.servis.baslat();
  const s = await k.servis.olustur({ calisanId, prompt: 'iş' });
  await bekle(() => ['bitti', 'hata'].includes(durum(k!.db, s.kosuId) ?? ''));
  return s;
}

describe('gorev.yanitla komut kapısı', () => {
  it('Claude bitmiş görevde izinli komut ham gider; görev bitti kalır', async () => {
    const claude = new SahteAdaptor('claude', () => ({ oturumId: 'o1', olaylar: [{ type: 'started' as const }, { type: 'done' as const, rapor: 'tamam' }] }));
    const s = await bitmisGorev(claude);
    const y = await k!.servis.yanitla({ gorevId: s.gorevId, mesaj: ' /COMPACT ' });
    await bekle(() => durum(k!.db, y.kosuId) === 'bitti');
    expect(claude.tanimlar[1]).toMatchObject({ prompt: '/compact', resumeSessionId: 'o1' });
    expect(k!.db.get('SELECT status FROM task WHERE id = ?', s.gorevId)).toEqual({ status: 'bitti' });
  });

  it('yasak, bilinmeyen ve çok satırlı komut reddedilir; koşu açılmaz', async () => {
    const s = await bitmisGorev(new SahteAdaptor('claude', () => ({ oturumId: 'o1', olaylar: [{ type: 'done' as const, rapor: 'x' }] })));
    for (const mesaj of ['/permissions', '/review', '/model opus', '/compact\nikinci satır']) {
      await expect(k!.servis.yanitla({ gorevId: s.gorevId, mesaj })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    }
    expect(kosuSayisi()).toBe(1);
  });

  it('Codex koşusuna komut gönderilmez; sıradan yanıt gider', async () => {
    const codex = new SahteAdaptor('codex', () => ({ oturumId: 'oc', olaylar: [{ type: 'done' as const, rapor: 'x' }] }));
    const s = await bitmisGorev(codex, 'kukla');
    await expect(k!.servis.yanitla({ gorevId: s.gorevId, mesaj: '/compact' })).rejects.toMatchObject({
      kod: 'devam_edilemez', message: 'Komutlar yalnız Claude çalışanında',
    });
    expect(kosuSayisi()).toBe(1);
    const y = await k!.servis.yanitla({ gorevId: s.gorevId, mesaj: 'devam et' });
    await bekle(() => durum(k!.db, y.kosuId) === 'bitti');
    expect(codex.tanimlar[1]?.prompt).toMatch(/^Kullanıcı yanıt verdi:/);
  });

  it('soru bekleyen ve hatayla biten görevde komut reddedilir', async () => {
    let n = 0;
    const claude = new SahteAdaptor('claude', () => (n++ === 0
      ? { oturumId: 'o1', olaylar: [{ type: 'done' as const, rapor: 'Renk?', soru }] }
      : { oturumId: 'o1', olaylar: [{ type: 'done' as const, rapor: 'x' }], sonuc: { durum: 'hata' as const } }));
    const s = await bitmisGorev(claude);
    await expect(k!.servis.yanitla({ gorevId: s.gorevId, mesaj: '/context' })).rejects.toMatchObject({
      kod: 'devam_edilemez', message: 'Ajan bir soru bekliyor; önce soruyu yanıtla',
    });
    const y = await k!.servis.yanitla({ gorevId: s.gorevId, mesaj: 'Seçimim: Mavi' });
    await bekle(() => durum(k!.db, y.kosuId) === 'hata');
    await expect(k!.servis.yanitla({ gorevId: s.gorevId, mesaj: '/usage' })).rejects.toMatchObject({ kod: 'devam_edilemez' });
    expect(kosuSayisi()).toBe(2);
  });
});

describe('sıkıştırma bilgisi', () => {
  it('token sayıları olay yazıcısından geçer, olay kaydedilir', async () => {
    const claude = new SahteAdaptor('claude', () => ({
      oturumId: 'o1',
      olaylar: [{ type: 'bilgi' as const, tur: 'sikistirma' as const, metin: 'Bağlam özetlendi.', onceToken: 703, sonraToken: 764 },
        { type: 'done' as const, rapor: 'x' }],
    }));
    await bitmisGorev(claude);
    const bilgi = k!.olaylar().find((o) => o.type === 'bilgi');
    expect(JSON.parse(bilgi?.payload ?? '{}')).toMatchObject({ tur: 'sikistirma', onceToken: 703, sonraToken: 764 });
  });
});
