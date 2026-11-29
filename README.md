# Mini Pomodoro · YBST

YBST Uygulama ve Platform Geliştirme ekibinin ortak odak odası. Katılımcılar görünen adlarını ve hedeflerini yazar. Yönetici ortak sayacı yönetir. Oturum bittiğinde odak konuları oda ekranında ve oturum geçmişinde görünür.

| Yol | İşlev |
| --- | --- |
| / | Ortak sayaç, katılım ve oturum sonuçları |
| /admin | Yönetici girişi, süre seçimi, başlatma, duraklatma, devam etme, bitirme ve yeni oturum açma |
| /gecmis | Tamamlanan son 12 oturum |
| /api/room | Ortak oda durumu ve yetkilendirilmiş işlemler |

Her oturum en çok 200 kişinin katılımını destekler. Katılımcı adları odaya katılınca, hedefler ise sayaç bittiğinde herkese açılır. Tarihler Türkiye saatiyle gösterilir.

## Bileşenler

- Tarayıcı, oda durumunu aynı kaynaktan periyodik olarak alır ve sayacı sunucunun bitiş zamanına göre çizer. [Tarayıcı kodu](public/assets/app.js)
- Vercel Function, istek gövdesini ve kaynağını kontrol eder, çerezleri doğrular ve oda işlemlerini yürütür. [API](api/room.js)
- Oturum durum makinesi, geçerli sayaç geçişlerini, katılım kurallarını ve hedeflerin ne zaman görünür olacağını belirler. [Oda kuralları](server/room.js)
- Özel Vercel Blob deposu odayı ve arşivi saklar. API güncel veriyi okur ve ETag koşuluyla yazar. Başka bir istek bu sırada değişiklik yaptıysa yeni durumu okuyup işlemi tekrar dener. [Depolama kodu](server/store.js) · [Vercel Blob koşullu yazma](https://vercel.com/docs/vercel-blob#conditional-writes) · [Tutarlı okuma](https://vercel.com/changelog/vercel-blob-now-supports-consistent-reads-on-private-storage)

## Kimlik doğrulama ve istek akışı

1. **Odayı açma.** Tarayıcı GET /api/room isteği gönderir. API mevcut katılımcı çerezini doğrular, ilk ziyarette rastgele bir kimlik üretir ve imzalı bir çerez verir. Katılımcılar görünen adla girer, ayrıca hesap açmaları gerekmez. API mevcut turu ve ziyaretçinin kendi kaydını döndürür.
2. **Katılma ve düzenleme.** Tarayıcı ad, odak hedefi ve güncel tur kimliğiyle POST /api/room isteği gönderir. Sunucu kişi kimliğini doğrulanmış çerezden alır ve aynı tarayıcının kaydını günceller. Tur bitene kadar başkalarının hedefleri API yanıtından çıkarılır.
3. **Yönetici girişi.** /admin sayfası parolayı HTTPS üzerinden gönderir. Sunucu parolanın özetini, ortam değişkenindeki parolanın özetiyle sabit zamanlı karşılaştırır. Doğrulama başarılı olursa 8 saatlik yönetici çerezi verir. Bir istemcinin 10 dakikadaki altıncı hatalı denemesinden sonra gelen hatalı denemeler 429 alır. Depoya IP adresi yerine anahtarlı özeti yazılır.
4. **Sayaç ve sonuçlar.** Sunucu her sayaç değişikliğinde yönetici çerezinin imzasını, rolünü ve son kullanma tarihini kontrol eder. POST istekleri aynı kaynaktan, JSON biçiminde gelmelidir. Başlatınca sunucu bir bitiş zamanı kaydeder. Süre dolduğunda sonraki GET yanıtı sonuçları açar. Yönetici, yeni bir oturum açtığında tamamlanan oturum arşive taşınır.

[API giriş noktası](api/room.js) · [Çerez doğrulaması ve kaynak kontrolü](server/security.js) · [Oda durumları](server/room.js)

### Parola, çerez ve depolama anahtarı

| Değer | Kullanım |
| --- | --- |
| ADMIN_PASSWORD | Tek yönetici hesabının 16–128 karakterlik parolası. Vercel projesinde yalnızca sunucu ortamına eklenir. |
| SESSION_SECRET | En az 32 karakterlik bağımsız rastgele imzalama anahtarı. Yönetici ve katılımcı imzaları farklı anahtarlarla üretilir. |
| BLOB_READ_WRITE_TOKEN | Özel Blob deposuna sunucu erişimi sağlayan anahtar. Depo projeye bağlanınca Vercel tarafından atanır. |
| Katılımcı çerezi | HMAC-SHA-256 imzalı, 30 gün geçerli. Rastgele kişi kimliği ve kayıttan sonra görünen adı taşır. |
| Yönetici çerezi | HMAC-SHA-256 imzalı, 8 saat geçerli. Ayrı rol ve imzalama anahtarı kullanır. |

Çerezler HttpOnly ve SameSite=Lax olarak ayarlanır. Vercel’de Secure ve __Host- öneki de kullanılır. API yanıtları tarayıcı önbelleğine kaydedilmez. Çıkış yapmak tarayıcıdaki yönetici çerezini siler. Parola değiştirilip yeni dağıtım yapıldığında eski yönetici çerezleri yeni dağıtımda geçersiz olur. SESSION_SECRET değişirse iki tür çerez de geçersiz olur.

[İmzalama ve doğrulama kodu](server/security.js) · [Vercel ortam değişkenleri](https://vercel.com/docs/environment-variables)

## Yerelde çalıştırma

Node.js 24 ile bağımlılıkları kur ve uygulamayı aç.

```sh
npm ci
npm start
```

[http://localhost:3100](http://localhost:3100) adresinde oda açılır. Yönetici girişi için git tarafından yok sayılan .env.local dosyasına kendi ADMIN_PASSWORD ve SESSION_SECRET değerlerini ekle, ardından sunucuyu yeniden başlat. Yerel sunucu, oda verisini .data/ içinde saklar ve yerel önizleme için gerekirse geçici bir imzalama anahtarı üretir. Sunucu tarafında testleri çalıştırmak için npm test kullan.

## Vercel’e dağıtım

1. GitHub deposunu Vercel projesine içe aktar. Proje kökünü seç ve **Other** framework ayarını kullan. Statik dosyalar public/ dizininden sunulur, api/room.js bir Node.js Function olarak çalışır.
2. Projeye **Private** bir Blob deposu bağla. Production ortamında BLOB_READ_WRITE_TOKEN değişkeninin eklendiğini kontrol et.
3. Production için benzersiz ADMIN_PASSWORD ve ayrı bir rastgele SESSION_SECRET tanımla. Parolanın bir kopyasını kendi parola yöneticinde saklayacaksan iki değişkeni de Vercel’de Secret olarak ekleyebilirsin.
4. Üretim dağıtımını başlat. Ana adresi katılımcılarla paylaş. Yönetici girişi aynı alan adının /admin yolunda.

[Vercel proje yapılandırması](vercel.json) · [GitHub’dan dağıtım](https://vercel.com/docs/git/vercel-for-github) · [Özel Blob deposu](https://vercel.com/docs/vercel-blob/private-storage)

Yazı tipi lisansları [licenses/](licenses) dizininde bulunur.
