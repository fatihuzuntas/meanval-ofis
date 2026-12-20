// Kök yardımcı köprüsü testleri: sudo argümanları, stdin JSON, zaman aşımı, ret/hata eşleme ve erken imza doğrulaması.
import { describe, expect, it, vi } from 'vitest';
import { b64d, b64e, yoneticiOnayMetni } from '@ofis/mobil-protokol';
import vektor from '../../../mobil-protokol/test/vektorler/yonetici-onay.json' with { type: 'json' };
import {
  CALISTIR_EK_SURE_SN, KOK_YARDIMCI_YOLU, KokYardimci, SUDO_YOLU, type YardimciExecFile, type YardimciExecSonucu,
} from '../../src/yonetici/yardimci.js';

function okSonuc(nesne: unknown): YardimciExecSonucu {
  return { stdout: JSON.stringify(nesne), stderr: '', cikisKodu: 0 };
}

describe('KokYardimci — sudo çağrısı ve stdin/stdout sözleşmesi', () => {
  it('calistir birebir sudo -n argümanları, stdin JSON alanları ve sureSn+15s zaman aşımı gönderir', async () => {
    const sahte = vi.fn<YardimciExecFile>().mockResolvedValue(
      okSonuc({ durum: 'tamam', cikisKodu: 0, cikti: 'ok\n', kesildi: false }),
    );
    const yardimci = new KokYardimci({ execFile: sahte });
    const sonuc = await yardimci.calistir(vektor.istek, vektor.imza);

    expect(sonuc).toEqual({ durum: 'tamam', cikisKodu: 0, cikti: 'ok\n', kesildi: false });
    expect(sahte).toHaveBeenCalledTimes(1);
    const [dosya, argumanlar, secenekler] = sahte.mock.calls[0]!;
    expect(dosya).toBe(SUDO_YOLU);
    expect(argumanlar).toEqual(['-n', KOK_YARDIMCI_YOLU, 'calistir']);
    expect(secenekler.zamanAsimiMs).toBe((vektor.istek.sureSn + CALISTIR_EK_SURE_SN) * 1000);
    expect(JSON.parse(secenekler.stdin ?? '')).toEqual({
      istekId: vektor.istek.istekId,
      nonce: vektor.istek.nonce,
      bitisMs: vektor.istek.bitisMs,
      sureSn: vektor.istek.sureSn,
      cwd: vektor.istek.cwd,
      komut: vektor.istek.komut,
      imza: vektor.imza,
    });
  });

  it('durum çağrısı kurulu/iptal/parmakIzi/makineId ayrıştırır ve makineId önbellekler', async () => {
    const sahte = vi.fn<YardimciExecFile>().mockResolvedValue(
      okSonuc({ kurulu: true, iptal: false, parmakIzi: vektor.parmakIzi, makineId: vektor.istek.makineId }),
    );
    const yardimci = new KokYardimci({ execFile: sahte });
    const d = await yardimci.durum();

    expect(d).toEqual({ kurulu: true, iptal: false, parmakIzi: vektor.parmakIzi, makineId: vektor.istek.makineId });
    expect(yardimci.onbellekMakineId).toBe(vektor.istek.makineId);
    expect(sahte).toHaveBeenCalledWith(SUDO_YOLU, ['-n', KOK_YARDIMCI_YOLU, 'durum'], expect.any(Object));
  });

  it('sudo kurulu değilse ya da şifre isterse durum {kurulu:false, iptal:false} döner', async () => {
    const sifre = vi.fn<YardimciExecFile>().mockResolvedValue({
      stdout: '', stderr: 'sudo: a password is required', cikisKodu: 1, hata: new Error('sudo'),
    });
    expect(await new KokYardimci({ execFile: sifre }).durum()).toEqual({ kurulu: false, iptal: false });

    const yok = vi.fn<YardimciExecFile>().mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
    expect(await new KokYardimci({ execFile: yok }).durum()).toEqual({ kurulu: false, iptal: false });

    const bozukJson = vi.fn<YardimciExecFile>().mockResolvedValue({ stdout: '{bozuk', stderr: '', cikisKodu: 0 });
    expect(await new KokYardimci({ execFile: bozukJson }).durum()).toEqual({ kurulu: false, iptal: false });
  });

  it('yardımcı ret, hata, zaman aşımı, kurulu değil ve bozuk stdout durumlarını eşler', async () => {
    const ret = vi.fn<YardimciExecFile>().mockResolvedValue({
      stdout: JSON.stringify({ durum: 'red', kod: 'nonce_tekrar' }), stderr: '', cikisKodu: 1, hata: new Error('exit 1'),
    });
    expect(await new KokYardimci({ execFile: ret }).calistir(vektor.istek, vektor.imza))
      .toEqual({ durum: 'red', kod: 'nonce_tekrar' });

    const hata = vi.fn<YardimciExecFile>().mockResolvedValue(
      okSonuc({ durum: 'hata', cikisKodu: 2, cikti: 'hata satiri\n', kesildi: true }),
    );
    expect(await new KokYardimci({ execFile: hata }).calistir(vektor.istek, vektor.imza))
      .toEqual({ durum: 'hata', cikisKodu: 2, cikti: 'hata satiri\n', kesildi: true });

    const zamanAsimi = vi.fn<YardimciExecFile>().mockResolvedValue({
      stdout: '', stderr: '', cikisKodu: null, hata: Object.assign(new Error('timeout'), { killed: true }),
    });
    expect(await new KokYardimci({ execFile: zamanAsimi }).calistir(vektor.istek, vektor.imza))
      .toEqual({ durum: 'hata', kod: 'zaman_asimi' });

    const kuruluDegil = vi.fn<YardimciExecFile>().mockResolvedValue({
      stdout: '', stderr: 'sudo: a password is required', cikisKodu: 1, hata: new Error('sudo'),
    });
    expect(await new KokYardimci({ execFile: kuruluDegil }).calistir(vektor.istek, vektor.imza))
      .toEqual({ durum: 'red', kod: 'yardimci_kurulu_degil' });

    const bozukStdout = vi.fn<YardimciExecFile>().mockResolvedValue({ stdout: 'not-json', stderr: '', cikisKodu: 0 });
    expect(await new KokYardimci({ execFile: bozukStdout }).calistir(vektor.istek, vektor.imza))
      .toEqual({ durum: 'hata', kod: 'yardimci_hatasi' });
  });
});

describe('KokYardimci — erken Ed25519 imza doğrulaması (vektör)', () => {
  const acikAnahtar = b64d(vektor.acik);

  it('geçerli vektör imzasında yardımcı çağrılır', async () => {
    expect(await yoneticiOnayMetni(vektor.istek)).toBe(vektor.onayMetni);
    const sahte = vi.fn<YardimciExecFile>().mockResolvedValue(okSonuc({ durum: 'tamam', cikisKodu: 0, cikti: '0\n' }));
    const yardimci = new KokYardimci({ execFile: sahte, acikAnahtar });

    const s = await yardimci.calistir(vektor.istek, vektor.imza);
    expect(s).toEqual({ durum: 'tamam', cikisKodu: 0, cikti: '0\n' });
    expect(sahte).toHaveBeenCalledTimes(1);
    expect(sahte.mock.calls[0]?.[1]).toEqual(['-n', KOK_YARDIMCI_YOLU, 'calistir']);
  });

  it('makineId istekte yoksa durum() ile alır; geçersiz imzada calistir hiç çağrılmaz', async () => {
    const sahte = vi.fn<YardimciExecFile>().mockImplementation(async (_d, args) => {
      if (args[2] === 'durum') {
        return okSonuc({ kurulu: true, iptal: false, parmakIzi: vektor.parmakIzi, makineId: vektor.istek.makineId });
      }
      return okSonuc({ durum: 'tamam', cikisKodu: 0 });
    });
    const yardimci = new KokYardimci({ execFile: sahte, acikAnahtar });
    const { makineId: _at, ...makinesiz } = vektor.istek;
    void _at;

    const bozuk = b64d(vektor.imza);
    bozuk[0] = (bozuk[0] ?? 0) ^ 1;
    const red = await yardimci.calistir(makinesiz, b64e(bozuk));

    expect(red).toEqual({ durum: 'red', kod: 'imza_gecersiz' });
    expect(sahte).toHaveBeenCalledTimes(1);
    expect(sahte.mock.calls[0]?.[1]).toEqual(['-n', KOK_YARDIMCI_YOLU, 'durum']);

    // Geçerli imza ile makineId önbellekten kullanılır ve yalnız calistir çağrılır.
    const ok = await yardimci.calistir(makinesiz, vektor.imza);
    expect(ok).toEqual({ durum: 'tamam', cikisKodu: 0 });
    expect(sahte).toHaveBeenCalledTimes(2);
    expect(sahte.mock.calls[1]?.[1]).toEqual(['-n', KOK_YARDIMCI_YOLU, 'calistir']);
  });

  it('değişmiş komut, yanlış anahtar, bozuk imza ve yasak karakterde yardımcı hiç çağrılmaz', async () => {
    const sahte = vi.fn<YardimciExecFile>();
    const yardimci = new KokYardimci({ execFile: sahte, acikAnahtar });

    expect(await yardimci.calistir({ ...vektor.istek, komut: `${vektor.istek.komut} ` }, vektor.imza))
      .toEqual({ durum: 'red', kod: 'imza_gecersiz' });
    expect(await yardimci.calistir(vektor.istek, vektor.imza, { acikAnahtar: new Uint8Array(32).fill(9) }))
      .toEqual({ durum: 'red', kod: 'imza_gecersiz' });
    expect(await yardimci.calistir(vektor.istek, 'gecersiz-imza'))
      .toEqual({ durum: 'red', kod: 'imza_gecersiz' });
    expect(await yardimci.calistir({ ...vektor.istek, komut: 'id\necho x' }, vektor.imza))
      .toEqual({ durum: 'red', kod: 'gecersiz_istek' });

    expect(sahte).not.toHaveBeenCalled();
  });
});
