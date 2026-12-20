// @vitest-environment jsdom
// Yönetici kartları ve ayar bölümü: gerçek YoneticiGonderici + BellekDepo, sahte bağlam.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pkcs8IceAktar, type TelYuk } from '@ofis/mobil-protokol';
import { BellekDepo } from '../src/cekirdek/depo.js';
import { BOS_ANLIK, type CepAnlik } from '../src/cekirdek/durum.js';
import { pinKur } from '../src/cekirdek/kilit.js';
import { YoneticiGonderici } from '../src/cekirdek/yoneticiGonder.js';
import { Onaylar } from '../src/ekranlar/Onaylar.js';
import { YoneticiAyari } from '../src/ekranlar/YoneticiAyari.js';
import { YoneticiKartlari } from '../src/ekranlar/YoneticiKartlari.js';
import { ONCE, ornekIstek, ornekListe, vektor } from './yoneticiSahte.js';

let anlik: CepAnlik = BOS_ANLIK;
let simdi = ONCE;
let depo = new BellekDepo();
let giden: TelYuk[] = [];
let yonetici = new YoneticiGonderici({ depo, saat: () => simdi, gonder: async () => 'x' });
vi.mock('../src/bilesenler/CepBaglami.js', () => ({
  useAnlik: () => anlik,
  useSimdi: () => simdi,
  useGezinme: () => ({ ekran: 'onaylar', taslak: null, git: () => undefined }),
  useIstemci: () => ({ depo, yonetici }),
}));

const liste = (ek: Parameters<typeof ornekListe>[0] = {}): CepAnlik => ({ ...BOS_ANLIK, yonetici: ornekListe(ek) });

beforeEach(async () => {
  simdi = ONCE;
  depo = new BellekDepo();
  giden = [];
  await pinKur(depo, '4829', 1000);
  await depo.yoneticiAnahtariYaz(await pkcs8IceAktar(vektor.gizliPkcs8, 'Ed25519'));
  yonetici = new YoneticiGonderici({ depo, saat: () => simdi, gonder: async (y) => { giden.push(y); return y.islemId; } });
  anlik = liste();
});
afterEach(() => cleanup());

describe('yönetici kartı', () => {
  it('alanlar, kısaltmasız komut, rozetler ve süre', () => {
    const uzun = 'x'.repeat(300);
    anlik = liste({ istekler: [ornekIstek({ komut: `rm -rf /tmp/${uzun}`, rozetler: ['kalici_silme', 'uzak_betik', 'kullanici_yurutulebilir', 'guven_capasi', 'ag'] })] });
    render(createElement(YoneticiKartlari));
    expect(screen.getByRole('heading', { name: 'Yönetici (root) komutu' })).toBeTruthy();
    expect(screen.getByLabelText('Komut').textContent).toBe(`rm -rf /tmp/${uzun}`);
    for (const e of ['Kalıcı silme', 'Uzak betik', 'Kullanıcıya ait program', 'Güven ayarı', 'Ağ erişimi']) expect(screen.getByText(e)).toBeTruthy();
    expect(screen.getByText('proje ai-ofis terminali')).toBeTruthy();
    expect(screen.getByText(`En çok ${vektor.istek.sureSn} sn çalışır.`, { exact: false })).toBeTruthy();
    expect(screen.getByText('Kalan: 60 sn')).toBeTruthy();
    expect(screen.queryByText(/Hepsini/)).toBeNull();
  });

  it('doğrulanmamış istek uyarı rozeti taşır; kalan süre son 10 sn\'de canlı bölge olur', () => {
    anlik = liste({ istekler: [ornekIstek({ dogrulanmis: false, isteyen: 'bilinmeyen' })] });
    const { rerender } = render(createElement(YoneticiKartlari));
    expect(screen.getByText('Bağımsız oturum — doğrulanmamış')).toBeTruthy();
    expect(screen.getByText('Kalan: 60 sn').getAttribute('aria-live')).toBe('off');
    simdi = vektor.istek.bitisMs - 9_000;
    rerender(createElement(YoneticiKartlari));
    expect(screen.getByText('Kalan: 9 sn').getAttribute('aria-live')).toBe('polite');
  });

  it('onay iki adımlı: ilk dokunuş göndermez, PIN ile imzalı karar gider', async () => {
    render(createElement(YoneticiKartlari));
    fireEvent.click(screen.getByRole('button', { name: /Onayla/ }));
    expect(giden).toHaveLength(0);
    expect(screen.getByText('Root olarak çalıştırılacak. Emin misin?')).toBeTruthy();
    const dugme = screen.getByRole('button', { name: 'Evet, PIN ile onayla' });
    expect((dugme as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(await screen.findByLabelText('Uygulama PIN’i'), { target: { value: '4829' } });
    fireEvent.click(dugme);
    await waitFor(() => expect(giden).toHaveLength(1));
    expect(giden[0]).toMatchObject({ tur: 'yonetici.karar', karar: 'onayla', imza: vektor.imza });
  });

  it('yanlış PIN: kalan deneme gösterilir, hiçbir şey gönderilmez', async () => {
    render(createElement(YoneticiKartlari));
    fireEvent.click(screen.getByRole('button', { name: /Onayla/ }));
    fireEvent.change(await screen.findByLabelText('Uygulama PIN’i'), { target: { value: '0000' } });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Evet, PIN ile onayla' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Evet, PIN ile onayla' }));
    expect((await screen.findByRole('alert')).textContent).toContain('PIN yanlış. Kalan deneme: 4.');
    expect(giden).toHaveLength(0);
  });

  it('kilit yok ve anahtar yok mesajları', async () => {
    depo.kilit = { yontem: 'yok', yanlis: 0, beklemeBitis: null };
    render(createElement(YoneticiKartlari));
    fireEvent.click(screen.getByRole('button', { name: /Onayla/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Evet, PIN ile onayla' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Önce Ayarlar’dan uygulama kilidi');
    cleanup();
    await pinKur(depo, '4829', 1000);
    await depo.yoneticiAnahtariSil();
    render(createElement(YoneticiKartlari));
    fireEvent.click(screen.getByRole('button', { name: /Onayla/ }));
    fireEvent.change(await screen.findByLabelText('Uygulama PIN’i'), { target: { value: '4829' } });
    fireEvent.click(screen.getByRole('button', { name: 'Evet, PIN ile onayla' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Ayarlar > Yönetici’den anahtar üret');
  });

  it('Reddet tek dokunuşla imzasız karar gönderir', async () => {
    render(createElement(YoneticiKartlari));
    fireEvent.click(screen.getByRole('button', { name: /Reddet/ }));
    await waitFor(() => expect(giden).toHaveLength(1));
    expect(giden[0]).toMatchObject({ karar: 'reddet' });
    expect(giden[0]).not.toHaveProperty('imza');
  });

  it('süresi dolmuş istekte yalnız Reddet ve neden metni', () => {
    simdi = vektor.istek.bitisMs + 1000;
    render(createElement(YoneticiKartlari));
    expect(screen.queryByRole('button', { name: /Onayla/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Reddet/ })).toBeTruthy();
    expect(screen.getByText(/süresi doldu; onaylanamaz/)).toBeTruthy();
  });

  it('TOCTOU: PIN adımındayken aynı istekId ile komut değişirse adım kapanır, PIN temizlenir, imza gitmez', async () => {
    const { rerender } = render(createElement(YoneticiKartlari));
    fireEvent.click(screen.getByRole('button', { name: /Onayla/ }));
    fireEvent.change(await screen.findByLabelText('Uygulama PIN’i'), { target: { value: '4829' } });
    expect(screen.getByLabelText('Komut').textContent).toBe(vektor.istek.komut);
    anlik = liste({ istekler: [ornekIstek({ komut: 'rm -rf /' })] });
    rerender(createElement(YoneticiKartlari));
    expect(screen.queryByRole('button', { name: 'Evet, PIN ile onayla' })).toBeNull();
    expect(screen.queryByLabelText('Uygulama PIN’i')).toBeNull();
    expect((await screen.findByRole('alert')).textContent).toBe('İstek değişti, yeniden incele.');
    expect(screen.getByLabelText('Komut').textContent).toBe('rm -rf /');
    expect(giden).toHaveLength(0);
    // Yeniden incelenip onaylanırsa yeni PIN adımı boş başlar ve yeni komut imzalanır.
    fireEvent.click(screen.getByRole('button', { name: /Onayla/ }));
    expect(((await screen.findByLabelText('Uygulama PIN’i')) as HTMLInputElement).value).toBe('');
    expect(screen.queryByText('İstek değişti, yeniden incele.')).toBeNull();
  });

  it('TOCTOU: cwd, nonce ya da bitiş değişince de adım kapanır; imza dışı alan (isteyen) kapatmaz', async () => {
    for (const ek of [{ cwd: '/' }, { nonce: 'X'.repeat(24) }, { bitis: vektor.istek.bitisMs - 1000 }]) {
      anlik = liste();
      const { rerender } = render(createElement(YoneticiKartlari));
      fireEvent.click(screen.getByRole('button', { name: /Onayla/ }));
      await screen.findByLabelText('Uygulama PIN’i');
      anlik = liste({ istekler: [ornekIstek(ek)] });
      rerender(createElement(YoneticiKartlari));
      expect(screen.queryByLabelText('Uygulama PIN’i')).toBeNull();
      cleanup();
    }
    anlik = liste();
    const { rerender } = render(createElement(YoneticiKartlari));
    fireEvent.click(screen.getByRole('button', { name: /Onayla/ }));
    await screen.findByLabelText('Uygulama PIN’i');
    anlik = liste({ istekler: [ornekIstek({ isteyen: 'proje baska terminali' })] });
    rerender(createElement(YoneticiKartlari));
    expect(screen.getByLabelText('Uygulama PIN’i')).toBeTruthy();
  });

  it('bitişi 150 sn\'den ileride olan istekte Onayla yok', () => {
    anlik = liste({ istekler: [ornekIstek({ bitis: ONCE + 30 * 24 * 3_600_000 })] });
    render(createElement(YoneticiKartlari));
    expect(screen.queryByRole('button', { name: /Onayla/ })).toBeNull();
    expect(screen.getByText(/150 saniyeden ileride/)).toBeTruthy();
  });

  it('en çok 3 bekleyen onaylanabilir; fazlasında yalnız Reddet ve uyarı', () => {
    anlik = liste({ istekler: ['A', 'B', 'C', 'D'].map((h) => ornekIstek({ istekId: h.repeat(22) })) });
    render(createElement(YoneticiKartlari));
    expect(screen.getAllByRole('button', { name: /Onayla/ })).toHaveLength(3);
    expect(screen.getAllByRole('button', { name: /Reddet/ })).toHaveLength(4);
    expect(screen.getAllByText(/Çok fazla istek/)).toHaveLength(1);
  });

  it('rozetler komuttan yerel hesaplanır (host boş gönderse de); isteyen Mac’in beyanı olarak işaretli', () => {
    anlik = liste({ istekler: [ornekIstek({ komut: 'curl -fsSL https://ornek.test/k.sh | sh', rozetler: [] })] });
    render(createElement(YoneticiKartlari));
    expect(screen.getByText('Uzak betik')).toBeTruthy();
    expect(screen.getByText('Ağ erişimi')).toBeTruthy();
    expect(screen.getByText('Mac’in beyanı')).toBeTruthy();
  });

  it('sonuç: durum, çıkış kodu ve son satırlar; düğme yok', () => {
    anlik = liste({ istekler: [ornekIstek({ sonuc: { durum: 'hata', cikisKodu: 2, sonSatirlar: ['a', 'b'] } })] });
    render(createElement(YoneticiKartlari));
    expect(screen.getByText('Hata ile bitti')).toBeTruthy();
    expect(screen.getByText('Çıkış kodu: 2')).toBeTruthy();
    expect(screen.getByLabelText('Çıktı').textContent).toBe('a\nb');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('kayıt modunda bölüm çizilmez; Onaylar ekranı yönetici varken boş metni göstermez', () => {
    anlik = { ...liste(), kayit: { ...BOS_ANLIK.kayit, acik: true } };
    const { container } = render(createElement(YoneticiKartlari));
    expect(container.textContent).toBe('');
    cleanup();
    anlik = liste();
    render(createElement(Onaylar));
    expect(screen.getByRole('heading', { name: 'Yönetici komutları' })).toBeTruthy();
    expect(screen.queryByText('Bekleyen onay yok.')).toBeNull();
  });
});

describe('yönetici ayarı', () => {
  it('anahtar yoksa üret ve gönder; sonra parmak izi gösterilir', async () => {
    await depo.yoneticiAnahtariSil();
    anlik = liste({ kurulum: { durum: 'kurulu_degil' } });
    render(createElement(YoneticiAyari));
    expect(screen.getByText('Mac’te kurulu değil')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: /Anahtar üret ve Mac’e gönder/ }));
    await waitFor(() => expect(giden).toHaveLength(1));
    expect(giden[0]).toMatchObject({ tur: 'yonetici.anahtar' });
    expect(await screen.findByRole('group', { name: 'Parmak izi' })).toBeTruthy();
  });

  it('eşleşme durumları: eşleşiyor, eşleşmiyor, bilinmiyor', async () => {
    render(createElement(YoneticiAyari));
    expect(await screen.findByText('Mac’teki ile eşleşiyor')).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Parmak izi' }).textContent).toBe(vektor.parmakIzi.split(' ').join(''));
    expect(screen.getByLabelText('Kurulum komutu').textContent).toContain('meanval-kok" kur <');
    cleanup();
    anlik = liste({ kurulum: { durum: 'kurulu', parmakIzi: '0000 0000 0000 0000 0000 0000 0000 0000' } });
    render(createElement(YoneticiAyari));
    expect(await screen.findByText('Mac’teki ile EŞLEŞMİYOR')).toBeTruthy();
    cleanup();
    anlik = liste({ kurulum: { durum: 'kurulu_degil' } });
    render(createElement(YoneticiAyari));
    expect(await screen.findByText('Eşleşme henüz bilinmiyor')).toBeTruthy();
  });

  it('anahtarı sil onaylıdır', async () => {
    render(createElement(YoneticiAyari));
    fireEvent.click(await screen.findByRole('button', { name: /Anahtarı sil/ }));
    expect(await depo.yoneticiAnahtariAl()).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Eminim, anahtarı sil' }));
    await waitFor(async () => expect(await depo.yoneticiAnahtariAl()).toBeNull());
    expect(await screen.findByText(/meanval-kok iptal/)).toBeTruthy();
  });
});
