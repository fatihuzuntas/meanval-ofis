import { describe, expect, it } from 'vitest';
import { tahsilatTarihiOner } from '../../src/finansCalisani/tarih.js';
import { H1, M1, odemeEkle, sahteDefter } from './ortak.js';

function hizmet(d: ReturnType<typeof sahteDefter>, id: string, tur: string, baslangic: string | null, alan = 'ornek.test'): void {
  d.db.run(`INSERT INTO hizmet_yansima(id, musteri_id, tur, donem_baslangic, donem_bitis, donem_yil, para_birimi, hesap_sahibi, odeyen,
    yansitma, aktif, nesil, cekildi_at, tanimlayici) VALUES (?, ?, ?, ?, '2027-01-01', 1, 'TRY', 'biz', 'biz', 'yok', 1, 1, 1, ?)`,
  id, M1, tur, baslangic, alan);
}

const H2 = '44444444-4444-4444-8444-444444444444';

describe('tahsilat_tarihi_oner', () => {
  it('alan adı hizmetinin ve alacaklarının en erken dönem başlangıcı', async () => {
    const d = sahteDefter();
    hizmet(d, H1, 'alan_adi', '2024-05-10');
    odemeEkle(d.db, { hizmetId: H1, vade: '2023-05-10', tutar: 100, donemBaslangic: '2023-05-10' });
    hizmet(d, H2, 'sunucu', '2020-01-01');
    expect(await tahsilatTarihiOner(d.s, M1)).toEqual({ musteriId: M1, tarih: '2023-05-10', kaynak: 'alan_adi_donemi', hizmetId: H1 });
  });

  it('alan verilirse yalnız o alan adının hizmeti', async () => {
    const d = sahteDefter();
    hizmet(d, H1, 'alan_adi', '2021-01-01', 'eski.test');
    hizmet(d, H2, 'alan_adi', '2024-01-01', 'yeni.test');
    expect((await tahsilatTarihiOner(d.s, M1, 'YENI.test')).tarih).toBe('2024-01-01');
  });

  it('alan adı yoksa en erken ilk commit + 14 gün', async () => {
    const d = sahteDefter();
    d.s.projeYollari = () => [{ projeId: 'a', yol: '/a' }, { projeId: 'b', yol: '/b' }];
    d.s.ilkCommit = (yol) => Promise.resolve(yol === '/a' ? Date.parse('2024-03-20T10:00:00Z') : Date.parse('2024-02-01T10:00:00Z'));
    expect(await tahsilatTarihiOner(d.s, M1)).toEqual({ musteriId: M1, tarih: '2024-02-15', kaynak: 'ilk_commit', projeId: 'b' });
  });

  it('dönem başlangıcı olmayan alan adı ilk commit yoluna düşer', async () => {
    const d = sahteDefter();
    hizmet(d, H1, 'alan_adi', null);
    d.s.projeYollari = () => [{ projeId: null, yol: '/k' }];
    d.s.ilkCommit = () => Promise.resolve(Date.parse('2025-12-25T22:30:00Z'));
    expect((await tahsilatTarihiOner(d.s, M1)).tarih).toBe('2026-01-09');
  });

  it('kaynak yoksa null ve neden', async () => {
    const d = sahteDefter();
    d.s.projeYollari = () => [{ projeId: 'a', yol: '/a' }];
    d.s.ilkCommit = () => Promise.reject(new Error('git yok'));
    const r = await tahsilatTarihiOner(d.s, M1);
    expect(r).toMatchObject({ tarih: null, kaynak: null });
    expect(r.neden).toMatch(/Kullanıcıya sor/);
  });

  it('bilinmeyen müşteri hatadır', async () => {
    const d = sahteDefter();
    await expect(tahsilatTarihiOner(d.s, H2)).rejects.toMatchObject({ kod: 'musteri_yok' });
  });
});
