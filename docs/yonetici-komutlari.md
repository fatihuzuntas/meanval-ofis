# Telefondan imzalı yönetici (root) komutu

Kod haritası: `docs/harita/akislar.md` §11,
`docs/harita/host-dosyalar.md` § Yönetici.

## Ne yapar

Mac'teki bir Claude oturumu (ofisin gömülü terminali ya da ofis dışı bir terminal) root gereken bir komutu
`ofis-yonetici "<komut>"` ile ister. Komutun tam metni, çalışma dizini, isteyen, süre ve risk rozetleri Meanval Cep'te
kart olarak açılır. Telefonda yerel PIN ya da Face ID ile onaylarsın; telefon onayı yalnız bu iş için üretilmiş anahtarla
imzalar. Root'a ait kök yardımcı `meanval-kok` imzayı doğrular ve komutu root olarak çalıştırır. Çıktının son 20 satırı
telefonda, tamamı isteyen terminalde görünür.

- Her komut ayrı onay ister; "hepsini onayla" yoktur. Onay en çok 2 dk bekler.
- Aynı anda en çok 3 bekleyen istek, saatte en çok 20 istek.
- Kayıt modunda istek reddedilir, kart telefonda görünmez.
- `ofis-yonetici` komutun çıkış koduyla döner; ret, süre dolumu ve hatada çıkış kodu `77`.
- Seçenekler: `--sure <sn>` (1–900, komutun en uzun çalışma süresi), `--cwd <dizin>`.
- Komut tek satır olmalı; kontrol karakterleri ve görünmez yön/biçim karakterleri reddedilir.

**Claude notu:** Bash aracının varsayılan zaman aşımı 2 dk'dır; onay beklerken kesilmesin diye
`ofis-yonetici` çağrısında `timeout: 600000` kullan. Düz `sudo` terminalde TTY olmadan çalışmaz; root gereken her şey
`ofis-yonetici` ile istenir.

## Güven modeli

- **Telefon tek onay kaynağıdır.** Onay anahtarı telefonda üretilir, dışa aktarılamaz. Mac'teki host (ofis süreci)
  ele geçirilse bile telefon imzası olmadan root komutu çalışmaz: host yalnız isteği taşır, imza üretemez, kendi
  anahtarını da kuramaz (anahtar kurmak şifre ister).
- **İmza komuta bağlıdır.** İmzalanan metin komutun ve çalışma dizininin özetini, makine kimliğini, tek kullanımlık
  nonce'u ve bitiş zamanını içerir; telefon özetleri ekranda gösterdiği metinden kendisi hesaplar. Aynı onay ikinci kez
  ya da başka Mac'te kullanılamaz.
- **Kurulum anında Mac oturumu güvenilir olmalı.** `kur` adımında Mac'teki oturum ele geçirilmişse sahte anahtar
  kurdurulabilir; bu yüzden parmak izini telefondaki ekranla mutlaka karşılaştır.
- **Kapsanmayan: dosya içeriği.** İmza komut metnini kapsar, çağırdığı dosyaları kapsamaz. Göreli yol, kullanıcıya ait
  betik ya da `/opt/homebrew` ikilisi onaydan sonra değişebilir; kart bunları rozetle uyarır. Root'a güvenmediğin
  dosyayı çalıştırtma.
- Bağımsız (ofis dışı) oturumların istekleri kartta "bağımsız, doğrulanmamış" görünür; ofis terminalinden gelen
  istekler "proje X terminali" olarak atfedilir.

## Kurulum ve yayın sırası

1. Cep yayınlanır; telefonda Meanval Cep yenilenir (eski Cep `yonetici.liste` yükünü reddeder).
2. `packages/host/src/mobil/yonetici.ts` içinde `YONETICI_CEP_GONDER` `true` yapılır, uygulama güncellenir. (13 Ara 2026'da yapıldı.)
3. Telefonda **Ayarlar > Yönetici > Anahtar üret**. Açık anahtar Mac'e gider, host onu
   `~/Library/Application Support/MeanvalOfis/yonetici/bekleyen.pub` olarak yazar.
4. İlk kurulumu güvenilir bir Mac oturumunda başlat. Komut sudo yetkisi ister.

   ```bash
   sudo "/Applications/MeanvalOfis.app/Contents/Resources/meanval-kok" kur \
     "$HOME/Library/Application Support/MeanvalOfis/yonetici/bekleyen.pub"
   ```

   Ekrandaki parmak izini telefondaki Ayarlar > Yönetici ekranıyla karşılaştır. Uygulama paketi ad-hoc imzalı olduğu
   için ekrandaki **Yardımcı ikili SHA-256** değerini not et. Parmak izleri eşleşiyorsa `evet` yaz.
   Yardımcı `/Library/PrivilegedHelperTools/meanval-kok` yoluna `root:wheel` sahipliği ve `0755` kipiyle kurulur.
   Durum dosyalarını `/var/db/meanval-kok/` altında tutar.
5. Duman testi: `ofis-yonetici "id -u"` → telefonda onayla → çıktı `0`.

`ofis-yonetici` komutu: uygulama (üretim) her açılışta `~/.local/bin/ofis-yonetici` sarıcısını yazar; sarıcı yönetici
soketinin yolunu ve paketli istemciyi bilir. `~/.local/bin` PATH'te olmalı. Aynı adda kendi dosyan varsa (ilk satırlarda
`# meanval-ofis tarafından yazıldı` imzası yoksa) üzerine yazılmaz. Geliştirme kipinde sarıcı yazılmaz. Ofisin gömülü
terminalleri yönetici soketini kendi ortamlarından bulur.

## İptal

Telefon kaybolursa ya da şüphe varsa (şifre istemez, hemen etkili; sonraki her istek reddedilir):

```bash
sudo -n /Library/PrivilegedHelperTools/meanval-kok iptal
```

Yeniden açmak için telefonda yeni anahtar üret ve Mac'te root'a ait kurulu yardımcıyı kullan.

```bash
sudo /Library/PrivilegedHelperTools/meanval-kok kur \
  "$HOME/Library/Application Support/MeanvalOfis/yonetici/bekleyen.pub"
```

Yeni anahtarın parmak izini telefondaki değerle karşılaştır ve eşleşiyorsa `evet` yaz.

## Kaldırma

```bash
sudo /Library/PrivilegedHelperTools/meanval-kok kaldir
```

Önce sudoers girdisini, sonra yardımcıyı ve durum verilerini siler. Root'a özel `/var/db/meanval-kok/kilit` dosyası
eşzamanlı kaldırma ve kurulum işlemlerini sıralamak için yerinde kalır. Telefondaki anahtar Ayarlar >
Yönetici'den ayrıca silinir ("Bu cihazı unut" de siler). İstersen `~/.local/bin/ofis-yonetici` sarıcısını da sil;
uygulama üretimde açıldıkça yeniden yazar.
