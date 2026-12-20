// KaynakIzleyici: periyodik ölçüm, duvar saati sıçraması, WAL checkpoint, PTY duraklama kancası,
// boşta kapanma bağımsızlığı ve kayıt modunda kaynak.durum RPC.
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KaynakDurumSonucuSemasi, PROTOKOL_SURUMU, YanitSemasi } from '@ofis/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { dbAc, type Db } from '../../src/db.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import {
  GIB,
  KaynakIzleyici,
  kaynakMetotlariKaydet,
  UYKU_SICRAMA_ESIGI_MS,
  type HamKaynakOlcumu,
} from '../../src/kaynak/index.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { TerminalAkisi, type PtyAkis, type TerminalBaglantisi } from '../../src/terminal/akis.js';
import { Istemci } from '../yardimci/istemci.js';

const TOKEN = 'b2'.repeat(32);

afterEach(() => {
  vi.useRealTimers();
});

describe('KaynakIzleyici', () => {
  it('duvar saati sıçramasında uyku_uyanma kaydeder; disk uyarı/kritik girişinde birer kez WAL checkpoint çağırır', async () => {
    let simdi = Date.parse('2026-12-10T12:00:00.000Z');
    let ham: HamKaynakOlcumu = {
      basincDuzeyi: 1,
      takasKullanilanBayt: 100,
      takasToplamBayt: 1000,
      bosBayt: 20 * GIB,
      rssBayt: 80 * 1024 * 1024,
    };
    const wal = vi.fn();
    const degisti = vi.fn();
    const izleyici = new KaynakIzleyici({
      veriDizini: '/tmp',
      saat: () => simdi,
      olc: async () => ham,
      walCheckpoint: wal,
      canliTerminal: () => 2,
      kabukSayisi: () => 1,
    });
    izleyici.kademeDegisince(degisti);

    await izleyici.olcumYap();
    expect(wal).not.toHaveBeenCalled();
    expect(izleyici.durum().disk.kademe).toBe('normal');

    // Disk uyarıya girince 1 kez WAL checkpoint.
    simdi += 30_000;
    ham = { ...ham, bosBayt: 8 * GIB };
    await izleyici.olcumYap();
    expect(izleyici.durum().disk.kademe).toBe('uyari');
    expect(wal).toHaveBeenCalledTimes(1);
    expect(degisti).toHaveBeenCalledTimes(1);

    // Uyarıda kalınca ikinci kez çağırmaz.
    simdi += 30_000;
    await izleyici.olcumYap();
    expect(wal).toHaveBeenCalledTimes(1);

    // Disk kritiğe girince tekrar 1 kez çağırır + 150 sn duvar saati sıçraması uyku_uyanma yazar.
    simdi += UYKU_SICRAMA_ESIGI_MS + 30_000;
    ham = { ...ham, bosBayt: 3 * GIB };
    await izleyici.olcumYap();
    expect(izleyici.durum().disk.kademe).toBe('kritik');
    expect(wal).toHaveBeenCalledTimes(2);
    const turler = izleyici.durum().gunluk.map((k) => k.tur);
    expect(turler).toContain('uyku_uyanma');
    expect(turler).toContain('disk_kademe');
    expect(turler).toContain('rss_ornek');
  });

  it('TerminalAkisi geri basınç pause/resume kancasıyla termId tutmadan sayı ve süre toplar', () => {
    let simdi = 1_700_000_000_000;
    const izleyici = new KaynakIzleyici({ veriDizini: '/tmp', saat: () => simdi });
    const akis = new TerminalAkisi({
      kayitModuAcik: () => false,
      birlesmeBayt: 64,
      duraklatBayt: 64,
      surdurBayt: 32,
      saat: () => simdi,
      duraklamaBildir: (o) => izleyici.ptyDuraklama(o),
    });

    let dinleyici: ((v: string) => void) | undefined;
    let pauseSay = 0;
    let resumeSay = 0;
    const pty: PtyAkis = {
      onData: (f) => { dinleyici = f; return () => { dinleyici = undefined; }; },
      pause: () => { pauseSay += 1; },
      resume: () => { resumeSay += 1; },
    };
    const baglanti: TerminalBaglantisi = {
      baglantiNo: 1,
      cerceveGonder: () => true,
      kapaninca: () => undefined,
    };

    const gizliTermId = '11111111-1111-4111-8111-111111111111';
    akis.ekle(gizliTermId, pty);
    akis.abone(gizliTermId, baglanti);
    dinleyici?.('x'.repeat(64));
    expect(pauseSay).toBe(1);
    expect(izleyici.durum().terminal.duraklamaSayisi).toBe(1);

    simdi += 750;
    akis.onay(gizliTermId, 1, 1);
    expect(resumeSay).toBe(1);
    const d = izleyici.durum();
    expect(d.terminal.duraklamaSayisi).toBe(1);
    expect(d.terminal.duraklamaToplamMs).toBe(750);
    // Günlükte termId geçmez.
    expect(JSON.stringify(d.gunluk)).not.toContain(gizliTermId);
    expect(d.gunluk.map((k) => k.tur)).toEqual(['pty_durakladi', 'pty_surdu']);
    akis.hepsiniKaldir();
  });

  it('baslat 30 sn aralıkla ölçer, açılışta hemen ölçüm yapmaz ve durdur temizler', async () => {
    vi.useFakeTimers();
    const olc = vi.fn(async (): Promise<HamKaynakOlcumu> => ({
      basincDuzeyi: 1,
      takasKullanilanBayt: 100,
      takasToplamBayt: 1000,
      bosBayt: 20 * GIB,
      rssBayt: 50_000_000,
    }));
    const izleyici = new KaynakIzleyici({ veriDizini: '/tmp', olc });
    izleyici.baslat();
    expect(olc).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(olc).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(olc).toHaveBeenCalledTimes(2);
    izleyici.durdur();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(olc).toHaveBeenCalledTimes(2);
  });

  it('boş ofiste (etkinlik yok) tik ölçmez, alt süreç açmaz; ilk ölçüme dek olculdu null; dönüşte sahte uyku kaydı yok', async () => {
    vi.useFakeTimers();
    let simdi = Date.parse('2026-12-10T12:00:00.000Z');
    vi.setSystemTime(simdi);
    let etkin = false;
    const olc = vi.fn(async (): Promise<HamKaynakOlcumu> => ({
      basincDuzeyi: 1, takasKullanilanBayt: 0, takasToplamBayt: 1000, bosBayt: 20 * GIB, rssBayt: 1,
    }));
    const izleyici = new KaynakIzleyici({ veriDizini: '/tmp', olc, saat: () => simdi, etkinMi: () => etkin });
    expect(izleyici.durum().olculdu).toBeNull();
    izleyici.baslat();
    for (let i = 0; i < 10; i += 1) { simdi += 30_000; await vi.advanceTimersByTimeAsync(30_000); }
    expect(olc).not.toHaveBeenCalled();
    etkin = true;
    simdi += 30_000;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(olc).toHaveBeenCalledTimes(1);
    expect(izleyici.durum().olculdu).not.toBeNull();
    expect(izleyici.durum().gunluk.map((k) => k.tur)).not.toContain('uyku_uyanma');
    izleyici.durdur();
  });

  it('periyodik ölçüm zamanlayıcısı süreci canlı tutmaz (unref) ve kayıt modunda kaynak.durum açık kalır', async () => {
    const kok = await realpath(await mkdtemp(join(tmpdir(), 'kaynak-rpc-')));
    let db: Db | null = null;
    let sunucu: IpcSunucusu | null = null;
    let ui: Istemci | null = null;
    const izleyici = new KaynakIzleyici({
      veriDizini: kok,
      aralikMs: 60_000,
      olc: async () => ({
        basincDuzeyi: 1,
        takasKullanilanBayt: 100,
        takasToplamBayt: 1000,
        bosBayt: 20 * GIB,
        rssBayt: 42_000_000,
      }),
    });
    try {
      db = dbAc(join(kok, 'ofis.db'));
      migrationUygula(db);
      const kayitModu = new KayitModu();
      sunucu = new IpcSunucusu({ soketYolu: join(kok, 'h.sock'), hostVersion: 'test', token: TOKEN, kayitModu });
      kaynakMetotlariKaydet(sunucu, izleyici);
      await sunucu.dinle();

      // Boşta kapanma olay döngüsüne bakar: izleyicinin zamanlayıcısı unref olmalı.
      const kur = vi.spyOn(globalThis, 'setInterval');
      izleyici.baslat();
      const zamanlayici = kur.mock.results[0]?.value as NodeJS.Timeout | undefined;
      kur.mockRestore();
      expect(zamanlayici?.hasRef()).toBe(false);
      await izleyici.olcumYap();

      // DB walCheckpoint güvenli çalışır.
      expect(() => db?.walCheckpoint()).not.toThrow();

      kayitModu.ayarla(true);
      ui = await Istemci.ac(join(kok, 'h.sock'));
      ui.gonder({ protocolVersion: PROTOKOL_SURUMU, token: TOKEN, rol: 'ui' });
      await ui.bekle(1);
      const id = randomUUID();
      ui.gonder({ v: PROTOKOL_SURUMU, id, method: 'kaynak.durum', params: {} });
      const hamYanit = await ui.bul((s) => typeof s === 'object' && s !== null && (s as { id?: string }).id === id);
      const yanit = YanitSemasi.parse(hamYanit);
      expect(yanit.ok).toBe(true);
      if (yanit.ok) {
        const sonuc = KaynakDurumSonucuSemasi.parse(yanit.result);
        expect(sonuc.host.rssBayt).toBe(42_000_000);
        expect(sonuc.disk.kademe).toBe('normal');
      }
    } finally {
      izleyici.durdur();
      ui?.soket.destroy();
      await sunucu?.kapat();
      db?.kapat();
      await rm(kok, { recursive: true, force: true });
    }
  });
});
