// Meanval Cep ve rutin alanlarının diskten yükleme yolunda onay bandı/maske davranışı.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import {
  BellekOnayliDepo,
  DosyaOnayliDepo,
  ONAYLI_YAPILANDIRMA_DOSYASI,
} from '../../src/config/onayliDepo.js';
import { ConfigYukleyici } from '../../src/config/yukleyici.js';
import { kurulumOnayla, testOnayAnahtariAl } from './kurulum.js';

const ROLE_A = 'https://role-a.example.com/';
const ROLE_B = 'https://role-b.example.com/';

const geciciDizinler: string[] = [];

interface MobilSecenek {
  mobil?: { etkin: boolean; roleUrl: string; isTtlSaat: number };
  istem?: string;
}

function hamYapilandirma(secenek: MobilSecenek): Record<string, unknown> {
  return {
    surum: 4,
    ofis: { ad: 'Meanval Ofis', takmaAd: 'Stüdyo Ofis', saatDilimi: 'Europe/Istanbul' },
    kurumlar: {
      meanval: { ad: 'Meanval', takmaAd: 'Kurum A', renk: '#2F80ED' },
      kisisel: { ad: 'Kişisel', takmaAd: 'Özel', renk: '#56CCF2' },
    },
    hesaplar: [{ id: 'claude-ana', saglayici: 'claude', home: 'varsayilan' }],
    odalar: [{ id: 'beyin', ad: 'Beyin' }],
    calisanlar: [
      { id: 'planlayici', oda: 'beyin', rol: 'Planlayıcı', saglayici: 'claude', hesap: 'claude-ana' },
    ],
    rutinler: [{
      id: 'sabah', her: 'gun', saat: '09:00', calisan: 'planlayici', etkin: true,
      ...(secenek.istem !== undefined ? { istem: secenek.istem } : {}),
    }],
    ...(secenek.mobil ? { mobil: secenek.mobil } : {}),
  };
}

async function yamlYaz(yol: string, secenek: MobilSecenek): Promise<void> {
  await writeFile(yol, stringify(hamYapilandirma(secenek)), 'utf8');
}

async function geciciOrtamHazirla(secenek: MobilSecenek): Promise<{ dizin: string; yol: string }> {
  const dizin = await mkdtemp(join(tmpdir(), 'ofis-yukleyici-mobil-'));
  geciciDizinler.push(dizin);
  const yol = join(dizin, 'ofis.yaml');
  await yamlYaz(yol, secenek);
  return { dizin, yol };
}

afterEach(async () => {
  await Promise.all(geciciDizinler.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe('ConfigYukleyici mobil ve rutin alanları diskten yüklemede', () => {
  it('röle adresi ve rutin istemi onaya kadar maskeli, isTtlSaat hemen uygulanır', async () => {
    const { yol } = await geciciOrtamHazirla({ mobil: { etkin: true, roleUrl: ROLE_A, isTtlSaat: 24 }, istem: 'A' });
    const yukleyici = new ConfigYukleyici(yol, { onayliDepo: new BellekOnayliDepo() });
    await kurulumOnayla(yukleyici);

    await yamlYaz(yol, { mobil: { etkin: true, roleUrl: ROLE_B, isTtlSaat: 48 }, istem: 'B' });
    const sonuc = await yukleyici.yukle('izleyici');
    expect(sonuc.durum).toBe('onay_bekliyor');
    const etkin = yukleyici.etkinYapilandirma();
    expect(etkin?.mobil?.roleUrl).toBe(ROLE_A);
    expect(etkin?.rutinler?.[0]?.istem).toBe('A');
    expect(etkin?.mobil?.isTtlSaat).toBe(48);

    if (sonuc.durum === 'onay_bekliyor') {
      expect(yukleyici.bekleyenOnayiKabulEt(sonuc.bekleyen.ozet)).toBe(true);
    }
    expect(yukleyici.etkinYapilandirma()?.mobil?.roleUrl).toBe(ROLE_B);
    expect(yukleyici.etkinYapilandirma()?.rutinler?.[0]?.istem).toBe('B');
    expect(yukleyici.bantDurumu()).toEqual({ tur: 'yok' });
  });

  it('köprüyü açma reddedilirse yeniden başlatmada da kapalı kalır', async () => {
    const { dizin, yol } = await geciciOrtamHazirla({ mobil: { etkin: false, roleUrl: ROLE_A, isTtlSaat: 24 } });
    const depo = new DosyaOnayliDepo(join(dizin, 'calisma', ONAYLI_YAPILANDIRMA_DOSYASI), testOnayAnahtariAl);
    const yukleyici = new ConfigYukleyici(yol, { onayliDepo: depo });
    await kurulumOnayla(yukleyici);

    await yamlYaz(yol, { mobil: { etkin: true, roleUrl: ROLE_A, isTtlSaat: 24 } });
    expect((await yukleyici.yukle('izleyici')).durum).toBe('onay_bekliyor');
    expect(yukleyici.etkinYapilandirma()?.mobil?.etkin).toBe(false);
    expect(yukleyici.bekleyenOnayiReddet()).toBe(true);

    // Aynı kalıcı depoyla yeni host örneği ret kaydını görür
    const ikinciHost = new ConfigYukleyici(yol, { onayliDepo: depo });
    const acilis = await ikinciHost.yukle('acilis');
    expect(acilis.durum).toBe('reddedildi_diskte_degisiklik');
    expect(ikinciHost.etkinYapilandirma()?.mobil?.etkin).toBe(false);
  });

  it('köprüyü kapama onay beklemeden uygulanır', async () => {
    const { yol } = await geciciOrtamHazirla({ mobil: { etkin: true, roleUrl: ROLE_A, isTtlSaat: 24 } });
    const yukleyici = new ConfigYukleyici(yol, { onayliDepo: new BellekOnayliDepo() });
    await kurulumOnayla(yukleyici);

    await yamlYaz(yol, { mobil: { etkin: false, roleUrl: ROLE_A, isTtlSaat: 24 } });
    const sonuc = await yukleyici.yukle('izleyici');
    expect(sonuc.durum).not.toBe('onay_bekliyor');
    expect(yukleyici.etkinYapilandirma()?.mobil?.etkin).toBe(false);
  });

  it('mobil bloğunun tamamen silinmesi serbesttir: onaysız uygulanır ve köprü kalkar', async () => {
    const { yol } = await geciciOrtamHazirla({ mobil: { etkin: true, roleUrl: ROLE_A, isTtlSaat: 24 } });
    const yukleyici = new ConfigYukleyici(yol, { onayliDepo: new BellekOnayliDepo() });
    await kurulumOnayla(yukleyici);

    await yamlYaz(yol, {});
    const sonuc = await yukleyici.yukle('izleyici');
    expect(sonuc.durum).toBe('hazir');
    expect(yukleyici.etkinYapilandirma()?.mobil).toBeUndefined();
    expect(yukleyici.bantDurumu()).toEqual({ tur: 'yok' });
  });
});
