# İş ilanı takibi (`kisisel.ilan`)

Varsayılan kapalı. Chrome'lu kişisel Claude terminalinde belirli aralıklarla iş ilanı taranır; sonuçlar şifreli kasada (`kisisel.db`) tutulur, Kişisel > İş ilanları ekranında ve vade şeridinde görünür. Harita: `docs/harita/veri-kisisel.md`, `docs/harita/terminal.md` (ilan kipi).

## Önkoşullar
- `hesaplar[].chromeCihazi` eşli bir Claude hesabı (verilmezse eşli ilk Claude hesabı kullanılır).
- CV: `~/Documents/Kisisel/is-arama/profil/cv.pdf`. Yoksa tarama yapılır, başvuru yapılmaz.
- `kisisel.ilan.etkin: true` en az bir `arama.anahtarKelimeler` ister. Şirket adresleri https olmalı. LinkedIn (4 Ara 2026, kullanıcı) hazır kaynak `linkedin`: `kaynaklar` listesine yazılınca (`linkedin.com` ve alt alanları) izinli kaynak olur.

## Örnek
```yaml
kisisel:
  ilan:
    etkin: true
    hesap: claude-ana               # verilmezse chromeCihazi'li ilk Claude hesabı
    arama: { anahtarKelimeler: ["yazılım geliştirici"], konumlar: ["İstanbul"] }
    kaynaklar: [kariyer_net, kariyer_kapisi, iskur]   # varsayılan üçü de
    sirketler: [{ id: ornek, ad: "Örnek A.Ş.", adres: "https://ornek.example/kariyer" }]
    aralikGun: 3                    # 1-30 (1 = her gün); esikPuan: 60; enCokBasvuru: 3 (0-100)
```

## Kullanım
- Tarama Kişisel > İş ilanları ya da vade şeridindeki "Başlat" ile açılır; 4 Ara'dan beri kalkan bu oturumda soru sormaz (`ILAN_SORUSUZ`; tıklama, JavaScript, yükleme dahil); yalnız ödeme sorulur, kesin retler (tabId'siz gezinme, cihaz kuralı, toplu çağrı) kalır. Bu oturumda Coolify MCP yoktur.
- Hazırlık: Claude önce kaynak siteleri listeler ve durur; Chrome'da (oturumun profili) girişi sen yapıp "hazır" (ya da girişsiz devam) yazarsın. Şifreyi Claude hiç yazmaz.
- Araştırma ve özet: kaynaklar taranır, sonunda terminalde puana göre sıralı tablo ("şunlar var") verilir; puan tahminidir, nihaisini host hesaplar.
- Ön yazı: `profil/cv.pdf` varsa eşik üstündeki her ilana (sayı sınırı yok) `basvurular/<kisa-ad>/on-yazi.md` yazılır (ilan başına ayrı klasör); CV ve varsa `profil/bilgiler.md` esas alınır, olmayan deneyim uydurulmaz.
- Bitiş: tur özet ve ön yazılarla biter, Claude durup bekler; başvuru yalnız terminalde belirli bir ilan için açıkça istenirse yapılır (ön yazısı yoksa önce yazılır) ve "Gönder" öncesi onay beklenir.
- Kayıt modunda tik durur; `ilan.*` RPC'leri reddedilir, masaüstü bildirimi kapatılır.

## Onay kuralları
Şirket adresi eklemek/değiştirmek ve `kaynaklar`'ı genişletmek `kalkan_gevsetme`, `hesap`/`konu` değiştirmek `yetki_genisletme` onayı ister; onaylanana kadar önceki değer geçerlidir. Daraltma, sıralama, şirket adı değişimi ve kapatma serbesttir.

## Göç 9 (geri alınamaz)
Kasa göçü 9 (`009_ilan`) `ilan_tarama`, `ilan_kaydi`, `ilan_zaman` tablolarını ekler. Göçten sonra eski sürüm host kasayı açamaz; dönüş yolu göçten önceki `kisisel.db` yedeğidir. Göçten önce `kisisel.db` dosyasını yedekle.
