# Harita — Meanval Cep ve röle akışları
Son doğrulama: 28 Kas 2026 · bu alanı değiştiren iş bu dosyayı günceller.

Kapsam: telefon PWA'sı `apps/cep` (ekranlar, eşleme, giden kutusu, push, IndexedDB) ve onun Mac (`packages/host/src/mobil/`) ile röle (`packages/role/src/`) tarafındaki karşılıkları. Paket özeti ve dosya listesi için `docs/harita/paketler.md` § apps/cep; protokol şemaları `packages/mobil-protokol/src/`.

## 1. Cep ekran ağacı

Karar sırası `Uygulama` içindeki `govde` zincirinden; ilk eşleşen kazanır. Ekran kimlikleri (`EkranAdi`, `EKRANLAR`): `bugun`, `isver`, `gorevler`, `soru`, `daha`, `projeler`, `onaylar`, `ortamlar`, `ayarlar`.

```mermaid
flowchart TD
  A["Uygulama (govde zinciri)"] --> B{"kilitli null, kilitVar null<br/>ya da (hazir degil ve eslemeEkrani yok)?"}
  B -->|evet| Y["Yükleniyor… metni"]
  B -->|hayir| C{"kilitli?"}
  C -->|evet| K["Kilit (PIN / WebAuthn)"]
  C -->|hayir| D{"eslemeEkrani veya<br/>eslesme yok / bekliyor?"}
  D -->|evet| E["Esleme (QR + SAS)"]
  D -->|hayir| F{"eslesme iptal?"}
  F -->|evet| I["İptal edilmiş cihaz şeridi<br/>Bu cihazı unut düğmesi"]
  F -->|hayir| G{"kilitVar?"}
  G -->|hayir| KK["KilitKur"]
  G -->|evet| S["Kabuk"]
  S --> U["UstBant<br/>Mac durumu, kayıt modu, uyarılar"]
  S --> EK["Ekran (ekran durumu)"]
  S --> AG["AltGezinme"]
  AG --> bugun["bugun: Bugün"]
  AG --> isver["isver: İş ver"]
  AG --> gorevler["gorevler: Görevler"]
  AG --> soru["soru: Soru"]
  AG --> daha["daha: Daha fazla (DahaFazla)"]
  daha --> projeler["projeler: Projeler"]
  daha --> onaylar["onaylar: Onaylar"]
  daha --> ortamlar["ortamlar: Ortamlar"]
  daha --> ayarlar["ayarlar: Ayarlar"]
  PL["/paylas adresi (paylasimMetniniAl)"] -->|taslak ile| isver
  K -->|onAcildi| S
  E -->|onBitti| S
  K -->|onUnut| E
  KK -->|onKuruldu| S
  I -->|unut| E
  U -.->|şerit git ayarlar| ayarlar
```

Kaynak: `apps/cep/src/Uygulama.tsx` `Uygulama` `Ekran` `EKRANLAR`, `apps/cep/src/bilesenler/Kabuk.tsx` `SEKMELER` `DAHA_EKRANLARI` `UstBant` `AltGezinme`, `apps/cep/src/bilesenler/DahaFazla.tsx` `OGELER`, `apps/cep/src/cekirdek/paylasim.ts` `paylasimMetniniAl`, `apps/cep/src/cekirdek/ekranKaydi.ts` (yenilemede son ekran, localStorage, 2 saat), `apps/cep/src/bilesenler/AcilirSatir.tsx` `AcilirGrup` `AcilirSatir` (Görevler'de tek satır özet, dokununca ayrıntı; aynı anda tek açık, dikkat isteyen açık gelir). Görevler (13 Ara): masaüstü terminalleri, masaüstü işleri ve telefon işleri tek listede güne göre (`apps/cep/src/cekirdek/gunGruplari.ts`: Bugün, Dün · gün adı, haftanın günü, eskisi tarihle; gün son güncellemeden, süren iş hep Bugün'de); telefon iş kartı `apps/cep/src/ekranlar/IsKarti.tsx`, terminal satırı `TerminalSatirlari.tsx` `TerminalSatiri`, masaüstü kartı `MasaIsleri.tsx` `MasaKarti`.

Notlar (kodda doğrulandı):
- `AltGezinme` 5 sekme gösterir (`bugun`, `isver`, `gorevler`, `soru`, `daha`); `projeler`/`onaylar`/`ortamlar`/`ayarlar` sekmede yok, `daha` sekmesi bu dört ekranda da etkin görünür (`DAHA_EKRANLARI`). Bekleyen onay sayısı `daha` sekmesinde ve `Onaylar` satırında rozet olur.
- Geri tuşu: `git()` her geçişte `history.pushState({ ekran })` yazar, `popstate` bilinmeyen kimliği `bugun`'e düşürür.
- `/paylas`: `main.tsx` açılışta `paylasimMetniniAl` çağırır, adresi `/` yapar ve metni `Uygulama`'ya `paylasilan` olarak verir; ilk ekran `isver` ve `IsTaslagi.kaynak` `'elle'` olur. Service worker `/paylas` gezintisinde paylaşılan metni ağa göndermez; önbellekteki `/index.html`'i (yoksa ağdan `/index.html`) döner (`sw.ts` fetch).
- QR ile gelinirse (`ilkEsleme.qr`) `istemci.baslat()` eşleme bitene dek çağrılmaz.
- `UstBant` şeritleri (kayıt modu, Mac'e ulaşılamadı, eski sürüm uyarısı, bildirim izni) ayrı ekran değildir; ikisi `ayarlar`'a yönlendirir.

## 2. Eşleme (QR + SAS)

```mermaid
sequenceDiagram
  participant M as Mac Masaüstü
  participant H as Host EslemeYoneticisi
  participant R as Röle
  participant T as Cep telefon
  M->>H: mobil.eslemeBaslat
  H->>R: WS esleme.ac (eslemeId, bitis)
  R-->>R: esleme satırı acik
  H-->>M: qrMetni, bitis (5 dk)
  M->>T: QR okutulur, adres parçası e=
  T->>T: eslemeParcasiniAl (parça hemen silinir, köken denetimi)
  T->>T: eslemeBaslat (anahtar üret, katilimOlustur)
  T->>R: POST /v1/esleme/katil
  T->>T: bekleyenEslemeYaz (ayrı yuva)
  R-->>R: esleme katildi, cihaz bekliyor
  R->>H: WS esleme.katilim
  H->>H: katilimAc (mühür, kanıt), sasHesapla, durum sas
  T->>R: GET /v1/esleme/durum (2 sn yoklama)
  M->>H: mobil.eslemeDurum (SAS gösterilir)
  Note over M,T: İki ekranda aynı SAS kodu karşılaştırılır
  M->>H: mobil.eslemeOnayla (sas)
  H->>R: WS esleme.onayla
  H->>R: WS nabiz (bariyer)
  R-->>R: esleme tamam, yeni cihaz etkin, eski cihaz iptal
  R-->>H: nabiz.yanit (bariyer çözülür, hata yok)
  H->>H: cihazEtkinlestir (DB etkin, eskiler iptal)
  T->>R: GET /v1/esleme/durum
  R-->>T: durum etkin
  T->>T: eslemeyeGec (IndexedDB temizlenir, yeni eşleme yazılır)
  alt süre dolumu
    R-->>T: durum suresi_doldu
    T->>T: esleme_suresi_doldu hatası, bekleyen yuva silinir
    H->>H: durum suresi_doldu (5 dk)
  else Mac reddi ya da iptal
    M->>H: mobil.eslemeIptal
    H->>R: WS esleme.reddet
    H->>H: durum iptal
    R-->>T: durum reddedildi
    T->>T: esleme_reddedildi, bekleyen yuva silinir
  end
```

Kaynak: `packages/host/src/mobil/esleme.ts` `EslemeYoneticisi.baslat` `katilim` `onayla` `iptal` `sifirla`, `packages/contracts/src/mobil.ts` (`mobil.eslemeBaslat|eslemeDurum|eslemeOnayla|eslemeIptal`), `packages/role/src/cihaz/esleme.ts` `EslemeServisi` (`ac`, `katil`, `telefonDurumu`, `onayla`, `reddet`), `packages/role/src/ws/yonetici.ts` `#isle`, `packages/mobil-protokol/src/role.ts` `ROLE_YOLLARI`, `apps/cep/src/cekirdek/esleme.ts` `eslemeParcasiniAl` `eslemeBaslat` `eslemeYokla`, `apps/cep/src/cekirdek/idbDepo.ts` `eslemeyeGec`.

Durum kümeleri (üç ayrı yerde, adlar farklıdır):

| Yer | Değerler | Kaynak |
|---|---|---|
| Mac `EslemeDurumu` | `bekliyor`, `sas`, `tamam`, `reddedildi`, `suresi_doldu`, `iptal` | `host/src/mobil/esleme.ts` |
| Röle `esleme.durum` | `acik`, `katildi`, `tamam`, `reddedildi`, `suresi_doldu` | `role/src/cihaz/esleme.ts` |
| Telefonun gördüğü (`GET /v1/esleme/durum`) | `bekliyor`, `etkin`, `reddedildi`, `suresi_doldu` | `cep/src/cekirdek/esleme.ts` `eslemeYokla`; röle `tamam` değerini `etkin` döndürür (`telefonDurumu`) |

Notlar:
- Yeni eşleme SAS onaylanana dek ayrı "bekleyen" yuvada durur (`bekleyenEslemeYaz`); eski eşleme ve yerel kuyruk `eslemeyeGec`'e dek korunur. Kesin hatada (`KESIN_HATALAR`) yalnız bekleyen yuva silinir.
- Röle onayı reddederse Mac yerelde hiçbir şey değiştirmez; kopma/zaman aşımında durum `sas` kalır, yeniden denenebilir (`onayla` yorumu).
- Eski cihazın iptali iki yerde yapılır: röle `etkinlestir` (eski etkinleri `iptal` yapar, bekleyen zarf ve push öğelerini siler) ve Mac `cihazEtkinlestir` (DB'de eskileri `iptal`, `mobil_giden` boşalır). Röle iptal edilen cihazın açık WS bağlantısını `4403` (`WS_KAPANIS.cihazIptal`) ile kapatır; Cep `RoleIstemci` durumu `iptal` olur, `CepIstemcisi` bunu `eslesme: 'iptal'` yapar (şerit: bölüm 1).
- Kayıt modu açılması ya da köprü kapanması süren eşlemeyi düşürür (`sifirla`, `esleme.reddet`).

## 3. Senkron (Cep giden kutusu, röle, Mac)

```mermaid
sequenceDiagram
  participant C as Cep GidenKutusu
  participant D as IndexedDB giden
  participant R as Röle TeslimServisi
  participant G as Mac GelenIsleyici
  participant X as Mac dagiticiKur
  participant MG as Mac GidenKutusu
  C->>D: ekle: zarfOlustur, durum telefonda
  alt WS açık
    C->>R: WS zarf
  else WS yok
    C->>R: POST /v1/zarf (HTTP yedek)
  end
  R->>R: kabul: boyut, şema, imza, zaman, kuyruğa yaz
  R-->>C: alindi (WS) ya da HTTP 2xx
  C->>D: durum rolede
  R->>G: WS zarf (Mac çevrimiçiyse)
  G->>G: ac (şema, cihaz etkin, zarfAc), tekrarDenetle
  G->>G: gelenBaslat (kalıcı), teslim
  G->>R: WS teslim (idler)
  G->>X: isle (tür izin listesi)
  X-->>G: IslemSonucu
  G->>G: gelenBitir (sonuç kalıcı)
  G->>MG: islem.sonuc yükü
  MG->>R: WS zarf (mt)
  R->>C: WS zarf (Cep çevrimiçiyse)
  C->>C: GelenIsleyici.isle: zarfAc, tekrar, macYukUygula
  C->>D: sonucIsle: durum kapandi
  C->>R: WS teslim (zarf kimliği)
  Note over X,MG: Anlık görünümler (bugun, proje, onay, ortam, kayit, oturum) index.ts anliklar ile aynı GidenKutusu üzerinden gider, dagit işlem sonrası tetikler
  alt kopma ve yeniden teslim
    C->>C: 15 sn alindi gelmezse bosalt yeniden gönderir
    R->>R: aynı zarf id gorulduMu, tekrar saklanmaz
    G->>G: aynı islemId kayıtlıysa yeniden yürütülmez, kayıtlı sonuç yinelenir
    MG->>MG: bağlantı açılınca bosalt, süresi geçen düşer
  end
```

Kaynak: `apps/cep/src/cekirdek/gidenKutusu.ts` `GidenKutusu.ekle` `gonder` `alindi` `sonucIsle` `bosalt` `suresiDoldu` `hata` `temizle`, `apps/cep/src/bilesenler/CepIstemcisi.tsx` `cerceve` `httpYokla`, `apps/cep/src/cekirdek/isleyici.ts` `GelenIsleyici`, `packages/role/src/kuyruk/teslim.ts` `TeslimServisi.kabul`, `packages/role/src/ws/yonetici.ts` `#isle`, `packages/host/src/mobil/gelen.ts` `GelenIsleyici.zarf` `parti` `kurtar` `#yurut` `#isleVeBitir`, `packages/host/src/mobil/dagit.ts` `dagiticiKur`, `packages/host/src/mobil/giden.ts` `GidenKutusu.yukGonder` `alindi` `bosalt`, `packages/host/src/mobil/index.ts` `sonucGonder` `cerceve` `canliyaGec`.

Telefon giden kaydı durumları (`GidenKayit.durum`, `gidenKutusu.ts` başlık yorumu): `telefonda` → `rolede` (röle `alindi`) → `kapandi` (Mac `islem.sonuc`); yan dallar `suresi_doldu`, `reddedildi` (kalıcı röle kodu: `gecersiz_istek`, `imza_gecersiz`, `cok_buyuk`, `cihaz_iptal`, `cihaz_yok`, `yetkisiz`). `rolede` yalnız röle kalıcı yazdı demektir; işlendi anlamına yalnız `kapandi` gelir. Fotoğraf parçası (`is.ek`) `telefonda` dışına çıkınca şifreli gövdesi atılır; Mac reddi parçayı `reddedildi` yapar ve aynı `sahip`in bekleyen parçaları düşer; bekleyen fotoğraf baytı `EK_BEKLEYEN_EN_COK` ile sınırlı.

Mac gelen işlem kaydı: `gelenBaslat` ile `isleniyor`, sonra `tamam` / `ret` / `belirsiz`. Açılışta yarım kalan `isleniyor` kayıtlar `depo.yarimKalanlar` ile bulunur; `KURTARILABILIR` türler (`is.gonder`, `hatirlatma.eylem`, `not.tamamla`, `not.ertele`, `push.abone`, `gorev.tamamla`, `gorev.guncelle`, `is.ek`) `kurtar` ile yeniden yürür, diğerleri `belirsiz` sonuçlanır.

Telefon yükü türleri `dagit.ts` içindeki `switch`ten: `is.gonder`, `is.iptal`, `is.ek` (parçalı fotoğraf → Mac ek deposu; `is.gonder`/`is.yanitla` `ekler` alanı taşır; önkoşullu gönderim `GidenKayit.onkosul`: parça i+1 parça i'yi, iş son parçaları bekler), `is.yanitla` (bitmiş telefon işine yanıt → `IsKoprusu.yanitla` → orkestra `gorev.yanitla`; kurtarılmaz), `onay.karar`, `oturum.ac`, `oturum.kapat`, `calistir.iste`, `hatirlatma.eylem`, `not.tamamla`, `not.ertele`, `gorev.tamamla`, `gorev.ekle`, `gorev.guncelle`, `gorev.sil`, `push.abone`, `push.deneme`, `esitle.iste`, `is.durdur` (durdur / durdur ve yönlendir → `isDurdur.ts`; kurtarılmaz). `is.yanitla` masaüstü görevinde `MasaIsleri.yanitla`'ya gider (`gordu` bayat denetimi, ek reddi). Anlık türleri (`AnlikTuru`): `kayit`, `bugun`, `proje`, `onay`, `ortam`, `oturum`, `masa` (`is.liste`), `kota` (`kota.ozet`); son ikisi bayrak arkasında (`is.liste.terminaller` ayrıca `TERMINAL_CEP_GONDER` arkasında).

Google görevleri (`packages/host/src/mobil/gorevler.ts`): Bugün paketinde Google görevi `id` = `g:` + 22 karakter opak özet (kaynak kimliği telefona gitmez), kaynak yazılabilirse (bağlı + yazma izni) `tamamlanabilir: true`; bugün tamamlananlar pakete girmez; Apple görevleri `harici:<i>` ve salt okunur kalır. `gorev.tamamla` {islemId, gorevId} kimliği güncel görevlerden çözer, idempotent ve kurtarılabilir. `gorev.ekle` {islemId, baslik 1..300, vadeGun?} ilk bağlı Google bağlantısının `@default` listesine ekler; Google'da tekrar anahtarı olmadığından kurtarılamaz (yarım kalan ve zaman aşımı/5xx `belirsiz`; kesin red `google_hata`). `gorev_yok` ve `google_yazma_izni` retleri de Bugün paketini tazeler. `gorev.guncelle` {islemId, gorevId, baslik?, not? (≤1000, null/boş temizler), vadeGun? (null temizler), tamamlandi? (false = geri al)} yalnız gönderilen alanları PATCH eder, kurtarılabilir; Mac'teki not telefon sınırından uzunsa not değişikliği `salt_okunur`. `gorev.sil` {islemId, gorevId} kurtarılamaz (ağ hatası `belirsiz`). Bugün paketindeki Google ayrıntısı (`not`, `notUzun`, bugün tamamlananlar `tamamlandi: true`) yalnız `GOREV_AYRINTI_GONDER` (host `mobil/bugun.ts`) açıkken gider; eski Cep strict şeması bu alanları reddeder. Cep: Yapılacaklar'da Google satırına dokununca düzenleme alanı (başlık, not yalnız `notUzun === false` iken, gün, iki adımlı Sil), "Bugün tamamlananlar" bölümünde Geri al. Sonuç kodları: `gorev_yok`, `google_yazma_izni`, `google_hata`, `kasa_kilitli`, `desteklenmiyor`, `gecersiz_yuk`.

Gömülü terminal satırları (28 Kas, bayrak `TERMINAL_CEP_GONDER` in `packages/host/src/mobil/terminalIsleri.ts`, `MASA_ISLERI_GONDER`'a da bağlı): `is.liste` isteğe bağlı `terminaller` dizisi taşır (`TerminalIsiSemasi`, `packages/mobil-protokol/src/masaIs.ts`; ≤ 10 satır, son 24 saat). Satır içeriksizdir: `termId`, `durum` (`calisiyor`, `onayBekliyor`, `bitti`, `kesildi`), `olusturuldu`, `guncellendi`, `hedefTur`, `projeId` (proje hedefinde, hassasiyetten bağımsız; kişisel hedefte yok), `uzaktan` (yalnız canlı satırda; Remote Control açık). Kayıt modunda satır `gizli: true`, yalnız kimlik, durum ve zaman (Mac de Cep `isListeUygula` da maskeler). Terminal baytı, prompt, başlık, konu adı, sessionId ve hesap gitmez. Cep `TerminalSatirlari` durum rozetini, zamanları ve `uzaktan` iken kimliksiz `https://claude.ai/code` "Claude'da aç" bağlantısını çizer. Push (`tur: 'is'`, gövde boş): onay ~30 sn çözülmezse bir kez "<proje>: terminal onay bekliyor", kullanıcı kapatmadığı bitişte "terminal oturumu bitti", açılışta kesilen oturumlar (host çökmesi ya da düzgün kapanış) için tek toplu "Terminal oturumu kesildi"; başlıkta proje adı ya da kişisel konu adı (hassasiyetten bağımsız: telefonu ve Mac'i yalnız kullanıcı kullanıyor, 28 Kas kararı), kayıt modunda push yok (gönderimden hemen önce yeniden denetlenir). Ayrıntı: `docs/harita/terminal.md` §2b.

Terminal meşgul alanları (1 Ara, bayrak `TERMINAL_MESGUL_GONDER = { acik: false }` in `packages/host/src/mobil/terminalIsleri.ts`): canlı ve gizli olmayan satır isteğe bağlı `sonOlay` (son kanca olayı anı), `acikArac {ad, baslangic}` (≥ 60 sn açık en eski araç; `TERMINAL_ARAC_AD_EN_COK` = 40), `sirada` (1..`TERMINAL_SIRADA_EN_COK` = 9; meşgulken yazılmış, işlenmemiş mesaj), `dongu: true` (Stop-kancası döngüsü, yalnız `calisiyor`) ve `teslimSorunu: true` (yazılan mesaj için UserPromptSubmit gelmedi, yalnız `yanitBekliyor`) taşır; şema gizli ve biten satırda beşini de reddeder. Teslim sorununda tek içeriksiz push "<proje>: Claude mesajı almadı". Cep gösterimi (`apps/cep/src/cekirdek/terminalMesgul.ts`, `apps/cep/src/ekranlar/TerminalMesgul.tsx`): rozet `Döngüde` (döngü + calisiyor); satırlar `Döngüde: bir Stop kancası Claude'u yeniden başlatıyor`, `<ad> <süre>'dır sürüyor` (ör. `Bash 40 dk'dır sürüyor`), `Claude meşgul · mesajın sırada (N)` (yanıt beklerken `Mesajın sırada (N)`), 3 dk'dır olay yoksa `Son hareket <süre> önce`; `teslimSorunu` → uyarı şeridi (`role=alert`) `Claude mesajı almadı, ekrana bak.` **Kes ve işlet**: gizli değil, kayıt modu kapalı, `calisiyor`, sırada mesaj var ve (döngü ya da açık araç ≥ 5 dk `KES_ARAC_ESIK_MS`) iken şerit + iki adımlı düğme (4 sn "Emin misin?") → metinsiz `is.durdur` + `kosul` (`kesKosulu`: gördüğü `acikArac.baslangic` ve/veya `dongu`; Mac tur değiştiyse kesmez, "Durum değişti" reddi; host tek Esc; otomatik kesme yok). **Kes ve gönder**: Yanıt kutusunda `calisiyor` ve metin doluyken ikinci iki adımlı düğme → metinli `is.durdur`. Sonucu belli olmayan tüm gönderimler (işlem kimliği → metin) izlenir: `ret|suresi_doldu` olan her birinin metni kutu boşsa geri konur, doluysa uyarıda gösterilir; `belirsiz`de metin geri konmaz, "Mac mesajı yazmış olabilir; yeniden göndermeden önce terminal ekranına bak." uyarısı çıkar (çift gönderim olmasın). Uyarılar `role=alert`, en çok 3, "Uyarıları kapat" ile kalkar; yeni gönderim kutu-dolu uyarıları dışındakileri temizler. Terminal yanıtları ve Kes ve gönder metinleri yerel `Sen: …` kaydı olarak `masa.yanitlar[termId]`'e yazılır (son 5, kayıt modunda `masaMaskele` metni boşaltır, `(gizli)` görünür).

Cep'ten terminale iş (28 Kas, iki bayrak kapalı başlar): `IS_TERMINALE_GONDER` (`packages/host/src/mobil/terminalYonlendirme.ts`) açıkken elle `is.gonder` (çalışansız ya da Claude çalışanı, finans profili değil) gömülü terminale gider, `islem.sonuc.gorevId` = termId; aynı klasörde canlı terminal varsa iş ona yazılır. `is.yanitla`/`is.durdur` `gorevId` termId ise PTY'ye (`dagit.ts`: `mobil_is` → terminal → masa); Mac PIN oturumu istenmez (Kullanıcı, 28 Kas). `IsGonder.kisiselKonu?` (1-120) ile kişisel konu seçilir (`IsVer.tsx` "Kişisel konu" kutusu). `TERMINAL_AYRINTI_GONDER` (`terminalIsleri.ts`) açıkken satır `yanitBekliyor` durumu ve RC oturum `adres`'i taşır (gizli satırda yok); kapalıyken `yanitBekliyor` → `calisiyor`, `adres` gitmez. Cep `TerminalSatirlari`: "Yanıt bekliyor" rozeti, Yanıtla kutusu (`masaYanitla(termId)` → `is.yanitla`), canlı satırda Durdur (`is.durdur`), "Claude'da aç" `adres ?? https://claude.ai/code`; `Gorevler` termId'si satırla eşleşen iş kartını ayrıca çizmez. Yayın sırası: Cep yayınlanıp telefonda yenilenince iki bayrak `true`.

Telefonda canlı terminal ekranı (28 Kas, bayrak `TERMINAL_EKRAN_GONDER`): açık terminal satırında `TerminalEkrani` 2 sn'de bir `terminal.ekran.iste` gönderir (`CepIstemcisi.terminalEkranIste`, işlem kaydı tutmaz); Mac canlı `terminal.ekran` yüküyle (rölede saklanmaz) yanıtlar, `isleyici.ts` onu `TerminalEkranDeposu`'na yazar (önbelleğe değil; kayıt modunda ve eski modRev'de atar). Tuş düğmeleri `terminal.tus` (↑ ↓ ← → Enter Esc Tab 1 2 3 Ctrl-C), "Sonlandır" `terminal.kapat` gönderir. Ayrıntı: `docs/harita/terminal.md`.

Uyanış sırası: Mac uykudayken biriken zarflar `uyanisKuyrugu.ts` ile toplanıp `GelenIsleyici.parti` içinde öncelikle işlenir: kişisel, anlık, `is.iptal`, `is.ek`, iş ve `is.durdur` (gönderen sırasıyla), eşitle (`oncelik`).

## 4. Push

```mermaid
sequenceDiagram
  participant T as Cep sayfa
  participant SW as Service worker
  participant R as Röle
  participant H as Mac PushPlanlayici
  participant PS as Tarayıcı push servisi
  T->>R: GET /v1/vapid
  T->>PS: pushManager.subscribe
  T->>R: POST /v1/push/abone (endpoint)
  T->>H: zarf push.abone (endpoint, p256dh, auth) giden kutusu ile
  H->>H: depo.pushYaz, yenile (zorla)
  H->>H: duzPlanHazirla: ilaç, takvim, yapilacak, vade kaynakları
  Note over H: Kasa kilitliyse plan gönderilmez, röledeki eski plan kalır
  H->>H: pushOgesiSifrele (RFC 8291, nötr metin)
  H->>R: WS push.plan (ogeler, ufukBitis)
  R->>R: planDegistir (cihaz planı atomik değişir)
  loop her 15 sn tik
    R->>R: zamaniGelenler
    R->>PS: Web Push (şifreli)
    PS->>SW: push olayı
  end
  SW->>SW: pushYukuCoz, showNotification
  SW->>SW: kuyruguBosalt (giden kutusu, erteleme)
  alt eylem düğmesi
    SW->>SW: notificationclick: bildirimEylemiIsle (aldim, ertele)
    SW->>R: POST /v1/push/ertele (yalnız ertele, pushId)
    SW->>R: POST /v1/zarf (hatirlatma.eylem)
  else gövde tıklaması
    SW->>T: pencereyiAc
  end
  alt gönderim sonucu
    R->>H: WS push.durum gecersiz_uc (404 ya da 410)
    H->>H: pushSil, plan sıfırla
  else geçici hata
    R->>R: 1, 5, 15 dk sonra yeniden dene, ttl dolunca bırak
  end
  H->>R: WS push.simdi (anlık: iş bitişi, yeni onay, Coolify nöbeti, deneme)
```

Kaynak: `apps/cep/src/cekirdek/push.ts` `pushAbone` `bildirimEylemiIsle` `arkaPlanEsitle`, `apps/cep/src/sw/sw.ts` (olaylar `push`, `notificationclick`, `pushsubscriptionchange`, `sync`), `packages/host/src/mobil/dagit.ts` `push.abone` `push.deneme`, `packages/host/src/mobil/pushPlan.ts` `PushPlanlayici.yenile` `simdi` `duzPlanHazirla` `pushOgesiSifrele` `PUSH_YENILEME_MS`, `packages/host/src/mobil/bugun.ts` `VADE_SAATLI_GONDER` `kirp`, `packages/role/src/push/zamanlayici.ts` `PushZamanlayici.planAl` `simdiAl` `tik` `PUSH_TIK_MS`, `packages/role/src/ws/yonetici.ts` (`push.plan`, `push.simdi`).

Notlar:
- `VADE_SAATLI_GONDER = false` (`packages/host/src/mobil/bugun.ts`): eski Cep'in strict şeması `vadeSaatli` alanını tanımadığı için alan Bugün paketine eklenmez (`kirp`). Yeni Cep yayınlanınca `true` yapılır (CLAUDE.md "Son durum" notu). Bu bayrak yalnız Bugün paketini etkiler; saatli yapılacak push planı `PushKaynaklari.yapilacak` üzerinden ayrı üretilir (`index.ts` kaynağı notların `vadeSaati` alanını doğrudan okur; bayraktan etkilenmez).
- Planın yenilenmesi: başarılı `not.tamamla`, `not.ertele`, `hatirlatma.eylem` ve `push.abone` (`zorla`) sonrası `push.yenile`; köprü tikinde de çağrılır ama plan izi değişmedikçe en çok 6 saatte bir (`PUSH_YENILEME_MS`) gider. Kasa kilitliyse plan gönderilmez (eski plan kalır).
- Metinler her zaman nötr: ilaç adı, doz, takvim başlığı, tutar bildirimde yok.
- Telegram ve ilaç özellikleri askıda (`TELEGRAM_ACIK`, `ILAC_ACIK` = false); ilaç push kaynağı kodda durur.

## 5. IndexedDB depoları (`meanval-cep`, sürüm 1)

Sayfa ve service worker aynı veritabanını `IdbDepo` ile paylaşır. Depo listesi `DEPOLAR` sabitindedir; `giden` deposu `keyPath: 'islemId'`, diğerleri harici anahtarlıdır.

| Depo | Amaç | Yazan / okuyan dosya |
|---|---|---|
| `kv` | Anahtar-değer: `anahtarlar` (cihaz X ve Ed anahtarları), `esleme`, `bekleyenEsleme` yuvası, `sira` (giden zarf sayacı), `kilit`, `pushDurumu`, `kaliciDepolama`, `onbellekAnahtari`, `yoneticiAnahtari` (yönetici Ed25519, çıkarılamaz; yeniden eşlemede korunur, `hepsiniSil` siler), `erteleme:<islemId>` | `cekirdek/idbDepo.ts` (tüm erişim); yazan: `esleme.ts` (eşleme), `gidenKutusu.ts` (`siraArtir`), `kilit.ts`, `anahtarlar.ts` (`onbellekAnahtariYaz`), `kaliciDepolama.ts`, `push.ts` (erteleme), `CepIstemcisi.tsx` ve `sw.ts` (`pushDurumuYaz`) |
| `giden` | Telefonun giden kutusu (`GidenKayit`: `telefonda`, `rolede`, `kapandi`, `suresi_doldu`, `reddedildi`) | `cekirdek/gidenKutusu.ts` (sayfa), `sw/sw.ts` (arka plan boşaltma) |
| `gorulen` | Gelen zarf kimliği için tekrar koruması (`gonderen`, `sira`, `saklaBitis`) | `idbDepo.ts` `tekrar` nesnesi; kullanan: `cekirdek/isleyici.ts` (`tekrarDenetle`, `tekrarKaydet`) |
| `siralar` | `gonderen|sira` → zarf kimliği; aynı sıranın başka kimlikle yeniden kullanımını yakalar | `idbDepo.ts` `tekrar` nesnesi; `cekirdek/isleyici.ts` |
| `adim` | Erteleme adım sayacı (`fireId` → `taban`, `adim`) tek readwrite işlemle artar | `idbDepo.ts` `adimKullan` `ertelemeBaslat`; çağıran `cekirdek/push.ts` (`bildirimEylemiIsle`), `sw/sw.ts` |
| `onbellek` | Şifreli son durum dilimleri (`SifreliKayit`); anahtar `kv.onbellekAnahtari` | `cekirdek/onbellek.ts` `SifreliOnbellek`; yazan `isleyici.ts` (`kaliciDilimYaz`), okuyan `CepIstemcisi.tsx` (`kaliciDurumYukle`) |

Kaynak: `apps/cep/src/cekirdek/idbDepo.ts` `DEPOLAR` `IdbDepo` `eslemeyeGec` `hepsiniSil`, `apps/cep/src/cekirdek/depo.ts` (`CepDepo` arayüzü).

Notlar:
- `eslemeyeGec` tek readwrite işlemde tüm depoları temizler, yalnız `kilit` ayarını korur, sonra yeni `anahtarlar` ve `esleme` yazar. `hepsiniSil` ("Bu cihazı unut") `kilit` dahil her depoyu boşaltır.
- `gorulen`/`siralar` temizliği `tekrar.temizle(simdi)` ile `saklaBitis` geçince yapılır.
- Depo eklemek ya da `DB_SURUMU` yükseltmek `idbAc` içindeki `onupgradeneeded` döngüsünü değiştirir; mevcut kullanıcı verisi için taşıma yazılmadıkça sürüm 1 sabit kalır.

## Dosyalar (`apps/cep/src`)

Ekran dosyaları ekran kimliğiyle eşleşir (bölüm 1); diğer ekranlar ve çekirdek dosyalar için bölüm 1-5 kaynak satırlarına bak.

Mac tarafı onay kartları: `packages/host/src/mobil/onaylar.ts`; jeton deposu `packages/host/src/telegram/onayJetonu.ts` ve kart kurucuları `packages/host/src/telegram/onayKartlari.ts` Telegram askıda olsa da Cep onaylarında etkindir (jeton eylemden önce tüketilir; bkz. `host-dosyalar.md`).

| Dosya | Ne yapar |
|---|---|
| `apps/cep/src/ekranlar/Bugun.tsx` | `bugun`: açılış ekranı, eylemler, hatırlatma, rutinler, takvim, vadeler |
| `apps/cep/src/ekranlar/Yapilacaklar.tsx` | Bugün > Yapılacaklar: yerel öğe (Yaptım, Yarına), Google görevi (Tamamla, dokununca düzenle/sil), Bugün tamamlananlar (Geri al), ortak `id:revizyon` kilidi |
| `apps/cep/src/ekranlar/IsVer.tsx` | `isver`: Mac'e iş verme formu, soru yanıtından ön dolu onay kartı |
| `apps/cep/src/ekranlar/Soru.tsx` | `soru`: röle üzerinden soru-cevap, yanıt altında kaynak etiketi (Mac · Claude / Gemini / Claude API) ve "Mac'e iş ver" kartı; Mac çevrimiçiyse API bütçesi bitse de giriş açık |
| `apps/cep/src/ekranlar/Onaylar.tsx` | `onaylar`: onay kartları, Onayla/Reddet (Mac PIN'i istenmez) |
| `apps/cep/src/ekranlar/Ayarlar.tsx` | `ayarlar`: eşleme durumu, kilit, bildirim izni, eşitle, cihazı unut |
| `apps/cep/src/bilesenler/GorevEkleFormu.tsx` | Bugün: Google görevi ekleme formu (`gorevEkle`), işlem rozeti |
| `apps/cep/src/bilesenler/GorevDuzenleFormu.tsx` | Bugün: Google görevi düzenleme alanı (`degisenAlanlar` yalnız değişen alanlar → `gorevGuncelle`), iki adımlı Sil (`gorevSil`) |
| `apps/cep/src/ekranlar/bugunYardimci.ts` | `bugun` ekranının saf yardımcıları (gruplama, etiket, sınıfa göre `metin` gizleme) |
| `apps/cep/src/ekranlar/Esleme.tsx` | Eşleme ekranı: QR katılımı, SAS gösterimi, masaüstü onayı bekleme |
| `apps/cep/src/ekranlar/Kilit.tsx` | Kilit ekranı: ekran içi tuş takımı + PIN noktaları (4. rakamda otomatik doğrulama) ya da WebAuthn; 6 saatte bir sorulur |
| `apps/cep/src/ekranlar/KilitKur.tsx` | Eşlemeden sonra zorunlu uygulama kilidi kurulumu |
| `apps/cep/src/bilesenler/Ikon.tsx` | Satır içi çizgi ikonları (masaüstü ikonundan türetilmiş) |
| `apps/cep/src/bilesenler/PinOturumu.tsx` | Mac PIN oturumu açma (`oturum.ac`); oturumlu telefon işi plan onayını atlar, onay kartları oturum istemez |
| `apps/cep/src/bilesenler/FotoEkleyici.tsx` | Fotoğraf ekleyici: galeri + kamera girdisi, data: önizleme, kaldır (İş ver ve yanıt kutusu) |
| `apps/cep/src/cekirdek/foto.ts` | Fotoğrafı telefonda 1600 px JPEG'e yeniden kodlar (EXIF/GPS düşer), data: önizleme |
| `apps/cep/src/cekirdek/fotoGonder.ts` | Fotoğrafı `is.ek` parçalarına böler, önkoşullu giden kutusu kaydı ve ilerleme |
| `apps/cep/src/cekirdek/roleIstemci.ts` | Röle istemcisi: imzalı HTTP ve WS (el sıkışma, nabız, geri çekilme) |
| `apps/cep/src/cekirdek/soru.ts` | Soru SSE akışı (`kaynak` olayı, `kaynakEtiketi`), iptal, "ÖNERİLEN İŞ:" ayıklama, günlük bütçe |
| `apps/cep/src/ekranlar/Projeler.tsx` | `projeler`: arama, durum, son iş, yeni işe geçiş ve iki adımlı ÇALIŞTIR (PIN oturumu gerekmez) |
| `apps/cep/src/ekranlar/Gorevler.tsx` | `gorevler`: telefondan verilen işlerin kartları (süren üstte, bitenler katlanır "Bitenler (N)" bölümünde, toplu "Bitenleri temizle" yalnız telefonda), durum zinciri, yalnız Mac'e ulaşmamış işte kuyruktan iptal (gorevId'li süren işte Durdur), bitmiş işe yanıt (terminal işinde aynı terminalde devam; kart Mac'in yeni `is.durum`'uyla yeniden açılır), biten işte Baştan yeniden gönder ve Listeden kaldır |
| `apps/cep/src/cekirdek/terminalKartlari.ts` | Terminale giden telefon işinin kartı (`IsKarti.terminal`): durum `is.liste` terminal satırından (`calisiyor`/`onayBekliyor`/`bitti`/`kesildi`); listeden düşen süren kart `bitti` + `terminal_kapandi`; `is.durum` almamış, 10 dk'dan eski `mac_aldi` kartı da kapanır |
| `apps/cep/src/ekranlar/MasaIsleri.tsx` | `gorevler` içinde Masaüstü bölümü (`is.liste`): durum, olay akışı, sonuç, `YalinDurdur`, durdur ve yönlendir ve yanıt PIN'siz, `TerminaleTasi` ("Terminalde yeni görev ver": süren işi durdurur, `is.gonder` ile terminale) |
| `apps/cep/src/ekranlar/TerminalSatirlari.tsx` | `gorevler` Masaüstü bölümünde gömülü terminal satırları (`is.liste.terminaller`): durum rozeti (`yanitBekliyor`, `Döngüde` dahil), zamanlar, `uzaktan` iken "Claude'da aç" (`adres` ya da `https://claude.ai/code`), canlı ekran, meşgul satırları, Yanıtla (Kes ve gönder, bekleyen tüm gönderimlerin takibi, reddedilen metni geri koyma, belirsizde uyarı, yerel `Sen:` kaydı), Durdur ve Sonlandır; gizli satır içeriksiz |
| `apps/cep/src/cekirdek/terminalMesgul.ts` | Saf terminal meşgul gösterim kuralları: `sureMetni`, `mesgulSatirlari`, `kesOnerilir`, `kesKosulu` (`KES_ARAC_ESIK_MS`, `SON_OLAY_GOSTER_MS`) |
| `apps/cep/src/ekranlar/TerminalMesgul.tsx` | Terminal satırında meşgul durum satırları, teslim sorunu şeridi ve iki adımlı "Kes ve işlet" (metinsiz, koşullu `is.durdur`) |
| `apps/cep/src/ekranlar/TerminalEkrani.tsx` | Canlı terminal ekranı: satır açık (`useSatirAcik`), sayfa görünür ve Mac bağlıyken 2 sn'de bir `terminal.ekran.iste`; monospace `<pre>`, tuş düğmeleri (`terminal.tus`) |
| `apps/cep/src/ekranlar/TerminalSonlandir.tsx` | İki adımlı "Sonlandır" (4 sn "Emin misin?", `confirm()` yok) → `terminal.kapat` |
| `apps/cep/src/cekirdek/terminalEkran.ts` | `TerminalEkranDeposu`: gelen canlı `terminal.ekran` yükleri termId başına yalnız bellekte; kayıt modu açılınca ve "unut"ta silinir |
| `apps/cep/src/cekirdek/masaIsleri.ts` | Masa durumu: `isListeUygula` (kayıt modunda içeriksiz), `masaOlayEkle`, `masaYanitiEkle` (terminal `Sen:` kaydı dahil), `masaGorduAlani` (`is.yanitla.gordu`), `masaMaskele` |
| `apps/cep/src/cekirdek/derinBag.ts` | Bildirimden derin bağlantı: izinli ekran kümesi + `gorevId` deseni (açık yönlendirme yok) |
| `apps/cep/src/bilesenler/KotaOzeti.tsx` | Kota özeti (`kota.ozet`): hesap sırası, sağlık, pencere kullanımı, sıfırlanma, limit bitişi |
| `apps/cep/src/bilesenler/SoruSecimi.tsx` | Ajanın seçenekli sorusu: seçenek düğmeleri (telefon ve masaüstü işinde ortak), `secimDegistir` |
| `apps/cep/src/ekranlar/Ortamlar.tsx` | `ortamlar`: Coolify uygulamalarının sağlık özeti (salt okunur) |
| `apps/cep/src/bilesenler/Rozet.tsx` | Durum rozeti, şerit, iş/sonuç etiketleri (ikon + metin), tek işlem durumu `IslemDurumu` |
| `apps/cep/src/cekirdek/anahtarlar.ts` | Telefon anahtarları: X25519 + Ed25519 ve önbellek AES-GCM (çıkarılamaz) |
| `apps/cep/src/cekirdek/yonetici.ts` | Yönetici (root) istekleri: `yonetici.liste` uygulanışı ve seçiciler (yalnız bellek, kayıt modunda boş), parmak izi eşleşmesi |
| `apps/cep/src/cekirdek/yoneticiAnahtari.ts` | Yönetici onay anahtarı: yalnız bu iş için çıkarılamaz Ed25519 (`kv.yoneticiAnahtari`), parmak izi, imza |
| `apps/cep/src/cekirdek/yoneticiGonder.ts` | Onay/ret: yerel PIN/WebAuthn → istek denetimi (bitiş, yasak karakter) → özetleri ekrandaki metinden hesaplar → imza → `yonetici.karar`; `yonetici.anahtar` gönderimi |
| `apps/cep/src/cekirdek/yukGonderici.ts` | Telefon yükü gönderici (`CepIstemcisi.tsx`'ten taşındı): iş kartı ya da işlem kaydı açar, giden kutusuna yazar |
| `apps/cep/src/ekranlar/YoneticiKartlari.tsx` | Onaylar'daki yönetici kartları: komut kısaltmasız `<pre>`, cwd, isteyen, rozetler, geri sayım, iki adımlı onay, çıktının son 20 satırı; kayıt modunda çizilmez |
| `apps/cep/src/ekranlar/YoneticiAyari.tsx` | Ayarlar > Yönetici: Mac kurulum durumu, anahtar üret/gönder/sil, parmak izi eşleşmesi |
| `apps/cep/src/cekirdek/kilit.ts` | Uygulama kilidi: WebAuthn platform doğrulayıcısı, yoksa 4 haneli PIN (PBKDF2); `KilitAyari.sonAcilis` + `kilitGerekliMi` (6 saat) |

## Cep'te bir şey değiştirirken

- Mac ile Cep arasındaki her yük `packages/mobil-protokol/src/yukler.ts` içinde `strictObject` şemasıdır. Alan eklemek her iki taraftaki şemayı ve `packages/mobil-protokol/test/semalar.test.ts` testlerini birlikte değiştirir.
- Eski Cep sürümü uyumu: telefondaki PWA service worker önbelleğinden eski sürümle çalışabilir; eski strict şema yeni alanı görünce bütün paketi reddeder. Bu yüzden yeni alan için yayın sırası: önce Cep yayınlanır, sonra Mac tarafı alanı gönderir (örnek: `VADE_SAATLI_GONDER` ve `kirp` in `packages/host/src/mobil/bugun.ts`; `TERMINAL_CEP_GONDER` in `packages/host/src/mobil/terminalIsleri.ts`: Cep yayınlanıp telefonda yenilenince `true`; aynı dosyada `TERMINAL_MESGUL_GONDER` meşgul alanları için aynı sırayla açılır).
- Mac eski sürüm bilgisi gönderirse Cep `modRevUyarisiVarMi` ile Ayarlar'a yönlendiren uyarı gösterir (`apps/cep/src/bilesenler/Kabuk.tsx`, `apps/cep/src/cekirdek/durum.ts`).
- Zarf bitiş (TTL) kuralı `packages/mobil-protokol/src/ttl.ts`, yük sınıfı `TUR_SINIFI` (`yukler.ts`); Cep (`zarfBitisi`) ve Mac (`zarfAc` `ttlSiniri`) aynı kuralı kullanır.
- Yeni telefon yükü türü: `yukler.ts` şeması, `TUR_SINIFI`, Mac `dagit.ts` `switch`i, gerekiyorsa `KURTARILABILIR` (`gelen.ts`), Cep tarafı `CepIstemcisi.tsx` gönderici metodu.
- Yeni Mac yükü türü: şema, Cep `macYukUygula` (`cekirdek/durum.ts`) ve `modRev` davranışı; `GelenIsleyici` bilinmeyen/eski `modRev` yükünü atar.
- Yeni ekran: `EkranAdi` (`bilesenler/CepBaglami.tsx`), `EKRANLAR` ve `Ekran` anahtarı (`Uygulama.tsx`), `SEKMELER` ya da `DahaFazla.OGELER`, `DAHA_EKRANLARI`; bu dosyanın bölüm 1 diyagramı.
- Service worker (`sw/sw.ts`) kendi `tsconfig.sw.json` ile derlenir; sayfa ve worker aynı IndexedDB'yi paylaştığı için `idbDepo.ts` değişikliği ikisini de etkiler. `giden` yazımı `navigator.locks` (`meanval-cep-giden`) ile sıralanır.
- Eşleme, kilit ya da `idbDepo.ts` değişince `apps/cep/test/` altındaki `esleme`, `kilit`, `gidenKutusu`, `sw`, `isleyici` testlerine bak; test yardımcıları `sahte.ts` ve `swSahte.ts`.
- Kapılar: `pnpm --filter @ofis/cep typecheck|test` ve değişen alana göre `pnpm --filter @ofis/mobil-protokol test`, `pnpm --filter @ofis/role test`, `pnpm --filter @ofis/host test`.
