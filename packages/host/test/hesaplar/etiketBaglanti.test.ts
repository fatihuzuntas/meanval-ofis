// Hesaplar ekranı: etiket düzenleme (varsayılan hesap dahil), tokensız bağlantı testi, hesap listesi.
// Sahte CLI ve geçici dizin; gerçek login/CLI yok. CLI çıktısındaki e-posta hiçbir sonuca sızmaz.
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readdir, readFile, readlink, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SONUC_SOZLESMELERI, type HesapDurumu, type Metod } from '@ofis/contracts';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { BellekOnayliDepo } from '../../src/config/onayliDepo.js';
import { ConfigYazici } from '../../src/config/yazici.js';
import { ConfigYukleyici } from '../../src/config/yukleyici.js';
import { hesapMetotlariKaydet, HesapServisi, type HesapKomutu, type HesapServisSecenekleri } from '../../src/hesaplar/index.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import type { IstekBaglami } from '../../src/ipc/tipler.js';
import type { KomutCiktisi } from '../../src/surec/gozlem.js';
import type { OfisYamlBagi } from '../../src/showcase/bag.js';
import { kurulumOnayla } from '../config/kurulum.js';

const EPOSTA = 'gizli.kisi@ornek-alan.com';
const YAML = `# ofis başı yorumu
surum: 4
ofis: { ad: Test }
kurumlar:
  meanval: { ad: Meanval }
  kisisel: { ad: Kişisel }
odalar:
  - { id: beyin, ad: Beyin }
hesaplar:
  - { id: codex-ana, saglayici: codex, home: varsayilan }
  - id: claude-ana
    saglayici: claude
    etiket: ornek@alan # CLI hesabı
    home: varsayilan
  - { id: agy-ana, saglayici: agy, home: varsayilan }
  - { id: claude-ozel, saglayici: claude, home: ~/ozel-claude }
calisanlar:
  - id: yazar
    oda: beyin
    rol: Yazar
    saglayici: claude
    model: sonnet
    hesap: claude-ana
    kalkan: kapali
`;

let dizin: string;
let ev: string;
let veri: string;
let yamlYolu: string;
let yukleyici: ConfigYukleyici;
let bag: OfisYamlBagi;
let komutlar: Array<{ bin: string; args: string[]; ek: Record<string, string> }>;
let cevap: () => Promise<KomutCiktisi>;
let servis: HesapServisi;

const baglam: IstekBaglami = {
  rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi', kapaninca: () => undefined,
  yanittanSonra: () => undefined, cerceveGonder: () => true,
};

const sahteKomut: HesapKomutu = (bin, args, ek) => {
  komutlar.push({ bin, args: [...args], ek: { ...ek } });
  return cevap();
};
const kodla = (kod: number): (() => Promise<KomutCiktisi>) => () => Promise.resolve({ kod, cikti: `Logged in as ${EPOSTA}` });

function servisKur(ek: Partial<HesapServisSecenekleri> = {}): HesapServisi {
  servis.durdur();
  servis = new HesapServisi({
    veriDizini: veri, ev, bag, komut: sahteKomut,
    ikili: (s) => (s === 'claude' ? '/opt/sahte/claude' : '/opt/sahte/codex'),
    yoklamaAraMs: 60_000, ...ek,
  });
  return servis;
}

async function agac(kok: string): Promise<string> {
  const satirlar: string[] = [];
  async function gez(yol: string, goreli: string): Promise<void> {
    const b = await lstat(yol);
    if (b.isSymbolicLink()) satirlar.push(`L ${goreli} -> ${await readlink(yol)}`);
    else if (b.isDirectory()) {
      satirlar.push(`D ${goreli} ${(b.mode & 0o777).toString(8)}`);
      for (const ad of (await readdir(yol)).sort()) await gez(join(yol, ad), `${goreli}/${ad}`);
    } else satirlar.push(`F ${goreli} ${createHash('sha256').update(await readFile(yol)).digest('hex')} ${b.mtimeMs}`);
  }
  await gez(kok, '.');
  return satirlar.join('\n');
}

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'hesap-etiket-'));
  ev = join(dizin, 'ev');
  veri = join(dizin, 'veri');
  await mkdir(join(ev, '.claude', 'agents'), { recursive: true });
  await writeFile(join(ev, '.claude', '.credentials.json'), 'GIZLI-TOKEN');
  await writeFile(join(ev, '.claude', 'settings.json'), '{}');
  await mkdir(join(ev, '.codex'), { recursive: true });
  await writeFile(join(ev, '.codex', 'auth.json'), 'GIZLI-CODEX');
  yamlYolu = join(dizin, 'ofis.yaml');
  await writeFile(yamlYolu, YAML);
  const yazici = new ConfigYazici();
  yukleyici = new ConfigYukleyici(yamlYolu, { yazici, onayliDepo: new BellekOnayliDepo() });
  await kurulumOnayla(yukleyici);
  bag = { dosyaYolu: yamlYolu, yazici, etkinYapilandirma: () => yukleyici.etkinYapilandirma(), onayliOzetAl: () => yukleyici.onayliOzetDegeri() };
  komutlar = [];
  cevap = kodla(0);
  servis = new HesapServisi({ veriDizini: veri, ev, bag, ikili: () => null });
  servisKur();
});
afterEach(async () => {
  servis.durdur();
  await rm(dizin, { recursive: true, force: true });
});

const yenile = async (): Promise<void> => {
  expect((await yukleyici.yukle()).durum).toBe('hazir');
  expect(yukleyici.bekleyenOnay()).toBeNull();
};
const etiketi = (id: string): string | undefined => yukleyici.etkinYapilandirma()?.hesaplar?.find((h) => h.id === id)?.etiket;
const dosya = (): Promise<string> => readFile(yamlYolu, 'utf8');

describe('hesap.etiketDuzenle', () => {
  it('varsayılan hesapta çalışır; satır içi yorum ve dosya başı yorumu korunur; onay bandı çıkmaz', async () => {
    expect(await servis.etiketDuzenle({ hesapId: 'claude-ana', etiket: 'Ana hesap' })).toEqual({ hesapId: 'claude-ana', etiket: 'Ana hesap' });
    const icerik = await dosya();
    expect(icerik).toContain('etiket: Ana hesap # CLI hesabı');
    expect(icerik.startsWith('# ofis başı yorumu\n')).toBe(true);
    expect(etiketi('claude-ana')).toBe('Ana hesap');
    await yenile();
    expect(etiketi('claude-ana')).toBe('Ana hesap');
  });

  it('boş etiket anahtarı kaldırır; etiketsiz hesapta boş ve aynı değer dosyayı değiştirmez', async () => {
    expect(await servis.etiketDuzenle({ hesapId: 'claude-ana', etiket: '' })).toEqual({ hesapId: 'claude-ana', etiket: null });
    await yenile();
    expect(etiketi('claude-ana')).toBeUndefined();
    expect(await dosya()).not.toContain('ornek@alan');
    const once = await dosya();
    await servis.etiketDuzenle({ hesapId: 'codex-ana', etiket: '' });
    await servis.etiketDuzenle({ hesapId: 'claude-ana', etiket: '' });
    expect(await dosya()).toBe(once);
    await servis.etiketDuzenle({ hesapId: 'codex-ana', etiket: 'Codex' });
    await yenile();
    const sonra = await dosya();
    await servis.etiketDuzenle({ hesapId: 'codex-ana', etiket: 'Codex' });
    expect(await dosya()).toBe(sonra);
  });

  it('akış biçimli satıra eklenir, şema geçer; agy hesabında da çalışır', async () => {
    await servis.etiketDuzenle({ hesapId: 'codex-ana', etiket: 'İş Codex' });
    await yenile();
    await servis.etiketDuzenle({ hesapId: 'agy-ana', etiket: 'Gemini' });
    await yenile();
    expect(etiketi('codex-ana')).toBe('İş Codex');
    expect(etiketi('agy-ana')).toBe('Gemini');
    expect(await dosya()).toContain('{ id: codex-ana, saglayici: codex, home: varsayilan, etiket: İş Codex }');
  });

  it('bilinmeyen hesap, sır gibi değer ve dış düzenleme reddedilir; dosya değişmez', async () => {
    await expect(servis.etiketDuzenle({ hesapId: 'yok', etiket: 'x' })).rejects.toMatchObject({ kod: 'hesap_yok' });
    const once = await dosya();
    const sir = `sk-ant-api03-${'a'.repeat(40)}`;
    await expect(servis.etiketDuzenle({ hesapId: 'claude-ana', etiket: sir })).rejects.toMatchObject({ kod: 'etiket_gecersiz' });
    expect(await dosya()).toBe(once);
    const dis = `${once}# dış düzenleme\n`;
    await writeFile(yamlYolu, dis);
    await expect(servis.etiketDuzenle({ hesapId: 'claude-ana', etiket: 'Yeni' })).rejects.toMatchObject({ kod: 'yaml_yazilamadi' });
    expect(await dosya()).toBe(dis);
  });
});

describe('hesap.liste', () => {
  it('süreç başlatmaz; @ içeren etiket, bayraklar, son test ve kaldırma', async () => {
    const ilk = servis.liste();
    expect(komutlar).toHaveLength(0);
    expect(ilk.hesaplar.map((h) => h.hesapId)).toEqual(['codex-ana', 'claude-ana', 'agy-ana', 'claude-ozel']);
    const ana = ilk.hesaplar.find((h) => h.hesapId === 'claude-ana');
    expect(ana).toEqual({ hesapId: 'claude-ana', saglayici: 'claude', etiket: 'ornek@alan', varsayilan: true, yonetilen: false, baglanti: null });
    expect(ilk.hesaplar.find((h) => h.hesapId === 'claude-ozel')).toMatchObject({ etiket: null, varsayilan: false, yonetilen: false });
    expect(JSON.stringify(ilk)).not.toContain('home');
    expect(JSON.stringify(ilk)).not.toContain('ozel-claude');

    const s = await servis.ekle({ saglayici: 'claude', etiket: 'Ek' });
    await yenile();
    expect(servis.liste().hesaplar.find((h) => h.hesapId === s.hesapId)).toMatchObject({ yonetilen: true, varsayilan: false });
    const test = await servis.baglantiTest({ hesapId: s.hesapId });
    expect(servis.liste().hesaplar.find((h) => h.hesapId === s.hesapId)?.baglanti).toEqual(test);
    await servis.kaldir({ hesapId: s.hesapId, mod: 'kayit' });
    await yenile();
    expect(servis.liste().hesaplar.map((h) => h.hesapId)).not.toContain(s.hesapId);
  });

  it('yapılandırma yoksa boş liste', () => {
    expect(servisKur({ bag: null }).liste()).toEqual({ hesaplar: [] });
  });
});

describe('hesap.baglantiTest', () => {
  it('claude ve codex varsayılan: ortam değişkensiz durum komutu; kod 0/1/-1', async () => {
    servisKur({ saat: () => 1234 });
    expect(await servis.baglantiTest({ hesapId: 'claude-ana' })).toEqual({
      hesapId: 'claude-ana', saglayici: 'claude', durum: 'bagli', neden: null, testZamani: 1234,
    });
    expect(komutlar[0]).toEqual({ bin: '/opt/sahte/claude', args: ['auth', 'status'], ek: {} });
    cevap = kodla(1);
    expect(await servis.baglantiTest({ hesapId: 'claude-ana' })).toMatchObject({ durum: 'bagliDegil', neden: null });
    cevap = kodla(-1);
    expect(await servis.baglantiTest({ hesapId: 'claude-ana' })).toMatchObject({ durum: 'denetlenemedi', neden: 'yanit_yok' });
    cevap = kodla(0);
    expect(await servis.baglantiTest({ hesapId: 'codex-ana' })).toMatchObject({ saglayici: 'codex', durum: 'bagli' });
    expect(komutlar[3]).toEqual({ bin: '/opt/sahte/codex', args: ['login', 'status'], ek: {} });
  });

  it('yönetilen ek hesap kendi dizinini kullanır', async () => {
    const s = await servis.ekle({ saglayici: 'claude', etiket: 'Ek' });
    await yenile();
    komutlar = [];
    expect(await servis.baglantiTest({ hesapId: s.hesapId })).toMatchObject({ durum: 'bagli' });
    expect(komutlar).toEqual([{
      bin: '/opt/sahte/claude', args: ['auth', 'status'], ek: { CLAUDE_CONFIG_DIR: join(veri, 'hesaplar', 'claude', s.hesapId) },
    }]);
  });

  it('~ yolu: dizin yoksa CLI çalışmaz; varsa ev altındaki yol verilir', async () => {
    expect(await servis.baglantiTest({ hesapId: 'claude-ozel' })).toMatchObject({ durum: 'denetlenemedi', neden: 'dizin_yok' });
    expect(komutlar).toHaveLength(0);
    await mkdir(join(ev, 'ozel-claude'));
    expect(await servis.baglantiTest({ hesapId: 'claude-ozel' })).toMatchObject({ durum: 'bagli' });
    expect(komutlar[0]?.ek).toEqual({ CLAUDE_CONFIG_DIR: join(ev, 'ozel-claude') });
  });

  it('agy: enjekte yoklama eşlenir; fırlatırsa ya da yoksa denetlenemedi', async () => {
    const beklenen: Array<[HesapDurumu['durum'], string, string | null]> = [
      ['hazir', 'bagli', null], ['limitli', 'bagli', null], ['oturumYok', 'bagliDegil', null],
      ['kurulumYok', 'denetlenemedi', 'ikili_yok'], ['bilinmiyor', 'denetlenemedi', 'yanit_yok'],
    ];
    for (const [d, durum, neden] of beklenen) {
      servisKur({ agyYokla: (hesapId) => Promise.resolve({ hesapId, durum: d, not: EPOSTA }) });
      const sonuc = await servis.baglantiTest({ hesapId: 'agy-ana' });
      expect(sonuc).toMatchObject({ saglayici: 'agy', durum, neden });
      expect(JSON.stringify(sonuc)).not.toContain(EPOSTA);
    }
    servisKur({ agyYokla: () => Promise.reject(new Error(EPOSTA)) });
    expect(await servis.baglantiTest({ hesapId: 'agy-ana' })).toMatchObject({ durum: 'denetlenemedi', neden: 'yanit_yok' });
    servisKur();
    expect(await servis.baglantiTest({ hesapId: 'agy-ana' })).toMatchObject({ durum: 'denetlenemedi', neden: 'ikili_yok' });
    expect(komutlar).toHaveLength(0);
  });

  it('ikili yoksa ikili_yok; bilinmeyen hesap hesap_yok; yapılandırma yoksa config_yok', async () => {
    servisKur({ ikili: () => null });
    expect(await servis.baglantiTest({ hesapId: 'claude-ana' })).toMatchObject({ durum: 'denetlenemedi', neden: 'ikili_yok' });
    await expect(servis.baglantiTest({ hesapId: 'yok' })).rejects.toMatchObject({ kod: 'hesap_yok' });
    await expect(servisKur({ bag: null }).baglantiTest({ hesapId: 'claude-ana' })).rejects.toMatchObject({ kod: 'config_yok' });
    expect(komutlar).toHaveLength(0);
  });

  it('aynı hesaba eşzamanlı testler tek komut; farklı hesaplar paralel; bitince yeni komut', async () => {
    const bekleyen: Array<(c: KomutCiktisi) => void> = [];
    cevap = () => new Promise((coz) => bekleyen.push(coz));
    const a1 = servis.baglantiTest({ hesapId: 'claude-ana' });
    const a2 = servis.baglantiTest({ hesapId: 'claude-ana' });
    const b = servis.baglantiTest({ hesapId: 'codex-ana' });
    await vi.waitFor(() => expect(komutlar).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 10));
    expect(komutlar.map((k) => k.args[0])).toEqual(['auth', 'login']);
    for (const coz of bekleyen) coz({ kod: 0, cikti: EPOSTA });
    const [r1, r2] = await Promise.all([a1, a2, b]);
    expect(r1).toBe(r2);
    cevap = kodla(1);
    expect(await servis.baglantiTest({ hesapId: 'claude-ana' })).toMatchObject({ durum: 'bagliDegil' });
    expect(komutlar).toHaveLength(3);
  });

  it('zaman aşımı denetlenemedi döner; ardından yeni test başlar', async () => {
    servisKur({ baglantiZamanAsimiMs: 20 });
    cevap = () => new Promise(() => undefined);
    expect(await servis.baglantiTest({ hesapId: 'claude-ana' })).toMatchObject({ durum: 'denetlenemedi', neden: 'yanit_yok' });
    cevap = kodla(0);
    expect(await servis.baglantiTest({ hesapId: 'claude-ana' })).toMatchObject({ durum: 'bagli' });
    expect(komutlar).toHaveLength(2);
  });

  it('sızıntı yok: sonuç ve liste e-posta içermez; ~/.claude ve ~/.codex değişmez', async () => {
    const once = [await agac(join(ev, '.claude')), await agac(join(ev, '.codex'))];
    await mkdir(join(ev, 'ozel-claude'));
    const sonuclar = [];
    for (const hesapId of ['claude-ana', 'codex-ana', 'agy-ana', 'claude-ozel']) sonuclar.push(await servis.baglantiTest({ hesapId }));
    expect(JSON.stringify(sonuclar)).not.toContain(EPOSTA);
    expect(JSON.stringify(servis.liste())).not.toContain(EPOSTA);
    expect([await agac(join(ev, '.claude')), await agac(join(ev, '.codex'))]).toEqual(once);
  });
});

describe('RPC', () => {
  it('üç metot ui rolüyle kayıtlı; sözleşmeye uyar; geçersiz parametre; kayıt modunda kapalı', async () => {
    const sunucu = new IpcSunucusu({ soketYolu: join(dizin, 'ipc', 'host.sock'), kayitModu: new KayitModu(), hostVersion: '1' });
    const spy = vi.spyOn(sunucu, 'metotKaydet');
    hesapMetotlariKaydet(sunucu, servis);
    const cagir = async (m: Metod, params: unknown): Promise<unknown> => {
      const k = spy.mock.calls.find(([ad]) => ad === m);
      const sozlesme = SONUC_SOZLESMELERI[m];
      if (!k || !sozlesme) throw new Error(`kayıtlı değil: ${m}`);
      expect(k[2]).toMatchObject({ roller: ['ui'] });
      return sozlesme.sema.parse(await k[1](params, baglam));
    };
    expect(await cagir('hesap.liste', undefined)).toMatchObject({ hesaplar: expect.any(Array) as unknown });
    expect(await cagir('hesap.etiketDuzenle', { hesapId: 'codex-ana', etiket: 'C' })).toEqual({ hesapId: 'codex-ana', etiket: 'C' });
    await yenile();
    expect(await cagir('hesap.baglantiTest', { hesapId: 'claude-ana' })).toMatchObject({ durum: 'bagli' });
    await expect(cagir('hesap.liste', { x: 1 })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    await expect(cagir('hesap.etiketDuzenle', { hesapId: 'codex-ana', etiket: 'a\nb' })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    await expect(cagir('hesap.baglantiTest', { hesapId: 'claude-ana', home: '/etc' })).rejects.toMatchObject({ kod: 'gecersiz_istek' });

    sunucu.kayitModu.ayarla(true);
    komutlar = [];
    const once = await dosya();
    await expect(cagir('hesap.liste', {})).rejects.toMatchObject({ kod: 'kayit_modu' });
    await expect(cagir('hesap.etiketDuzenle', { hesapId: 'codex-ana', etiket: 'D' })).rejects.toMatchObject({ kod: 'kayit_modu' });
    await expect(cagir('hesap.baglantiTest', { hesapId: 'claude-ana' })).rejects.toMatchObject({ kod: 'kayit_modu' });
    expect(komutlar).toHaveLength(0);
    expect(await dosya()).toBe(once);
  });
});
