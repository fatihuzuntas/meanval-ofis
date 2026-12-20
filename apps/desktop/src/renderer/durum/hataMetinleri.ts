// Host hata ve neden kodlarının Türkçe karşılıkları. Bilinmeyen kodda host mesajı gösterilir.

const HATA_METINLERI: Readonly<Record<string, string>> = {
  calistir_plan_degisti:
    'Başlatma planı onaydan sonra değişti (komut, klasör ya da paket betikleri); yürütülmedi. Planı yeniden gözden geçir.',
  calistir_hedef_bilinmiyor:
    'Compose hedefi bilinmiyor: süreç arka planda (up -d) başlatılmış ve kaydında hedef yok; proje klasöründe docker compose stop ile durdur.',
  takma_ad_dogrulanamadi:
    "Klasör aynı repoya ait görünüyor ama uzak adres SSH takma adı kullandığı için GitHub'a gittiği doğrulanamadı; başka bir klasör adıyla klonla.",
  gecersiz_alan: 'Geçerli bir alan adı girin.',
  alan_var: 'Bu alan adı zaten izleniyor.',
  alan_yok: 'Alan adı bulunamadı.',
  alan_siniri: 'İzlenen alan adı sınırına ulaşıldı.',
  uzaktan_istek_yok: 'İstek bulunamadı ya da süresi doldu.',
  uzaktan_plan_yok: 'Bu isteğin onaylanabilir bir planı yok; yalnız reddedilebilir.',
  uzaktan_kapali: 'Proje telefondan başlatmaya artık açık değil.',
  kalibrasyon_gerekli: 'Önce tarifede kalibrasyonu tamamlayın.',
  kalibrasyon_eksik: 'Kalibrasyon alanlarını tamamlayın.',
  katalog_onerisi_yok: 'Katalog önerisi bulunamadı; yeniden hazırlayın.',
  aciliyet_tanimsiz: 'Tarifede aciliyet çarpanı tanımlı değil.',
  bakim_kapsaminda: 'Bu iş bakım kapsamında.',
  proposal_installments_exist: 'Teklifin zaten bağlı taksitleri var; eşitleyin.',
  proposal_not_accepted: 'Teklif henüz kabul edilmedi.',
  installment_total_mismatch: 'Taksit toplamı teklif bedeliyle uyuşmuyor.',
  kart_bayat: 'Kart değişti; yeniden açıp gözden geçirin.',
  fatura_uygun_degil: 'Bu alacak için fatura kartı açılamıyor; müşteri ve fatura durumunu kontrol edin.',
  invoice_no_conflict: 'Bu belge numarası zaten kullanılıyor.',
  invoice_ettn_conflict: 'Bu ETTN zaten kullanılıyor.',
  invoice_not_found: 'Fatura bulunamadı; eşitleyin.',
  payment_invoice_exempt: 'Alacak fatura muafiyetinde.',
  payment_not_exempt: 'Alacak artık muaf değil.',
  invoice_already_cancelled: 'Fatura zaten iptal edilmiş.',
  payment_customer_mismatch: 'Alacaklar aynı müşteriye ait değil.',
  invoice_currency_mismatch: 'Alacak para birimleri uyuşmuyor.',
  invoice_date_out_of_range: 'Fatura tarihi geçerli aralıkta değil.',
  invoice_not_draft: 'Fatura artık taslak değil; eşitleyip yeniden deneyin.',
  payment_already_invoiced: 'Alacak başka bir faturaya bağlı.',
  invoice_total_mismatch: 'Fatura toplamı alacaklarla uyuşmuyor.',
  yansima_eski: 'Müşteri yansıması eski; önce eşitleyin.',
  makbuz_bekliyor: 'Yazım sonucu belirsiz; makbuzu alın.',
  taslak_eksik: 'Taslak eksik; gerekli alanları tamamlayın.',
  musteri_yok: 'Müşteri yansımada bulunamadı.',
  google_yazma_izni: 'Görev yazmak için Google bağlantısını yenileyin.',
  google_gorev_yok: "Görev Google'da bulunamadı; liste yenilendi.",
  google_kota: 'Google istek sınırına ulaşıldı; biraz sonra yeniden deneyin.',
  salt_okunur: 'Bu görev salt okunur.',
  mesaj_desteklenmiyor: 'Bu koşuya ara mesaj iletilemiyor; "Durdur ve yönlendir"i kullan.',
  kosu_aktif_degil: 'Koşu bitti; aşağıdan yanıt yaz.',
  kosu_mesgul: 'Koşu şu an mesaj alamıyor (başlıyor ya da önceki yönlendirme işleniyor); birazdan yeniden dene.',
  bilinmeyen_metod: 'Host bu işlemi tanımıyor; uygulama ile host sürümleri uyumsuz olabilir.',
  terminal_yok: 'Terminal artık açık değil; listeden sürdürebilirsin.',
  yanit_bayat: 'Kayıt modu değişti. İşlemi yeniden dene.',
  pty_yok: 'Terminal açılamadı: Claude CLI ya da terminal bileşeni bulunamadı.',
  guven_reddi: "Claude bu klasöre güvenilmediği için açılmadı. Tekrar aç ve güven sorusunda 'Yes, I trust' seç.",
  gecmis_okunamadi: 'Bu klasörün CLI oturum geçmişi okunamadı.',
  ek_gecersiz: 'Görsel terminale eklenemedi.',
  ek_hazir_degil: 'Görsel henüz yüklenmedi; birazdan yeniden dene.',
  ek_kullanildi: 'Bu görsel zaten terminale eklendi.',
  ilan_kapali: 'İş ilanı takibi kapalı.',
  chrome_yok: 'İş taraması için Chrome ile eşlenmiş bir Claude hesabı gerekiyor.',
  chrome_mesgul: 'Chrome başka bir oturumda kullanılıyor. Oturum kapanınca yeniden deneyin.',
  tarama_suruyor: 'Bir iş taraması zaten sürüyor.',
  proje_var: 'Bu proje kimliği zaten kayıtlı.',
  onay_kapali: 'Bekleyen onay bulunamadı ya da kapandı.',
  proje_yaml_yazilamadi: 'ofis.yaml yazılamadı; diskte onay bekleyen dış düzenleme olabilir.',
  proje_yaml_yuklenemedi: 'Yazılan yapılandırma doğrulanamadı.',
  disk_dolu: 'Disk dolu (5 GB altı): yeni terminal ve görev açılmıyor. Yer açın.',
  bellek_kritik: 'Bellek kritik: yeni terminal açılmadı. Onaylayarak yine de açabilirsiniz.',
};

/** Kodun Türkçe metni; tanımlı değilse undefined. */
export function hataKoduMetni(kod: string): string | undefined {
  return Object.hasOwn(HATA_METINLERI, kod) ? HATA_METINLERI[kod] : undefined;
}

/** Klonla-çalıştır çakışma nedenleri. */
export const KLON_CAKISMA_METINLERI = {
  baska_repo: 'Klasör başka bir repoya ait.',
  gitsiz: 'Klasör var ama git deposu değil.',
  dosya: 'Aynı adda bir dosya var.',
  takma_ad_dogrulanamadi: HATA_METINLERI['takma_ad_dogrulanamadi'] ?? '',
} as const;
