// @vitest-environment jsdom
// SIR-02 (renderer): bayat kartın hata metni, eski kartın sunulmaması, reddetme. SIR-03 / kusur 12: kaydedilen
// İş Kabul projesini doğru kuruma taşıma kontrolü (`proje.kurumAta`); kayıt modunda kurum adı ve kontrol yok.
import { cleanup, fireEvent, renderHook, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { onerilenOfis } from '@ofis/yerlesim';
import { afterEach, describe, expect, it } from 'vitest';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import { useSahneAnligi } from '../../src/renderer/durum/sahneGirdisi.js';
import { IsKabul } from '../../src/renderer/sekmeler/IsKabul.js';
import { doluTaslak, durumYaniti, kayitYaniti, ofisIle, onizlemeYaniti, SahteHata, type SahteKopru } from './yardimci.js';
import { sahteKopru } from './isKabulKopru.js';

afterEach(cleanup);

function kopruKur(ek: Record<string, (p: unknown) => unknown> = {}): SahteKopru {
  return sahteKopru({
    'intake.baslat': () => durumYaniti('oturum-1', doluTaslak()),
    'intake.onizle': () => onizlemeYaniti(),
    'intake.onayHazirla': () => kayitYaniti(),
    ...ek,
  });
}

async function onayKartinaGel(kopru: SahteKopru, kayitModu = false) {
  const r = ofisIle(createElement(IsKabul), { kopru, kayitModu });
  fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'Örnek iş' } });
  fireEvent.click(screen.getByRole('button', { name: 'Başlat' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Önizlemeyi yenile' }));
  await screen.findByText('Önizleme satırları');
  fireEvent.click(screen.getByRole('button', { name: 'Kayda hazırla' }));
  await screen.findByRole('button', { name: "Onayla ve CRM'e yaz" });
  return r;
}

/** Açık sahne (aynı pencere): `sahne.yerlesim` çağrı sayısı yeniden çekmeyi gösterir. */
function sahneAc(kopru: SahteKopru): () => number {
  kopru.isleyiciler['sahne.yerlesim'] = () => ({ girdi: onerilenOfis(), kayitModu: false, calisiyor: [], observedAt: 1 });
  const istemci = new RpcIstemcisi(kopru);
  renderHook(() => useSahneAnligi(istemci, true, 0, false));
  return () => kopru.cagrilar.filter((c) => c.method === 'sahne.yerlesim').length;
}

const kaydedildi = (projeId = 'alfa-sitesi-oturum-1') =>
  kayitYaniti({ asama: 'kaydedildi', revizyon: 2, kurulum: 'hazir', projeId, kart: undefined });

describe('SIR-02 bayat ve reddedilen kart (renderer)', () => {
  it('onizleme_bayat: hata metni görünür, eski kart yeniden sunulmaz', async () => {
    const kopru = kopruKur({ 'intake.kaydet': () => { throw new SahteHata('onizleme_bayat', 'Meanval Showcase bağlantısı veya yapılandırma değişti'); } });
    await onayKartinaGel(kopru);
    fireEvent.click(screen.getByRole('button', { name: "Onayla ve CRM'e yaz" }));
    await screen.findByText(/yapılandırma değişti/);
    expect(screen.queryByRole('button', { name: "Onayla ve CRM'e yaz" })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reddet' })).toBeNull();
  });

  it('Reddet karttaki kimliklerle intake.onayReddet çağırır; kart kapanır', async () => {
    const kart = kayitYaniti();
    const kopru = kopruKur({
      'intake.onayHazirla': () => kart,
      'intake.onayReddet': () => ({ ...kart, asama: 'taslak', revizyon: 2, kart: undefined }),
    });
    await onayKartinaGel(kopru);
    fireEvent.click(screen.getByRole('button', { name: 'Reddet' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: "Onayla ve CRM'e yaz" })).toBeNull());
    expect(kopru.cagrilar.find((c) => c.method === 'intake.onayReddet')?.params)
      .toEqual({ oturumId: 'oturum-1', revizyon: 1, hash: kart.kart.hash, onayId: kart.kart.onayId });
  });
});

describe('SIR-03 / kusur 12: projeyi kuruma taşıma', () => {
  it('kaydedilen proje seçilen kuruma proje.kurumAta ile taşınır; kişisel kurum seçenek değildir', async () => {
    const kopru = kopruKur({ 'intake.kaydet': () => kaydedildi(), 'proje.kurumAta': () => ({ adet: 1 }) });
    await onayKartinaGel(kopru);
    fireEvent.click(screen.getByRole('button', { name: "Onayla ve CRM'e yaz" }));
    const secici = await screen.findByLabelText('Projenin kurumu');
    const secenekler = [...(secici as HTMLSelectElement).options].map((o) => o.value);
    expect(secenekler).toEqual(['meanval', 'ark', 'selvi', 'atlas']);
    expect((secici as HTMLSelectElement).value).toBe('meanval');
    fireEvent.change(secici, { target: { value: 'atlas' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kuruma taşı' }));
    await screen.findByText('Proje Atlas kurumuna taşındı.');
    expect(kopru.cagrilar.find((c) => c.method === 'proje.kurumAta')?.params).toEqual({ projeId: 'alfa-sitesi-oturum-1', kurumId: 'atlas' });
  });

  it('bulgu 11: başarılı taşımadan sonra açık sahne girdisi yeniden çekilir; hatada çekilmez', async () => {
    let hata = true;
    const kopru = kopruKur({
      'intake.kaydet': () => kaydedildi(),
      'proje.kurumAta': () => {
        if (hata) throw new SahteHata('kurum_yok', 'Seçilen kurum etkin değil');
        return { adet: 1 };
      },
    });
    const sahneCagrisi = sahneAc(kopru);
    await waitFor(() => expect(sahneCagrisi()).toBe(1));
    await onayKartinaGel(kopru);
    fireEvent.click(screen.getByRole('button', { name: "Onayla ve CRM'e yaz" }));
    fireEvent.change(await screen.findByLabelText('Projenin kurumu'), { target: { value: 'ark' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kuruma taşı' }));
    await screen.findByText(/Seçilen kurum etkin değil/);
    await new Promise((r) => setTimeout(r, 300));
    expect(sahneCagrisi()).toBe(1);
    hata = false;
    fireEvent.click(screen.getByRole('button', { name: 'Kuruma taşı' }));
    await screen.findByText('Proje ARK kurumuna taşındı.');
    await waitFor(() => expect(sahneCagrisi()).toBeGreaterThanOrEqual(2));
  });

  it('taşıma hatası gösterilir (ör. arşivlenmiş kurum)', async () => {
    const kopru = kopruKur({
      'intake.kaydet': () => kaydedildi(),
      'proje.kurumAta': () => { throw new SahteHata('kurum_yok', 'Seçilen kurum etkin değil'); },
    });
    await onayKartinaGel(kopru);
    fireEvent.click(screen.getByRole('button', { name: "Onayla ve CRM'e yaz" }));
    fireEvent.change(await screen.findByLabelText('Projenin kurumu'), { target: { value: 'ark' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kuruma taşı' }));
    await screen.findByText(/Seçilen kurum etkin değil/);
    expect(screen.queryByText(/kurumuna taşındı/)).toBeNull();
  });

  it('kayıt modunda taşıma kontrolü ve kurum adları çizilmez', async () => {
    // F3: kayıt modunda onay kapalı; kaydedilmiş kart host'tan (ör. normal modda yazılmış) gelir.
    const kopru = kopruKur({ 'intake.onayHazirla': () => kaydedildi() });
    ofisIle(createElement(IsKabul), { kopru, kayitModu: true });
    fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'Örnek iş' } });
    fireEvent.click(screen.getByRole('button', { name: 'Başlat' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Önizlemeyi yenile' }));
    await screen.findByText('Önizleme satırları');
    fireEvent.click(screen.getByRole('button', { name: 'Kayda hazırla' }));
    await screen.findByText("CRM'e kaydedildi.");
    expect(screen.queryByLabelText('Projenin kurumu')).toBeNull();
    expect(screen.queryByText(/Atlas|Selvi|ARK/)).toBeNull();
  });
});
