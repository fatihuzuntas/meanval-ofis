// Desktop test kurulumu. jsdom dosyalarında Testing Library'nin `findBy*`/`waitFor` beklemesi 1 sn
// varsayılanla paralel yükte ilk render'ı (soğuk modül içe aktarımı) kaçırabiliyordu; bekleme koşula
// bağlı kalır, yalnız üst sınır genişler. Node ortamlı dosyalar DOM kütüphanesini yüklemez.
if ('document' in globalThis) {
  const { configure } = await import('@testing-library/dom');
  configure({ asyncUtilTimeout: 5_000 });
}
