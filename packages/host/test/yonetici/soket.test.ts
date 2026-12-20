// Yönetici soketi uçtan uca testleri: 0600 izin, token atfı, istek→karar→sonuç, kopmada iptal ve kayıt modu.
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { createConnection, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { b64d, b64e, ed25519Imzala, pkcs8IceAktar, utf8, yoneticiOnayMetni } from '@ofis/mobil-protokol';
import vektor from '../../../mobil-protokol/test/vektorler/yonetici-onay.json' with { type: 'json' };
import { SatirCozucu, satirYap } from '../../src/ipc/cerceve.js';
import { KancaTokenDeposu } from '../../src/ipc/token.js';
import {
  yoneticiKur, yoneticiSoketYolu, type SoketYaniti, type YardimciExecFile, type YoneticiKatmani,
} from '../../src/yonetici/index.js';

interface TestIstemcisi {
  soket: Socket;
  gonder(deger: unknown): void;
  yanitBekle(): Promise<SoketYaniti>;
  kapanisBekle(): Promise<void>;
}

function baglan(yol: string): Promise<TestIstemcisi> {
  return new Promise((coz, reddet) => {
    const soket = createConnection(yol);
    const cozucu = new SatirCozucu();
    const satirlar: string[] = [];
    let bekleyen: ((satir: string) => void) | null = null;
    const kapanis = new Promise<void>((kCoz) => soket.once('close', () => kCoz()));

    soket.on('data', (parca: Buffer) => {
      for (const satir of cozucu.ekle(parca)) {
        if (bekleyen !== null) {
          const fn = bekleyen;
          bekleyen = null;
          fn(satir);
        } else {
          satirlar.push(satir);
        }
      }
    });
    soket.once('error', reddet);
    soket.once('connect', () => {
      soket.off('error', reddet);
      coz({
        soket,
        gonder: (deger) => void soket.write(satirYap(deger)),
        yanitBekle: () => new Promise<SoketYaniti>((r) => {
          const hazir = satirlar.shift();
          if (hazir !== undefined) r(JSON.parse(hazir) as SoketYaniti);
          else bekleyen = (s) => r(JSON.parse(s) as SoketYaniti);
        }),
        kapanisBekle: () => kapanis,
      });
    });
  });
}

async function bekleKosul(kosul: () => boolean, adimMs = 5, enCok = 200): Promise<void> {
  for (let i = 0; i < enCok; i++) {
    if (kosul()) return;
    await new Promise((r) => setTimeout(r, adimMs));
  }
  throw new Error('Koşul zaman aşımına uğradı');
}

describe('YoneticiSoketi — izinler, token atfı ve uçtan uca akış', () => {
  let dizin: string;
  let tokenler: KancaTokenDeposu;
  let kayitModu: { acik: boolean };
  let sahteExec: ReturnType<typeof vi.fn<YardimciExecFile>>;
  let katman: YoneticiKatmani;
  const acikSoketler: Socket[] = [];

  beforeEach(async () => {
    dizin = await mkdtemp(join(tmpdir(), 'oy-'));
    tokenler = new KancaTokenDeposu();
    kayitModu = { acik: false };
    sahteExec = vi.fn<YardimciExecFile>().mockResolvedValue({
      stdout: JSON.stringify({ durum: 'tamam', cikisKodu: 0, cikti: '0\nAuthorization: Bearer gizli9876543210\n' }),
      stderr: '',
      cikisKodu: 0,
    });
    katman = yoneticiKur({
      soketDizini: join(dizin, 's'),
      kayitModu,
      tokenDogrulayici: tokenler,
      projeAdiCoz: ({ runId }) => (runId === 'terminal:term-1' ? 'selvi' : null),
      acikAnahtar: b64d(vektor.acik),
      makineId: vektor.istek.makineId,
      execFile: sahteExec,
    });
    await katman.soket.dinle();
  });

  afterEach(async () => {
    for (const s of acikSoketler.splice(0)) s.destroy();
    await katman.kapat();
    await rm(dizin, { recursive: true, force: true });
  });

  it('yonetici.sock soketDizini içinde 0600, dizini 0700 oluşur', async () => {
    const beklenen = yoneticiSoketYolu(join(dizin, 's'));
    expect(katman.soket.yol).toBe(beklenen);
    const s = await stat(beklenen);
    expect(s.isSocket()).toBe(true);
    expect(s.mode & 0o777).toBe(0o600);
    expect((await stat(join(dizin, 's'))).mode & 0o777).toBe(0o700);
  });

  it('uçtan uca: doğrulanmış terminal tokenı → imza ile onay → sahte yardımcı → sonuç ve kapanış', async () => {
    const token = tokenler.uret('terminal:term-1', 60_000);
    const istemci = await baglan(katman.soket.yol);
    acikSoketler.push(istemci.soket);
    istemci.gonder({ komut: 'id -u', cwd: '/tmp', sureSn: 30, token, termId: 'term-1' });

    await bekleKosul(() => katman.istekler.bekleyenler().length === 1);
    const istek = katman.istekler.bekleyenler()[0]!;
    expect(istek.isteyen).toBe('proje selvi terminali');
    expect(istek.dogrulanmis).toBe(true);

    const { gizli } = await pkcs8IceAktar(vektor.gizliPkcs8, 'Ed25519');
    const onayMetni = await yoneticiOnayMetni({
      makineId: vektor.istek.makineId,
      istekId: istek.istekId,
      nonce: istek.nonce,
      bitisMs: istek.bitisMs,
      sureSn: istek.sureSn,
      cwd: istek.cwd,
      komut: istek.komut,
    });
    const imza = b64e(await ed25519Imzala(gizli, utf8(onayMetni)));

    expect(katman.istekler.karar(istek.istekId, 'onayla', imza).durum).toBe('tamam');
    const yanit = await istemci.yanitBekle();
    await istemci.kapanisBekle();

    expect(yanit).toEqual({ durum: 'tamam', cikisKodu: 0, cikti: '0\nAuthorization: Bearer gizli9876543210\n' });
    expect(sahteExec).toHaveBeenCalledTimes(1);
    const guncel = katman.istekler.getir(istek.istekId);
    expect(guncel?.sonuc?.sonSatirlar).toEqual(['0', 'Authorization: [GİZLİ:authorization]']);
    expect(katman.gunluk.kayitlar()[0]).toMatchObject({ istekId: istek.istekId, sonuc: 'tamam' });
    expect(katman.gunluk.kayitlar()[0]).not.toHaveProperty('ilkSozcuk');
  });

  it('tokensız veya geçersiz tokenlı istek bağımsız oturum olur; reddet yanıtı bağlantıyı kapatır', async () => {
    const istemci = await baglan(katman.soket.yol);
    acikSoketler.push(istemci.soket);
    istemci.gonder({ komut: 'id -u', cwd: '/tmp', token: 'yanlis-token' });

    await bekleKosul(() => katman.istekler.bekleyenler().length === 1);
    const istek = katman.istekler.bekleyenler()[0]!;
    expect(istek.isteyen).toBe('bağımsız oturum');
    expect(istek.dogrulanmis).toBe(false);

    katman.istekler.karar(istek.istekId, 'reddet');
    const yanit = await istemci.yanitBekle();
    await istemci.kapanisBekle();

    expect(yanit).toEqual({ durum: 'reddedildi', kod: 'reddedildi' });
    expect(sahteExec).not.toHaveBeenCalled();
  });

  it('istemci bağlantıyı kapatınca bekleyen istek iptal (reddedildi) olur', async () => {
    const istemci = await baglan(katman.soket.yol);
    acikSoketler.push(istemci.soket);
    istemci.gonder({ komut: 'id -u', cwd: '/tmp' });

    await bekleKosul(() => katman.istekler.bekleyenler().length === 1);
    const istekId = katman.istekler.bekleyenler()[0]!.istekId;

    istemci.soket.destroy();
    await bekleKosul(() => katman.istekler.bekleyenler().length === 0);
    expect(katman.istekler.getir(istekId)?.durum).toBe('reddedildi');
    expect(katman.istekler.karar(istekId, 'reddet')).toEqual({ durum: 'ret', kod: 'kart_kapali' });
  });

  it('kayıt modunda istek hemen kayit_modu ile reddedilir', async () => {
    kayitModu.acik = true;
    const istemci = await baglan(katman.soket.yol);
    acikSoketler.push(istemci.soket);
    istemci.gonder({ komut: 'id -u', cwd: '/tmp' });

    const yanit = await istemci.yanitBekle();
    await istemci.kapanisBekle();
    expect(yanit).toEqual({ durum: 'red', kod: 'kayit_modu' });
    expect(katman.istekler.bekleyenler()).toHaveLength(0);
  });

  it('termId token ile uyuşmazsa doğrulanmamış sayılır; aynı bağlantıda ikinci satır yok sayılır', async () => {
    const token = tokenler.uret('terminal:term-1', 60_000);
    const istemci = await baglan(katman.soket.yol);
    acikSoketler.push(istemci.soket);
    istemci.gonder({ komut: 'id -u', cwd: '/tmp', token, termId: 'baska-term' });
    istemci.gonder({ komut: 'whoami', cwd: '/tmp' });

    await bekleKosul(() => katman.istekler.bekleyenler().length === 1);
    expect(katman.istekler.bekleyenler()).toHaveLength(1);
    const istek = katman.istekler.bekleyenler()[0]!;
    expect(istek.isteyen).toBe('bağımsız oturum');
    expect(istek.dogrulanmis).toBe(false);

    katman.istekler.karar(istek.istekId, 'reddet');
    await istemci.yanitBekle();
    await istemci.kapanisBekle();
    expect(katman.istekler.bekleyenler()).toHaveLength(0);
  });

  it.each(['run-kosu-1', 'git:depo-1', 'sdk:oturum-1'])(
    'terminal öneksiz token (%s) başka terminalin termId\'siyle doğrulanmamış kalır', async (runId) => {
      const token = tokenler.uret(runId, 60_000);
      const istemci = await baglan(katman.soket.yol);
      acikSoketler.push(istemci.soket);
      istemci.gonder({ komut: 'id -u', cwd: '/tmp', token, termId: 'term-1' });

      await bekleKosul(() => katman.istekler.bekleyenler().length === 1);
      const istek = katman.istekler.bekleyenler()[0]!;
      expect(istek.isteyen).toBe('bağımsız oturum');
      expect(istek.dogrulanmis).toBe(false);
      katman.istekler.karar(istek.istekId, 'reddet');
      await istemci.kapanisBekle();
    },
  );

  it('termId gönderilmese de terminal tokenından türetilir', async () => {
    const token = tokenler.uret('terminal:term-1', 60_000);
    const istemci = await baglan(katman.soket.yol);
    acikSoketler.push(istemci.soket);
    istemci.gonder({ komut: 'id -u', cwd: '/tmp', token });

    await bekleKosul(() => katman.istekler.bekleyenler().length === 1);
    const istek = katman.istekler.bekleyenler()[0]!;
    expect(istek.isteyen).toBe('proje selvi terminali');
    expect(istek.dogrulanmis).toBe(true);
    katman.istekler.karar(istek.istekId, 'reddet');
    await istemci.kapanisBekle();
  });
});
