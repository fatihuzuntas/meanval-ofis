// @vitest-environment jsdom
// Canlı tur bulguları (renderer): onay bekleyen kart listede; normal modda onaylanır, kayıt modunda onay kapalı
// ve Reddet serbest (3 / F3), panel yeniden takılınca etkin oturum geri gelir (3), ham enum/alan anahtarı yerine
// insan dili ve yalan "güncellendi" yok (11), kayıt modunda kurum adı çizilmez (Y1).
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { IntakeTaslagi } from '@ofis/contracts';
import { OfisBaglamiNesnesi, type OfisBaglami } from '../../src/renderer/durum/baglam.js';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import { OlayDeposu } from '../../src/renderer/durum/olayDeposu.js';
import { kurumListesi, TUMU } from '../../src/renderer/ortak/kurumlar.js';
import { IsKabul } from '../../src/renderer/sekmeler/IsKabul.js';
import {
  bosTaslak, doluTaslak, durumYaniti, kayitYaniti, ofisIle, onizlemeYaniti, SahteHata, type SahteKopru,
} from './yardimci.js';
import { sahteKopru } from './isKabulKopru.js';

afterEach(cleanup);

const KAYDET = "Onayla ve CRM'e yaz";

function bekleyenKopru(kayitModu: boolean): SahteKopru {
  // Kayıt modunda host kartı süzülmüş döner (teklif/proje yok), taslak adları gizli.
  const kart = kayitYaniti();
  return sahteKopru({
    'intake.durum': (p) => ((p as { bekleyen?: boolean }).bekleyen === true
      ? { oturumlar: [{ oturumId: 'oturum-1', tekrar: false, kurulum: 'yok' }] }
      : kart),
    'intake.onizle': () => onizlemeYaniti(kayitModu ? bosTaslak() : doluTaslak()),
    'intake.kaydet': () => ({ ...kart, asama: 'kaydedildi', kart: undefined }),
  });
}

describe('bulgu 3: onay bekleyen kart "Yarım kalan kayıtlar"da', () => {
  it('normal mod: liste "Onay bekliyor" der, Devam et kartı açar, onay gider', async () => {
    const kopru = bekleyenKopru(false);
    ofisIle(createElement(IsKabul), { kopru });
    const bolum = await screen.findByRole('region', { name: 'Yarım kalan kayıtlar' });
    expect(bolum.textContent).toContain('Onay bekliyor');
    expect(bolum.textContent).not.toContain('Proje kurulumu bekliyor');
    fireEvent.click(screen.getByRole('button', { name: 'Devam et' }));
    fireEvent.click(await screen.findByRole('button', { name: KAYDET }));
    await screen.findByText("CRM'e kaydedildi.");
    expect(kopru.cagrilar.find((c) => c.method === 'intake.kaydet')?.params).toMatchObject({ oturumId: 'oturum-1', revizyon: 1 });
  });

  it('F3 kayıt modu: kart açılır ama onay kapalı ve açıklamalı; Reddet çalışır; CRM yazımı gitmez', async () => {
    const kopru = bekleyenKopru(true);
    kopru.isleyiciler['intake.onayReddet'] = () => ({ ...kayitYaniti(), asama: 'taslak', kart: undefined });
    ofisIle(createElement(IsKabul), { kopru, kayitModu: true });
    const bolum = await screen.findByRole('region', { name: 'Yarım kalan kayıtlar' });
    expect(bolum.textContent).toContain('Onay bekliyor');
    fireEvent.click(screen.getByRole('button', { name: 'Devam et' }));
    const onayla = await screen.findByRole('button', { name: KAYDET });
    expect((onayla as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Kayıt modunda onay kapalı/)).toBeTruthy();
    fireEvent.click(onayla);
    const reddet = screen.getByRole('button', { name: 'Reddet' });
    expect((reddet as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(reddet);
    await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'intake.onayReddet')).toBe(true));
    expect(kopru.cagrilar.some((c) => c.method === 'intake.kaydet')).toBe(false);
    expect(document.body.textContent).not.toContain('Ayşe');
  });

  it('F3 kayıt modu: host kayit_modu döndürürse ham kod görünmez', async () => {
    const kopru = bekleyenKopru(false);
    kopru.isleyiciler['intake.kaydet'] = () => { throw new SahteHata('kayit_modu', 'Kayıt modunda onay kapalı'); };
    ofisIle(createElement(IsKabul), { kopru });
    fireEvent.click(await screen.findByRole('button', { name: 'Devam et' }));
    fireEvent.click(await screen.findByRole('button', { name: KAYDET }));
    await screen.findByText(/Kayıt modunda onay kapalı/);
    expect(document.body.textContent).not.toContain('kayit_modu');
  });
});

function baglamKur(kopru: SahteKopru, kayitModu: boolean): OfisBaglami {
  return {
    istemci: new RpcIstemcisi(kopru), olaylar: new OlayDeposu(), kayitModu, kurum: TUMU,
    kurumlar: kurumListesi(new Map()), secKurum: () => undefined, kurumBildir: () => undefined,
  };
}

const ciz = (b: OfisBaglami) => render(createElement(OfisBaglamiNesnesi.Provider, { value: b }, createElement(IsKabul)));

describe('bulgu 3: panel yeniden takılınca etkin oturum geri yüklenir', () => {
  it('kart onay bekliyorken panel sökülüp takılırsa (kayıt modu açıldı) kart host\'tan süzülmüş gelir', async () => {
    const kart = kayitYaniti();
    const kopru = sahteKopru({
      'intake.baslat': () => durumYaniti('oturum-1', doluTaslak()),
      'intake.onizle': () => onizlemeYaniti(),
      'intake.onayHazirla': () => kart,
      'intake.durum': () => kart,
      'intake.kaydet': () => ({ ...kart, asama: 'kaydedildi', kart: undefined }),
    });
    const baglam = baglamKur(kopru, false);
    const ilk = ciz(baglam);
    fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'Gerçek Müşteri 0555' } });
    fireEvent.click(screen.getByRole('button', { name: 'Başlat' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Önizlemeyi yenile' }));
    await screen.findByText('Önizleme satırları');
    fireEvent.click(screen.getByRole('button', { name: 'Kayda hazırla' }));
    await screen.findByRole('button', { name: KAYDET });
    ilk.unmount();

    // Kabuk kayıt modunu açıp paneli yeniden taktı; host artık süzülmüş taslak döner. Kart geri gelir ama
    // kayıt modunda onay kapalıdır (F3).
    kopru.modRev = 1;
    kopru.isleyiciler['intake.onizle'] = () => onizlemeYaniti(bosTaslak());
    const onceki = kopru.cagrilar.length;
    ciz({ ...baglam, kayitModu: true });
    const onayla = await screen.findByRole('button', { name: KAYDET });
    await waitFor(() => expect(screen.getByText('Önizleme satırları')).toBeTruthy());
    expect((onayla as HTMLButtonElement).disabled).toBe(true);
    const yeni = kopru.cagrilar.slice(onceki);
    expect(yeni.some((c) => c.method === 'intake.kaydet')).toBe(false);
    expect(yeni.some((c) => c.method === 'intake.durum' && JSON.stringify(c.params) === '{"oturumId":"oturum-1"}')).toBe(true);
    expect(yeni.some((c) => c.method === 'intake.onizle')).toBe(true);
    expect(document.body.textContent).not.toContain('Gerçek Müşteri');
    expect(document.body.textContent).not.toContain('Ayşe');
  });

  it('"Yeni iş" sonrası yeniden takılan panel eski oturumu geri getirmez', async () => {
    const kopru = sahteKopru({
      'intake.baslat': () => durumYaniti('oturum-1', doluTaslak()),
      'intake.onizle': () => onizlemeYaniti(),
      'intake.durum': () => ({ oturumlar: [] }),
    });
    const baglam = baglamKur(kopru, false);
    const ilk = ciz(baglam);
    fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'iş' } });
    // Başlat yanıtı ve pasif efekti (etkin oturum kaydı) act içinde biter. findBy ile beklenince efekt yükte
    // "Yeni iş" tıkından sonra koşup silinen oturumu yeniden kaydedebiliyordu (oynak; üretim notu raporda).
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Başlat' }));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Yeni iş' }));
    ilk.unmount();
    const onceki = kopru.cagrilar.length;
    ciz(baglam);
    await new Promise((r) => setTimeout(r, 20));
    expect(kopru.cagrilar.slice(onceki).some((c) => c.method === 'intake.onizle')).toBe(false);
    expect(screen.getByRole('button', { name: 'Başlat' })).toBeTruthy();
  });
});

function formDurumu(taslak: IntakeTaslagi, modNedeni = 'gecersiz') {
  return {
    ...durumYaniti('oturum-1', taslak), mod: 'form', modNedeni, ozet: '',
    sorular: [{ alan: 'musteriAd', soru: 'Müşterinin veya kişinin adı nedir?' }],
  };
}

describe('bulgu 11: kullanıcıya ham metin sızmaz', () => {
  it('form modu nedeni insan dilinde; değişmeyen taslak için "Taslak güncellendi" denmez', async () => {
    const kopru = sahteKopru({
      'intake.baslat': () => formDurumu(bosTaslak()),
      'intake.yanitla': () => formDurumu(doluTaslak()),
    });
    ofisIle(createElement(IsKabul), { kopru });
    fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'yeni iş' } });
    fireEvent.click(screen.getByRole('button', { name: 'Başlat' }));
    await screen.findByRole('form', { name: 'Eksik alanlar formu' });
    const metin = document.body.textContent ?? '';
    expect(metin).not.toContain('gecersiz');
    expect(metin).toContain('anlaşılamadı');
    expect(metin).not.toContain('Taslak güncellendi.');

    fireEvent.change(screen.getByLabelText('Müşterinin veya kişinin adı nedir?'), { target: { value: 'Ayşe Yılmaz' } });
    fireEvent.click(screen.getByRole('button', { name: 'Alanları gönder' }));
    await waitFor(() => expect(document.body.textContent).toContain('Taslak güncellendi.'));
  });

  it.each([['limit', 'limit'], ['hata', 'yanıt veremedi'], ['bilinmeyen_neden', 'Form modu']])(
    'neden %s ham kod olarak görünmez', async (neden, beklenen) => {
      const kopru = sahteKopru({ 'intake.baslat': () => formDurumu(bosTaslak(), neden) });
      ofisIle(createElement(IsKabul), { kopru });
      fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'yeni iş' } });
      fireEvent.click(screen.getByRole('button', { name: 'Başlat' }));
      await screen.findByRole('form', { name: 'Eksik alanlar formu' });
      const ipucu = screen.getByText(/Aşağıdaki alanları doldurun/).textContent ?? '';
      expect(ipucu).toContain(beklenen);
      if (neden !== 'limit') expect(ipucu).not.toContain(neden);
    },
  );

  it('önizlemedeki eksikler alan etiketiyle yazılır, alan anahtarıyla değil', async () => {
    const kopru = sahteKopru({
      'intake.baslat': () => durumYaniti('oturum-1', doluTaslak()),
      'intake.onizle': () => ({ ...onizlemeYaniti(), eksikler: ['customerId', 'musteriAd', 'odemePlani'] }),
    });
    ofisIle(createElement(IsKabul), { kopru });
    fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'iş' } });
    fireEvent.click(screen.getByRole('button', { name: 'Başlat' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Önizlemeyi yenile' }));
    expect(await screen.findByText('Eksik: Müşteri kimliği, Müşteri adı, Ödeme planı')).toBeTruthy();
    expect(document.body.textContent).not.toContain('customerId');
  });
});

describe('Y1 / F5: kayıt modunda kurum adı çizilmez (DOM dahil)', () => {
  it('önizleme kartı kayıt modunda "Meanval" taşımaz, normal modda bilgi satırı durur', async () => {
    for (const kayitModu of [false, true]) {
      const kopru = sahteKopru({
        'intake.baslat': () => durumYaniti('oturum-1', bosTaslak()),
        'intake.onizle': () => onizlemeYaniti(bosTaslak()),
      });
      const { unmount } = ofisIle(createElement(IsKabul), { kopru, kayitModu });
      fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'iş' } });
      fireEvent.click(screen.getByRole('button', { name: 'Başlat' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Önizlemeyi yenile' }));
      await screen.findByText('Önizleme satırları');
      if (kayitModu) {
        expect(document.body.outerHTML).not.toMatch(/meanval/i);
        expect(document.body.textContent).toContain('varsayılan kuruma');
      } else {
        expect(document.body.textContent).toContain('Meanval kurumuna');
      }
      unmount();
    }
  });

  it('kurum sorusu formu kayıt modunda "Meanval" seçeneği ve değeri taşımaz', async () => {
    for (const kayitModu of [false, true]) {
      const kopru = sahteKopru({
        'intake.baslat': () => ({ ...formDurumu(bosTaslak()), sorular: [{ alan: 'kurum', soru: 'Kurum?' }] }),
        'intake.yanitla': (p) => {
          expect(p).toMatchObject({ alanlar: { kurum: { secim: 'meanval' } } });
          return formDurumu(bosTaslak());
        },
      });
      const { unmount } = ofisIle(createElement(IsKabul), { kopru, kayitModu });
      fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'iş' } });
      fireEvent.click(screen.getByRole('button', { name: 'Başlat' }));
      const secici = await screen.findByLabelText('Kurum?');
      if (kayitModu) expect(document.body.outerHTML).not.toMatch(/meanval/i);
      else expect(secici.textContent).toContain('Meanval');
      fireEvent.change(secici, { target: { value: (secici as HTMLSelectElement).options[1]?.value } });
      fireEvent.click(screen.getByRole('button', { name: 'Alanları gönder' }));
      await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'intake.yanitla')).toBe(true));
      unmount();
    }
  });
});
