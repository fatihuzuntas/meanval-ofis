// Yeni proje öneri ve onay akışı (proje.yeniOner → approval(proje_ekle) → proje.yeniKarar):
// onayda 0700 klasör + ConfigYazici.projeEkle (beklenenOzet, yorum korumalı) + terminal.isVer (soru & ekler),
// ret yolu (kişisel konu ya da serbest), kayıt modu reddi, kanca rolü reddi, dış düzenleme ve sembolik bağ reddi.
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PROTOKOL_SURUMU, ProjeYeniKararSonucuSemasi, ProjeYeniOnerSonucuSemasi,
  TERMINAL_HATA_KODLARI as K, YanitSemasi,
} from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { terminalKur, type TerminalKatmani } from '../../src/baslat/terminal.js';
import { ofisYamlBagiKur } from '../../src/baslat/yapilandirma.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { ConfigYazici } from '../../src/config/yazici.js';
import { ConfigYukleyici } from '../../src/config/yukleyici.js';
import { BellekOnayliDepo } from '../../src/config/onayliDepo.js';
import { dbAc, type Db } from '../../src/db.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { migrationUygula } from '../../src/migrations/index.js';
import type { PtyCikisi, PtySecenekleri, PtySureci } from '../../src/terminal/pty.js';
import { YeniProjeServisi } from '../../src/terminal/yeniProje.js';
import { yollariBelirle } from '../../src/yollar.js';
import { Istemci } from '../yardimci/istemci.js';

const TOKEN = 'd5'.repeat(32);

class SahtePty implements PtySureci {
  readonly pid = 42_000 + Math.floor(Math.random() * 1000);
  readonly yazilan: string[] = [];
  #cikis = new Set<(c: PtyCikisi) => void>();
  constructor(readonly bin: string, readonly args: readonly string[], readonly sec: PtySecenekleri) {}
  onData(): () => void { return () => undefined; }
  onExit(f: (c: PtyCikisi) => void): () => void { this.#cikis.add(f); return () => this.#cikis.delete(f); }
  pause(): void {}
  resume(): void {}
  write(v: string): void { this.yazilan.push(v); }
  resize(): void {}
  kill(): void { for (const f of [...this.#cikis]) f({ exitCode: 0 }); }
}

let kok: string;
let yamlYolu: string;
let projeKoku: string;
let ev: string;
let db: Db;
let sunucu: IpcSunucusu;
let kayitModu: KayitModu;
let yukleyici: ConfigYukleyici;
let yazici: ConfigYazici;
let katman: TerminalKatmani;
let ptyler: SahtePty[];
let degistiSayisi: number;
let ptyHatasi: boolean;
let bellekKritik: boolean;
let baglanan: string[];

function yamlMetni(kokYolu: string): string {
  return [
    '# Ofis yorumu korunmalı',
    'surum: 4',
    'ofis:',
    '  ad: Test Ofis',
    `  projeKoku: ${kokYolu}`,
    'hesaplar:',
    '  - id: claude-ana',
    '    saglayici: claude',
    '    etiket: İş',
    '    home: varsayilan',
    'kurumlar:',
    '  meanval:',
    '    ad: Meanval',
    '  kisisel:',
    '    ad: Kişisel',
    'projeler:',
    '  mevcut:',
    '    kurum: meanval',
    '    ad: Mevcut',
    `    yol: ${kokYolu}/mevcut`,
    '    durum: aktif',
    '',
  ].join('\n');
}

async function rpc(method: string, params: unknown, rol: 'ui' | 'kanca' = 'ui', token = TOKEN) {
  const c = await Istemci.ac(join(kok, 'h.sock'));
  try {
    c.gonder({ protocolVersion: PROTOKOL_SURUMU, token, rol });
    await c.bekle(1);
    c.gonder({ v: PROTOKOL_SURUMU, id: randomUUID(), method, params });
    const satirlar = await c.bekle(2);
    return YanitSemasi.parse(satirlar[1]);
  } finally {
    c.soket.destroy();
  }
}

async function oner(p: Record<string, unknown>) {
  const r = await rpc('proje.yeniOner', p);
  if (!r.ok) throw new Error(r.hata.kod);
  return ProjeYeniOnerSonucuSemasi.parse(r.result);
}

function onayDurumu(onayId: string): string | undefined {
  return db.get<{ status: string }>('SELECT status FROM approval WHERE id = ?', onayId)?.status;
}

beforeEach(async () => {
  kok = await mkdtemp(join(tmpdir(), 'tyenip-'));
  ev = join(kok, 'ev');
  projeKoku = join(kok, 'projelerim');
  yamlYolu = join(kok, 'ofis.yaml');
  await mkdir(join(projeKoku, 'mevcut'), { recursive: true });
  await writeFile(yamlYolu, yamlMetni(projeKoku), 'utf8');
  db = dbAc(':memory:');
  migrationUygula(db);
  kayitModu = new KayitModu({ takmaAdlar: () => ({}) });
  yazici = new ConfigYazici();
  yukleyici = new ConfigYukleyici(yamlYolu, { onayliDepo: new BellekOnayliDepo(), yazici });
  const ilk = await yukleyici.yukle('acilis');
  if (ilk.durum === 'onay_bekliyor') yukleyici.bekleyenOnayiKabulEt(ilk.bekleyen.ozet);
  sunucu = new IpcSunucusu({ soketYolu: join(kok, 'h.sock'), hostVersion: 'test', token: TOKEN, kayitModu });
  await sunucu.dinle();
  ptyler = [];
  degistiSayisi = 0;
  ptyHatasi = false;
  bellekKritik = false;
  baglanan = [];
  const veriDizini = join(kok, 'veri');
  const yollar = {
    ...yollariBelirle({ veri: veriDizini, ev, ortam: { OFIS_YAML: yamlYolu } }),
    hostSock: join(kok, 'h.sock'),
  };
  katman = terminalKur({
    sunucu, db, kayitModu, etkin: () => yukleyici.etkinYapilandirma(),
    runtime: { binler: { claude: '/usr/local/bin/claude' } },
    yollar,
    gm: { hedefOner: () => Promise.resolve({ durum: 'tamam', hedef: { tur: 'yeni_proje', id: 'pazar-taramasi', ad: 'Pazar Taraması', kurum: 'meanval' } }) },
    ekler: { terminaleBagla: (ekId, dizin) => { baglanan.push(ekId); return Promise.resolve(join(dizin, `${ekId}.png`)); } },
    kaynak: { diskKritikMi: () => false, bellekKritikMi: () => bellekKritik },
    yamlBagi: ofisYamlBagiKur(yukleyici, yollar, yazici),
    yukleyici,
    configDegisti: () => { degistiSayisi += 1; },
    ev,
    log: () => undefined,
    isBekle: () => Promise.resolve(),
    ptyBaslat: (bin, args, sec) => {
      if (ptyHatasi) throw new Error('pty açılamadı');
      const p = new SahtePty(bin, args, sec);
      ptyler.push(p);
      return p;
    },
  });
});

afterEach(async () => {
  await katman.kapat();
  await sunucu.kapat();
  db.kapat();
  await rm(kok, { recursive: true, force: true });
});

describe('proje.yeniOner ve proje.yeniKarar', () => {
  it('onay → 0700 klasör + ofis.yaml (yorum korumalı) + terminal.isVer (soru ve ekler korunur)', async () => {
    const on = await rpc('proje.yeniOner', {
      id: 'pazar-taramasi', ad: 'Pazar Taraması', kurum: 'meanval',
      soru: 'Yeni pazar taraması yap', hesapId: 'claude-ana', ekler: ['ek_1'],
    });
    expect(on.ok).toBe(true);
    if (!on.ok) return;
    const onizleme = ProjeYeniOnerSonucuSemasi.parse(on.result);
    expect(onizleme).toMatchObject({
      id: 'pazar-taramasi', ad: 'Pazar Taraması', kurum: 'meanval', klasorVar: false, klasorBosDegil: false,
    });
    expect(onizleme.ofisYamlFarki).toContain('pazar-taramasi:');
    expect(onizleme.ofisYamlFarki).toContain('kurum: meanval');
    // Henüz yan etki yok: klasör oluşmadı, ofis.yaml değişmedi.
    expect(existsSync(join(projeKoku, 'pazar-taramasi'))).toBe(false);
    // Onay kaydı DB'de bekliyor; soru metni DB'ye yazılmaz.
    const satir = db.get<{ kind: string; action_type: string; status: string; summary: string; input_json: string }>(
      'SELECT kind, action_type, status, summary, input_json FROM approval WHERE id = ?', onizleme.onayId,
    );
    expect(satir).toMatchObject({ kind: 'plan', action_type: 'proje_ekle', status: 'bekliyor' });
    expect(satir?.input_json).not.toContain('Yeni pazar taraması yap');
    expect(satir?.summary).not.toContain('Yeni pazar taraması yap');

    // Onay ver.
    const kr = await rpc('proje.yeniKarar', { onayId: onizleme.onayId, karar: 'onayla', hash: onizleme.hash });
    expect(kr.ok).toBe(true);
    if (!kr.ok) return;
    const karar = ProjeYeniKararSonucuSemasi.parse(kr.result);
    expect(karar.durum).toBe('onaylandi');
    if (karar.durum !== 'onaylandi') return;
    expect(karar.projeId).toBe('pazar-taramasi');
    expect(karar.terminal?.hedef).toEqual({ tur: 'proje', projeId: 'pazar-taramasi', ad: 'Pazar Taraması' });

    // Klasör 0700 oluştu.
    const st = await stat(karar.klasorYolu);
    expect(st.isDirectory()).toBe(true);
    expect(st.mode & 0o777).toBe(0o700);

    // ofis.yaml yorumu korundu ve yeni proje eklendi; yükleyici ve degisti güncellendi.
    const yamlIcerik = await readFile(yamlYolu, 'utf8');
    expect(yamlIcerik).toContain('# Ofis yorumu korunmalı');
    expect(yamlIcerik).toContain('pazar-taramasi:');
    expect(yukleyici.etkinYapilandirma()?.projeler?.['pazar-taramasi']).toMatchObject({ kurum: 'meanval', ad: 'Pazar Taraması', durum: 'aktif' });
    expect(degistiSayisi).toBe(1);

    // Terminal yeni proje klasöründe soru ve ekle başladı.
    expect(ptyler).toHaveLength(1);
    expect(ptyler[0]?.sec.cwd).toBe(karar.klasorYolu);
    expect(ptyler[0]?.args.at(-1)).toContain('Yeni pazar taraması yap');
    expect(ptyler[0]?.args.at(-1)).toContain('ek_1.png');

    // Onay satırı 'izin' oldu ve tekrar kullanılamaz.
    expect(db.get<{ status: string }>('SELECT status FROM approval WHERE id = ?', onizleme.onayId)?.status).toBe('izin');
    const tekrar = await rpc('proje.yeniKarar', { onayId: onizleme.onayId, karar: 'onayla', hash: onizleme.hash });
    expect(tekrar.ok).toBe(false);
  });

  it('ret yolu: serbest ret hiçbir şey açmaz; kisiselKonuAc:true kişisel konuda başlatır', async () => {
    const on1 = await rpc('proje.yeniOner', { id: 'rapor-pdf', ad: 'Rapor PDF', soru: 'PDF hazırla' });
    expect(on1.ok).toBe(true);
    if (!on1.ok) return;
    const o1 = ProjeYeniOnerSonucuSemasi.parse(on1.result);
    const r1 = await rpc('proje.yeniKarar', { onayId: o1.onayId, karar: 'reddet' });
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    expect(ProjeYeniKararSonucuSemasi.parse(r1.result)).toEqual({ durum: 'reddedildi', onayId: o1.onayId });
    expect(db.get<{ status: string }>('SELECT status FROM approval WHERE id = ?', o1.onayId)?.status).toBe('ret');
    expect(existsSync(join(projeKoku, 'rapor-pdf'))).toBe(false);
    expect(ptyler).toHaveLength(0);

    // Ret + kişisel konuda aç: proje oluşturulmaz, kişisel konu terminali açılır.
    const on2 = await rpc('proje.yeniOner', { id: 'rapor-pdf', ad: 'Rapor PDF', soru: 'PDF hazırla', ekler: ['ek_2'] });
    expect(on2.ok).toBe(true);
    if (!on2.ok) return;
    const o2 = ProjeYeniOnerSonucuSemasi.parse(on2.result);
    const r2 = await rpc('proje.yeniKarar', { onayId: o2.onayId, karar: 'reddet', kisiselKonuAc: true });
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    const k2 = ProjeYeniKararSonucuSemasi.parse(r2.result);
    expect(k2.durum).toBe('reddedildi');
    expect(k2.terminal?.hedef).toEqual({ tur: 'kisisel', konu: 'rapor-pdf' });
    expect(existsSync(join(projeKoku, 'rapor-pdf'))).toBe(false);
    expect(yukleyici.etkinYapilandirma()?.projeler?.['rapor-pdf']).toBeUndefined();
    expect(ptyler).toHaveLength(1);
    expect(ptyler[0]?.args.at(-1)).toContain('ek_2.png');
  });

  it('kişisel açılış bellek_kritik: ret kaydedilir, sonuç kodla döner, ek tüketilmez; onaylı terminal.isVer açar', async () => {
    const o = await oner({ id: 'rapor-pdf', ad: 'Rapor PDF', soru: 'PDF hazırla', ekler: ['ek_3'] });
    bellekKritik = true;
    const kr = await rpc('proje.yeniKarar', { onayId: o.onayId, karar: 'reddet', kisiselKonuAc: true });
    expect(kr.ok && ProjeYeniKararSonucuSemasi.parse(kr.result)).toMatchObject({
      durum: 'reddedildi', onayId: o.onayId, terminalHataKodu: K.bellekKritik,
    });
    expect(onayDurumu(o.onayId)).toBe('ret');
    expect(ptyler).toHaveLength(0);
    expect(baglanan).toEqual([]);
    // Tekrar resmî yoldan (renderer'ın sorusu + ekleriyle); aynı karar ikinci kez çağrılamaz.
    const tekrar = await rpc('proje.yeniKarar', { onayId: o.onayId, karar: 'reddet', kisiselKonuAc: true });
    expect(tekrar.ok ? null : tekrar.hata.kod).toBe('onay_kapali');
    const iv = await rpc('terminal.isVer', { soru: 'PDF hazırla', kisiselKonu: 'rapor-pdf', ekler: ['ek_3'], kaynakOnayi: true });
    expect(iv).toMatchObject({ ok: true, result: { yeni: true, hedef: { tur: 'kisisel', konu: 'rapor-pdf' } } });
    expect(baglanan).toEqual(['ek_3']);
    expect(ptyler[0]?.args.at(-1)).toContain('ek_3.png');
  });

  it('kayıt modunda öneri, onay ve kişisel açılış kayit_modu alır; terminalsiz ret serbest (B8)', async () => {
    const on = await rpc('proje.yeniOner', { id: 'yeni-is', ad: 'Yeni İş', soru: 'Araştır' });
    expect(on.ok).toBe(true);
    if (!on.ok) return;
    const o = ProjeYeniOnerSonucuSemasi.parse(on.result);

    kayitModu.ayarla(true);
    const retOner = await rpc('proje.yeniOner', { id: 'baska', ad: 'Başka', soru: 'Araştır' });
    expect(retOner.ok).toBe(false);
    if (!retOner.ok) expect(retOner.hata.kod).toBe(K.kayitModu);

    const retKarar = await rpc('proje.yeniKarar', { onayId: o.onayId, karar: 'onayla', hash: o.hash });
    expect(retKarar.ok).toBe(false);
    if (!retKarar.ok) expect(retKarar.hata.kod).toBe(K.kayitModu);
    const kisisel = await rpc('proje.yeniKarar', { onayId: o.onayId, karar: 'reddet', kisiselKonuAc: true });
    expect(kisisel.ok ? null : kisisel.hata.kod).toBe(K.kayitModu);
    expect(existsSync(join(projeKoku, 'yeni-is'))).toBe(false);

    const ret = await rpc('proje.yeniKarar', { onayId: o.onayId, karar: 'reddet' });
    expect(ret.ok && ProjeYeniKararSonucuSemasi.parse(ret.result)).toEqual({ durum: 'reddedildi', onayId: o.onayId });
    expect(onayDurumu(o.onayId)).toBe('ret');
    expect(ptyler).toHaveLength(0);
  });

  it('yazımdan sonra terminal açılamazsa onaylandi + terminalHatasi; proje kayıtlı kalır (B1)', async () => {
    const o = await oner({ id: 'ptysiz', ad: 'PTY Yok', soru: 'Aç' });
    ptyHatasi = true;
    const kr = await rpc('proje.yeniKarar', { onayId: o.onayId, karar: 'onayla', hash: o.hash });
    expect(kr.ok).toBe(true);
    if (!kr.ok) return;
    const k = ProjeYeniKararSonucuSemasi.parse(kr.result);
    expect(k).toMatchObject({ durum: 'onaylandi', projeId: 'ptysiz', terminalHataKodu: K.ptyYok });
    expect(k.terminal).toBeUndefined();
    expect(k.durum === 'onaylandi' ? k.terminalHatasi : undefined).toBe('Terminal açılamadı');
    expect(yukleyici.etkinYapilandirma()?.projeler?.['ptysiz']).toMatchObject({ kurum: 'meanval', durum: 'aktif' });
    expect(existsSync(join(projeKoku, 'ptysiz'))).toBe(true);
    expect(onayDurumu(o.onayId)).toBe('izin');
  });

  it('yeni öneri öncekini, açılış askıda kalanları expired yapar (B3)', async () => {
    const o1 = await oner({ id: 'bir', ad: 'Bir', soru: 'x' });
    const o2 = await oner({ id: 'iki', ad: 'İki', soru: 'y' });
    expect(onayDurumu(o1.onayId)).toBe('expired');
    const eski = await rpc('proje.yeniKarar', { onayId: o1.onayId, karar: 'reddet' });
    expect(eski.ok ? null : eski.hata.kod).toBe('onay_kapali');
    expect(onayDurumu(o2.onayId)).toBe('bekliyor');
    // Host çöktü varsayımı: yeni servis kurulunca bellekte karşılığı olmayan bekleyen düşer.
    const yollar = yollariBelirle({ veri: join(kok, 'veri'), ev, ortam: { OFIS_YAML: yamlYolu } });
    const yeni = new YeniProjeServisi({
      db, bag: ofisYamlBagiKur(yukleyici, yollar, yazici), isVer: () => Promise.reject(new Error('yok')), kayitModuAcik: () => false,
    });
    expect(onayDurumu(o2.onayId)).toBe('expired');
    yeni.kapat();
  });

  it('önizlemeden sonra klasör oluşursa onay onizleme_bayat ile kapanır, yazım olmaz (B5)', async () => {
    const o = await oner({ id: 'gec-klasor', ad: 'Geç', soru: 'x' });
    expect(o.klasorVar).toBe(false);
    await mkdir(join(projeKoku, 'gec-klasor'));
    const kr = await rpc('proje.yeniKarar', { onayId: o.onayId, karar: 'onayla', hash: o.hash });
    expect(kr.ok ? null : kr.hata.kod).toBe('onizleme_bayat');
    expect(onayDurumu(o.onayId)).toBe('expired');
    expect(yukleyici.etkinYapilandirma()?.projeler?.['gec-klasor']).toBeUndefined();
    expect(ptyler).toHaveLength(0);
  });

  it('kişisel kurumdaki yeni proje hassas: true yazılır (B9)', async () => {
    const o = await oner({ id: 'gunluk', ad: 'Günlük', kurum: 'kisisel', soru: 'x' });
    const kr = await rpc('proje.yeniKarar', { onayId: o.onayId, karar: 'onayla', hash: o.hash });
    expect(kr.ok).toBe(true);
    expect(yukleyici.etkinYapilandirma()?.projeler?.['gunluk']).toMatchObject({ kurum: 'kisisel', hassas: true });
  });

  it('dış ofis.yaml düzenlemesi varsa beklenenOzet reddeder ve yeni klasör geri alınır', async () => {
    const on = await rpc('proje.yeniOner', { id: 'urun-fikri', ad: 'Ürün Fikri', soru: 'Fikri incele' });
    expect(on.ok).toBe(true);
    if (!on.ok) return;
    const o = ProjeYeniOnerSonucuSemasi.parse(on.result);

    // Diskte onaylanmamış dış düzenleme yap.
    const eski = await readFile(yamlYolu, 'utf8');
    await writeFile(yamlYolu, `${eski}\n# dis duzenleme\n`, 'utf8');

    const kr = await rpc('proje.yeniKarar', { onayId: o.onayId, karar: 'onayla', hash: o.hash });
    expect(kr.ok).toBe(false);
    if (!kr.ok) expect(kr.hata.kod).toBe('proje_yaml_yazilamadi');
    // Oluşturulan boş klasör geri alındı.
    expect(existsSync(join(projeKoku, 'urun-fikri'))).toBe(false);
    expect(ptyler).toHaveLength(0);
  });

  it('dolu mevcut klasör uyarılı kabul edilir; sembolik bağ ve kanca rolü reddedilir', async () => {
    const dolu = join(projeKoku, 'var-olan');
    await mkdir(dolu, { recursive: true });
    await writeFile(join(dolu, 'README.md'), 'mevcut');
    const on = await rpc('proje.yeniOner', { id: 'var-olan', ad: 'Var Olan', soru: 'Devam et' });
    expect(on.ok).toBe(true);
    if (on.ok) expect(ProjeYeniOnerSonucuSemasi.parse(on.result)).toMatchObject({ klasorVar: true, klasorBosDegil: true });

    await symlink(join(kok, 'dis'), join(projeKoku, 'bagli'));
    const bagli = await rpc('proje.yeniOner', { id: 'bagli', ad: 'Bağlı', soru: 'Aç' });
    expect(bagli.ok).toBe(false);
    if (!bagli.ok) expect(bagli.hata.kod).toBe(K.hedefGecersiz);

    const kancaToken = sunucu.kancaTokenUret('run-1', 60_000);
    const kanca = await rpc('proje.yeniOner', { id: 'yetkisiz', ad: 'Yetkisiz', soru: 'Aç' }, 'kanca', kancaToken);
    expect(kanca.ok).toBe(false);
    if (!kanca.ok) expect(kanca.hata.kod).toBe('yetkisiz');
  });
});
