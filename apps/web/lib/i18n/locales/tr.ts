import type { TranslationKey } from "./en";

export const tr: Record<TranslationKey, string> = {
  "common.appTagline": "Makinenizdeki sohbetler için bir kontrol odası.",
  "common.noCloudAccount": "Bulut hesabı yok.",
  "common.noTelemetry": "Telemetri yok.",
  "common.yourServer": "Sunucunuz.",
  "common.cancel": "İptal",
  "common.close": "Kapat",
  "common.tryAgain": "Tekrar deneyin",
  "common.language": "Dil",
  "common.suggestBetterTranslation": "Daha iyi bir çeviri önerin",
  "common.currentText": "Geçerli metin",
  "common.suggestedTranslation": "Önerilen çeviri",
  "common.openGitHubIssue": "GitHub sorun kaydı aç",
  "common.githubIssueNote":
    "Bu, önceden doldurulmuş bir GitHub sorun kaydı açar. Orada gönderene kadar hiçbir şey gönderilmez.",

  "auth.signIn": "Giriş yapın",
  "auth.signInLede": "Bu ppipac sunucusu için hesap parolasını kullanın.",
  "auth.username": "Kullanıcı adı",
  "auth.password": "Parola",
  "auth.confirmPassword": "Parolayı onaylayın",
  "auth.signingIn": "Giriş yapılıyor…",
  "auth.createAccount": "Hesap oluştur",
  "auth.createAccountLede":
    "Bu hesap bir bulut hizmetinde değil, ppipac sunucunuzda yaşar.",
  "auth.newHere": "Yeni misiniz?",
  "auth.alreadyHaveAccount": "Zaten bir hesabınız var mı?",
  "auth.registrationClosed": "Kayıt kapalı",
  "auth.registrationClosedLede":
    "Bu ppipac sunucusu şu anda yeni hesap kabul etmiyor.",
  "auth.registrationClosedHint":
    "Mevcut hesaplar yine de giriş yapabilir. Sahibi, sınırı Ayarlar'dan yükseltebilir veya kaldırabilir.",
  "auth.goToSignIn": "Giriş sayfasına git",
  "auth.unlock": "Kilidi aç",
  "auth.unlocking": "Kilit açılıyor…",
  "auth.unlockLede":
    "{username} için kasa kilitli. Mesajları okumak ve göndermek için kilidi açın.",
  "auth.vaultPin": "Kasa PIN kodu",
  "auth.accountPassword": "Hesap parolası",
  "auth.pinHint":
    "PIN kodunuz bu cihazdan asla ayrılmaz. Mesajlarınızı koruyan anahtarı türetir.",
  "auth.passwordHint":
    "Hesap parolanız bu cihazdan asla ayrılmaz. Mesajlarınızı koruyan anahtarı türetir.",
  "auth.notYou": "Siz değil misiniz? Çıkış yapın",
  "auth.signOut": "Çıkış yap",
  "auth.signOutAndStartAgain": "Çıkış yapıp baştan başlayın",
  "auth.noVault":
    "Bu sekmede kilidi açılacak şifreli kasa yok. Sunucudan getirmek için tekrar giriş yapın.",
  "auth.lockNote":
    "Sunucu, kasa anahtarını yalnızca kasa açıkken bellekte tutar ve boşta kalma süresi dolduğunda bırakır.",
  "auth.setupTitle": "ppipac kurulumu",
  "auth.setupLede":
    "Bu sunucuda henüz hesap yok. Kurulumu tamamlamak için sahip hesabını oluşturun.",
  "auth.publicDomain": "Genel alan adı",
  "auth.maxUsers": "En fazla kullanıcı",
  "auth.maxUsersPlaceholder": "Sınırsız",
  "auth.ownerAccount": "Sahip hesabı",
  "auth.setupCheckFailed":
    "Sunucunun zaten kurulu olup olmadığını denetlemek için sunucuya ulaşılamadı. Yine de deneyebilirsiniz.",
  "auth.serverSection": "Bu sunucu",
  "auth.serverSectionHint":
    "İnsanların sunucuya ulaştığı adres ve kabul ettiği hesap sayısı.",
  "auth.publicDomainHint":
    "İnsanların bu sunucuya ulaşmak için kullandığı adres. Genellikle tarayıcınızdaki adres.",
  "auth.maxUsersHint":
    "İsteğe bağlı. Sınırsız hesap için boş bırakın veya 0 yazın; ilk hesap sahiptir ve bunu daha sonra değiştirebilir.",
  "auth.ownerAccountHint":
    "Giriş yapmak için bir parola kullanın. Şifrelenmiş kasa aynı parolayla sarılır, bu nedenle ayrı bir PIN yoktur.",
  "auth.passwordMin": "En az 8 karakter.",
  "auth.finishSetupHint":
    "Bu sayfa sunucunun zaten kurulu olduğunu söylüyorsa, birisi kurulumu önce tamamlamıştır. Bunun yerine o hesapla giriş yapın.",
  "auth.creatingOwnerAccount": "Sahip hesabı oluşturuluyor…",
  "auth.finishSetup": "Kurulumu tamamla",
  "auth.creatingOwner": "Sahip ve kasa oluşturuluyor…",
  "auth.creatingAccount": "Hesabınız oluşturuluyor…",
  "auth.creatingVault": "Kasanız oluşturuluyor…",
  "auth.passwordMinError": "En az 8 karakterden oluşan bir parola kullanın.",
  "auth.passwordsDontMatch": "Parolalar eşleşmiyor.",
  "auth.usernameTaken":
    "Bu kullanıcı adı bu sunucuda zaten alınmış. Bunun yerine giriş yapın.",
  "auth.usernameHint":
    "3–64 karakter. Harfler, sayılar, nokta, tire ve alt çizgi.",
  "auth.encryptedModeNote":
    "Mesajlar durağan halde şifrelenir. Hesap parolanız kasanın kilidini açar; ayrı bir PIN yoktur.",
  "auth.plainModeNote":
    "Bu hesap mesajları şifrelemeden saklar. Sunucu dosyalarına erişimi olan herkes bunları okuyabilir.",
  "auth.signInAgainVault": "Kasanızı getirmek için tekrar giriş yapın.",
  "auth.noVaultInTab": "Bu sekmede kilidi açılacak kasa yok. Tekrar giriş yapın.",
  "auth.wrongPin": "Bu PIN kodu kasanın kilidini açmadı.",
  "auth.unreadableVault": "Saklanan kasa okunamadı.",
  "auth.serverRejectedKey":
    "Sunucu, açılan anahtarı reddetti. PIN kodunu denetleyip tekrar deneyin.",
  "auth.autoUnlockFailed":
    "Hesap oluşturuldu ancak kasanın kilidi otomatik olarak açılmadı. PIN kodunuzla kilidi açın.",
  "auth.lockNotConfirmed":
    "Bu cihazda kilitlendi ancak sunucu kilidi doğrulamadı. Bağlantıyı denetleyin.",
  "auth.missingCredentials": "Kullanıcı adınızı ve parolanızı girin.",
  "auth.accountUnavailable": "Bu hesap şu anda açılamıyor.",
  "auth.serverNoAnswer":
    "Sunucu yanıt vermedi. Adresi denetleyip tekrar deneyin.",
  "auth.changeServer": "Sunucu adresini değiştir",
  "common.show": "Göster",
  "common.hide": "Gizle",
  "auth.badCredentials": "Kullanıcı adı veya parola eşleşmedi.",
  "auth.genericError": "Bu işe yaramadı. Tekrar deneyin.",
  "auth.sessionEnded": "Oturumunuz sona erdi. Tekrar giriş yapın.",
  "auth.vaultLockedNotice":
    "Kasa kilitli. Mesajları okumak ve göndermek için kilidi açın.",
  "auth.serverUnreachable":
    "Sunucuya ulaşılamıyor. Son oturumunuz gösteriliyor; işlemler sunucu geri geldiğinde yeniden denenecek.",
  "auth.checkingServer": "Bu sunucu denetleniyor…",
  "auth.alreadySetUp":
    "Bu sunucu zaten kurulu. Giriş sayfasına yönlendiriliyorsunuz…",
  "auth.storageQuestion": "Bu sunucunun mesajları nasıl saklayacağını seçin.",
  "auth.storageExplain":
    "Şifreli mod, saklanan içeriği korur. Düz mod içeriği şifrelemeden saklar.",
  "auth.storageEncryptedAtRest": "Durağan halde şifreli",
  "auth.storageEncryptedHint":
    "Hesap parolanız anahtarı bu cihazda türetir. Ayrı bir PIN yoktur ve unutursanız kurtarma yoktur.",
  "auth.storagePlainOption": "Düz, şifresiz",
  "auth.storagePlainHint":
    "Sunucu dosyalarını okuyabilen herkes mesajlarınızı okuyabilir. Hiçbir şey kilitli değildir.",
  "auth.storageHeading": "Depolama",
  "auth.encrypted": "Şifreli",
  "auth.plain": "Düz",

  "nav.conversations": "Sohbetler",
  "nav.sources": "Kaynaklar",
  "nav.later": "Daha sonra",
  "nav.settings": "Ayarlar",
  "nav.search": "Ara",
  "nav.lockNow": "Şimdi kilitle",
  "nav.logOut": "Çıkış yap",
  "nav.saved": "Kaydedilen mesajlar",
  "nav.scheduled": "Zamanlanmış mesajlar ve hatırlatıcılar",

  "chat.unread": "{count} okunmamış",
  "chat.searchPlaceholder": "Sohbetlerde ara",
  "chat.searchAllMessages": "Tüm mesajlarda ara",
  "chat.newDirect": "Yeni ppipac mesajı",
  "chat.directHint": "Bu sunucudaki başka bir hesabın kullanıcı adını girin. Mesajlar bu örnekte kalır ve yalnızca metindir.",
  "chat.directPlaceholder": "kullanıcı adı",
  "chat.directStart": "Aç",
  "chat.directStarting": "Açılıyor…",
  "chat.directFailed": "Sohbet açılamadı.",
  "chat.filterAll": "Tümü",
  "chat.filterUnread": "Okunmamış",
  "chat.filterSnoozed": "Ertelenmiş",
  "chat.filterArchived": "Arşivlenmiş",
  "chat.allAccounts": "Tüm hesaplar",
  "chat.filterByAccount": "Hesaba göre filtrele",
  "chat.filterBySource": "Kaynağa göre filtrele",
  "chat.loading": "Sohbetler yükleniyor",
  "chat.serverUnreachableTitle": "Sunucuya ulaşılamıyor.",
  "chat.loadFailedTitle": "Sohbetler yüklenemedi.",
  "chat.serverUnreachableBody":
    "ppipac sunucusunun çalıştığından emin olun, ardından tekrar deneyin.",
  "chat.noChatsTitle": "Henüz sohbet yok.",
  "chat.noChatsBody":
    "WhatsApp, Telegram, Discord, Slack, Matrix, Instagram veya Facebook bağlayın. Her kaynak burada kendi rozetiyle görünür.",
  "chat.connectSource": "Kaynak bağla",
  "chat.nothingUnread": "Okunmamış bir şey yok.",
  "chat.nothingArchived": "Arşivlenmiş bir şey yok.",
  "chat.nothingSnoozed": "Ertelenmiş bir şey yok.",
  "chat.noMatches": "Eşleşen sohbet yok.",
  "chat.nothingUnreadBody":
    "Bu filtredeki tüm sohbetler okundu.",
  "chat.nothingArchivedBody":
    "Arşivlenen sohbetler, arşivden çıkarana kadar burada kalır.",
  "chat.nothingSnoozedBody":
    "Ayrıntılarından bir sohbeti erteleyerek buraya yerleştirin.",
  "chat.noMatchesBody": "Burada “{query}” ile eşleşen bir şey yok.",
  "chat.clearFilters": "Aramayı ve filtreleri temizle",
  "chat.archived": "Arşivlendi",
  "chat.muted": "Sessize alındı",
  "chat.snoozedUntil": "{time} tarihine kadar ertelendi",
  "chat.unsnooze": "Ertelemeyi kaldır",
  "chat.filterStarred": "Yıldızlı",
  "chat.nothingStarred": "Yıldızlı sohbet yok.",
  "chat.nothingStarredBody":
    "Ayrıntılarından bir sohbeti yıldızlayın. Yıldızlar bu cihaza özeldir.",
  "chat.clearSearch": "Aramayı temizle",
  "chat.snoozeTitle": "Sohbeti ertele",
  "chat.snoozeHint": "{title} gelen kutusundan çıkar ve zamanı geldiğinde geri döner.",

  "composer.writeMessage": "Mesaj yazın",
  "composer.editMessage": "Mesajı düzenle",
  "composer.messageText": "Mesaj metni",
  "composer.editMessageText": "Mesaj metnini düzenle",
  "composer.sendMessage": "Mesaj gönder",
  "composer.saveEdit": "Düzenlemeyi kaydet",
  "composer.cancelReply": "Yanıtı iptal et",
  "composer.cancelEdit": "Düzenlemeyi iptal et",
  "composer.removeAttachment": "Eki kaldır",
  "composer.attachFile": "Fotoğraf, dosya veya sesli not ekle",
  "composer.attach": "Ekle",
  "composer.voiceNote": "Sesli not",
  "composer.recordVoiceNote": "Sesli not kaydet",
  "composer.recording": "Kaydediliyor",
  "composer.recordingHint": "Şimdi konuşun. Eklemek için durdurun, ardından gönderin.",
  "composer.stopRecording": "Durdur",
  "composer.cancelRecording": "Kaydı at",
  "composer.recordingUnsupported": "Bu tarayıcı ses kaydedemiyor. Bunun yerine bir ses dosyası ekleyin.",
  "composer.recordingEmpty": "Hiçbir şey kaydedilmedi. Tekrar deneyin.",
  "composer.micDenied": "Mikrofon erişimi reddedildi. Tarayıcıda izin verin ve tekrar deneyin.",
  "composer.recordingFailed": "Mikrofon başlatılamadı.",
  "composer.sticker": "Çıkartma",
  "composer.poll": "Anket",
  "composer.messageNotScheduled": "Mesaj zamanlanmadı. Tekrar deneyin.",
  "composer.attachVoice": "Sesli not ekle",
  "composer.sendLater": "Daha sonra gönder",
  "composer.editNotSaved": "Düzenleme kaydedilmedi.",
  "composer.attachFailed":
    "Ek yüklenemedi. Hâlâ ekli; tekrar deneyin.",
  "composer.messageNotSent": "Mesaj gönderilmedi. Tekrar deneyin.",

  "settings.title": "Ayarlar",
  "settings.lede":
    "Bu sunucu için hesap, depolama ve kontrol odası durumu.",
  "settings.account": "Hesap",
  "settings.storageMode": "Depolama modu",
  "settings.accountCreated": "Hesap oluşturuldu",
  "settings.accountId": "Hesap kimliği",
  "settings.sessionNote":
    "Oturum belirteci bu sekmenin sessionStorage alanında yaşar ve sekme kapandığında unutulur.",
  "settings.storageAndEncryption": "Depolama ve şifreleme",
  "settings.vaultAndLock": "Kasa ve kilitleme davranışı",
  "settings.sourcesAndAccounts": "Kaynaklar ve hesaplar",
  "settings.openSourcesPage": "Kaynaklar sayfasını aç",
  "settings.dangerZone": "Tehlikeli bölge",
  "settings.logoutBody":
    "Çıkış yapmak oturum belirtecini iptal eder ve kasayı kilitler. Mesajlar sunucuda kalır.",
  "settings.logoutTitle": "Çıkış yapılsın mı?",
  "settings.logoutDescription":
    "Bu, sunucudaki oturum belirtecini iptal eder ve bu sekmeden siler.",
  "settings.logoutDetail":
    "Mesajlar sunucuda kalır ve kasa kilitlenir. Geri dönmek için parolanızla giriş yapıp kilidi tekrar açın.",
  "settings.language": "Dil",
  "settings.languageLede":
    "Bu tarayıcı için dili seçin. Seçim bu cihazda saklanır.",
  "settings.interfaceLanguage": "Arayüz dili",
  "settings.languageHint":
    "Çeviriler topluluk tarafından sürdürülür. Eksik metinler İngilizceye döner.",

  "settings.preferences.title": "Tercihler",
  "settings.preferences.lede":
    "Bu hesap için gizlilik, arşiv, medya, mesajlaşma ve bildirim varsayılanları. Değişiklikler siz yaptıkça sunucuya kaydedilir.",

  "settings.encryptedNote1":
    "Mesajlar ve medya, kasa parolanızdan türetilen bir anahtarla durağan halde şifrelenir. Sunucu, WhatsApp ile eşitleyebilmek için kasa açıkken anahtarı bellekte tutar ve boşta kalma süresi dolduğunda veya siz kilitlediğinizde bırakır.",
  "settings.encryptedNote2":
    "Bu, durağan veri şifrelemesidir. Kasa açıkken sunucu, eşitlemek için mesaj içeriğini okuyabilir. Sunucuyu kilitli tutan bir sistem farklı bir anahtar tasarımı gerektirir.",
  "settings.encryptedNote3":
    "Kasayı çalan herkes zayıf bir parolayı çevrimdışı tahmin edebilir. Daha uzun bir parola veya ilgisiz birkaç kelime daha güvenlidir.",
  "settings.noPasswordRecovery":
    "Parola kurtarma yoktur. Parolayı kaybetmek şifrelenmiş içeriği kaybetmektir.",
  "settings.plainTitle":
    "Bu hesap mesajları şifrelemeden saklar.",
  "settings.plainBody":
    "Sunucu dosyalarını veya yedeklerini okuyabilen herkes mesajlarınızı ve medyanızı okuyabilir. Bu, kayıt sırasında açıkça seçilmiştir; bir yedek seçenek değildir.",
  "settings.vaultLockedBody":
    "Kasa kilitli. Parolanızla kilidi açana kadar okuma ve gönderme kullanılamaz.",
  "settings.vaultUnlockedBody":
    "Kasa açık. Kilitlemek sunucunun anahtarını hemen bırakır; bekleyen içerik bir sonraki kilit açmaya kadar okunamaz hale gelir.",
  "settings.vaultPlainBody":
    "Düz mod hesapları her zaman açıktır. Bırakılacak bir kasa anahtarı yoktur.",
  "settings.autoLockNote":
    "Bu kadar dakika etkinlik olmadığında kasa sunucuda ve web, mobil ve masaüstü istemcilerinde kilitlenir. 0, boşta kilidini kapatır; kilitle düğmesi yine de hemen kilitler.",
  "settings.legalAndSource": "Yasal ve kaynak",
  "settings.legalBody":
    "Bu belgeler, bu örneği çalıştıran kişi için şablonlardır. Hukuki tavsiye değildir. Operatör, iletişim bilgilerini ve burada dağıtılan tam sürümün kaynak bağlantısını doldurmalıdır.",
  "settings.dangerTitle": "Tehlikeli bölge",
  "settings.dangerBody":
    "Çıkış yapmak oturum belirtecini iptal eder ve kasayı kilitler. Mesajlar sunucuda kalır. Hesap silme bu sürümde yoktur ve bu sayfa aksini iddia etmez.",
  "settings.logOut": "Çıkış yap",

  "prefs.group.privacy": "Gizlilik",
  "prefs.group.archive": "Arşiv",
  "prefs.group.media": "Medya",
  "prefs.group.messaging": "Mesajlaşma",
  "prefs.group.notifications": "Bildirimler",
  "prefs.group.system": "Sistem",

  "prefs.privacy.read_receipts": "Okundu bilgileri",
  "prefs.privacy.whatsapp_read_receipts": "WhatsApp'a okundu bilgisi gönder",
  "prefs.privacy.typing_indicators": "Yazma göstergeleri",
  "prefs.privacy.incognito": "Gizli mod",
  "prefs.archive.keep_deleted": "Silinen mesajları tut",
  "prefs.archive.keep_view_once": "Açılan tek seferlik medyayı tut",
  "prefs.archive.confirm_reveal": "Göstermeden önce onayla",
  "prefs.media.auto_download": "Medyayı otomatik indir",
  "prefs.media.save_to_device": "Medyayı cihaza kaydet",
  "prefs.messaging.send_voice_notes": "Sesli not gönder",
  "prefs.messaging.local_polls": "Yerel anketler",
  "prefs.messaging.scheduler": "Mesaj zamanlayıcı",
  "prefs.messaging.rules": "Mesaj kuralları",
  "prefs.messaging.gen_z_mode": "Gen Z modu",
  "prefs.notifications.mode": "Bana şunlar için bildirim gönder",
  "prefs.notifications.sound": "Bildirim sesi",
  "prefs.notifications.vibration": "Titreşim",
  "prefs.system.auto_lock_minutes": "Otomatik kilitleme süresi",
  "prefs.system.auto_update": "Otomatik güncellemeler",
  "prefs.system.update_channel": "Güncelleme kanalı",

  "prefs.privacy.incognito.hint":
    "Gizli mod kapatılana kadar okundu bilgileri ve yazma göstergeleri herkes için kapalı kalır.",
  "prefs.archive.keep_deleted.hint":
    "Silinen mesajlar kaybolmak yerine arşivde kalır.",
  "prefs.archive.keep_view_once.hint":
    "Tek seferlik medyanın bir kopyasını açıldıktan sonra tutar.",
  "prefs.archive.confirm_reveal.hint":
    "Silinen bir mesaj veya tek seferlik medya gösterilmeden önce sorar.",
  "prefs.media.auto_download.hint":
    "Medyanın Wi-Fi, mobil veri üzerinden otomatik indirilip indirilmeyeceği veya hiç indirilmeyeceği.",
  "prefs.system.auto_lock_minutes.hint":
    "Kasa kilitlenmeden önceki hareketsizlik dakikaları. 0, otomatik kilitlemeyi devre dışı bırakır.",

  "prefs.option.never": "Asla",
  "prefs.option.wifi": "Yalnızca Wi-Fi",
  "prefs.option.always": "Her zaman",
  "prefs.option.all": "Her şey",
  "prefs.option.mentions": "Yalnızca bahsetmeler",
  "prefs.option.none": "Hiçbir şey",
  "prefs.option.stable": "Kararlı",
  "prefs.option.beta": "Beta",

  "prefs.incognitoNote":
    "Gizli mod açık, bu yüzden okundu bilgileri ve yazma göstergeleri duraklatıldı.",
  "prefs.loading": "Tercihler yükleniyor…",
  "prefs.loadFailed": "Tercihler yüklenemedi.",
  "prefs.pendingNote":
    "Soluk ayarlar hesabınıza zaten kaydedildi; uygulama 0.5.0 sürümünde uygulamaya başlayacak.",
  "prefs.saveFailed": "Bu değişiklik kaydedilmedi. Tekrar deneyin.",

  "feedback.title": "Daha iyi bir çeviri önerin",
  "feedback.description":
    "Geçerli metin ve öneriniz bir GitHub sorun kaydına gider. Orada gönderene kadar hiçbir şey gönderilmez.",
  "feedback.key": "Çeviri anahtarı",
  "feedback.suggestedPlaceholder": "Daha iyi bir ifade yazın (isteğe bağlı)",
  "feedback.open": "GitHub sorun kaydı aç",
  "feedback.note": "Telemetri yok. Bağlantı yalnızca GitHub'ı açar.",

  "connections.mode": "Giriş modu",
  "connections.modeBot": "Bot / entegrasyon",
  "connections.modeUser": "Kendi hesabınız",
  "connections.modeBotHint": "Bir bot olarak davranır. Yalnızca eklendiği sohbetler görünür.",
  "connections.modeUserHint": "Sizin gibi davranır ve hesabınızın gördüklerini görür, Beeper gibi.",
  "connections.modeUnavailable": "Kendi hesabınız bu kaynak için henüz kullanılamıyor. Bir bot veya API belirteci kullanın.",
  "connections.unofficialWarning": "Bu, resmî olmayan bir API kullanır. Haber verilmeden bozulabilir ve platform hesabı sınırlayabilir veya yasaklayabilir.",
  "connections.unofficialAcknowledge": "Bunun bozulabileceğini veya hesabın yasaklanabileceğini anlıyorum.",
  "connections.acknowledgeRequired": "Bağlanmadan önce riski anladığınızı onaylayın.",
  "connections.login.title": "Girişi tamamla",
  "connections.login.pending": "Hesap kaydedildi. Girişi şimdi tamamlayın veya iptal edip daha sonra yeniden bağlanın.",
  "connections.login.sendCode": "Kod gönder",
  "connections.login.sendingCode": "Kod gönderiliyor…",
  "connections.login.code": "Giriş kodu",
  "connections.login.codeHint": "Telegram'ın {phone} numarasına gönderdiği kodu girin.",
  "connections.login.verify": "Doğrula",
  "connections.login.verifying": "Doğrulanıyor…",
  "connections.login.password": "İki adımlı parola",
  "connections.login.passwordHint": "İki adımlı doğrulama açık. Bu hesabın parolasını girin.",
  "connections.login.connected": "Giriş yapıldı. Köprü başlatılıyor.",
  "connections.login.failed": "Giriş başarısız. Kodu denetleyip tekrar deneyin.",
  "connections.login.codeInvalid": "Bu kod kabul edilmedi. Tekrar deneyin.",
  "connections.login.notSupported": "Bu kaynak etkileşimli kod kullanmaz. Doğru kimlik bilgileriyle yeniden bağlayın.",
  "connections.login.retry": "Yeni kod gönder",
  "connections.login.cancel": "Girişi iptal et",
  "connections.login.abandoned": "Hesap kaydedildi. Giriş tamamlanmadı; hazır olduğunuzda yeniden bağlanın.",
  "appearance.scheme": "Açık veya koyu",

  "settings.appearance.title": "Görünüm",
  "settings.appearance.lede":
    "Tüm kabuk için bir renk modu — kenar çubuğu, listeler, balonlar, mesaj yazma alanı. İlk boyamadan önce bu tarayıcıda kaydedilir, böylece titreme olmaz.",
  "settings.sound.title": "Ses",
  "settings.sound.lede":
    "ppipac, uygulama açıkken başka bir sohbete mesaj geldiğinde kısa bir bip çalabilir.",
  "settings.sound.toggle": "Bildirimler için ses çal",
  "settings.sound.hint":
    "Sessize alınmış sohbetler ve Bildirimler'deki “Bana şunlar için bildirim gönder” ayarı yine geçerlidir. Kendi mesajlarınız ve açık sohbet sessiz kalır.",
  "settings.sound.preview": "Önizle",

  "poll.multipleChoice": "Çoktan seçmeli",
  "poll.singleChoice": "Tek seçim",
  "poll.votesOne": "{count} oy",
  "poll.votesMany": "{count} oy",
  "poll.anonymous": "Anonim",
  "poll.closes": "{time} tarihinde kapanır",
  "poll.soon": "yakında",
  "poll.statusClosed": "Kapandı",
  "poll.statusExpired": "Süresi doldu",
  "poll.statusNative": "Kaynak anketi",
  "poll.statusLocal": "Yerel anket",
  "poll.options": "Anket seçenekleri",
  "poll.anonymousVotes": "Anonim oylar",
  "poll.andMore": "ve {count} tane daha",
  "poll.voted": "Oy verdiniz. İkinci bir oy kabul edilmez.",
  "poll.yourVote": "Oyunuz",
  "poll.resultsOnly": "Yalnızca sonuçlar",
  "poll.vote": "Oy ver",
  "poll.recording": "Oy kaydediliyor…",
  "poll.close": "Anketi kapat",
  "poll.closing": "Kapatılıyor…",
  "poll.closed": "Oylama kapandı.",
  "poll.countsPartial": "bu cihazdaki sayımlar",
  "poll.hintClosed": "Bu anket kapandı. Toplamlar sohbette saklanır.",
  "poll.hintExpired": "Bu anketin süresi doldu. Toplamlar sohbette saklanır.",
  "poll.hintNative":
    "Bu anket {source} üzerinde yaşıyor. Oylama buradan yapılabilir ve eşleştirilmiş hesabınız olarak gönderilir.",
  "poll.hintNativeReadOnly":
    "Bu anket {source} üzerinde yaşıyor. Oylama orada yapılır; ppipac aldığı toplamları gösterir.",
  "poll.hintLocal":
    "Bu yerel bir anket. ppipac oyları sunucunuzda sayar ve sonucu sohbete gönderir.",
  "poll.voteFailed": "Oy kaydedilmedi. Tekrar deneyin.",
  "poll.closeFailed": "Anket kapatılmadı. Tekrar deneyin.",
  "poll.closeTitle": "Bu anket kapatılsın mı?",
  "poll.closeDescription":
    "Başka oy kabul edilmez. Toplamlar sohbette kalır.",
  "poll.closeNativeNote":
    "ppipac, API'nin izin verdiği yerde {source} kaynağından anketi kapatmasını ister. Ağ reddederse anket açık kalır.",
  "poll.closeLocalNote":
    "Yerel anket kapanır ve sonucu sohbete normal bir mesaj olarak gönderilir.",

  "pollComposer.title": "Anket oluştur",
  "pollComposer.create": "Anket oluştur",
  "pollComposer.creating": "Anket oluşturuluyor…",
  "pollComposer.question": "Soru",
  "pollComposer.questionHint":
    "Tek cümle. Sohbetteki herkes bunu görür.",
  "pollComposer.questionPlaceholder": "Nerede buluşalım?",
  "pollComposer.options": "Seçenekler ({count}/{max})",
  "pollComposer.option": "Seçenek {number}",
  "pollComposer.removeOption": "{number} seçeneğini kaldır",
  "pollComposer.addOption": "Seçenek ekle",
  "pollComposer.limits":
    "En az {min}, en fazla {max}. Yinelenen seçenekler reddedilir.",
  "pollComposer.multiple": "Birden fazla seçime izin ver",
  "pollComposer.multipleHint": "Her oy veren birkaç seçenek seçebilir.",
  "pollComposer.anonymous": "Anonim oylar",
  "pollComposer.anonymousHint": "Toplamlar gösterilir; oy verenlerin adları gösterilmez.",
  "pollComposer.closes": "Kapanış",
  "pollComposer.closesHint":
    "Anketi biri kapatana kadar açık tutmak için boş bırakın.",
  "pollComposer.nativeKindDetail":
    "Anket {source} üzerinde yaşıyor. Oylar ağ üzerinden verilir ve orada sayılır.",
  "pollComposer.localKindDetail":
    "Bu kaynağın anket API'si yok. ppipac anketi sunucunuzda saklar ve oyları orada sayar.",
  "pollComposer.nativeNote":
    "Bu anket {source} üzerinde oluşturulur. Gönderildikten sonra da dâhil olmak üzere oylama buradan yapılabilir.",
  "pollComposer.localNote":
    "ppipac anketi sunucunuzda tutar ve sohbete okunabilir bir özet gönderir.",
  "pollComposer.createFailed": "Anket oluşturulmadı.",
  "appearance.schemeLabel": "Colour scheme",
  "appearance.schemeSystem": "System",
  "appearance.schemeLight": "Light",
  "appearance.schemeDark": "Dark",
  "appearance.schemeFollows": "Follows the system theme (now {scheme}).",

  "notifications.title": "Bildirimler",
  "notifications.levelAll": "Tüm mesajlar",
  "notifications.levelMentions": "Yalnızca bahsetmeler",
  "notifications.levelNone": "Hiç mesaj yok",
  "notifications.levelAllHint": "Her mesaj sizi bilgilendirir",
  "notifications.levelMentionsHint": "Yalnızca bahsetmeler, @all ve doğrudan mesajlar",
  "notifications.levelNoneHint": "Sessize alındı — bildirim veya ses yok",
  "notifications.hint.mentionsOnlyLocal": "Yalnızca ppipac'ta kaydedildi — bu platform yalnızca bahsetmeleri desteklemiyor.",
  "notifications.hint.durationUnsupported": "Yalnızca ppipac'ta kaydedildi — bu platform bu sessize alma süresini desteklemiyor.",
  "notifications.hint.unsupportedBotApi": "Yalnızca ppipac'ta kaydedildi — bot hesapları platform bildirimlerini değiştiremez.",
  "notifications.hint.unsupportedApi": "Yalnızca ppipac'ta kaydedildi — bu platform bildirimleri değiştirmeye izin vermiyor.",
  "notifications.hint.bridgeError": "ppipac'ta kaydedildi, ancak platform uygulamadı. Bağlantı geri geldiğinde tekrar deneyin.",
  "notifications.hint.platformDiffers": "Platform farklı bir ayar uyguladı: {mode}.",
  "notifications.hint.generic": "Yalnızca ppipac'ta kaydedildi — platform bu bildirim düzeyini uygulamadı.",
  "newChat.title": "Yeni sohbet",
  "newChat.placeholder": "Kişileri arayın veya bir numara yazın",
  "newChat.recent": "Son sohbetler",
  "newChat.resultsFor": "“{query}” için sonuçlar",
  "newChat.quickActions": "Başka bir yolla başla",
  "newChat.smsQuickAction": "Numarayla yeni SMS",
  "newChat.ppipacQuickAction": "Yeni ppipac sohbeti",
  "newChat.ppipacRowTitle": "@{username} ile yeni ppipac sohbeti",
  "newChat.ppipacRowSubtitle": "Bu sunucudaki yerel oda",
  "newChat.smsRowTitle": "{phone} numarasına yeni SMS",
  "newChat.smsRowSubtitle": "Bu numaraya mesaj yaz",
  "newChat.searching": "Aranıyor…",
  "newChat.noResultsTitle": "Kimse bulunamadı",
  "newChat.noResultsBody": "Bağlı hesaplarınızda “{query}” ile eşleşen bir şey yok.",
  "newChat.emptyTitle": "Henüz son sohbet yok",
  "newChat.emptyBody": "Sohbet başlatmak için bir ad, @kullanıcı adı veya telefon numarası arayın.",
  "newChat.partial": "Bazı hesaplar aranamadı. Sonuçlar eksik olabilir.",
  "newChat.actionOpen": "Aç",
  "newChat.actionCreate": "Yeni sohbet",
  "newChat.actionUnavailable": "Kullanılamıyor",
  "newChat.existingOnly": "{source} üzerinde yalnızca mevcut sohbetler açılabilir.",
  "newChat.errOffline": "Çevrimdışısınız. Bağlandığınızda tekrar deneyin.",
  "newChat.errInvalid": "Bu istek geçerli değil. Kişiyi kontrol edip tekrar deneyin.",
  "newChat.errUnsupportedSource": "Bu kaynak yeni bir sohbet başlatamaz.",
  "newChat.errRateLimited": "Çok fazla deneme. Biraz bekleyip tekrar deneyin.",
  "newChat.errNotFound": "Bu kişiyi bulamadık.",
  "newChat.errAccountNotFound": "Bu hesap artık bağlı değil.",
  "newChat.errAccountRequired": "Bu kaynak için hangi hesabın kullanılacağını seçin.",
  "newChat.errBridgeUnavailable": "Bu kaynağa şu anda ulaşılamıyor.",
  "newChat.errUnauthorized": "Oturumunuz sona erdi. Tekrar giriş yapın.",
  "newChat.errLocked": "Kasa kilitli. Sohbet başlatmak için kilidi açın.",
  "newChat.errForbidden": "Bu sohbeti başlatma izniniz yok.",
  "newChat.errConflict": "Kişi değişti. Yenileyip tekrar deneyin.",
  "newChat.errGeneric": "Sohbet başlatılamadı. Tekrar deneyin.",
  "chat.mentionsOnly": "Yalnızca bahsetmeler",
  "message.sendError.format": "Bu kaynak JPEG fotoğraf veya MP4 video gerektirir.",
  "message.sendError.upload": "Ek yüklenemedi.",
  "message.sendError.tooLarge": "Dosya göndermek için çok büyük.",
  "message.sendError.unsupported": "Bu kaynak bunu desteklemiyor.",
  "message.sendError.bridgeDown": "Bu kaynakla bağlantı kesildi.",
  "message.sendError.rateLimited": "Çok fazla deneme. Biraz bekleyip tekrar deneyin.",
  "message.sendError.session": "Bu hesabın yeniden bağlanması gerekiyor.",
  "message.sendError.network": "Bağlantı yok. Çevrimiçi olduğunuzda tekrar deneyin.",
  "message.sendError.generic": "Mesaj gönderilemedi.",
  "composer.pollsReadOnly": "Bu kaynakta anket oluşturma kullanılamıyor; mevcut anketler okunabilir kalır.",
  "composer.mentionAll": "Herkesi etiketle",
  "composer.mentions": "Birinden bahset",
};
