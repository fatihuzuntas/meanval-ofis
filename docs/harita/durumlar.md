# Harita: Durum makineleri
Son doğrulama: 25 Kas 2026 · bu alanı değiştiren iş bu dosyayı günceller.

Her blok bir enum'un BÜTÜN değerlerini durum olarak içerir. Oklar yalnız durumu gerçekten yazan satırdan
çıkarıldı; yazanı bulunamayan durum notla işaretlidir. Kısaltma: `C/` = `packages/contracts/src/`,
`H/` = `packages/host/src/`, `D/` = `apps/desktop/src/`, `R/` = `packages/role/src/`.

## Görev — `GOREV_DURUMLARI`

```mermaid
stateDiagram-v2
  [*] --> suruyor : gorevEkle INSERT
  suruyor --> plan_bekliyor : zincir olustur, onayBekle (aynı tx)
  plan_bekliyor --> suruyor : plan onaylandı ya da devamEt, adimKuyrugaAl
  plan_bekliyor --> iptal : plan reddedildi
  suruyor --> bitti : son koşu bitti
  suruyor --> hata : son koşu hata ya da interrupted, başlatılamadı, deneme bitti, açılış kesintisi, harici yapıldı
  suruyor --> iptal : kullanıcı iptali ya da son koşu iptal
  hata --> suruyor : kaldığı yerden ya da oturumdan devam
  iptal --> suruyor : kaldığı yerden ya da oturumdan devam
  bitti --> [*]
  planlaniyor
  note right of planlaniyor : Host hiçbir yerde yazmıyor. Yalnız DB CHECK, okuma sorguları ve renderer gorev.olustu eşlemesi
```
Kaynak: `C/gorev.ts` `GOREV_DURUMLARI`, `H/orkestrasyon/depo.ts` `GorevDeposu.gorevEkle` / `gorevDurumu`, `H/orkestrasyon/zincir.ts` `Zincir.olustur` / `onayla`.

Geçişi yazanlar:
- `[*] → suruyor`: `H/orkestrasyon/depo.ts` `GorevDeposu.gorevEkle` (INSERT `'suruyor'`).
- `suruyor → plan_bekliyor`: `H/orkestrasyon/zincir.ts` `Zincir.olustur` (`g.onayBekle`).
- `plan_bekliyor → suruyor | iptal`: `H/orkestrasyon/zincir.ts` `Zincir.onayla` (koşullu `UPDATE task ... AND status = 'plan_bekliyor'`).
- `plan_bekliyor → suruyor` (onaysız): `H/orkestrasyon/servis.ts` `OrkestraServisi.devamEt` yalnız `bitti` ve süren koşuyu reddeder; plan bekleyen görevde `adimKuyrugaAl` görevi `suruyor` yazar.
- `suruyor → bitti | hata | iptal`: `H/orkestrasyon/motor.ts` `OrkestraMotoru.#gorevSonu` (koşu `limit_bekliyor` ise görev değişmez); zincir ara adımında `H/orkestrasyon/zincir.ts` `Zincir.#durdur`.
- `suruyor → hata`: `H/orkestrasyon/motor.ts` `#basarisiz`, `limitDenetle` (`denemeBitti`); `H/orkestrasyon/devam.ts` `acilisKurtar`; `H/orkestrasyon/servis.ts` `OrkestraServisi.hariciYap` (görev `suruyor` ve koşu adımın sonuncusuysa).
- `suruyor → iptal`: `H/orkestrasyon/servis.ts` `OrkestraServisi.iptal` (yalnız `status = 'suruyor'` iken).
- `hata | iptal → suruyor`: `H/orkestrasyon/servis.ts` `OrkestraServisi.adimKuyrugaAl` (`devamEt` üstünden; `bitti` reddedilir), `H/orkestrasyon/motor.ts` `OrkestraMotoru.devamKosusu` (`kosuDevam` ve otomatik devam).
- `planlaniyor`: yazan yok (`H/migrations/001_cekirdek.ts` CHECK; `D/renderer/sekmeler/gorev/gorevDurumu.ts` `GOREV_TURLERI` `gorev.olustu` olayını UI'da bu duruma eşler).

## Koşu — `KOSU_KAYIT_DURUMLARI`

```mermaid
stateDiagram-v2
  [*] --> kuyrukta : kosuEkle INSERT
  kuyrukta --> basliyor : kuyruktan alındı
  kuyrukta --> limit_bekliyor : otomatik devam, kota kapısı kapalı
  kuyrukta --> iptal : kullanıcı iptali
  basliyor --> calisiyor : started olayı
  basliyor --> onay_bekliyor : started, bekleyen onay var
  calisiyor --> onay_bekliyor : waiting_permission ya da git kartı açıldı
  onay_bekliyor --> calisiyor : son bekleyen kart kapandı, permission_resolved ya da git kartı
  basliyor --> hata : profil ya da adaptör yok, başlatma hatası
  basliyor --> iptal : başlamadan iptal
  calisiyor --> bitti : tamam
  calisiyor --> hata : hata, zaman aşımı, tavan
  calisiyor --> iptal : iptal istendi
  calisiyor --> limit_bekliyor : limitli
  onay_bekliyor --> iptal : iptal istendi
  onay_bekliyor --> hata : süreç hatayla bitti
  basliyor --> interrupted : host kapanışı ya da açılış kurtarması
  calisiyor --> interrupted : host kapanışı ya da açılış kurtarması
  onay_bekliyor --> interrupted : host kapanışı ya da açılış kurtarması
  limit_bekliyor --> interrupted : yeni devam koşusu eklendi
  limit_bekliyor --> hata : deneme hakkı bitti ya da oturum yok
  limit_bekliyor --> iptal : kullanıcı iptali
  interrupted --> external : hariciYap
  limit_bekliyor --> external : hariciYap
  hata --> external : hariciYap
  iptal --> external : hariciYap
  bitti --> [*]
  external --> [*]
  note right of interrupted : Devam eski satırı değiştirmez, aynı adıma yeni run satırı kuyrukta açılır
```
Kaynak: `C/gorev.ts` `KOSU_KAYIT_DURUMLARI`, `H/orkestrasyon/depo.ts` `GorevDeposu`, `H/orkestrasyon/kosu.ts` `kosuBaslat` / `sonucNedeni`, `H/orkestrasyon/motor.ts` `OrkestraMotoru`, `H/orkestrasyon/devam.ts` `acilisKurtar`.

Geçişi yazanlar:
- `[*] → kuyrukta`: `H/orkestrasyon/depo.ts` `GorevDeposu.kosuEkle` (INSERT `'kuyrukta'`).
- `kuyrukta → basliyor`: `H/orkestrasyon/depo.ts` `kosuBaslatmayiAl` (koşullu), çağıran `H/orkestrasyon/motor.ts` `#yurut`; `kosuBasladi` aynı değeri yeniden yazar.
- `kuyrukta → limit_bekliyor`: `H/orkestrasyon/depo.ts` `kuyruktanBeklemeye`, çağıran `motor.ts` `#yurut` (`otomatikDevamMi` + `otomatikDevamEngeli`).
- `basliyor → calisiyor | onay_bekliyor`, `calisiyor ↔ onay_bekliyor`: `H/orkestrasyon/kosu.ts` `kosuBaslat` içindeki `yay` (`started`, `waiting_permission`, `permission_resolved`); git kartı için `H/kalkan/servis.ts` `KalkanServisi.#onayAc` / `#bitirOnay`. `onay_bekliyor → calisiyor` yalnız son bekleyen kart kapanınca: `yay` açık `onaylar` boş ve `gitOnayiBekliyor` yanlışsa, `#bitirOnay` `NOT EXISTS (... approval ... 'bekliyor')` koşuluyla.
- `basliyor → hata`: `H/orkestrasyon/motor.ts` `#basarisiz`; adaptör başlatılamazsa `H/orkestrasyon/kosu.ts` `kosuBaslat` `catch` → `sonucNedeni` (`istenen` doluysa `iptal`).
- Koşan koşunun sonu (`bitti | hata | iptal | limit_bekliyor | interrupted`): `H/orkestrasyon/kosu.ts` `sonucNedeni` → `GorevDeposu.kosuBitti`. `interrupted` isteği `H/orkestrasyon/motor.ts` `OrkestraMotoru.durdur` (`c.durdur('interrupted')`).
- `basliyor | calisiyor | onay_bekliyor → interrupted` (açılış): `H/orkestrasyon/devam.ts` `acilisKurtar` (`YARIM_DURUMLAR`, `H/orkestrasyon/depo.ts`).
- `kuyrukta | limit_bekliyor → iptal`: `H/orkestrasyon/servis.ts` `OrkestraServisi.iptal` (çalışan yoksa `kosuBitti`).
- `limit_bekliyor → interrupted`: `H/orkestrasyon/motor.ts` `devamKosusu`, `H/orkestrasyon/servis.ts` `adimKuyrugaAl`.
- `limit_bekliyor → hata`: `H/orkestrasyon/motor.ts` `limitDenetle` (`EN_COK_DENEME`, `H/orkestrasyon/devam.ts`).
- `interrupted | limit_bekliyor | hata | iptal → external`: `H/orkestrasyon/servis.ts` `OrkestraServisi.hariciYap`.
- Devam edilebilirlik: `H/orkestrasyon/devam.ts` `devamEdilebilir` (`interrupted`, `limit_bekliyor`, `hata`, `iptal` + oturum kimliği).

## Onay kartı — `approval.status`

Sözleşmede ayrı enum yok: değerler `H/migrations/001_cekirdek.ts` `approval.status` CHECK'inden; host tipi `H/kalkan/servis.ts` `OnayDurumu` (`izin | ret | expired`), RPC sonucu `C/kalkan.ts` `OnayCozSonucuSemasi`.

```mermaid
stateDiagram-v2
  [*] --> bekliyor : kalkan kartı ya da İş Kabul önizlemesi
  bekliyor --> izin : kullanıcı izin verdi
  bekliyor --> ret : kullanıcı reddetti
  bekliyor --> expired : koşu bitti, host kapandı, açılış kurtarması, git bağlantısı koptu
  bekliyor --> expired : İş Kabul taslağı değişti ya da önizleme yenilendi
  izin --> expired : İş Kabul kartı bayatladı
  izin --> ret : İş Kabul kartı kapatıldı
  izin --> [*]
  ret --> [*]
  expired --> [*]
  note right of bekliyor : kind plan satırı yerel onaylarda kullanılır (Onay kutusu yerel kartları ve proje_ekle). GM plan kartı task.status plan_bekliyor üstünden yürür
```
Kaynak: `H/migrations/001_cekirdek.ts` `approval`, `H/kalkan/servis.ts` `KalkanServisi`, `H/intake/kaydet.ts` `IntakeKayit`, `H/terminal/yeniProje.ts` `YeniProjeServisi`.

Geçişi yazanlar:
- `[*] → bekliyor`: `H/kalkan/servis.ts` `KalkanServisi.#onayAc` (`kind = 'dis_eylem'`; çağıranlar `claudeOnayAc`, `#gitKartiAc`), `H/intake/kaydet.ts` `IntakeKayit.#hazirla` (`action_type = 'db.canli'`), `H/terminal/yeniProje.ts` `YeniProjeServisi.oner` (`kind = 'plan'`, `action_type = 'proje_ekle'`).
- `bekliyor → izin | ret`: `H/kalkan/servis.ts` `KalkanServisi.onayCoz` → `#bitirOnay` (koşullu `AND status = 'bekliyor'`); İş Kabul'de `H/intake/kaydet.ts` `#kaydet` (`izin`) ve `#kartKapat` (`ret`: `onayReddet`, `ikinciIs` vazgeç); yeni proje önerisinde `H/terminal/yeniProje.ts` `YeniProjeServisi.karar`.
- `bekliyor → expired`: `H/kalkan/servis.ts` `#bitirOnay` (çağıranlar `kosuBitti`, `kapat`, `claudeOnayKapat`, `KancaOnayKapisi` `kartKapandi`); `H/orkestrasyon/depo.ts` `GorevDeposu.onaylariSonlandir` (`H/orkestrasyon/devam.ts` `acilisKurtar`); `H/intake/oturum.ts` `SqliteIntakeOturumDeposu.yaz` (taslak değişti); `H/intake/kaydet.ts` `#hazirla` (eski kart) ve `#kartKapat`; `H/terminal/yeniProje.ts` `YeniProjeServisi` (`karar` bayat özet, `kapat` kapanış).
- `izin → expired | ret`: `H/intake/kaydet.ts` `IntakeKayit.#onayiDegistir` (`status IN ('bekliyor', 'izin')`); `H/terminal/yeniProje.ts` `YeniProjeServisi.karar` (klasör/YAML yazımı başarısız olursa `izin → expired`).

## Proje yaşam döngüsü — `PROJE_DURUMLARI`

```mermaid
stateDiagram-v2
  [*] --> beklemede : durum alanı yoksa varsayılan
  aktif --> beklemede : öneri salona ya da arsive, kabul
  aktif --> arsiv : öneri arsive, kabul
  beklemede --> arsiv : öneri arsive, kabul
  gecici --> arsiv : öneri gecici_bitti, kabul
  gecici --> beklemede : öneri gecici_bitti, kabul
  gecici --> aktif : öneri gecici_bitti, kabul
  beklemede --> aktif : öneri cagir, kabul
  arsiv --> aktif : öneri cagir, kabul
  beklemede --> gecici : öneri cagir, önceden geçiciydi
  arsiv --> gecici : öneri cagir, önceden geçiciydi
  note right of aktif : Elle değişim, 3B sürükleme ve YAML düzenlemesi dört durum arasında her yöne geçebilir
```
Kaynak: `C/ofisYaml.ts` `PROJE_DURUMLARI`, `H/yasam/kurallar.ts` `yasamOnerisi` / `projeDurumu`, `H/yasam/servis.ts` `YasamServisi`.

Geçişi yazanlar:
- Varsayılan `beklemede`: `H/yasam/kurallar.ts` `projeDurumu` (`proje.durum ?? 'beklemede'`).
- Öneri okları (kural adı `C/yasam.ts` `IpucuKuraliSemasi`): `H/yasam/kurallar.ts` `yasamOnerisi` hedefleri üretir; kabul `H/yasam/servis.ts` `YasamServisi.ipucuYanitla` → `#degistir` (kaynak `oneri`). `ertele` / `sorma` (`C/yasam.ts` `IpucuYanitlaParamsSemasi`) durumu değiştirmez.
- Elle (kaynak `kullanici`): `proje.durumDegistir` → `H/yasam/servis.ts` `YasamServisi.durumDegistir`; çağıranlar `D/renderer/sekmeler/Projeler.tsx` ve sürükleme `D/renderer/sahne/SahneKatmani.tsx` (`D/renderer/sahne/surukleme.ts`, bölge → durum `D/renderer/sahne/mantik/surukle.ts` `birakmaDurumu` / `birakmaIstegi`: ana kanat → `aktif`; yan bina `BOLGE_DURUMU` `gecici` → `gecici`, `salon` → `beklemede`, `arsiv` → `arsiv`).
- YAML elle düzenleme (kaynak `yaml`): `H/yasam/servis.ts` `#yamlGecisleriniKaydet`.
- Geçiş kaydı ve `proje.durum` olayı: `H/yasam/servis.ts` `#gecisKaydet`; kaynak enum `C/yasam.ts` `ProjeGecisKaynagiSemasi`. `icealim` kaynağını yazan kod bulunamadı (doğrulanmadı).

## Çalıştır süreçleri — `PROC_DURUMLARI`

```mermaid
stateDiagram-v2
  [*] --> basliyor : süreç açıldı, pid var
  [*] --> coktu : pid alınamadı
  basliyor --> hazir : hazırlık işareti görüldü
  basliyor --> yanitsiz : hazırlık zaman aşımı
  hazir --> saglikli : yoklama işareti var
  hazir --> yanitsiz : yoklama işareti yok
  saglikli --> yanitsiz : yoklama işareti yok
  yanitsiz --> saglikli : yoklama işareti var
  basliyor --> sahipsiz : açılışta sahiplik bilinmiyor
  hazir --> sahipsiz : açılışta sahiplik bilinmiyor
  saglikli --> sahipsiz : açılışta sahiplik bilinmiyor
  yanitsiz --> sahipsiz : açılışta sahiplik bilinmiyor
  sahipsiz --> basliyor : sahiplik doğrulandı
  sahipsiz --> hazir : yoklama işareti var
  sahipsiz --> yanitsiz : yoklama zaman aşımı
  basliyor --> durdu : durdur ya da çıkış kodu 0
  hazir --> durdu : durdur ya da çıkış kodu 0
  saglikli --> durdu : durdur ya da çıkış kodu 0
  yanitsiz --> durdu : durdur ya da çıkış kodu 0
  sahipsiz --> durdu : durdur
  basliyor --> coktu : çıkış kodu sıfır değil ya da grup yok
  hazir --> coktu : çıkış kodu sıfır değil ya da grup yok
  saglikli --> coktu : çıkış kodu sıfır değil ya da grup yok
  yanitsiz --> coktu : çıkış kodu sıfır değil ya da grup yok
  sahipsiz --> coktu : grup yok ya da yabancı
  durdu --> [*]
  coktu --> [*]
```
Kaynak: `C/calistir.ts` `PROC_DURUMLARI`, `H/calistir/saglik.ts` `sonrakiDurum`, `H/calistir/yonetici.ts` `SurecYoneticisi`.

Geçişi yazanlar:
- `[*] → basliyor | coktu`: `H/calistir/yonetici.ts` `SurecYoneticisi.#baslat` (INSERT, `pid === null ? 'coktu' : 'basliyor'`).
- Sağlık okları: `H/calistir/saglik.ts` `sonrakiDurum` (otomatik yeniden başlatma yok), yazan `SurecYoneticisi.yokla` (`sahipsiz` önce `basliyor` sayılır).
- `→ sahipsiz` ve `sahipsiz → basliyor`: `SurecYoneticisi.sahiplen` (host açılışı; `#sahiplik` sonucu `bilinmiyor` / `bizim`).
- `→ durdu | coktu`: `SurecYoneticisi.#bitisYaz`; çağıranlar `durdur` (`durdu`), `#bitti` (çıkış koduna göre), `sahiplen` ve `yokla` (grup `bos` / `yabanci` → `coktu`). `durdur` sahiplik `bilinmiyor` iken sinyal göndermez, durum değişmez.

## Outbox satırı — `OutboxDurumu`

```mermaid
stateDiagram-v2
  [*] --> bekliyor : ekle, dedupe çakışmasında eklenmez
  bekliyor --> bekliyor : kira, erteleme, deneme hatası, parçalı teslim
  bekliyor --> gonderildi : teslim
  bekliyor --> teslim_edilemedi : 5. deneme hatası
  bekliyor --> iptal : politika iptali ya da anahtarla iptal
  iptal --> bekliyor : günlük özet yeni politikayla canlandı ya da vade yeniden etkin
  teslim_edilemedi --> bekliyor : elle yeniden dene
  gonderildi --> [*]
```
Kaynak: `H/outbox/depo.ts` `OutboxDurumu`, `OutboxDeposu`, `EN_COK_DENEME`, `H/outbox/calisan.ts` `OutboxCalisani`.

Geçişi yazanlar:
- `[*] → bekliyor`: `H/outbox/depo.ts` `OutboxDeposu.ekle` / `olaylaEkle` (`ON CONFLICT(channel, dedupe_key) DO NOTHING`).
- `bekliyor → bekliyor`: `kirala` / `teslimGrubuKirala` (`lease_until`, `OUTBOX_LEASE_MS`), `ertele`, `hata` (deneme < `EN_COK_DENEME`), `teslim` (`sonrakiImlec` doluysa); çağıran `H/outbox/calisan.ts` `OutboxCalisani`.
- `bekliyor → gonderildi`: `OutboxDeposu.teslim`, `grubuTeslimEt`.
- `bekliyor → teslim_edilemedi`: `OutboxDeposu.hata` (`attempts + 1 >= EN_COK_DENEME`).
- `bekliyor → iptal`: `OutboxDeposu.iptal` (çağıran `OutboxCalisani`), `anahtarlaIptal` (çağıranlar `H/simdi/bildirim.ts`, `H/kisisel/hatirlatma/bildirim.ts`).
- `iptal → bekliyor`: `OutboxDeposu.#iptaliCanlandir` (yalnız `gunluk_ozet`, farklı politika revizyonu, hiç gönderilmemiş), `vadeYenidenEtkinlestir` (çağıran `H/vade/kuyruk.ts`).
- `teslim_edilemedi → bekliyor`: `OutboxDeposu.yenidenDene`, RPC `bildirim.yenidenDene` `H/outbox/rpc.ts` `outboxMetotlariKaydet`.

## İş Kabul aşamaları — `IntakeKayitAsamasiSemasi`

```mermaid
stateDiagram-v2
  [*] --> taslak : oturum ilk yazım
  taslak --> onizleme : onay hazırla
  hata --> onizleme : yeni karar, onay hazırla
  onay_bekliyor --> onizleme : seçim değişti, onay hazırla
  onizleme --> onay_bekliyor : teklif yazıldı, approval açıldı
  onay_bekliyor --> kaydediliyor : kaydet, approval izin
  taslak --> kaydediliyor : bekleyen makbuz ya da izinli geçerli kartla yeniden kaydet
  kaydediliyor --> kaydedildi : Showcase makbuzu alındı
  kaydediliyor --> hata : kesin ret ya da diğer kalıcı hata
  kaydediliyor --> taslak : belirsiz sonuç, erişim yok ya da önizleme bayat
  onay_bekliyor --> taslak : ret, ikinci iş vazgeç, bağlantı değişti, taslak düzenlendi
  onizleme --> taslak : taslak düzenlendi
  hata --> taslak : taslak düzenlendi
  kaydedildi --> [*]
  note right of onizleme : Önizleme yazılamazsa satır önceki aşamaya geri yazılır
  note right of kaydedildi : Yerel proje kurulumu ayrı alan setup_status. yok, proje_kurulumu_bekliyor, hazir
```
Kaynak: `C/m1a.ts` `IntakeKayitAsamasiSemasi`, `H/intake/kaydet.ts` `IntakeKayit`, `H/intake/oturum.ts` `SqliteIntakeOturumDeposu.yaz`.

Geçişi yazanlar:
- `[*] → taslak` ve düzenlemede `→ taslak`: `H/intake/oturum.ts` `SqliteIntakeOturumDeposu.yaz` (INSERT `'taslak'`; `draft_json` değişince, `kaydediliyor` / `kaydedildi` ve bekleyen makbuzda `taslak_kilitli`).
- `→ onizleme → onay_bekliyor`: `H/intake/kaydet.ts` `IntakeKayit.#hazirla` (çağıranlar `onayHazirla`, `ikinciIs`; `kaydedildi` iken dokunmaz; yazım hatasında `s.status` geri yazılır).
- `onay_bekliyor | taslak → kaydediliyor → kaydedildi`: `IntakeKayit.#kaydet` (`taslak` için `pending_receipt` ya da approval zaten `izin`: ör. ilk denemede CRM anahtarı yoktu, erişim gelince aynı kartla yeniden dener; `hata` ve bekleyen makbuzsuz `onizleme` `karar_gerekli` ile reddedilir).
- `kaydediliyor → hata | taslak`: `IntakeKayit.#basarisiz` (`belirsiz || erisimYok || onizleme_bayat` → `taslak`, değilse `hata`).
- `onay_bekliyor → taslak`: `IntakeKayit.#kartKapat` (çağıranlar `onayReddet`, `ikinciIs` vazgeç, `#kaydet` bağlantı değişti).
- Kurulum: `IntakeKayit.#kur`, `kurulumDene` (`setup_status = 'hazir'`); DDL `H/migrations/003_m1a_intake.ts` `intake_session`.

## Röle eşleme — `EslemeDurumu`

```mermaid
stateDiagram-v2
  [*] --> acik : Mac esleme.ac
  acik --> katildi : telefon katıldı, imza doğrulandı
  katildi --> tamam : Mac esleme.onayla
  acik --> reddedildi : Mac esleme.reddet
  katildi --> reddedildi : Mac esleme.reddet
  acik --> suresi_doldu : bitis geçti, bakım
  katildi --> suresi_doldu : bitis geçti, bakım
  tamam --> [*]
  reddedildi --> [*]
  suresi_doldu --> [*]
  note right of tamam : Telefon yoklaması tamam için etkin, açık ve katıldı için bekliyor döner
```
Kaynak: `R/cihaz/esleme.ts` `EslemeDurumu`, `EslemeServisi`, `R/db.ts` `esleme` CHECK.

Geçişi yazanlar:
- `[*] → acik`: `R/cihaz/esleme.ts` `EslemeServisi.ac` (aynı kimlik ikinci kez `esleme_kullanildi`), çağıran `R/ws/yonetici.ts` `esleme.ac`.
- `acik → katildi`: `EslemeServisi.katil`, çağıran `R/http/yonlendirici.ts`.
- `katildi → tamam`: `EslemeServisi.onayla` (iptal edilmiş cihaz `cihaz_iptal`), çağıran `R/ws/yonetici.ts` `esleme.onayla`.
- `acik | katildi → reddedildi`: `EslemeServisi.reddet`, çağıran `R/ws/yonetici.ts` `esleme.reddet`.
- `acik | katildi → suresi_doldu`: `EslemeServisi.bakim` (çağıran `R/sunucu.ts` bakım), okumada `#gecerliDurum` aynı sonucu sanal üretir.
- Telefona dönen ayrı tip: `R/cihaz/esleme.ts` `TelefonEslemeDurumu` (`telefonDurumu`).

## Netleştirme kartı — `NetlestirmeKartDurumuSemasi`

```mermaid
stateDiagram-v2
  [*] --> taslak : ilk kart açılışı
  taslak --> onay_bekliyor : önizle, approval açıldı
  bayat --> onay_bekliyor : yeniden önizle
  hata --> onay_bekliyor : düzeltmeden sonra önizle
  onay_bekliyor --> onay_bekliyor : önizleme yenilendi
  onay_bekliyor --> taslak : onay reddedildi, taslak kaydedildi, toplu eleme
  hata --> taslak : taslak kaydedildi
  bayat --> taslak : taslak kaydedildi
  onay_bekliyor --> bayat : hedef, config ya da yansıma değişti, küme üyeleri değişti
  onay_bekliyor --> yaziliyor : yaz, approval izin, bekleyen_makbuz 1
  yaziliyor --> yazildi : Showcase makbuzu alındı, bağlar onayli yazıldı
  yaziliyor --> taslak : 409 çakışma ya da erişim yok
  yaziliyor --> bayat : gönderim öncesi bağlantı değişti
  yaziliyor --> hata : kesin 4xx ret
  yaziliyor --> yaziliyor : belirsiz ağ veya 5xx, makbuzAl beklenir
  yazildi --> [*]
```
Kaynak: `C/netlestirme.ts` `NetlestirmeKartDurumuSemasi`, `H/netlestirme/depo.ts` `NetlestirmeDepo`, `H/netlestirme/yazim.ts` `NetlestirmeYazici`.

Geçişi yazanlar:
- `[*] → taslak`: `H/netlestirme/depo.ts` `NetlestirmeDepo.kartHazirla`.
- `taslak | bayat | hata | onay_bekliyor → onay_bekliyor`: `H/netlestirme/yazim.ts` `NetlestirmeYazici.onizle` (eski `approval` `expired`, yeni `bekliyor`).
- `onay_bekliyor | hata | bayat → taslak`: `NetlestirmeDepo.taslakKaydet`, `NetlestirmeDepo.topluEle`, `NetlestirmeYazici.onayReddet`.
- `onay_bekliyor → bayat`: `NetlestirmeDepo.adaylariUygula` (küme üyeleri değişti), `NetlestirmeYazici.yaz` (hedef/config/revizyon değişti).
- `onay_bekliyor → yaziliyor`: `NetlestirmeYazici.yaz` (`approval` `izin`, `bekleyen_makbuz = 1`).
- `yaziliyor → yazildi | taslak | bayat | hata`: `NetlestirmeYazici.#gonder` (başarı → `yazildi` + bağlar + üyeler `yazildi`; 409 çakışma veya ilk deneme erişim yok → `taslak`; gönderim öncesi bayat → `bayat`; kesin 4xx → `hata`; belirsiz → `yaziliyor` + `bekleyen_makbuz = 1`, `makbuzAl` yineler).

## Fatura (Showcase) ve fatura kartları — `FaturaDurumuSemasi`

```mermaid
stateDiagram-v2
  [*] --> taslak : F1 taslak (fatura_taslagi kartı onayı)
  taslak --> kesildi : F2 kesildi (fatura_kesim kartı, elle numara, tarih, ETTN)
  taslak --> iptal : F3 iptal (fatura_kesim kartı)
  kesildi --> iptal : yalnız Showcase admin (Dalga 4)
  iptal --> [*]
```
Kaynak: `C/musteri.ts` `FaturaDurumuSemasi`, yansıma `H/musteri/depo.ts` (`fatura_yansima`), yazım `H/showcase/defterYazma.ts` (`faturaTaslak`, `faturaKesildi`, `faturaIptal`, `faturaMuaf`).

Geçişi yazanlar ve kart kuralları:
- Alacak sınıfı (`C/fatura.ts` `FaturaSinifiSemasi`): `H/fatura/kuyruk.ts` `faturaAlacaklari` (sıra: kesildi + ödendi `tamam`, kesildi + açık `kesildi_odenmedi`, muaf `fatura_gerekmez`, faturasız + neden `dogrulanacak`, ödendi `odendi_kesilmedi`, açık `bekliyor`; taslak belge "kesilmedi" sayılır).
- `fatura_taslagi` / `fatura_kesim` kartı açılır, kapanır: `H/fatura/depo.ts` `FaturaDepo.tara` (planda olmayan bekleyen kart `gecersiz`; uygulanmış kartın koşulu yeni kesitte sürerse `acik`).
- Kart reddedilemez (`H/oneri/servis.ts` `reddet` → `reddedilemez`); kesin 4xx (ör. `invoice_no_conflict`) kartı açık bırakır ve eşitleme tetikler (`H/oneri/uygula.ts` `#gonder`).
- İptal: bağlı alacakların `invoice_id` alanı boşalır; alacak sonraki taramada yeniden `fatura_taslagi` kartı açabilir.
