# Mini Pomodoro · YBST

YBST Uygulama ve Platform Geliştirme ekibinin ortak çalışma platformu. YBST, YKS ve LGS odaları ayrı sayaç, sohbet ve geçmiş tutar. Bireysel çalışma ekranında öğrenciler kendi odak ve mola sayaçlarını başlatabilir.

| Yol | İşlev |
| --- | --- |
| / | YBST odası, ortak sayaç, sohbet ve oturum sonuçları |
| /yks | TYT, AYT ve YDT ders seçimi ile ortak çalışma |
| /lgs | Sözel ve sayısal ders seçimi ile ortak çalışma |
| /bireysel | Kişisel odak, mola, isteğe bağlı sesli uyarı ve günlük ilerleme |
| /admin | Oda seçimi, sayaç, oturum ve katılım görünürlüğü yönetimi |
| /gecmis | Kişisel süre grafikleri ve seçilen odanın son 12 ortak oturumu |
| /program?room=yks veya /program?room=lgs | Kişisel günlük ve haftalık çalışma programı |
| /api/room | Ortak oda durumu ve oda işlemleri |

Her ortak oturumda 200 kişilik katılım sınırı vardır. YKS ve LGS odalarında takma ad ve ders seçimiyle katılım sağlanır. Katılımcı isterse kısa bir hedef ekler. Takma adlar katılım anında, seçilen dersler ve hedefler oturum bitince görünür. Yönetici, geçerli ve arşivlenmiş oturumlardaki katılımları gizleyebilir veya yeniden gösterebilir. [ÖSYM YKS kılavuzu](https://www.osym.gov.tr/2026yuksekogretim-kurumlari-sinavi-yks-kilavuzu) · [MEB LGS uygulama kılavuzu](https://www.meb.gov.tr/meb_iys_dosyalar/2026_04/03170012_LGS_Basvuru_ve_Uygulama_Kilavuzu_2026_.pdf)

Bireysel sayaç, seçilen süreler ve tamamlanan turlar tarayıcıda saklanır. Sekme veya tarayıcı arka plana geçtiğinde sayaç durur. Geri döndüğünde **Devam et** düğmesi kaldığın süreden başlatır. Yalnızca tamamlanan odak süreleri günlük ilerlemeye eklenir. Günler ve ortak oturum tarihleri Türkiye saatine göre gösterilir. [Bireysel sayaç kodu](public/assets/solo.js)

Yönetim panelinde oda hazırlık durumundayken **Süreyi elle ayarla** alanına 1–120 arasında bir dakika değeri gir. **Süreyi kaydet** düğmesi ortak sayaçta hazırlık süresini günceller. **Oturumu başlat** düğmesi alandaki süreyle geri sayımı başlatır.

### Oda sohbeti

YBST, YKS ve LGS ziyaretçileri kendi odalarının son 60 mesajını görebilir. İlk mesajda takma ad seçilir veya odadaki mevcut takma ad kullanılır. Mesajlar 280 karakterle sınırlıdır. Yönetici, paneldeki oda sohbetinden mesaj gizleyebilir ve yeniden görünür yapabilir. [Sohbet kuralları](server/chat.js)

### Ortak sayaçta otomatik duraklatma

Ortak sayaç, başlatan veya devam ettiren yönetici sekmesi arka plana geçince duraklar. Yönetici platformun sayfalarını aynı sekmede gezebilir ve yönetim panelindeki **Devam et** düğmesiyle duraklatılan oturumu sürdürebilir. Tarayıcı arka plana geçişi algılar, yönetici sekmesi ortak odaya duraklatma isteğini gönderir. [Tarayıcı görünürlük olayı](https://developer.mozilla.org/en-US/docs/Web/API/Document/visibilitychange_event)

### Kişisel geçmiş ve program

Kişisel geçmiş, oda ve dönem seçerek günlük, haftalık, aylık ve yıllık odak ve mola sürelerine bakmayı sağlar. Çizgi grafiğinde zaman dilimleri, halka grafiğinin ortasında dönem toplamı yer alır. YKS ve LGS odalarında ders filtresi ve ders bazlı süre tablosu vardır. Yeni kayıtlar, etkin ortak odadaki odak süresinden ve ders seçilerek kullanılan bireysel odak ve mola sayaçlarından oluşturulur. Ayrıntılı kayıtlar ve planlar kullanılan tarayıcıda saklanır.

YKS ve LGS odasındaki **Kişisel çalışma alanın** bölümünden program açılır. Tarihi, saati, dersi ve süreyi seçerek kayıt ekleyebilir, kaydı her hafta tekrarlatabilirsin. YKS programındaki **TYT** ve **AYT** görünümleri ayrı düzenlenir. **Birlikte** görünümü iki programı aynı takvimde gösterir.

### Hedef süre ve katılım

Yönetici, oda hazırlık durumundayken **Hedef süre** alanına oturum süresine kadar bir dakika değeri girer. 0, hedefi kapatır. Oturum başladıktan sonra panel katılımcıların etkin oda süresini gösterir. Yönetici hedefin altında bulunan kişiyi o oturumdan çıkarabilir veya katılımı geri alabilir. Arka planda geçirilen süre ölçümün dışında kalır. Çıkarma kaydı aynı oturumdaki katılımı ve sohbete erişimi durdurur.

## Bileşenler

- Tarayıcı, seçilen odanın durumunu aynı kaynaktan periyodik olarak alır ve sayacı sunucunun bitiş zamanına göre çizer. [Tarayıcı kodu](public/assets/app.js)
- Vercel Function, istek gövdesini ve kaynağını kontrol eder, çerezleri doğrular ve oda işlemlerini yürütür. [API](api/room.js)
- Oturum durum makinesi, geçerli sayaç geçişlerini, katılım kurallarını ve hedeflerin ne zaman görünür olacağını belirler. [Oda kuralları](server/room.js)
- Özel Vercel Blob deposu her odanın durumunu ve arşivini ayrı kaydeder. API güncel veriyi okur ve ETag koşuluyla yazar. Başka bir istek bu sırada değişiklik yaptıysa yeni durumu okuyup işlemi tekrar dener. [Depolama kodu](server/store.js) · [Vercel Blob koşullu yazma](https://vercel.com/docs/vercel-blob#conditional-writes) · [Tutarlı okuma](https://vercel.com/changelog/vercel-blob-now-supports-consistent-reads-on-private-storage)

## Kimlik doğrulama ve istek akışı

1. **Odayı açma.** Tarayıcı GET /api/room isteği gönderir. API mevcut katılımcı çerezini doğrular, ilk ziyarette rastgele bir kimlik üretir ve imzalı bir çerez verir. Katılımcılar görünen adla girer, ayrıca hesap açmaları gerekmez. API seçilen odanın mevcut turunu ve ziyaretçinin kendi kaydını döndürür. YKS ve LGS odaları room sorgu parametresiyle seçilir.
2. **Katılma ve düzenleme.** Tarayıcı ad, odak hedefi ve güncel tur kimliğiyle POST /api/room isteği gönderir. Sunucu kişi kimliğini doğrulanmış çerezden alır ve aynı tarayıcının kaydını günceller. Sınav odalarında sunucu ders seçimini doğrular ve telefon, e-posta veya bağlantı biçimindeki girişleri reddeder. Tur bitene kadar başkalarının dersleri ve hedefleri yalnızca yetkili yönetim panelinde görünür.
3. **Yönetici girişi.** /admin sayfası parolayı HTTPS üzerinden gönderir. Sunucu parolanın özetini, ortam değişkenindeki parolanın özetiyle sabit zamanlı karşılaştırır. Doğrulama başarılı olursa 8 saatlik yönetici çerezi verir. Bir istemcinin 10 dakikadaki altıncı hatalı denemesinden sonra gelen hatalı denemeler 429 alır. Depoya IP adresi yerine anahtarlı özeti yazılır.
4. **Sayaç ve sonuçlar.** Sunucu her sayaç değişikliğinde yönetici çerezinin imzasını, rolünü ve son kullanma tarihini kontrol eder. POST istekleri aynı kaynaktan, JSON biçiminde gelmelidir. Başlatınca sunucu bir bitiş zamanı kaydeder. Süre dolduğunda sonraki GET yanıtı sonuçları açar. Yönetici yeni bir oturum açtığında tamamlanan oturum arşive taşınır. Gizlenen kayıtların oda ve geçmiş yanıtlarında görünürlüğü kaldırılır.

[API giriş noktası](api/room.js) · [Çerez doğrulaması ve kaynak kontrolü](server/security.js) · [Oda durumları](server/room.js)

### Parola, çerez ve depolama anahtarı

| Değer | Kullanım |
| --- | --- |
| ADMIN_PASSWORD | Tek yönetici hesabının 16–128 karakterlik parolası. Vercel projesinde yalnızca sunucu ortamına eklenir. |
| SESSION_SECRET | En az 32 karakterlik bağımsız rastgele imzalama anahtarı. Yönetici ve katılımcı imzaları farklı anahtarlarla üretilir. |
| BLOB_READ_WRITE_TOKEN | Özel Blob deposuna sunucu erişimi sağlayan anahtar. Depo projeye bağlanınca Vercel tarafından atanır. |
| Katılımcı çerezi | HMAC-SHA-256 imzalı, 30 gün geçerli. Rastgele kişi kimliği ve kayıttan sonra son odanın anahtarı ile görünen adı taşır. |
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
