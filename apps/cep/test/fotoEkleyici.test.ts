// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement, useState, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MacYuk } from '@ofis/mobil-protokol';
import { macYukUygula, type CepAnlik } from '../src/cekirdek/durum.js';
import { CepSaglayici, type TarayiciYuzeyi } from '../src/bilesenler/CepBaglami.js';
import { CepIstemcisi } from '../src/bilesenler/CepIstemcisi.js';
import { FotoEkleyici } from '../src/bilesenler/FotoEkleyici.js';
import { IsVer } from '../src/ekranlar/IsVer.js';
import { FotoHatasi, fotoHazirla, type HazirFoto } from '../src/cekirdek/foto.js';
import { ElleSaat, eslenmisDepo, macKur, ROLE, SahteRole, SahteWs } from './sahte.js';

vi.mock('../src/cekirdek/foto.js', async (asil) => ({
  ...(await asil<typeof import('../src/cekirdek/foto.js')>()),
  fotoHazirla: vi.fn(),
}));

const BEKLE = { timeout: 5_000 };
const tarayici: TarayiciYuzeyi = { bildirimIzni: () => 'granted', bildirimIzniIste: async () => 'granted', swKaydi: async () => null };
let sayac = 0;

function sahteFoto(): HazirFoto {
  sayac += 1;
  return { kimlik: `f${sayac}`, baytlar: new Uint8Array(new ArrayBuffer(3)), bayt: 340 * 1024, genislik: 10, yukseklik: 10, onizleme: 'data:image/jpeg;base64,AAAA' };
}

function dosya(ad: string): File {
  return new File([new Uint8Array([1, 2, 3])], ad, { type: 'image/jpeg' });
}

function Sarmal(): ReactElement {
  const [f, setF] = useState<HazirFoto[]>([]);
  return createElement(FotoEkleyici, { fotolar: f, degistir: setF });
}

function girdiler(kok: HTMLElement): { galeri: HTMLInputElement; kamera: HTMLInputElement } {
  const liste = Array.from(kok.querySelectorAll<HTMLInputElement>('input[type="file"]'));
  const galeri = liste.find((x) => !x.hasAttribute('capture'));
  const kamera = liste.find((x) => x.hasAttribute('capture'));
  if (galeri === undefined || kamera === undefined) throw new Error('girdi yok');
  return { galeri, kamera };
}

async function sec(girdi: HTMLInputElement, dosyalar: File[]): Promise<void> {
  await act(async () => {
    fireEvent.change(girdi, { target: { files: dosyalar } });
  });
}

afterEach(() => {
  cleanup();
  vi.mocked(fotoHazirla).mockReset();
});

describe('FotoEkleyici', () => {
  it('iki girdi doğru özniteliklerle bulunur', () => {
    const { container } = render(createElement(Sarmal));
    const { galeri, kamera } = girdiler(container);
    expect(galeri.accept).toBe('image/*');
    expect(galeri.multiple).toBe(true);
    expect(kamera.accept).toBe('image/*');
    expect(kamera.getAttribute('capture')).toBe('environment');
    expect(screen.getByRole('button', { name: /Fotoğraf seç/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Kamera/ })).toBeTruthy();
  });

  it('seçilen dosya önizlenir, Kaldır listeden çıkarır', async () => {
    vi.mocked(fotoHazirla).mockImplementation(async () => sahteFoto());
    const { container } = render(createElement(Sarmal));
    await sec(girdiler(container).galeri, [dosya('a.jpg'), dosya('b.jpg')]);
    const resimler = await screen.findAllByRole('img');
    expect(resimler).toHaveLength(2);
    expect(resimler[1]?.getAttribute('alt')).toBe('Fotoğraf 2, 340 KB');
    expect(resimler[1]?.getAttribute('src')).toMatch(/^data:/);
    expect(screen.getByText('2 fotoğraf eklendi')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: "Fotoğraf 1'i kaldır" }));
    expect(screen.getAllByRole('img')).toHaveLength(1);
  });

  it('7. fotoğraf alınmaz ve uyarı görünür', async () => {
    vi.mocked(fotoHazirla).mockImplementation(async () => sahteFoto());
    const { container } = render(createElement(Sarmal));
    await sec(girdiler(container).galeri, Array.from({ length: 7 }, (_, i) => dosya(`${i}.jpg`)));
    await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(6), BEKLE);
    expect(vi.mocked(fotoHazirla)).toHaveBeenCalledTimes(6);
    expect(screen.getByText(/En çok 6 fotoğraf/)).toBeTruthy();
  });

  it('enCok kalan hakkı sınırlar; hak yoksa düğmeler pasif ve not görünür', async () => {
    vi.mocked(fotoHazirla).mockImplementation(async () => sahteFoto());
    const Sinirli = (p: { enCok: number }): ReactElement => {
      const [f, setF] = useState<HazirFoto[]>([]);
      return createElement(FotoEkleyici, { fotolar: f, degistir: setF, enCok: p.enCok });
    };
    const { container } = render(createElement(Sinirli, { enCok: 2 }));
    await sec(girdiler(container).galeri, [dosya('a.jpg'), dosya('b.jpg'), dosya('c.jpg')]);
    await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(2), BEKLE);
    expect(screen.getByText(/En çok 2 fotoğraf/)).toBeTruthy();
    cleanup();
    render(createElement(Sinirli, { enCok: 0 }));
    expect((screen.getByRole('button', { name: /Fotoğraf seç/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Bu işte en çok 6 fotoğraf olabilir')).toBeTruthy();
  });

  it('hazırlık sürerken Kaldır pasif', async () => {
    let bitir: (f: HazirFoto) => void = () => undefined;
    vi.mocked(fotoHazirla).mockImplementationOnce(async () => sahteFoto())
      .mockImplementationOnce(() => new Promise<HazirFoto>((coz) => { bitir = coz; }));
    const { container } = render(createElement(Sarmal));
    await sec(girdiler(container).galeri, [dosya('a.jpg'), dosya('b.jpg')]);
    await screen.findByRole('img');
    expect((screen.getByRole('button', { name: "Fotoğraf 1'i kaldır" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { bitir(sahteFoto()); });
    await waitFor(() => expect((screen.getByRole('button', { name: "Fotoğraf 1'i kaldır" }) as HTMLButtonElement).disabled).toBe(false), BEKLE);
  });

  it('FotoHatasi metni role=alert ile görünür', async () => {
    vi.mocked(fotoHazirla).mockRejectedValue(new FotoHatasi('bicim'));
    const { container } = render(createElement(Sarmal));
    await sec(girdiler(container).kamera, [dosya('x.heic')]);
    const uyari = await screen.findByRole('alert');
    expect(uyari.textContent).toMatch(/HEIC/);
  });
});

async function kur() {
  const mac = await macKur();
  const e = await eslenmisDepo(mac);
  const istemci = new CepIstemcisi({
    depo: e.depo,
    fetch: new SahteRole().fetch,
    wsFabrikasi: (u) => new SahteWs(u),
    zaman: new ElleSaat(),
    saat: () => Date.now(),
    kok: ROLE,
  });
  return istemci;
}

function uygula(istemci: CepIstemcisi, yuk: MacYuk, ek: Partial<CepAnlik> = {}): void {
  istemci.durum.guncelle((a) => ({ ...(macYukUygula(a, yuk, Date.now())?.anlik ?? a), hazir: true, eslesme: 'etkin', ...ek }));
}

function cizimIsVer(istemci: CepIstemcisi) {
  return render(createElement(CepSaglayici, { istemci, gezinme: { ekran: 'isver', taslak: null, git: vi.fn() }, tarayici, children: createElement(IsVer) }));
}

describe('IsVer fotoğraf', () => {
  it('gönderimde isGonder fotolar ile çağrılır', async () => {
    vi.mocked(fotoHazirla).mockImplementation(async () => sahteFoto());
    const istemci = await kur();
    const gonder = vi.spyOn(istemci, 'isGonder').mockResolvedValue('i1');
    const { container } = cizimIsVer(istemci);
    await sec(girdiler(container).galeri, [dosya('a.jpg')]);
    await screen.findByRole('img');
    fireEvent.change(screen.getByLabelText('İş tanımı'), { target: { value: 'Şunu incele' } });
    fireEvent.click(screen.getByRole('button', { name: /Mac’e şifreli gönder/ }));
    await waitFor(() => expect(gonder).toHaveBeenCalledTimes(1), BEKLE);
    const arg = gonder.mock.calls[0]?.[0];
    expect(arg?.fotolar).toHaveLength(1);
    expect(arg?.metin).toBe('Şunu incele');
  });

  it('kayıt modunda ekleyici pasif ve not görünür', async () => {
    const istemci = await kur();
    uygula(istemci, { tur: 'kayit.modu', modRev: 1, acik: true });
    const { container } = cizimIsVer(istemci);
    await waitFor(() => expect(screen.getByText('Kayıt modunda fotoğraf eklenemez')).toBeTruthy(), BEKLE);
    expect((screen.getByRole('button', { name: /Fotoğraf seç/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /Kamera/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(girdiler(container).galeri).toBeTruthy();
  });
});
