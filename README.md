# IELTS Başvuru Doldurma & Sniper Eklentisi

Chrome Manifest V3 uyumlu, yerel çalışan, yüksek hızlı **IELTS Auto-Filler & Sniper** tarayıcı eklentisi.

## Özellikler
- **Aç/Kapat Kontrolü:** Popup üzerinden tek anahtarla aktif/pasif edilir; açıkken form sayfalarını otomatik doldurur.
- **Sniper Modu (600ms varsayılan):** Form veya yeni tarih (`Hedef Tarih` filtresiyle örn. `2 Ocak, 3 Ocak`) henüz açılmadıysa sayfayı seçilen milisaniye aralığında (boş bırakılırsa otomatik 600ms) yeniler. **Açılış Saati** girilirse sadece açılıştan 2 sn önce başlar.
- **Bilkent → IDP Akışı:** `prep.bilkent.edu.tr` üzerindeki `"Kayıt İçin"` linklerini tercih edilen saate göre sırayla dener; IDP'de `"couldn't find any matching test sessions"` uyarısı çıkarsa hata vermeden geri dönüp diğer saati/seansı dener.
- **+18 Yaş Engeli Geçme:** Modal buton, satır içi onay kutucuğu (`checkbox`), `radio` veya `select` şeklindeki +18 doğrulamalarını otomatik geçer.
- **Çoklu Alan & IDP Özel Alanları:** Çoklu Ad/Soyad kutuları (`First Name(s)`, `Given Name`, `Family Name`), **Uyruk (`Nationality` → `Turkey`)**, **Belge Türü (`Passport` / `National ID Card`)**, **Kimlik / Pasaport Son Geçerlilik Tarihi (`Expiry Date`)**, **Bilkent ID** ve **Seans Seçim Stratejisi** (`Sonlara Doğru Seç`, `En Son Seansı Seç`, `2. Seansı Seç`, `İlk Seansı Seç`) desteklenir.
- **Güvenlik Kilidi:** Doldurulan alanları açık yeşil (`#d4edda`), boş kalan alanları kırmızı çerçeve (`#dc3545`) ile işaretler; kullanıcı düzenlemelerinin üzerine yazmaz ve **Submit** butonuna asla otomatik basmaz.

## Kurulum (Chrome)
1. Bu depoyu indirin veya klonlayın.
2. Chrome'da `chrome://extensions/` adresine gidin.
3. Sağ üstten **Geliştirici modu (Developer mode)** seçeneğini açın.
4. **Paketlenmemiş öğe yükle (Load unpacked)** diyerek proje klasörünü seçin.
