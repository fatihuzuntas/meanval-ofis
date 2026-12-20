// İş ilanı hatırlatması (B6): vade, etkinlik, odak ve tekrar bastırma.
import { describe, expect, it, vi } from 'vitest';
import {
  IlanHatirlatma,
  ilanHatirlatmaBagla,
  type IlanDurumKesiti,
  type IlanHatirlatmaVekili,
} from '../src/main/ilanHatirlatma.js';

function kur(ilk: Partial<IlanDurumKesiti> = {}) {
  const durum: IlanDurumKesiti = { vadesiGeldi: true, sonraki: '2026-11-28T09:00:00.000Z', suren: null, ...ilk };
  const o = { bagli: true, etkin: true, odakta: false, durum, hata: false };
  const durumSor = vi.fn(async () => {
    if (o.hata) throw new Error('ilan_kapali');
    return { ...o.durum };
  });
  const goster = vi.fn();
  const h = new IlanHatirlatma({ bagli: () => o.bagli, durumSor, etkin: () => o.etkin, odakta: () => o.odakta, goster });
  return { o, h, durumSor, goster };
}

describe('IlanHatirlatma', () => {
  it('vade gelmiş, etkin, odakta değil: bildirir', async () => {
    const { h, goster } = kur();
    await h.yokla();
    expect(goster).toHaveBeenCalledTimes(1);
  });

  it('bağlantısızken durumSor çağrılmaz', async () => {
    const { h, o, durumSor, goster } = kur();
    o.bagli = false;
    await h.yokla();
    expect(durumSor).not.toHaveBeenCalled();
    expect(goster).not.toHaveBeenCalled();
  });

  it('vade gelmediyse ya da tarama sürüyorsa bildirmez', async () => {
    const a = kur({ vadesiGeldi: false });
    await a.h.yokla();
    expect(a.goster).not.toHaveBeenCalled();
    const b = kur({ suren: { termId: 'x' } });
    await b.h.yokla();
    expect(b.goster).not.toHaveBeenCalled();
  });

  it('pencere odaktaysa bildirmez', async () => {
    const { h, o, goster } = kur();
    o.odakta = true;
    await h.yokla();
    expect(goster).not.toHaveBeenCalled();
  });

  it('kullanıcı etkin değilken yok, dönüşte bir kez var', async () => {
    const { h, o, goster } = kur();
    o.etkin = false;
    await h.yokla();
    await h.yokla();
    expect(goster).not.toHaveBeenCalled();
    o.etkin = true;
    await h.yokla();
    await h.yokla();
    expect(goster).toHaveBeenCalledTimes(1);
  });

  it('aynı sonraki için tek bildirim; yeni sonraki yeniden bildirir', async () => {
    const { h, o, goster } = kur();
    await h.yokla();
    await h.yokla();
    expect(goster).toHaveBeenCalledTimes(1);
    o.durum.sonraki = '2026-12-05T09:00:00.000Z';
    await h.yokla();
    expect(goster).toHaveBeenCalledTimes(2);
  });

  it('kayıt modu ya da kopmanın kapattığı bildirim aynı vade için yeniden çıkar; kapalı bildirimsiz kapat bastırmayı bozmaz', async () => {
    const { h, goster } = kur();
    goster.mockReturnValue({ kapat: vi.fn() });
    await h.yokla();
    h.kapat();
    await h.yokla();
    expect(goster).toHaveBeenCalledTimes(2);
    const b = kur();
    await b.h.yokla();
    b.h.kapat();
    await b.h.yokla();
    expect(b.goster).toHaveBeenCalledTimes(1);
  });

  it('sonraki null iken de tekrar bildirmez', async () => {
    const { h, goster } = kur({ sonraki: null });
    await h.yokla();
    await h.yokla();
    expect(goster).toHaveBeenCalledTimes(1);
  });

  it('durumSor hata dönerse sessiz; sonra düzelince bildirir', async () => {
    const { h, o, goster } = kur();
    o.hata = true;
    await expect(h.yokla()).resolves.toBeUndefined();
    expect(goster).not.toHaveBeenCalled();
    o.hata = false;
    await h.yokla();
    expect(goster).toHaveBeenCalledTimes(1);
  });

  it('kayıt modu geçişi ve host kopmasında açık bildirim kapatılır (S10)', async () => {
    const kapatFn = vi.fn();
    const durum: IlanDurumKesiti = { vadesiGeldi: true, sonraki: '2026-11-28T09:00:00.000Z', suren: null };
    const h = new IlanHatirlatma({
      bagli: () => true,
      durumSor: async () => ({ ...durum }),
      etkin: () => true,
      odakta: () => false,
      goster: () => ({ kapat: kapatFn }),
    });

    const modFn: Array<() => void> = [];
    const durumFn: Array<(d: { durum: string }) => void> = [];
    const vekili: IlanHatirlatmaVekili = {
      modGecisiDinle: (fn) => {
        modFn.push(fn);
        return () => {
          const i = modFn.indexOf(fn);
          if (i >= 0) modFn.splice(i, 1);
        };
      },
      durumDinle: (fn) => {
        durumFn.push(fn);
        return () => {
          const i = durumFn.indexOf(fn);
          if (i >= 0) durumFn.splice(i, 1);
        };
      },
    };
    const birak = ilanHatirlatmaBagla(h, vekili);

    // İlk bildirim açılır; kayıt modu geçişi kapatır (tek çağrı)
    await h.yokla();
    expect(kapatFn).not.toHaveBeenCalled();
    for (const fn of [...modFn]) fn();
    expect(kapatFn).toHaveBeenCalledTimes(1);
    for (const fn of [...modFn]) fn();
    expect(kapatFn).toHaveBeenCalledTimes(1);

    // Yeni sonraki için ikinci bildirim açılır; bagli olayı kapatmaz, kopuk kapatır
    durum.sonraki = '2026-12-01T09:00:00.000Z';
    await h.yokla();
    for (const fn of [...durumFn]) fn({ durum: 'bagli' });
    expect(kapatFn).toHaveBeenCalledTimes(1);
    for (const fn of [...durumFn]) fn({ durum: 'kopuk' });
    expect(kapatFn).toHaveBeenCalledTimes(2);

    // Bırakma dinleyicileri temizler ve açık bildirimi kapatır
    durum.sonraki = '2026-12-05T09:00:00.000Z';
    await h.yokla();
    birak();
    expect(kapatFn).toHaveBeenCalledTimes(3);
    expect(modFn).toHaveLength(0);
    expect(durumFn).toHaveLength(0);
  });

  it('süren yoklama sırasında kapat() gelirse geç yanıt bildirim açmaz', async () => {
    let coz: ((d: IlanDurumKesiti) => void) | undefined;
    const goster = vi.fn();
    const h = new IlanHatirlatma({
      bagli: () => true,
      durumSor: () => new Promise<IlanDurumKesiti>((r) => {
        coz = r;
      }),
      etkin: () => true,
      odakta: () => false,
      goster,
    });

    const p = h.yokla();
    h.kapat();
    coz?.({ vadesiGeldi: true, sonraki: '2026-11-28T09:00:00.000Z', suren: null });
    await p;
    expect(goster).not.toHaveBeenCalled();
  });

  it('yeni bildirim gösterilmeden önce önceki bildirim kapatılır', async () => {
    const kapatlar = [vi.fn(), vi.fn()];
    let sira = 0;
    const durum: IlanDurumKesiti = { vadesiGeldi: true, sonraki: '2026-11-28T09:00:00.000Z', suren: null };
    const h = new IlanHatirlatma({
      bagli: () => true,
      durumSor: async () => ({ ...durum }),
      etkin: () => true,
      odakta: () => false,
      goster: () => ({ kapat: kapatlar[sira++]! }),
    });

    await h.yokla();
    expect(kapatlar[0]).not.toHaveBeenCalled();
    durum.sonraki = '2026-12-02T09:00:00.000Z';
    await h.yokla();
    expect(kapatlar[0]).toHaveBeenCalledTimes(1);
    expect(kapatlar[1]).not.toHaveBeenCalled();
    h.kapat();
    expect(kapatlar[1]).toHaveBeenCalledTimes(1);
  });
});
