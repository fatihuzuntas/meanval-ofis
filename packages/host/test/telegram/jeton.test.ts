import { describe, expect, it } from 'vitest';
import {
  bellekJetonDeposuOlustur,
  EN_AZ_JETON_BAYT,
  eylemJetonuUret,
  jetonCozucuOlustur,
  opakJetonBicimiGecerliMi,
  opakJetonUret,
} from '../../src/telegram/jeton.js';

describe('Telegram opak eylem jetonları', () => {
  it('≥16 bayt base64url opak jeton üretir ve kimlik/kanarya taşımaz', async () => {
    const depo = bellekJetonDeposuOlustur();
    const simdi = 1_700_000_000_000;
    const kayit = await eylemJetonuUret(depo, {
      fireId: 'fire-KANARYA-ILAC-7f3a',
      revision: 1,
      action: 'aldim',
      expiresAt: simdi + 60_000,
    });

    expect(opakJetonBicimiGecerliMi(kayit.token)).toBe(true);
    expect(Buffer.from(kayit.token, 'base64url').length).toBeGreaterThanOrEqual(EN_AZ_JETON_BAYT);
    expect(kayit.token.length).toBeLessThanOrEqual(64);
    expect(kayit.token).not.toContain('fire');
    expect(kayit.token).not.toContain('KANARYA');
    expect(kayit.token).not.toContain('aldim');
    expect(() => opakJetonUret(8)).toThrow(RangeError);
  });

  it('jetonu tek seferde çözer; ikinci denemede kullanilmis döner', async () => {
    const depo = bellekJetonDeposuOlustur();
    const cozucu = jetonCozucuOlustur(depo);
    const simdi = 1_700_000_000_000;
    const kayit = await eylemJetonuUret(depo, {
      fireId: 'fire-1',
      revision: 2,
      action: 'aldim',
      expiresAt: simdi + 60_000,
    });

    const ilk = await cozucu.coz(kayit.token, simdi + 1_000);
    expect(ilk).toEqual({ ok: true, fireId: 'fire-1', revision: 2, action: 'aldim' });

    const ikinci = await cozucu.coz(kayit.token, simdi + 2_000);
    expect(ikinci).toEqual({ ok: false, neden: 'kullanilmis' });
  });

  it('süresi dolmuş, yanlış revizyonlu, bilinmeyen ve bozuk biçimli jetonları reddeder', async () => {
    const depo = bellekJetonDeposuOlustur();
    const cozucu = jetonCozucuOlustur(depo);
    const simdi = 1_700_000_000_000;

    const dolmus = await eylemJetonuUret(depo, {
      fireId: 'fire-2',
      revision: 1,
      action: 'ertele',
      expiresAt: simdi + 10_000,
    });
    expect(await cozucu.coz(dolmus.token, simdi + 10_001)).toEqual({
      ok: false,
      neden: 'suresi_dolmus',
    });

    const eskiRev = await eylemJetonuUret(depo, {
      fireId: 'fire-3',
      revision: 1,
      action: 'aldim',
      expiresAt: simdi + 60_000,
    });
    depo.revizyonAyarla('fire-3', 2);
    expect(await cozucu.coz(eskiRev.token, simdi + 1_000)).toEqual({
      ok: false,
      neden: 'yanlis_revizyon',
    });

    expect(await cozucu.coz(opakJetonUret(), simdi)).toEqual({
      ok: false,
      neden: 'bulunamadi',
    });

    expect(await cozucu.coz('kisa', simdi)).toEqual({
      ok: false,
      neden: 'bicim_gecersiz',
    });
  });

  it('hatırlatma kaydı yoksa (plan silindi) jeton geçerli sayılmaz ve tüketilmez', async () => {
    const depo = bellekJetonDeposuOlustur();
    const cozucu = jetonCozucuOlustur(depo);
    const simdi = 1_700_000_000_000;
    const kayit = await eylemJetonuUret(depo, { fireId: 'fire-sil', revision: 1, action: 'aldim', expiresAt: simdi + 60_000 });
    depo.hatirlatmaSil('fire-sil');

    expect(await cozucu.coz(kayit.token, simdi)).toEqual({ ok: false, neden: 'bulunamadi' });
    expect(depo.bul(kayit.token)?.usedAt).toBeNull();
  });

  it('revizyon denetimi tüketimle atomik: denetimden sonra değişen revizyon tüketimi reddeder', async () => {
    const depo = bellekJetonDeposuOlustur();
    const simdi = 1_700_000_000_000;
    const kayit = await eylemJetonuUret(depo, { fireId: 'fire-yaris', revision: 1, action: 'aldim', expiresAt: simdi + 60_000 });
    // Mac bildirimi, çözücünün revizyon okumasıyla tüketim arasında revizyonu artırır.
    const yarisliDepo = {
      ...depo,
      guncelRevizyon(fireId: string) {
        const okunan = depo.guncelRevizyon(fireId);
        depo.revizyonAyarla(fireId, 2);
        return okunan;
      },
    };
    const sonuc = await jetonCozucuOlustur(yarisliDepo).coz(kayit.token, simdi);
    expect(sonuc).toEqual({ ok: false, neden: 'yanlis_revizyon' });
    expect(depo.bul(kayit.token)?.usedAt).toBeNull();
  });

  it('geriAc tüketimi geri alır: aynı jeton yeniden çözülebilir', async () => {
    const depo = bellekJetonDeposuOlustur();
    const cozucu = jetonCozucuOlustur(depo);
    const simdi = 1_700_000_000_000;
    const kayit = await eylemJetonuUret(depo, { fireId: 'fire-geri', revision: 1, action: 'ertele', expiresAt: simdi + 60_000 });
    expect((await cozucu.coz(kayit.token, simdi)).ok).toBe(true);
    await cozucu.geriAc(kayit.token);
    expect((await cozucu.coz(kayit.token, simdi)).ok).toBe(true);
  });

  it('hatırlatma yanıtlanamaz durumdaysa (alindi/atlandi/kacirildi) jeton tüketilmez', async () => {
    const depo = bellekJetonDeposuOlustur();
    const cozucu = jetonCozucuOlustur(depo);
    const simdi = 1_700_000_000_000;
    const kayit = await eylemJetonuUret(depo, { fireId: 'fire-kapali', revision: 1, action: 'aldim', expiresAt: simdi + 60_000 });
    depo.kapat('fire-kapali');
    expect(await cozucu.coz(kayit.token, simdi)).toEqual({ ok: false, neden: 'hatirlatma_kapali' });
    expect(depo.bul(kayit.token)?.usedAt).toBeNull();
    // Denetimden SONRA kapanırsa tüketim koşulu yakalar.
    const ikinci = await eylemJetonuUret(depo, { fireId: 'fire-yaris2', revision: 1, action: 'aldim', expiresAt: simdi + 60_000 });
    const yarisli = { ...depo, yanitlanabilirMi: () => { depo.kapat('fire-yaris2'); return true; } };
    expect((await jetonCozucuOlustur(yarisli).coz(ikinci.token, simdi)).ok).toBe(false);
    expect(depo.bul(ikinci.token)?.usedAt).toBeNull();
  });

  it('cozVeUygula: uygula fırlarsa jeton tüketilmemiş kalır (geriAc gerekmez) ve yeniden çözülebilir', async () => {
    const depo = bellekJetonDeposuOlustur();
    const geriAcCagrilari: string[] = [];
    const cozucu = jetonCozucuOlustur({ ...depo, geriAc: t => { geriAcCagrilari.push(t); depo.geriAc(t); } });
    const simdi = 1_700_000_000_000;
    const kayit = await eylemJetonuUret(depo, { fireId: 'fire-atom', revision: 1, action: 'aldim', expiresAt: simdi + 60_000 });

    await expect(cozucu.cozVeUygula(kayit.token, simdi, () => { throw new Error('disk dolu'); })).rejects.toThrow('disk dolu');
    expect(depo.bul(kayit.token)?.usedAt).toBeNull();
    expect(geriAcCagrilari).toEqual([]);

    const sonuc = await cozucu.cozVeUygula(kayit.token, simdi, c => c.action);
    expect(sonuc).toEqual({ ok: true, deger: 'aldim' });
    expect(depo.bul(kayit.token)?.usedAt).toBe(simdi);
    expect(await cozucu.cozVeUygula(kayit.token, simdi, () => 'tekrar')).toEqual({ ok: false, neden: 'kullanilmis' });
  });

  it('eşzamanlı cozVeUygula aynı jetonda yalnız birinde uygular', async () => {
    const depo = bellekJetonDeposuOlustur();
    const cozucu = jetonCozucuOlustur(depo);
    const simdi = 1_700_000_000_000;
    const kayit = await eylemJetonuUret(depo, { fireId: 'fire-es', revision: 1, action: 'aldim', expiresAt: simdi + 60_000 });
    let uygulanan = 0;
    const isle = async () => { uygulanan++; await new Promise(r => setTimeout(r, 5)); };
    const sonuclar = await Promise.all([1, 2, 3].map(() => cozucu.cozVeUygula(kayit.token, simdi, isle)));
    expect(sonuclar.filter(s => s.ok)).toHaveLength(1);
    expect(uygulanan).toBe(1);
  });
});
