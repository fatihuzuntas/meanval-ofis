// RPC kaydı + sonuç sözleşmeleri ve calisan.hesapAta (kalıcı, elle; YAML yorumları korunur).
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SONUC_SOZLESMELERI, type Metod } from '@ofis/contracts';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { BellekOnayliDepo } from '../../src/config/onayliDepo.js';
import { ConfigYazici } from '../../src/config/yazici.js';
import { ConfigYukleyici } from '../../src/config/yukleyici.js';
import { cekirdekMetotlariKaydet } from '../../src/ipc/metotlar.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import type { IstekBaglami } from '../../src/ipc/tipler.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { OrkestraServisi } from '../../src/orkestrasyon/servis.js';
import type { OfisYamlBagi } from '../../src/showcase/bag.js';
import { kurulumOnayla } from '../config/kurulum.js';
import { bekle, durum, geciciDizin, kayit, SahteAdaptor, testDb } from './yardimci.js';

let dizin: string;
let servis: OrkestraServisi;
let yazici: OlayYazici;
let yukleyici: ConfigYukleyici;
let dosyaYolu: string;
let db: ReturnType<typeof testDb>;

const baglam: IstekBaglami = {
  rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi', kapaninca: () => undefined,
  yanittanSonra: () => undefined, cerceveGonder: () => true,
};

beforeEach(async () => {
  dizin = await geciciDizin();
  await mkdir(join(dizin, 'proje'));
  dosyaYolu = join(dizin, 'ofis.yaml');
  await writeFile(dosyaYolu, `# ofis
surum: 4
ofis: { ad: Test }
kurumlar:
  meanval: { ad: Meanval }
  kisisel: { ad: Kişisel }
odalar:
  - { id: beyin, ad: Beyin }
hesaplar:
  - { id: claude-ana, saglayici: claude, home: varsayilan }
  - { id: claude-yedek, saglayici: claude, home: varsayilan }
  - { id: codex-ana, saglayici: codex, home: varsayilan }
calisanlar:
  - id: yazar
    oda: beyin
    rol: Yazar
    saglayici: claude
    model: sonnet
    hesap: claude-ana # elle atanır
    kalkan: kapali
`);
  const cy = new ConfigYazici();
  yukleyici = new ConfigYukleyici(dosyaYolu, { yazici: cy, onayliDepo: new BellekOnayliDepo() });
  await kurulumOnayla(yukleyici);
  const bag: OfisYamlBagi = {
    dosyaYolu, yazici: cy, etkinYapilandirma: () => yukleyici.etkinYapilandirma(), onayliOzetAl: () => yukleyici.onayliOzetDegeri(),
  };
  db = testDb();
  yazici = new OlayYazici(db, { araMs: 5 });
  servis = new OrkestraServisi({
    db, olayYaz: (o) => yazici.yaz(o), etkin: () => yukleyici.etkinYapilandirma(), bag,
    adaptorler: kayit(new SahteAdaptor('claude', () => ({ olaylar: [{ type: 'started' }, { type: 'done', rapor: 'ok' }] }))),
    veriDizini: join(dizin, 'veri'), ofisYamlYolu: dosyaYolu,
  });
});
afterEach(async () => {
  await servis.durdur();
  yazici.kapat();
  await rm(dizin, { recursive: true, force: true });
});

function ipcKur() {
  const sunucu = new IpcSunucusu({ soketYolu: join(dizin, 'ipc', 'host.sock'), kayitModu: new KayitModu(), hostVersion: '1' });
  const kayitSpy = vi.spyOn(sunucu, 'metotKaydet');
  cekirdekMetotlariKaydet({ sunucu, yayinci: yazici, hostVersion: '1', orkestraServisi: servis });
  return async (method: Metod, params: unknown) => {
    const kayitli = kayitSpy.mock.calls.find(([ad]) => ad === method);
    const sozlesme = SONUC_SOZLESMELERI[method];
    if (!kayitli || !sozlesme) throw new Error(`RPC kayıtlı değil: ${method}`);
    expect(kayitli[2]).toMatchObject({ roller: ['ui'] });
    return sozlesme.sema.parse(await kayitli[1](params, baglam)) as Record<string, unknown>;
  };
}

describe('orkestrasyon RPC', () => {
  it('yedi metot kayıtlı; sonuçlar sözleşmeye uyar; geçersiz parametre reddedilir', async () => {
    const cagir = ipcKur();
    await servis.baslat();
    await expect(cagir('gorev.olustur', { calisanId: 'yazar' })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    await expect(cagir('gorev.olustur', { calisanId: 'yazar', prompt: 'x', fazla: 1 })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    const s = await cagir('gorev.olustur', { calisanId: 'yazar', prompt: 'merhaba' });
    await bekle(() => durum(db, String(s['kosuId'])) === 'bitti');
    expect(await cagir('gorev.iptal', { gorevId: s['gorevId'] })).toEqual({ iptal: false, durum: 'bitti' });
    await expect(cagir('gorev.devamEt', { gorevId: s['gorevId'] })).rejects.toMatchObject({ kod: 'devam_edilemez' });
    await expect(cagir('kosu.devam', { kosuId: 'yok' })).rejects.toMatchObject({ kod: 'kosu_yok' });
    await expect(cagir('kosu.hariciYap', { kosuId: 'yok' })).rejects.toMatchObject({ kod: 'kosu_yok' });
    const h = await cagir('hesap.yokla', {});
    expect((h['hesaplar'] as unknown[]).length).toBe(3);
    expect(await cagir('calisan.hesapAta', { calisanId: 'yazar', hesapId: 'claude-yedek' }))
      .toEqual({ calisanId: 'yazar', hesapId: 'claude-yedek', saglayici: 'claude' });
  });

  it('calisan.hesapAta: yalnız aynı sağlayıcının hesabı; yorum korunur; limit tetiklemez', async () => {
    await expect(servis.hesapAta({ calisanId: 'yazar', hesapId: 'codex-ana' })).rejects.toMatchObject({ kod: 'hesap_yok' });
    await expect(servis.hesapAta({ calisanId: 'yok', hesapId: 'claude-ana' })).rejects.toMatchObject({ kod: 'calisan_yok' });
    await servis.hesapAta({ calisanId: 'yazar', hesapId: 'claude-yedek' });
    const metin = await readFile(dosyaYolu, 'utf8');
    expect(metin).toContain('hesap: claude-yedek # elle atanır');
    expect(servis.kota.uygunMu('claude-ana')).toBe(true);
  });
});
