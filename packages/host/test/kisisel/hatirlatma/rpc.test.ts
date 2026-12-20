import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import {
  HatirlatmaDeneSonucuSemasi, HatirlatmaListeSonucuSemasi, HatirlatmaYanitlaSonucuSemasi, HatirlatmaYazimSonucuSemasi,
  KisiselOzetSonucuSemasi, YanitSemasi, type Metod,
} from '@ofis/contracts';
import { IpcSunucusu } from '../../../src/ipc/sunucu.js';
import { hatirlatmaMetotlariKaydet } from '../../../src/kisisel/hatirlatma/bildirim.js';
import { idIle, Istemci } from '../../yardimci/istemci.js';
import { DK, KANARYA, kur } from './kurulum.js';

// IPC işleyicileri ve çıkış hattı gerçek, taşıma bellek içindedir.
vi.mock('node:net', async importOriginal => {
  const net = await importOriginal<typeof import('node:net')>();
  const { EventEmitter } = await import('node:events');
  const { writeFileSync } = await import('node:fs');
  class Baglanti extends EventEmitter {
    es?: Baglanti;
    destroyed = false;
    writable = true;
    kodlama = false;
    setEncoding() { this.kodlama = true; }
    write(veri: string) {
      queueMicrotask(() => {
        const es = this.es;
        if (es && !es.destroyed) es.emit('data', es.kodlama ? veri : Buffer.from(veri));
      });
      return true;
    }
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      this.writable = false;
      this.emit('close');
      this.es?.destroy();
    }
  }
  let bagla: ((s: Baglanti) => void) | undefined;
  return {
    ...net,
    createServer(dinle: (s: Baglanti) => void) {
      bagla = dinle;
      return Object.assign(new EventEmitter(), {
        listen(yol: string, hazir: () => void) { writeFileSync(yol, '', { mode: 0o600 }); hazir(); },
        close(bitti: () => void) { bagla = undefined; bitti(); },
      });
    },
    connect(_yol: string, hazir: () => void) {
      const istemci = new Baglanti();
      const sunucu = new Baglanti();
      istemci.es = sunucu;
      sunucu.es = istemci;
      bagla?.(sunucu);
      queueMicrotask(hazir);
      return istemci;
    },
  };
});

vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...fs,
    async lstat(yol: string) {
      const bilgi = await fs.lstat(yol);
      return yol.endsWith('/host.sock') ? Object.assign(bilgi, { isSocket: () => true }) : bilgi;
    },
  };
});

it('UI IPC hatırlatma işlemlerini şemayla doğrular ve mod geçişindeki gecikmiş sağlık gövdesini saklar', async () => {
  const k = kur();
  const soketYolu = join(k.dizin, 'host.sock');
  const token = 'cd'.repeat(32);
  const sunucu = new IpcSunucusu({ soketYolu, token, hostVersion: 'test', kayitModu: k.mod });
  const servis = k.ortam.servis;
  const gercekListe = servis.liste;
  const casus = vi.spyOn(servis, 'liste');
  try {
    hatirlatmaMetotlariKaydet(sunucu, servis);
    await sunucu.dinle();
    let sira = 0;
    async function bagla(rol: 'ui' | 'kanca' = 'ui', giz = token) {
      const istemci = await Istemci.ac(soketYolu);
      istemci.gonder({ protocolVersion: 1, token: giz, rol });
      expect((await istemci.bekle(1))[0]).toMatchObject({ ok: true });
      return {
        kapat: () => istemci.soket.destroy(),
        async cagir(method: Metod, params: unknown = {}) {
          const id = String(++sira);
          istemci.gonder({ v: 1, id, method, params });
          return YanitSemasi.parse(await istemci.bul(idIle(id)));
        },
      };
    }
    const ui = await bagla();
    const kanca = await bagla('kanca', sunucu.kancaTokenUret('kosu-1', 60_000));
    expect(await kanca.cagir('hatirlatma.liste')).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
    expect(await ui.cagir('hatirlatma.kaydet', { saglik: { ad: KANARYA } })).toMatchObject({
      ok: false, hata: { kod: 'gecersiz_istek' },
    });
    const dene = await ui.cagir('hatirlatma.dene');
    expect(dene.ok && HatirlatmaDeneSonucuSemasi.parse(dene.result).denemeler).toHaveLength(2);
    await k.dogrula();
    const yazim = await ui.cagir('hatirlatma.kaydet', {
      dilim: 'sabah', zamanlama: { saat: '08:00', kanallar: ['mac'] }, saglik: { ad: KANARYA },
    });
    if (!yazim.ok) throw new Error(yazim.hata.kod);
    const { id: planId } = HatirlatmaYazimSonucuSemasi.parse(yazim.result);
    k.durum.simdi += DK;
    await k.tik();

    const liste = await ui.cagir('hatirlatma.liste');
    if (!liste.ok) throw new Error(liste.hata.kod);
    const o = HatirlatmaListeSonucuSemasi.parse(liste.result).hatirlatmalar[0];
    expect(o).toMatchObject({ ad: KANARYA, dilim: 'sabah' });
    if (!o) throw new Error('Hatırlatma yok');
    const aldim = await ui.cagir('hatirlatma.yanitla', { id: o.id, revizyon: o.revizyon, eylem: 'aldim' });
    expect(aldim.ok && HatirlatmaYanitlaSonucuSemasi.parse(aldim.result)).toMatchObject({ durum: 'alindi', uygulandi: true });
    const ozet = await ui.cagir('kisisel.ozet');
    expect(ozet.ok && KisiselOzetSonucuSemasi.parse(ozet.result)).toMatchObject({ ilac: { bekleyen: 0 } });

    casus.mockImplementationOnce(() => {
      const sonuc = gercekListe();
      queueMicrotask(() => { k.mod.ayarla(true); });
      return sonuc;
    });
    const gec = await ui.cagir('hatirlatma.liste');
    // Yazımdan önce mod açıldı: geç yanıt içeriksiz reddedilir (bulgu 3).
    expect(gec).toMatchObject({ ok: false, modRev: 0, hata: { kod: 'kayit_modu' } });
    expect(JSON.stringify(gec)).not.toContain(KANARYA);
    ui.kapat();

    const yeniUi = await bagla();
    expect(await yeniUi.cagir('hatirlatma.liste')).toMatchObject({ ok: true, modRev: 1, result: { planlar: [], hatirlatmalar: [] } });
    expect(await yeniUi.cagir('hatirlatma.sil', { id: planId })).toMatchObject({ ok: false, hata: { kod: 'kayit_modu' } });
    k.mod.ayarla(false);
    expect(await yeniUi.cagir('hatirlatma.sil', { id: planId })).toMatchObject({ ok: true, result: { id: planId } });
    expect(await yeniUi.cagir('hatirlatma.liste')).toMatchObject({ ok: true, result: { planlar: [], hatirlatmalar: [] } });
  } finally {
    await sunucu.kapat();
    k.kapat();
  }
});
