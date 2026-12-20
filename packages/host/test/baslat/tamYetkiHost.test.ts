// Tam yetki bütünleştirmesi: Bağlantılar RPC'leri üretim host'unda bağlı; PIN özeti sır yazıcısına
// gider, yanıtta PIN yok; kayıt modunda kapalı. Gerçek host + soket, sahte sır yazıcısı; ağ yok.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BellekSirYazici } from '../../src/baglanti/sirYazici.js';
import { acikYaml, baglan, hostAc, hostSecenekleri, kurulumHazirla, sahteleriKur } from '../entegrasyon/yardimci.js';

vi.setConfig({ testTimeout: 60_000 });

let kok: string;
const temizlik: (() => unknown)[] = [];
beforeEach(async () => { kok = await mkdtemp(join(tmpdir(), 'tyh-')); });
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(kok, { recursive: true, force: true });
});

describe('tam yetki host kompozisyonu', () => {
  it('PIN Bağlantılar ekranından yazılır; özet sır yazıcısında, yanıtta PIN yok; kayıt modunda kapalı', async () => {
    const k = await kurulumHazirla(kok, (p) => acikYaml(p));
    const sirYazici = new BellekSirYazici();
    const s = sahteleriKur();
    const sec = hostSecenekleri(k, s);
    const host = await hostAc({
      ...sec, servis: { ...sec.servis, sirYazici, sirOku: (ad) => sirYazici.degerler.get(ad) ?? null },
    }, temizlik);
    const cagir = await baglan(host, temizlik);

    const ilk = await cagir('baglanti.durum', {});
    expect(ilk).toMatchObject({ ok: true, result: { telegram: { pin: 'yok', oturum: 'kapali', bot: 'yok' } } });

    const pin = '482913';
    const yanit = await cagir('baglanti.telegramPinAyarla', { pin });
    expect(yanit).toMatchObject({ ok: true, result: { tamam: true } });
    expect(JSON.stringify(yanit)).not.toContain(pin);
    const ozet = sirYazici.degerler.get('ofis.telegram.pin');
    expect(ozet).toMatch(/^s1\./);
    expect(ozet).not.toContain(pin);
    expect(await cagir('baglanti.durum', {})).toMatchObject({ ok: true, result: { telegram: { pin: 'var', oturum: 'kapali' } } });
    expect(await cagir('baglanti.telegramPinAyarla', { pin: '12' })).toMatchObject({ ok: false });

    host.sunucu.kayitModu.ayarla(true);
    expect(await cagir('baglanti.durum', {})).toMatchObject({ ok: false, hata: { kod: 'kayit_modu' } });
    expect(await cagir('baglanti.sirSil', { hedef: { tur: 'telegram.pin' } })).toMatchObject({ ok: false, hata: { kod: 'kayit_modu' } });
    expect(sirYazici.degerler.has('ofis.telegram.pin')).toBe(true);
  });
});
