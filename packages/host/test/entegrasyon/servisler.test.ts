// L1 uçtan uca: D5 bulguları (metotlar.ts:85 yaşam, index.ts:91/128 kasa, ozet/yasamDongusu.ts:30
// `hatirlatma.liste`) gerçek `hostBaslat` + gerçek soket üzerinden. Kasa çalışırken açılan kişisel
// modülle açılır; abonelik ve birleşik vade aynı kasayı görür. Ağ yalnız sahte Showcase.
import { readFile, writeFile } from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONFIG_DEBOUNCE_MS } from '../../src/baslat/yapilandirma.js';
import { dbAc } from '../../src/db.js';
import { BellekAnahtarSaglayici } from '../../src/kisisel/anahtar.js';
import { acikYaml, baglan, hostAc, hostSecenekleri, ilkKurulumuOnayla, kurulumHazirla, sahteleriKur } from './yardimci.js';

let kok: string;
const temizlik: (() => unknown)[] = [];
beforeEach(async () => {
  kok = await mkdtemp(join(tmpdir(), 'os-'));
});
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(kok, { recursive: true, force: true });
});

type Cagir = (m: string, p?: unknown) => Promise<Record<string, unknown>>;

/** Elle yeniden yükleme; onay isteyen değişiklik varsa onay bandından kabul edilir. */
async function yenidenYukle(cagir: Cagir): Promise<void> {
  const r = await cagir('config.yenidenYukle', {});
  const ozet = (r['result'] as { bekleyenOzet: string | null }).bekleyenOzet;
  if (ozet !== null) expect(await cagir('config.kalkanOnayla', { ozet, karar: 'kabul' })).toMatchObject({ ok: true, result: { uygulandi: true } });
}

async function bekle<T>(fn: () => Promise<T | undefined> | T | undefined, ms = 10_000): Promise<T> {
  const son = Date.now() + ms;
  for (;;) {
    const d = await fn();
    if (d !== undefined) return d;
    if (Date.now() > son) throw new Error('Bekleme zaman aşımı');
    await new Promise((coz) => setTimeout(coz, 25));
  }
}

describe('üretim hostunda M2/M1b/M3 RPC yüzü', () => {
  it('proje.pano, yetenek.liste, hatirlatma.liste kayıtlı; kişisel modül yokken kasa kapalı', async () => {
    const k = await kurulumHazirla(kok, (p) => acikYaml(p));
    const host = await hostAc(hostSecenekleri(k, sahteleriKur()), temizlik);
    const cagir = await baglan(host, temizlik);
    await ilkKurulumuOnayla(cagir);
    const pano = await cagir('proje.pano', {});
    expect(pano).toMatchObject({ ok: true });
    expect(JSON.stringify(pano['result'])).toContain('crm-vitrin');
    expect(await cagir('proje.durumDegistir', { projeId: 'crm-vitrin', durum: 'beklemede' }))
      .toMatchObject({ ok: true });
    expect(await readFile(k.yamlYolu, 'utf8')).toMatch(/durum: beklemede/);
    expect(await cagir('yetenek.liste', {})).toMatchObject({ ok: true });
    expect(await cagir('hatirlatma.liste', {})).toMatchObject({ ok: false, hata: { kod: 'kasa_kilitli' } });
    expect(await cagir('abonelik.kaydet', {
      kurum: 'kisisel', etiket: 'Ev interneti', tur: 'ev', dongu: 'aylik', vade: '2026-12-01',
    })).toMatchObject({ ok: false, hata: { kod: 'abonelik_kapali' } });
    expect(host.servisler.kasa.al()).toBeNull();
  });

  it('host çalışırken kişisel finans açılır → kasa açılır; abonelik ve vade.liste aynı kasayı görür; kapanınca kasa kapanır', async () => {
    const k = await kurulumHazirla(kok, (p) => acikYaml(p));
    const sec = hostSecenekleri(k, sahteleriKur());
    const host = await hostAc({ ...sec, servis: { ...sec.servis, kasaAnahtari: new BellekAnahtarSaglayici() } }, temizlik);
    const cagir = await baglan(host, temizlik);
    await ilkKurulumuOnayla(cagir);
    expect(host.servisler.kasa.al()).toBeNull();

    const ham = await readFile(k.yamlYolu, 'utf8');
    await writeFile(k.yamlYolu, `${ham}kisisel:\n  finans: {etkin: true}\n`);
    await yenidenYukle(cagir);
    await bekle(() => host.servisler.kasa.al()?.durum === 'acik' ? true : undefined);
    // D9 kisisel.ts:84: `abonelik` bölümü yokken kasa açık olsa da abonelik erişimi kapalıdır.
    // Canlı 6 madde 7: arayüz kapalılığı kayıttan önce, salt okuma `abonelik.durum` ile öğrenir.
    expect(await cagir('abonelik.durum', {})).toMatchObject({ ok: true, result: { etkin: false } });
    expect(await cagir('abonelik.kaydet', {
      kurum: 'kisisel', etiket: 'Ev interneti', tur: 'ev', dongu: 'aylik', vade: '2026-12-01',
    })).toMatchObject({ ok: false, hata: { kod: 'abonelik_kapali', mesaj: 'Abonelik bölümü kapalı (ofis.yaml)' } });
    await writeFile(k.yamlYolu, `${ham}kisisel:\n  finans: {etkin: true}\nabonelik: {etkin: true}\n`);
    await yenidenYukle(cagir);

    expect(await cagir('abonelik.durum', {})).toMatchObject({ ok: true, result: { etkin: true } });
    const kayit = await cagir('abonelik.kaydet', {
      kurum: 'kisisel', etiket: 'Ev interneti', tur: 'ev', dongu: 'aylik', vade: '2026-12-01', tutarKurus: 50000,
    });
    expect(kayit).toMatchObject({ ok: true });
    const vade = await cagir('vade.liste', {});
    expect(vade).toMatchObject({ ok: true });
    expect(JSON.stringify(vade['result'])).toContain('Ev interneti');

    await writeFile(k.yamlYolu, ham);
    await yenidenYukle(cagir);
    await bekle(() => host.servisler.kasa.al() === null ? true : undefined);
    expect(await cagir('abonelik.durum', {})).toMatchObject({ ok: true, result: { etkin: false } });
    expect(await cagir('abonelik.kaydet', {
      kurum: 'kisisel', etiket: 'Başka', tur: 'ev', dongu: 'aylik', vade: '2026-12-01',
    })).toMatchObject({ ok: false, hata: { kod: 'abonelik_kapali' } });
  });

  it('bulgu 11: etkin yapılandırma değişince içeriksiz config.degisti yazılır; değişmeyen yeniden yükleme yazmaz', async () => {
    const k = await kurulumHazirla(kok, (p) => acikYaml(p));
    const host = await hostAc(hostSecenekleri(k, sahteleriKur()), temizlik);
    const cagir = await baglan(host, temizlik);
    await ilkKurulumuOnayla(cagir);
    const db = dbAc(host.yollar.ofisDb);
    temizlik.push(() => db.kapat());
    const olaylar = () => db.all<{ payload: string }>("SELECT payload FROM event WHERE type = 'config.degisti'");
    // İlk kurulum onayının izleyici tetiği (debounce) yerleşsin; taban ondan sonra sayılır.
    await new Promise((coz) => setTimeout(coz, CONFIG_DEBOUNCE_MS * 2));
    const once = olaylar().length;
    await yenidenYukle(cagir);
    expect(olaylar()).toHaveLength(once);
    const ham = await readFile(k.yamlYolu, 'utf8');
    await writeFile(k.yamlYolu, ham.replace('ofis: {ad: Test Ofis}', 'ofis: {ad: Test Ofis 2}'));
    await yenidenYukle(cagir);
    await bekle(() => olaylar().length > once ? true : undefined);
    // İzleyicinin aynı yazım için geç tetiği özet değişmediğinden ikinci olay üretmez.
    await new Promise((coz) => setTimeout(coz, CONFIG_DEBOUNCE_MS * 2));
    const son = olaylar();
    expect(son).toHaveLength(once + 1);
    expect(Object.keys(JSON.parse(son[son.length - 1]?.payload ?? '{}') as object).sort()).toEqual(['ts', 'type']);
  });

  it('D5 index.ts:108: İş Kabul çalışanı host çalışırken eklenince intake yeniden başlatmasız çalışır', async () => {
    const k = await kurulumHazirla(kok, (p) => acikYaml(p).replace(/\s+- \{id: is-kabul[^\n]*\n/, '\n  - {id: yazar, oda: satis, rol: Yazar, saglayici: claude, model: haiku, hesap: claude-ana}\n'));
    const s = sahteleriKur();
    const host = await hostAc(hostSecenekleri(k, s), temizlik);
    const cagir = await baglan(host, temizlik);
    await ilkKurulumuOnayla(cagir);
    expect(await cagir('intake.baslat', { mesaj: 'Yeni iş' })).toMatchObject({ ok: false, hata: { kod: 'saglayici_yok' } });
    expect(s.query).not.toHaveBeenCalled();
    const ham = await readFile(k.yamlYolu, 'utf8');
    await writeFile(k.yamlYolu, ham.replace('calisanlar:\n', 'calisanlar:\n  - {id: is-kabul, oda: satis, rol: İş Kabul, saglayici: claude, model: haiku, hesap: claude-ana}\n'));
    await yenidenYukle(cagir);
    expect(await cagir('intake.baslat', { mesaj: 'Yeni iş' })).toMatchObject({ ok: true, result: { ozet: 'Yeni iş özeti' } });
    expect(s.query).toHaveBeenCalledTimes(1);
  });
});

describe('D9 yapilandirma.ts:146: yapılandırma kabulü hostta denetlenir', () => {
  it('kayıt modu açıkken ve mod değiştikten sonra kabul reddedilir; kart yenilenince kabul edilir', async () => {
    const k = await kurulumHazirla(kok, (p) => acikYaml(p));
    const host = await hostAc(hostSecenekleri(k, sahteleriKur()), temizlik);
    const cagir = await baglan(host, temizlik);
    const kart = async () => ((await cagir('config.yenidenYukle', {}))['result'] as { bekleyenOzet: string }).bekleyenOzet;
    const ozet = await kart();
    expect(ozet).toMatch(/^[0-9a-f-]+$/);
    host.sunucu.kayitModu.ayarla(true);
    expect(await cagir('config.kalkanOnayla', { ozet, karar: 'kabul' })).toMatchObject({ ok: false, hata: { kod: 'kayit_modu' } });
    // Kayıt modunda açılan kart da kabul edilemez.
    expect(await kart()).toBe(ozet);
    expect(await cagir('config.kalkanOnayla', { ozet, karar: 'kabul' })).toMatchObject({ ok: false, hata: { kod: 'kayit_modu' } });
    host.sunucu.kayitModu.ayarla(false);
    // Mod değişti: önceki kart revizyonu geçersiz.
    expect(await cagir('config.kalkanOnayla', { ozet, karar: 'kabul' })).toMatchObject({ ok: false, hata: { kod: 'kayit_modu' } });
    expect(await kart()).toBe(ozet);
    expect(await cagir('config.kalkanOnayla', { ozet, karar: 'kabul' })).toMatchObject({ ok: true, result: { uygulandi: true } });
  });
});
