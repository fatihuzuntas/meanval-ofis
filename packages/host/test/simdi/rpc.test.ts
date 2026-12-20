import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SimdiDurumSonucuSemasi, SONUC_SOZLESMELERI, type Metod } from '@ofis/contracts';
import { expect, it, vi } from 'vitest';
import { cikisaHazirla } from '../../src/cikis/cikis.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import type { Isleyici, IstekBaglami } from '../../src/ipc/tipler.js';
import { ortamlarMetotlariKaydet } from '../../src/ortamlar/coolify/rpc.js';
import { ortamlarServisiKur } from '../../src/ortamlar/coolify/servis.js';
import { simdiMetotlariKaydet } from '../../src/simdi/rpc.js';
import { simdiServisiKur } from '../../src/simdi/servis.js';
import { AN, m5Ayar, m5Db } from './kurulum.js';

it('iki M5 RPC metodunu sözleşmeyle kaydeder ve parametreleri işlemeden doğrular', async () => {
  const home = await mkdtemp(join(tmpdir(), 'ofis-m5-rpc-'));
  const db = m5Db();
  try {
    const veri = m5Ayar({
      ortamlar: { coolify: [{ id: 'main', url: 'https://panel.test', kurum: 'meanval', sir: 'ofis.coolify.main' }] },
    });
    const isleyiciler = new Map<Metod, Isleyici>();
    const sunucu = { metotKaydet: (ad: Metod, fn: Isleyici) => { isleyiciler.set(ad, fn); } };
    const cagir = vi.fn();
    const simdi = simdiServisiKur({ db, etkin: () => veri, kosularDizini: home, saat: () => AN,
      calistir: async () => ({ kod: 0, cikti: '' }) });
    const ortamlar = ortamlarServisiKur({ db, etkin: () => veri, saat: () => AN, sirOku: () => null,
      hijyen: { home }, fetchSarmalKur: () => ({ cagir, hedefTemelUrl: () => 'https://panel.test' }) });
    simdiMetotlariKaydet(sunucu, simdi);
    ortamlarMetotlariKaydet(sunucu, ortamlar);
    const baglam: IstekBaglami = {
      rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi',
      kapaninca: () => undefined, yanittanSonra: () => undefined, cerceveGonder: () => true,
    };
    for (const ad of ['simdi.durum', 'ortam.yenile'] as const) {
      const fn = isleyiciler.get(ad);
      if (!fn) throw new Error('Metot kaydolmadı');
      const sonuc: unknown = await fn({ kurumId: 'meanval' }, baglam);
      expect(SONUC_SOZLESMELERI[ad]?.sema.safeParse(sonuc).success).toBe(true);
      await expect(fn({ token: 'sahte-sir' }, baglam)).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    }
    expect(cagir).not.toHaveBeenCalled();
  } finally {
    db.kapat();
    await rm(home, { recursive: true, force: true });
  }
});

// Canlı tur bulgu 2: `kurumKullanimi[].tokenGirdi/tokenCikti` redaksiyonda "[GİZLİ:alan]" olup yanıtı düşürüyordu.
it('simdi.durum kurum token sayaçları çıkış hattından sayı olarak geçer (normal ve kayıt modu)', async () => {
  const home = await mkdtemp(join(tmpdir(), 'ofis-m5-token-'));
  const db = m5Db();
  try {
    const veri = m5Ayar();
    const isleyiciler = new Map<Metod, Isleyici>();
    simdiMetotlariKaydet({ metotKaydet: (ad: Metod, fn: Isleyici) => { isleyiciler.set(ad, fn); } },
      simdiServisiKur({ db, etkin: () => veri, kosularDizini: home, saat: () => AN, calistir: async () => ({ kod: 0, cikti: '' }) }));
    const fn = isleyiciler.get('simdi.durum');
    if (!fn) throw new Error('Metot kaydolmadı');
    const baglam: IstekBaglami = {
      rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi',
      kapaninca: () => undefined, yanittanSonra: () => undefined, cerceveGonder: () => true,
    };
    const ham = SimdiDurumSonucuSemasi.parse(await fn({}, baglam));
    const result = { ...ham, kurumKullanimi: [{ kurumId: 'meanval', tokenGirdi: 1200, tokenCikti: 345, maliyetUsd: 0.12 }] };
    const mod = new KayitModu({ takmaAdlar: () => ({ Meanval: 'Kurum 1' }) });
    for (const acik of [false, true]) {
      mod.ayarla(acik);
      const y = cikisaHazirla({ tur: 'yanit', yanit: { id: 'r1', ok: true, result }, baslangic: mod.anlik() }, mod);
      if (!y.ok) throw new Error(`Çıkış hata verdi: ${y.hata.kod}`);
      const s = SimdiDurumSonucuSemasi.parse(y.result);
      expect(s.kurumKullanimi).toMatchObject([{ tokenGirdi: 1200, tokenCikti: 345 }]);
    }
  } finally {
    db.kapat();
    await rm(home, { recursive: true, force: true });
  }
});

// Canlı tur 3 YB1: kurumun bütün koşularında tok_in/tok_out null iken SUM null döner; redaksiyon null'u
// "[GİZLİ:alan]" yapıp yanıtı şemadan düşürüyordu (Şu An: yanit_gecersiz).
it('simdi.durum kurumun tüm koşularında token sayacı null iken iki modda da şemadan geçer', async () => {
  const home = await mkdtemp(join(tmpdir(), 'ofis-m5-null-'));
  const db = m5Db();
  try {
    db.run("INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('t1', 1, 'kullanici', 'p', 'c', 'iptal')");
    db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES ('s1', 't1', 0, 'c', '', 'iptal')");
    for (const [id, saglayici] of [['r1', 'codex'], ['r2', 'agy']] as const) {
      db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status, org_id)
        VALUES (?, 's1', 1, ?, 'h', '/x', 'x', 'iptal', 'meanval')`, id, saglayici);
    }
    const veri = m5Ayar();
    const isleyiciler = new Map<Metod, Isleyici>();
    simdiMetotlariKaydet({ metotKaydet: (ad: Metod, fn: Isleyici) => { isleyiciler.set(ad, fn); } },
      simdiServisiKur({ db, etkin: () => veri, kosularDizini: home, saat: () => AN, calistir: async () => ({ kod: 0, cikti: '' }) }));
    const fn = isleyiciler.get('simdi.durum');
    if (!fn) throw new Error('Metot kaydolmadı');
    const baglam: IstekBaglami = {
      rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi',
      kapaninca: () => undefined, yanittanSonra: () => undefined, cerceveGonder: () => true,
    };
    const result = SimdiDurumSonucuSemasi.parse(await fn({}, baglam));
    expect(result.kurumKullanimi).toEqual([{ kurumId: 'meanval', tokenGirdi: null, tokenCikti: null, maliyetUsd: null }]);
    const mod = new KayitModu({ takmaAdlar: () => ({ Meanval: 'Kurum 1' }) });
    for (const acik of [false, true]) {
      mod.ayarla(acik);
      const y = cikisaHazirla({ tur: 'yanit', yanit: { id: 'r1', ok: true, result }, baslangic: mod.anlik() }, mod);
      if (!y.ok) throw new Error(`Çıkış hata verdi: ${y.hata.kod}`);
      const s = SimdiDurumSonucuSemasi.safeParse(y.result);
      expect(s.success).toBe(true);
      expect(s.data?.kurumKullanimi).toMatchObject([{ tokenGirdi: null, tokenCikti: null }]);
    }
  } finally {
    db.kapat();
    await rm(home, { recursive: true, force: true });
  }
});
