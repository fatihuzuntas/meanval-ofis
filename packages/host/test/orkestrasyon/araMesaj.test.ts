import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { redact, type GorevOlusturParams } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { araMesajPromptu } from '../../src/orkestrasyon/yanit.js';
import { bekle, durum, geciciDizin, kayit, kur, SAHTE_SIR, SahteAdaptor, SIR_DESENI, type Kurulum, type SahteSenaryo } from './yardimci.js';

let dizin: string;
let k: Kurulum | undefined;
beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true, maxRetries: 5 });
});

const asili = { oturumId: 'o1', asili: true, olaylar: [{ type: 'started' }], araMesaj: true } satisfies SahteSenaryo;
const mesaj = 'Dosyayı da doğrula';

async function baslat(adaptor: SahteAdaptor, hassasiyet?: GorevOlusturParams['sensitivity']) {
  k = await kur(dizin, kayit(adaptor));
  await k.servis.baslat();
  const { gorevId, kosuId } = await k.servis.olustur({
    calisanId: adaptor.id === 'codex' ? 'kukla' : 'yazar', prompt: 'iş', sensitivity: hassasiyet,
  });
  return { gorevId, kosuId };
}

const raporOku = (id: string) => readFile(join(dizin, 'veri', 'ciktilar', id, 'rapor.md'), 'utf8');

describe('gorev.mesaj', () => {
  it('redakte metni sağlayıcıya sararak iletir ve rapora mesajı ekler', async () => {
    const claude = new SahteAdaptor('claude', () => asili);
    const s = await baslat(claude);
    await bekle(() => durum(k!.db, s.kosuId) === 'calisiyor');
    const metin = `${mesaj}\nAnahtar ${SAHTE_SIR}`;
    const redakte = redact(metin);
    expect(k!.servis.mesaj({ ...s, mesaj: metin })).toEqual({ ...s, iletildi: true });
    expect(claude.mesajlar).toEqual([araMesajPromptu(redakte)]);
    expect(claude.mesajlar[0]).not.toMatch(SIR_DESENI);
    k!.servis.iptal({ gorevId: s.gorevId });
    await bekle(() => durum(k!.db, s.kosuId) === 'iptal');
    const rapor = await raporOku(s.gorevId);
    expect(rapor).toContain(`### Kullanıcının ara mesajı\n\n> ${redakte.replace('\n', '\n> ')}`);
    expect(rapor).not.toMatch(SIR_DESENI);
  });

  it('özel görev ve kayıt modu ara mesajı engeller', async () => {
    const claude = new SahteAdaptor('claude', () => asili);
    const s = await baslat(claude, 'ozel');
    await bekle(() => durum(k!.db, s.kosuId) === 'calisiyor');
    expect(() => k!.servis.mesaj({ ...s, mesaj })).toThrow(expect.objectContaining({ kod: 'mesaj_desteklenmiyor' }));
    const normal = await k!.servis.olustur({ calisanId: 'arastirmaci', prompt: 'ikinci iş' });
    await k!.servis.ekler.baslat(() => true);
    expect(() => k!.servis.mesaj({ gorevId: normal.gorevId, kosuId: normal.kosuId, mesaj }))
      .toThrow(expect.objectContaining({ kod: 'kayit_modu' }));
    expect(claude.mesajlar).toHaveLength(0);
  });

  it('ara mesaj tutamacı bulunmayan Codex koşusu reddedilir', async () => {
    const codex = new SahteAdaptor('codex', () => ({ oturumId: 'o1', olaylar: [{ type: 'started' }], asili: true }));
    const s = await baslat(codex);
    await bekle(() => durum(k!.db, s.kosuId) === 'calisiyor');
    expect(() => k!.servis.mesaj({ ...s, mesaj })).toThrow(expect.objectContaining({ kod: 'mesaj_desteklenmiyor' }));
  });

  it('bitmiş koşu, bayat koşu kimliği ve slash komutu reddedilir', async () => {
    const claude = new SahteAdaptor('claude', () => asili);
    const s = await baslat(claude);
    await bekle(() => durum(k!.db, s.kosuId) === 'calisiyor');
    expect(() => k!.servis.mesaj({ ...s, kosuId: 'bayat', mesaj })).toThrow(expect.objectContaining({ kod: 'devam_edilemez' }));
    expect(() => k!.servis.mesaj({ ...s, mesaj: '/compact' })).toThrow(expect.objectContaining({ kod: 'gecersiz_istek' }));
    k!.servis.iptal({ gorevId: s.gorevId });
    await bekle(() => durum(k!.db, s.kosuId) === 'iptal');
    expect(() => k!.servis.mesaj({ ...s, mesaj })).toThrow(expect.objectContaining({ kod: 'kosu_aktif_degil' }));
    expect(claude.mesajlar).toHaveLength(0);
  });

  it('kapalı girdi için koşu aktif değil hatası verir ve rapora yazmaz', async () => {
    const s = await baslat(new SahteAdaptor('claude', () => ({ ...asili, araMesaj: false })));
    await bekle(() => durum(k!.db, s.kosuId) === 'calisiyor');
    expect(() => k!.servis.mesaj({ ...s, mesaj })).toThrow(expect.objectContaining({ kod: 'kosu_aktif_degil' }));
    k!.servis.iptal({ gorevId: s.gorevId });
    await bekle(() => durum(k!.db, s.kosuId) === 'iptal');
    expect(await raporOku(s.gorevId)).not.toContain(mesaj);
  });

  it('onay beklerken mesajı iletir ve onay kartını çözmez', async () => {
    const claude = new SahteAdaptor('claude', () => ({ ...asili, olaylar: [
      ...asili.olaylar, { type: 'waiting_permission', reqId: 'r1', tur: 'git.push', ozet: 'Push onayı' },
    ] }));
    const onayCoz = vi.fn();
    const tasiyiciyiBaslat = claude.baslat.bind(claude);
    vi.spyOn(claude, 'baslat').mockImplementation((tanim, yay) => ({ ...tasiyiciyiBaslat(tanim, yay), onayCoz }));
    const s = await baslat(claude);
    await bekle(() => durum(k!.db, s.kosuId) === 'onay_bekliyor');
    expect(k!.servis.mesaj({ ...s, mesaj })).toEqual({ ...s, iletildi: true });
    expect(claude.mesajlar).toEqual([araMesajPromptu(mesaj)]);
    expect(onayCoz).not.toHaveBeenCalled();
    expect(durum(k!.db, s.kosuId)).toBe('onay_bekliyor');
  });
});
