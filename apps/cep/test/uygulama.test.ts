// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BellekDepo } from '../src/cekirdek/depo.js';
import { pinKur } from '../src/cekirdek/kilit.js';
import { paylasimMetniniAl } from '../src/cekirdek/paylasim.js';
import { Uygulama, type UygulamaOrtami } from '../src/Uygulama.js';
import { ElleSaat, eslenmisDepo, jsonYanit, macKur, ROLE, SahteRole, SahteWs } from './sahte.js';

const BEKLE = { timeout: 5_000 };

function ortam(depo: BellekDepo, soketler: SahteWs[] = []): UygulamaOrtami {
  const saat = new ElleSaat();
  const role = new SahteRole().yol('GET', '/v1/durum', () =>
    jsonYanit({ macCevrimici: false, macSonGorulme: null, bekleyenTm: 0, bekleyenMt: 0, pushPlaniBitis: null, pushDurumu: 'abone_yok' }),
  );
  return {
    depo,
    fetch: role.fetch,
    wsFabrikasi: (u) => {
      const s = new SahteWs(u);
      soketler.push(s);
      return s;
    },
    zaman: saat,
    saat: () => Date.now(),
    kok: ROLE,
    webauthn: { hostname: 'cep.ornek.test', platformVarMi: async () => false, olustur: async () => null, al: async () => null },
    tarayici: { bildirimIzni: () => 'granted', bildirimIzniIste: async () => 'granted', swKaydi: async () => null },
    gecmis: { pushState: () => undefined },
  };
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

async function kilidiAc(pin: string): Promise<void> {
  await waitFor(() => expect(screen.getByText('Meanval kilitli')).toBeTruthy(), BEKLE);
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Uygulama PIN’i'), { target: { value: pin } });
  });
}

describe('Uygulama', () => {
  it('paylaşılan başlık/metin/URL kilit açılınca düzenlenebilir taslak olur; otomatik iş çıkmaz', async () => {
    const { depo } = await eslenmisDepo(await macKur());
    await pinKur(depo, '1357', 1000);
    const replaceState = vi.fn();
    const paylasilan = paylasimMetniniAl({
      pathname: '/paylas', search: '?title=K%C3%B6k+notu&text=D%C3%BCzenle+a%2Bb&url=https%3A%2F%2Fornek.test%2Fa',
    }, { replaceState });
    expect(replaceState).toHaveBeenCalledWith({ ekran: 'isver' }, '', '/');
    render(createElement(Uygulama, { ortam: ortam(depo), ilkEsleme: { qr: null, hata: null }, paylasilan }));
    expect(screen.queryByLabelText('İş tanımı')).toBeNull();
    await kilidiAc('1357');
    const metin = await screen.findByLabelText<HTMLTextAreaElement>('İş tanımı');
    expect(metin.value).toBe('Kök notu\n\nDüzenle a+b\n\nhttps://ornek.test/a');
    fireEvent.change(metin, { target: { value: 'Yeni taslak' } });
    expect(metin.value).toBe('Yeni taslak');
    expect(await depo.gidenListe()).toEqual([]);
  });

  it('eşlenmemiş cihazda eşleme yönergesi gösterir', async () => {
    render(createElement(Uygulama, { ortam: ortam(new BellekDepo()), ilkEsleme: { qr: null, hata: null } }));
    await waitFor(() => expect(screen.getByText('Bu telefon henüz Mac’e eşlenmedi.')).toBeTruthy(), BEKLE);
  });

  it('eşlenmiş ama kilitsiz cihazda ana ekran yerine zorunlu kilit kurulumu; PIN kurulunca açılır', async () => {
    const { depo } = await eslenmisDepo(await macKur());
    render(createElement(Uygulama, { ortam: ortam(depo), ilkEsleme: { qr: null, hata: null } }));
    await waitFor(() => expect(screen.getByText('Uygulama kilidini kur')).toBeTruthy(), BEKLE);
    expect(screen.queryByRole('navigation', { name: 'Ana gezinme' })).toBeNull();
    fireEvent.change(screen.getByLabelText(/Yeni uygulama PIN’i/), { target: { value: '2468' } });
    fireEvent.change(screen.getByLabelText('PIN’i yeniden gir'), { target: { value: '1357' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /PIN’i kur/ }));
    });
    expect(screen.getByText('PIN’ler aynı değil.')).toBeTruthy();
    expect((await depo.kilitAl()).yontem).toBe('yok');
    fireEvent.change(screen.getByLabelText('PIN’i yeniden gir'), { target: { value: '2468' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /PIN’i kur/ }));
    });
    await waitFor(() => expect(screen.getByRole('navigation', { name: 'Ana gezinme' })).toBeTruthy(), BEKLE);
    expect((await depo.kilitAl()).yontem).toBe('pin');
  });

  it('eşlenmiş cihazda kabuk, WS bağlantısı ve gezinme', async () => {
    const { depo } = await eslenmisDepo(await macKur());
    await pinKur(depo, '1357', 1000);
    const soketler: SahteWs[] = [];
    render(createElement(Uygulama, { ortam: ortam(depo, soketler), ilkEsleme: { qr: null, hata: null } }));
    await kilidiAc('1357');
    await waitFor(() => expect(screen.getByRole('navigation', { name: 'Ana gezinme' })).toBeTruthy(), BEKLE);
    expect(screen.getByText(/Röleye bağlanıyor/)).toBeTruthy();
    expect(soketler[0]?.url).toBe('wss://cep.ornek.test/v1/ws');
    fireEvent.click(screen.getByRole('button', { name: /Görevler/ }));
    expect(screen.getByText('Görev yok.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Daha fazla/ }));
    fireEvent.click(screen.getByRole('button', { name: /Ayarlar/ }));
    await waitFor(() => expect(screen.getByText('Uygulama kilidi')).toBeTruthy(), BEKLE);
  });

  it('kilit kuruluysa açılışta kilit ekranı; 4. rakamda otomatik açar ve 6 saat boyunca sormaz', async () => {
    const { depo } = await eslenmisDepo(await macKur());
    await pinKur(depo, '1357', 1000);
    render(createElement(Uygulama, { ortam: ortam(depo), ilkEsleme: { qr: null, hata: null } }));
    await waitFor(() => expect(screen.getByText('Meanval kilitli')).toBeTruthy(), BEKLE);
    // 4. rakamda otomatik doğrulanır; düğmeye basmak gerekmez.
    fireEvent.change(screen.getByLabelText('Uygulama PIN’i'), { target: { value: '1357' } });
    await waitFor(() => expect(screen.getByRole('navigation', { name: 'Ana gezinme' })).toBeTruthy(), BEKLE);
  });

  it('son açılıştan 6 saat dolmadıysa yeniden açılışta kilit sorulmaz', async () => {
    const { depo } = await eslenmisDepo(await macKur());
    await pinKur(depo, '1357', 1000);
    await depo.kilitYaz({ ...(await depo.kilitAl()), sonAcilis: Date.now() - 60 * 60_000 });
    render(createElement(Uygulama, { ortam: ortam(depo), ilkEsleme: { qr: null, hata: null } }));
    await waitFor(() => expect(screen.getByRole('navigation', { name: 'Ana gezinme' })).toBeTruthy(), BEKLE);
    expect(screen.queryByText('Meanval kilitli')).toBeNull();
  });

  it('bozuk eşleme bağlantısında hata ve Tamam', async () => {
    render(createElement(Uygulama, { ortam: ortam(new BellekDepo()), ilkEsleme: { qr: null, hata: 'koken_uyusmuyor' } }));
    await waitFor(() => expect(screen.getByText(/Bu QR başka bir sunucu için/)).toBeTruthy(), BEKLE);
    fireEvent.click(screen.getByRole('button', { name: 'Tamam' }));
    await waitFor(() => expect(screen.getByText('Bu telefon henüz Mac’e eşlenmedi.')).toBeTruthy(), BEKLE);
  });

  describe('derin bağlantı', () => {
    function swKur(): EventTarget {
      const sw = new EventTarget();
      Object.defineProperty(navigator, 'serviceWorker', { value: sw, configurable: true });
      return sw;
    }
    const mesaj = (sw: EventTarget, data: unknown) => act(() => void sw.dispatchEvent(new MessageEvent('message', { data })));
    afterEach(() => Reflect.deleteProperty(navigator, 'serviceWorker'));

    it('SW mesajı doğru ekrana götürür; bilinmeyen ekran yok sayılır', async () => {
      const { depo } = await eslenmisDepo(await macKur());
      await pinKur(depo, '1357', 1000);
      await depo.kilitYaz({ ...(await depo.kilitAl()), sonAcilis: Date.now() });
      const sw = swKur();
      render(createElement(Uygulama, { ortam: ortam(depo), ilkEsleme: { qr: null, hata: null } }));
      await waitFor(() => expect(screen.getByRole('navigation', { name: 'Ana gezinme' })).toBeTruthy(), BEKLE);
      mesaj(sw, { t: 'bildirim.ac', ekran: 'yok-boyle-ekran', gorevId: 'g1' });
      expect(screen.queryByRole('heading', { name: 'Görevler' })).toBeNull();
      mesaj(sw, { t: 'bildirim.ac', ekran: 'gorevler', gorevId: 'g1' });
      await waitFor(() => expect(screen.getByRole('heading', { name: 'Görevler' })).toBeTruthy(), BEKLE);
    });

    it('açılış derin bağlantısı kilit açılana dek bekler, sonra ekrana gider', async () => {
      const { depo } = await eslenmisDepo(await macKur());
      await pinKur(depo, '1357', 1000);
      render(createElement(Uygulama, { ortam: ortam(depo), ilkEsleme: { qr: null, hata: null }, derinBag: { ekran: 'gorevler', gorevId: 'g1' } }));
      await waitFor(() => expect(screen.getByText('Meanval kilitli')).toBeTruthy(), BEKLE);
      expect(screen.queryByRole('heading', { name: 'Görevler' })).toBeNull();
      await kilidiAc('1357');
      await waitFor(() => expect(screen.getByRole('heading', { name: 'Görevler' })).toBeTruthy(), BEKLE);
    });
  });
});
