import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { redact, redactDerin, sunum } from '@ofis/contracts';
import { expect, it } from 'vitest';
import { HamKayit } from '../../src/adapters/ortak/hamKayit.js';
import { fetchSarmalOlustur } from '../../src/ag/fetchSarmal.js';
import { MacKanali, type MacBaglantisi } from '../../src/bildirim/index.js';
import { TelegramIstemci } from '../../src/telegram/istemci.js';
import { BellekAnahtarSaglayici } from '../../src/kisisel/anahtar.js';
import { CikisEngellendi, cikisKapisi } from '../../src/kisisel/kapi.js';
import { kasaAc } from '../../src/kisisel/kasa.js';

const KANARYA = 'KANARYA-ILAC-7f3a';

it('kanarya panelde görünür, kasa çıkışlarına ve engel hatalarına sızmaz', async () => {
  const dizin = mkdtempSync(join(tmpdir(), 'ofis-kanarya-'));
  const loglar: string[] = [];
  const secenekler = {
    yollar: { ortam: { OFIS_VERI_DIZINI: dizin } },
    anahtarSaglayici: new BellekAnahtarSaglayici(),
    logger: (satir: string) => { loglar.push(satir); },
  };
  const kasa = kasaAc(secenekler);
  try {
    const { id } = kasa.planEkle({ dilim: 'sabah', zamanlama: { saat: '08:00' }, saglik: { ad: KANARYA } });
    const panel = kasa.panelGorunumu();
    expect(sunum(panel, { kayitModu: true, takmaAdlar: {} })).toEqual([]);
    const alan = panel[0]?.saglik;
    expect(alan).toEqual({ sinif: 'saglik', deger: { ad: KANARYA } });
    if (alan === undefined) throw new Error('Panelde sağlık alanı yok');

    const telegram = kasa.bildirimMetni(id, 'telegram');
    const mac = kasa.bildirimMetni(id, 'mac');
    expect(telegram).toBe('Hatırlatma · Sabah');
    expect(mac).toBe('Hatırlatma · Sabah');

    const guvenliYukler: unknown[] = [telegram, mac, sunum(panel, { kayitModu: true, takmaAdlar: {} })];
    for (const cikis of ['aiPrompt', 'telegram', 'macBildirim', 'log', 'outbox', 'raw', 'kayitModuPanel'] as const) {
      const yaz = () => guvenliYukler.push(redactDerin(cikisKapisi(alan.sinif, cikis, alan.deger)));
      expect(yaz).toThrow(CikisEngellendi);
      expect(yaz).toThrow(/^Alan sınıfı bu çıkışa kapalı$/);
    }

    await kasa.backup(join(dizin, 'yedek.db'));
    kasa.kapat();
    const kilitli = kasaAc({ ...secenekler, anahtarSaglayici: new BellekAnahtarSaglayici() });
    expect(kilitli.durum).toBe('anahtar_yok');
    kilitli.kapat();
    expect(loglar).toEqual(['kasa.acildi', 'kasa.plan_eklendi', 'kasa.yedeklendi', 'kasa.anahtar_yok']);

    guvenliYukler.push(...loglar);
    const ham = JSON.stringify(guvenliYukler);
    expect(ham).not.toContain(KANARYA);
    expect(redact(ham)).not.toContain(KANARYA);
    expect(JSON.stringify(redactDerin(guvenliYukler))).not.toContain(KANARYA);
  } finally {
    kasa.kapat();
    rmSync(dizin, { recursive: true, force: true });
  }
});

// Gerçek çıkış noktaları: Telegram HTTP gövdesi, Mac çerçevesi ve raw.jsonl. Test yalnız kapının
// fırlattığını değil, üretim kodunun gerçekten dışarı yazdığı baytları tarar.
it('kanarya gerçek çıkışlarda (Telegram isteği, Mac çerçevesi, raw.jsonl) gözlenmez', async () => {
  const dizin = mkdtempSync(join(tmpdir(), 'ofis-kanarya-cikis-'));
  const kasa = kasaAc({ yollar: { ortam: { OFIS_VERI_DIZINI: dizin } }, anahtarSaglayici: new BellekAnahtarSaglayici() });
  try {
    const { id } = kasa.planEkle({ dilim: 'sabah', zamanlama: { saat: '08:00' }, saglik: { ad: KANARYA, doz: KANARYA } });
    const panel = kasa.panelGorunumu();
    expect(JSON.stringify(panel)).toContain(KANARYA); // kasa kanaryayı gerçekten tutuyor

    // 1) Telegram: gerçek istemci + fetch sarmalayıcı; ağa çıkan gövde yakalanır.
    const govdeler: string[] = [];
    const istemci = new TelegramIstemci({
      fetchSarmal: fetchSarmalOlustur({
        fetchFn: async (_url, init) => {
          govdeler.push(String(init?.body ?? ''));
          return new Response(JSON.stringify({ ok: true, result: { message_id: 1, chat: { id: 1, type: 'private' }, date: 1 } }), { status: 200 });
        },
      }),
      botToken: '876543210:AAH_SAHTE_KANARYA_TOKEN_9876543210abcdef',
      bekleFn: async () => undefined,
    });
    await istemci.sendMessage({ chatId: 1, text: kasa.bildirimMetni(id, 'telegram') ?? '' });
    expect(govdeler).toHaveLength(1);

    // 2) Mac: gerçek MacKanali; bağlantıya yazılan çerçeve yakalanır. `ad` onaylı ayar yokken geçmemeli.
    const cerceveler: unknown[] = [];
    const baglanti: MacBaglantisi = {
      baglantiNo: 1,
      cerceveGonder: c => { cerceveler.push(c); return true; },
      kapaninca: () => undefined,
    };
    const kanal = new MacKanali({ kayitModuAcik: () => false });
    kanal.abone(baglanti);
    expect(kanal.gonder({ outboxId: 'o1', tur: 'hatirlatma', dilim: 'sabah', ad: KANARYA, eylemler: ['aldim'] }, Date.now() + 60_000)).toBe('iletildi');
    expect(cerceveler).toHaveLength(1);

    // 3) raw.jsonl: kişisel sınıf etiketli ham satırlar ve panel görünümü gerçek HamKayit'tan geçer.
    const ham = await HamKayit.ac(join(dizin, 'kosular'), 'run-kanarya');
    await ham.yaz(JSON.stringify({ tur: 'cikti', icerik: panel }));
    await ham.yaz(JSON.stringify({ sinif: 'saglik', deger: { ad: KANARYA } }));
    await ham.kapat();
    const rawMetni = readFileSync(ham.yol, 'utf8');
    expect(rawMetni).toContain('kisiselIcerikAtlandi');

    for (const [ad, cikti] of [['telegram', govdeler.join('\n')], ['mac', JSON.stringify(cerceveler)], ['raw', rawMetni]] as const) {
      expect(cikti, `${ad} çıkışı kanarya içermemeli`).not.toContain(KANARYA);
    }
  } finally {
    kasa.kapat();
    rmSync(dizin, { recursive: true, force: true });
  }
});
