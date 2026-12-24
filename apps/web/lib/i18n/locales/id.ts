import type { TranslationKey } from "./en";

export const id: Record<TranslationKey, string> = {
  "common.appTagline": "Ruang kendali untuk percakapan di mesinmu.",
  "common.noCloudAccount": "Tanpa akun cloud.",
  "common.noTelemetry": "Tanpa telemetri.",
  "common.yourServer": "Servermu.",
  "common.cancel": "Batal",
  "common.close": "Tutup",
  "common.tryAgain": "Coba lagi",
  "common.language": "Bahasa",
  "common.suggestBetterTranslation": "Sarankan terjemahan yang lebih baik",
  "common.currentText": "Teks saat ini",
  "common.suggestedTranslation": "Terjemahan yang disarankan",
  "common.openGitHubIssue": "Buka issue GitHub",
  "common.githubIssueNote":
    "Ini akan membuka issue GitHub yang sudah terisi. Tidak ada yang dikirim sampai kamu mengirimkannya di sana.",

  "auth.signIn": "Masuk",
  "auth.signInLede": "Gunakan kata sandi akun untuk server ppipac ini.",
  "auth.username": "Nama pengguna",
  "auth.password": "Kata sandi",
  "auth.confirmPassword": "Konfirmasi kata sandi",
  "auth.signingIn": "Sedang masuk…",
  "auth.createAccount": "Buat akun",
  "auth.createAccountLede":
    "Akun ini tersimpan di server ppipac-mu, bukan di layanan cloud.",
  "auth.newHere": "Baru di sini?",
  "auth.alreadyHaveAccount": "Sudah punya akun?",
  "auth.registrationClosed": "Pendaftaran ditutup",
  "auth.registrationClosedLede":
    "Server ppipac ini sedang tidak menerima akun baru.",
  "auth.registrationClosedHint":
    "Akun yang sudah ada tetap bisa masuk. Pemilik dapat menaikkan atau menghapus batas ini dari Pengaturan.",
  "auth.goToSignIn": "Ke halaman masuk",
  "auth.unlock": "Buka kunci",
  "auth.unlocking": "Membuka kunci…",
  "auth.unlockLede":
    "Brankas untuk {username} terkunci. Buka kunci untuk membaca dan mengirim pesan.",
  "auth.vaultPin": "PIN brankas",
  "auth.accountPassword": "Kata sandi akun",
  "auth.pinHint":
    "PIN-mu tidak pernah meninggalkan perangkat ini. PIN menurunkan kunci yang melindungi pesanmu.",
  "auth.passwordHint":
    "Kata sandimu tidak pernah meninggalkan perangkat ini. Kata sandi menurunkan kunci yang melindungi pesanmu.",
  "auth.notYou": "Bukan kamu? Keluar",
  "auth.signOut": "Keluar",
  "auth.signOutAndStartAgain": "Keluar dan mulai lagi",
  "auth.noVault":
    "Tab ini tidak memiliki brankas terenkripsi untuk dibuka kuncinya. Masuk kembali untuk mengambilnya dari server.",
  "auth.lockNote":
    "Server menyimpan kunci brankas di memori hanya selama terbuka dan membuangnya setelah batas waktu tidak aktif.",
  "auth.setupTitle": "Siapkan ppipac",
  "auth.setupLede":
    "Server ini belum memiliki akun. Buat akun pemilik untuk menyelesaikan penyiapannya.",
  "auth.publicDomain": "Domain publik",
  "auth.maxUsers": "Maks. pengguna",
  "auth.maxUsersPlaceholder": "Tak terbatas",
  "auth.ownerAccount": "Akun pemilik",
  "auth.setupCheckFailed":
    "Server tidak dapat dihubungi untuk memeriksa apakah sudah disiapkan. Kamu tetap bisa mencoba.",
  "auth.serverSection": "Server ini",
  "auth.serverSectionHint":
    "Tempat orang menjangkaunya, dan berapa banyak akun yang diterimanya.",
  "auth.publicDomainHint":
    "Alamat yang digunakan orang untuk menjangkau server ini. Biasanya alamat di peramban kamu.",
  "auth.maxUsersHint":
    "Opsional. Biarkan kosong atau 0 untuk akun tak terbatas; akun pertama adalah pemilik dan dapat mengubahnya nanti.",
  "auth.ownerAccountHint":
    "Gunakan kata sandi untuk masuk. Brankas terenkripsi dibungkus dengan kata sandi yang sama, jadi tidak ada PIN terpisah.",
  "auth.passwordMin": "Minimal 8 karakter.",
  "auth.finishSetupHint":
    "Jika halaman ini menyatakan server sudah disiapkan, orang lain telah menyelesaikannya lebih dulu. Masuk dengan akun tersebut.",
  "auth.creatingOwnerAccount": "Membuat akun pemilik…",
  "auth.finishSetup": "Selesaikan penyiapan",
  "auth.creatingOwner": "Membuat pemilik dan brankas…",
  "auth.creatingAccount": "Membuat akunmu…",
  "auth.creatingVault": "Membuat brankasmu…",
  "auth.passwordMinError": "Gunakan kata sandi minimal 8 karakter.",
  "auth.passwordsDontMatch": "Kata sandi tidak cocok.",
  "auth.usernameTaken":
    "Nama pengguna itu sudah dipakai di server ini. Silakan masuk saja.",
  "auth.usernameHint":
    "3–64 karakter. Huruf, angka, titik, tanda hubung, dan garis bawah.",
  "auth.encryptedModeNote":
    "Pesan dienkripsi saat disimpan. Kata sandi akunmu membuka kunci brankas; tidak ada PIN terpisah.",
  "auth.plainModeNote":
    "Akun ini menyimpan pesan tanpa enkripsi. Siapa pun yang dapat mengakses file server dapat membacanya.",
  "auth.signInAgainVault": "Masuk kembali untuk mengambil brankasmu.",
  "auth.noVaultInTab": "Tab ini tidak memiliki brankas untuk dibuka kuncinya. Masuk kembali.",
  "auth.wrongPin": "PIN itu tidak membuka kunci brankas.",
  "auth.unreadableVault": "Brankas yang tersimpan tidak dapat dibaca.",
  "auth.serverRejectedKey":
    "Server menolak kunci yang dibuka. Periksa PIN dan coba lagi.",
  "auth.autoUnlockFailed":
    "Akun dibuat, tetapi brankas tidak terbuka kuncinya secara otomatis. Buka kunci dengan PIN-mu.",
  "auth.lockNotConfirmed":
    "Terkunci di perangkat ini, tetapi server tidak mengonfirmasi penguncian. Periksa koneksi.",
  "auth.missingCredentials": "Masukkan nama pengguna dan kata sandimu.",
  "auth.accountUnavailable": "Akun itu tidak dapat dibuka saat ini.",
  "auth.serverNoAnswer":
    "Server tidak menjawab. Periksa alamatnya dan coba lagi.",
  "auth.changeServer": "Ubah alamat server",
  "common.show": "Tampilkan",
  "common.hide": "Sembunyikan",
  "auth.badCredentials": "Nama pengguna atau kata sandi tidak cocok.",
  "auth.genericError": "Itu tidak berhasil. Coba lagi.",
  "auth.sessionEnded": "Sesi kamu berakhir. Masuk kembali.",
  "auth.vaultLockedNotice":
    "Brankas terkunci. Buka kunci untuk membaca dan mengirim pesan.",
  "auth.serverUnreachable":
    "Server tidak dapat dijangkau. Menampilkan sesi terakhirmu; tindakan akan dicoba lagi saat server kembali.",
  "auth.checkingServer": "Memeriksa server ini…",
  "auth.alreadySetUp":
    "Server ini sudah disiapkan. Mengarahkan ke halaman masuk…",
  "auth.storageQuestion": "Pilih cara server ini menyimpan pesan.",
  "auth.storageExplain":
    "Mode terenkripsi melindungi konten tersimpan. Mode biasa menyimpannya tanpa enkripsi.",
  "auth.storageEncryptedAtRest": "Terenkripsi saat disimpan",
  "auth.storageEncryptedHint":
    "Kata sandi akunmu menurunkan kunci di perangkat ini. Tidak ada PIN terpisah dan tidak ada pemulihan jika kamu lupa.",
  "auth.storagePlainOption": "Biasa, tanpa enkripsi",
  "auth.storagePlainHint":
    "Siapa pun yang dapat membaca file server dapat membaca pesanmu. Tidak ada yang terkunci.",
  "auth.storageHeading": "Penyimpanan",
  "auth.encrypted": "Terenkripsi",
  "auth.plain": "Biasa",

  "nav.conversations": "Percakapan",
  "nav.sources": "Sumber",
  "nav.later": "Nanti",
  "nav.settings": "Pengaturan",
  "nav.search": "Cari",
  "nav.lockNow": "Kunci sekarang",
  "nav.logOut": "Keluar",
  "nav.saved": "Pesan tersimpan",
  "nav.scheduled": "Pesan terjadwal dan pengingat",

  "chat.unread": "{count} belum dibaca",
  "chat.searchPlaceholder": "Cari percakapan",
  "chat.searchAllMessages": "Cari semua pesan",
  "chat.newDirect": "Pesan ppipac baru",
  "chat.directHint": "Masukkan nama pengguna akun lain di server ini. Pesan tetap di instans ini dan hanya berupa teks.",
  "chat.directPlaceholder": "namapengguna",
  "chat.directStart": "Buka",
  "chat.directStarting": "Membuka…",
  "chat.directFailed": "Percakapan tidak dapat dibuka.",
  "chat.filterAll": "Semua",
  "chat.filterUnread": "Belum dibaca",
  "chat.filterSnoozed": "Ditunda",
  "chat.filterArchived": "Diarsipkan",
  "chat.allAccounts": "Semua akun",
  "chat.filterByAccount": "Saring berdasarkan akun",
  "chat.filterBySource": "Saring berdasarkan sumber",
  "chat.loading": "Memuat percakapan",
  "chat.serverUnreachableTitle": "Server tidak dapat dijangkau.",
  "chat.loadFailedTitle": "Percakapan gagal dimuat.",
  "chat.serverUnreachableBody":
    "Periksa apakah server ppipac berjalan, lalu coba lagi.",
  "chat.noChatsTitle": "Belum ada percakapan.",
  "chat.noChatsBody":
    "Hubungkan WhatsApp, Telegram, Discord, Slack, Matrix, Instagram, atau Facebook. Setiap sumber muncul di sini dengan lencana sendiri.",
  "chat.connectSource": "Hubungkan sumber",
  "chat.nothingUnread": "Tidak ada yang belum dibaca.",
  "chat.nothingArchived": "Tidak ada yang diarsipkan.",
  "chat.nothingSnoozed": "Tidak ada yang ditunda.",
  "chat.noMatches": "Tidak ada percakapan yang cocok.",
  "chat.nothingUnreadBody":
    "Semua percakapan dalam saringan ini sudah dibaca.",
  "chat.nothingArchivedBody":
    "Percakapan yang diarsipkan tetap di sini sampai kamu membatalkan arsipnya.",
  "chat.nothingSnoozedBody":
    "Tunda percakapan dari detailnya untuk menaruhnya di sini.",
  "chat.noMatchesBody": "Tidak ada yang cocok dengan “{query}” di sini.",
  "chat.clearFilters": "Hapus pencarian dan saringan",
  "chat.archived": "Diarsipkan",
  "chat.muted": "Dibisukan",
  "chat.snoozedUntil": "Ditunda hingga {time}",
  "chat.unsnooze": "Batalkan penundaan",
  "chat.filterStarred": "Berbintang",
  "chat.nothingStarred": "Tidak ada percakapan berbintang.",
  "chat.nothingStarredBody":
    "Beri bintang pada percakapan dari detailnya. Bintang hanya berlaku di perangkat ini.",
  "chat.clearSearch": "Hapus pencarian",
  "chat.snoozeTitle": "Tunda percakapan",
  "chat.snoozeHint": "{title} keluar dari kotak masuk dan kembali saat waktunya tiba.",

  "composer.writeMessage": "Tulis pesan",
  "composer.editMessage": "Ubah pesan",
  "composer.messageText": "Teks pesan",
  "composer.editMessageText": "Ubah teks pesan",
  "composer.sendMessage": "Kirim pesan",
  "composer.saveEdit": "Simpan perubahan",
  "composer.cancelReply": "Batalkan balasan",
  "composer.cancelEdit": "Batalkan pengubahan",
  "composer.removeAttachment": "Hapus lampiran",
  "composer.attachFile": "Lampirkan foto, file, atau pesan suara",
  "composer.attach": "Lampirkan",
  "composer.voiceNote": "Pesan suara",
  "composer.recordVoiceNote": "Rekam pesan suara",
  "composer.recording": "Merekam",
  "composer.recordingHint": "Bicara sekarang. Berhenti untuk melampirkan, lalu kirim.",
  "composer.stopRecording": "Berhenti",
  "composer.cancelRecording": "Buang rekaman",
  "composer.recordingUnsupported": "Peramban ini tidak dapat merekam audio. Lampirkan file audio saja.",
  "composer.recordingEmpty": "Tidak ada yang direkam. Coba lagi.",
  "composer.micDenied": "Akses mikrofon ditolak. Izinkan di peramban lalu coba lagi.",
  "composer.recordingFailed": "Mikrofon tidak dapat dimulai.",
  "composer.sticker": "Stiker",
  "composer.poll": "Polling",
  "composer.messageNotScheduled": "Pesan tidak dijadwalkan. Coba lagi.",
  "composer.attachVoice": "Lampirkan pesan suara",
  "composer.sendLater": "Kirim nanti",
  "composer.editNotSaved": "Pengubahan tidak disimpan.",
  "composer.attachFailed":
    "Lampiran gagal diunggah. Lampiran masih terpasang; coba lagi.",
  "composer.messageNotSent": "Pesan tidak terkirim. Coba lagi.",

  "settings.title": "Pengaturan",
  "settings.lede":
    "Status akun, penyimpanan, dan ruang kendali untuk server ini.",
  "settings.account": "Akun",
  "settings.storageMode": "Mode penyimpanan",
  "settings.accountCreated": "Akun dibuat",
  "settings.accountId": "ID akun",
  "settings.sessionNote":
    "Token sesi tersimpan di sessionStorage tab ini dan dilupakan saat tab ditutup.",
  "settings.storageAndEncryption": "Penyimpanan dan enkripsi",
  "settings.vaultAndLock": "Perilaku brankas dan penguncian",
  "settings.sourcesAndAccounts": "Sumber dan akun",
  "settings.openSourcesPage": "Buka halaman sumber",
  "settings.dangerZone": "Zona berbahaya",
  "settings.logoutBody":
    "Keluar mencabut token sesi dan mengunci brankas. Pesan tetap di server.",
  "settings.logoutTitle": "Keluar?",
  "settings.logoutDescription":
    "Ini mencabut token sesi di server dan menghapusnya dari tab ini.",
  "settings.logoutDetail":
    "Pesan tetap di server dan brankas terkunci. Masuk dengan kata sandimu dan buka kunci lagi untuk kembali.",
  "settings.language": "Bahasa",
  "settings.languageLede":
    "Pilih bahasa untuk peramban ini. Pilihan disimpan di perangkat ini.",
  "settings.interfaceLanguage": "Bahasa antarmuka",
  "settings.languageHint":
    "Terjemahan dikelola oleh komunitas. Teks yang hilang akan kembali ke bahasa Inggris.",

  "settings.preferences.title": "Preferensi",
  "settings.preferences.lede":
    "Bawaan privasi, arsip, media, pesan, dan notifikasi untuk akun ini. Perubahan disimpan ke server saat kamu mengubahnya.",

  "settings.encryptedNote1":
    "Pesan dan media dienkripsi saat disimpan dengan kunci yang diturunkan dari kata sandi brankasmu. Server menyimpan kunci di memori selama brankas terbuka agar dapat menyinkronkan dengan WhatsApp, lalu membuangnya setelah batas waktu tidak aktif atau saat kamu mengunci.",
  "settings.encryptedNote2":
    "Ini adalah enkripsi saat disimpan. Selama terbuka, server dapat membaca konten pesan untuk menyinkronkannya. Sistem yang membuat server tetap terkunci memerlukan desain kunci yang berbeda.",
  "settings.encryptedNote3":
    "Siapa pun yang mencuri brankas dapat menebak kata sandi lemah secara offline. Kata sandi yang lebih panjang atau beberapa kata yang tidak berhubungan lebih aman.",
  "settings.noPasswordRecovery":
    "Tidak ada pemulihan kata sandi. Kehilangan kata sandi berarti kehilangan konten terenkripsi.",
  "settings.plainTitle":
    "Akun ini menyimpan pesan tanpa enkripsi.",
  "settings.plainBody":
    "Siapa pun yang dapat membaca file server atau cadangannya dapat membaca pesan dan mediamu. Ini adalah pilihan eksplisit saat pendaftaran; bukan cadangan.",
  "settings.vaultLockedBody":
    "Brankas terkunci. Membaca dan mengirim tetap tidak tersedia sampai kamu membuka kunci dengan kata sandimu.",
  "settings.vaultUnlockedBody":
    "Brankas terbuka. Mengunci langsung membuang kunci server; konten yang tertunda menjadi tidak terbaca sampai pembukaan berikutnya.",
  "settings.vaultPlainBody":
    "Akun mode biasa selalu terbuka. Tidak ada kunci brankas untuk dibuang.",
  "settings.autoLockNote":
    "Setelah sekian menit tanpa aktivitas, brankas terkunci di server dan di klien web, seluler, serta desktop. 0 menonaktifkan kunci otomatis saat tidak aktif; tombol kunci tetap mengunci seketika.",
  "settings.legalAndSource": "Hukum dan sumber",
  "settings.legalBody":
    "Dokumen ini adalah templat bagi orang yang menjalankan instans ini. Ini bukan nasihat hukum. Operator harus mengisi detail kontak dan tautan sumber untuk versi persis yang digunakan di sini.",
  "settings.dangerTitle": "Zona berbahaya",
  "settings.dangerBody":
    "Keluar mencabut token sesi dan mengunci brankas. Pesan tetap di server. Penghapusan akun tidak tersedia di build ini, dan halaman ini tidak akan berpura-pura sebaliknya.",
  "settings.logOut": "Keluar",

  "prefs.group.privacy": "Privasi",
  "prefs.group.archive": "Arsip",
  "prefs.group.media": "Media",
  "prefs.group.messaging": "Pesan",
  "prefs.group.notifications": "Notifikasi",
  "prefs.group.system": "Sistem",

  "prefs.privacy.read_receipts": "Tanda baca",
  "prefs.privacy.whatsapp_read_receipts": "Kirim tanda baca ke WhatsApp",
  "prefs.privacy.typing_indicators": "Indikator mengetik",
  "prefs.privacy.incognito": "Mode penyamaran",
  "prefs.archive.keep_deleted": "Simpan pesan yang dihapus",
  "prefs.archive.keep_view_once": "Simpan media sekali lihat yang sudah dibuka",
  "prefs.archive.confirm_reveal": "Konfirmasi sebelum menampilkan",
  "prefs.media.auto_download": "Unduh media otomatis",
  "prefs.media.save_to_device": "Simpan media ke perangkat",
  "prefs.messaging.send_voice_notes": "Kirim pesan suara",
  "prefs.messaging.local_polls": "Polling lokal",
  "prefs.messaging.scheduler": "Penjadwal pesan",
  "prefs.messaging.rules": "Aturan pesan",
  "prefs.messaging.gen_z_mode": "Mode Gen Z",
  "prefs.notifications.mode": "Beri tahu saya tentang",
  "prefs.notifications.sound": "Suara notifikasi",
  "prefs.notifications.vibration": "Getaran",
  "prefs.system.auto_lock_minutes": "Kunci otomatis setelah",
  "prefs.system.auto_update": "Pembaruan otomatis",
  "prefs.system.update_channel": "Kanal pembaruan",

  "prefs.privacy.incognito.hint":
    "Tanda baca dan indikator mengetik tetap nonaktif untuk semua orang sampai mode penyamaran dimatikan.",
  "prefs.archive.keep_deleted.hint":
    "Pesan yang dihapus tetap di arsip alih-alih hilang.",
  "prefs.archive.keep_view_once.hint":
    "Menyimpan salinan media sekali lihat setelah dibuka.",
  "prefs.archive.confirm_reveal.hint":
    "Bertanya sebelum pesan yang dihapus atau media sekali lihat ditampilkan.",
  "prefs.media.auto_download.hint":
    "Apakah media diunduh otomatis melalui Wi-Fi, data seluler, atau tidak pernah.",
  "prefs.system.auto_lock_minutes.hint":
    "Menit tanpa aktivitas sebelum brankas terkunci. 0 menonaktifkan kunci otomatis.",

  "prefs.option.never": "Tidak pernah",
  "prefs.option.wifi": "Hanya Wi-Fi",
  "prefs.option.always": "Selalu",
  "prefs.option.all": "Semua",
  "prefs.option.mentions": "Hanya sebutan",
  "prefs.option.none": "Tidak ada",
  "prefs.option.stable": "Stabil",
  "prefs.option.beta": "Beta",

  "prefs.incognitoNote":
    "Mode penyamaran aktif, jadi tanda baca dan indikator mengetik dijeda.",
  "prefs.loading": "Memuat preferensi…",
  "prefs.loadFailed": "Preferensi gagal dimuat.",
  "prefs.pendingNote":
    "Pengaturan yang berwarna abu-abu sudah disimpan ke akunmu; aplikasi mulai menerapkannya di 0.5.0.",
  "prefs.saveFailed": "Perubahan itu tidak disimpan. Coba lagi.",

  "feedback.title": "Sarankan terjemahan yang lebih baik",
  "feedback.description":
    "Teks saat ini dan saranmu akan masuk ke issue GitHub. Tidak ada yang dikirim sampai kamu mengirimkannya di sana.",
  "feedback.key": "Kunci terjemahan",
  "feedback.suggestedPlaceholder": "Tulis kata-kata yang lebih baik (opsional)",
  "feedback.open": "Buka issue GitHub",
  "feedback.note": "Tanpa telemetri. Tautan hanya membuka GitHub.",

  "connections.mode": "Mode masuk",
  "connections.modeBot": "Bot / integrasi",
  "connections.modeUser": "Akunmu sendiri",
  "connections.modeBotHint": "Bertindak sebagai bot. Hanya percakapan tempatnya ditambahkan yang terlihat.",
  "connections.modeUserHint": "Bertindak sebagai kamu dan melihat apa yang dilihat akunmu, seperti Beeper.",
  "connections.modeUnavailable": "Akunmu sendiri belum tersedia untuk sumber ini. Gunakan bot atau token API.",
  "connections.unofficialWarning": "Ini menggunakan API tidak resmi. Bisa rusak tanpa pemberitahuan, dan platform dapat membatasi atau memblokir akun.",
  "connections.unofficialAcknowledge": "Saya memahami ini bisa rusak atau membuat akun diblokir.",
  "connections.acknowledgeRequired": "Konfirmasi bahwa kamu memahami risikonya sebelum menghubungkan.",
  "connections.login.title": "Selesaikan proses masuk",
  "connections.login.pending": "Akun disimpan. Selesaikan proses masuk sekarang, atau batalkan dan hubungkan lagi nanti.",
  "connections.login.sendCode": "Kirim kode",
  "connections.login.sendingCode": "Mengirim kode…",
  "connections.login.code": "Kode masuk",
  "connections.login.codeHint": "Masukkan kode yang dikirim Telegram ke {phone}.",
  "connections.login.verify": "Verifikasi",
  "connections.login.verifying": "Memverifikasi…",
  "connections.login.password": "Kata sandi dua langkah",
  "connections.login.passwordHint": "Verifikasi dua langkah aktif. Masukkan kata sandi akun ini.",
  "connections.login.connected": "Sudah masuk. Bridge sedang dimulai.",
  "connections.login.failed": "Gagal masuk. Periksa kodenya dan coba lagi.",
  "connections.login.codeInvalid": "Kode itu tidak diterima. Coba lagi.",
  "connections.login.notSupported": "Sumber ini tidak menggunakan kode interaktif. Hubungkan lagi dengan kredensial yang benar.",
  "connections.login.retry": "Kirim kode baru",
  "connections.login.cancel": "Batalkan proses masuk",
  "connections.login.abandoned": "Akun disimpan. Proses masuk belum selesai; hubungkan lagi saat kamu siap.",
  "appearance.scheme": "Terang atau gelap",

  "settings.appearance.title": "Tampilan",
  "settings.appearance.lede":
    "Mode warna untuk seluruh cangkang — bilah samping, daftar, gelembung, komposer. Disimpan di peramban ini sebelum tampilan pertama, jadi tidak ada kilatan.",
  "settings.sound.title": "Suara",
  "settings.sound.lede":
    "ppipac dapat memutar bunyi pendek saat pesan masuk di percakapan lain selama aplikasi terbuka.",
  "settings.sound.toggle": "Putar suara untuk notifikasi",
  "settings.sound.hint":
    "Percakapan yang dibisukan dan “Beri tahu saya tentang” di Notifikasi tetap berlaku. Pesanmu sendiri dan percakapan yang terbuka tetap senyap.",
  "settings.sound.preview": "Pratinjau",

  "poll.multipleChoice": "Pilihan ganda",
  "poll.singleChoice": "Satu pilihan",
  "poll.votesOne": "{count} suara",
  "poll.votesMany": "{count} suara",
  "poll.anonymous": "Anonim",
  "poll.closes": "Ditutup {time}",
  "poll.soon": "segera",
  "poll.statusClosed": "Ditutup",
  "poll.statusExpired": "Kedaluwarsa",
  "poll.statusNative": "Polling native",
  "poll.statusLocal": "Polling lokal",
  "poll.options": "Opsi polling",
  "poll.anonymousVotes": "Suara anonim",
  "poll.andMore": "dan {count} lainnya",
  "poll.voted": "Kamu sudah memilih. Suara kedua tidak diterima.",
  "poll.yourVote": "Suaramu",
  "poll.resultsOnly": "Hanya hasil",
  "poll.vote": "Pilih",
  "poll.recording": "Merekam pilihan…",
  "poll.close": "Tutup polling",
  "poll.closing": "Menutup…",
  "poll.closed": "Pemungutan suara ditutup.",
  "poll.countsPartial": "hitungan dari perangkat ini",
  "poll.hintClosed": "Polling ini ditutup. Total tetap disimpan di percakapan.",
  "poll.hintExpired": "Polling ini kedaluwarsa. Total tetap disimpan di percakapan.",
  "poll.hintNative":
    "Polling ini berada di {source}. Memilih berfungsi dari sini dan dikirim sebagai akun yang ditautkan.",
  "poll.hintNativeReadOnly":
    "Polling ini berada di {source}. Pemilihan terjadi di sana; ppipac menampilkan total yang diterimanya.",
  "poll.hintLocal":
    "Ini adalah polling lokal. ppipac menghitung suara di servermu dan mengirim hasilnya ke chat.",
  "poll.voteFailed": "Suara tidak tercatat. Coba lagi.",
  "poll.closeFailed": "Polling tidak ditutup. Coba lagi.",
  "poll.closeTitle": "Tutup polling ini?",
  "poll.closeDescription":
    "Tidak ada suara lagi yang diterima. Total tetap di percakapan.",
  "poll.closeNativeNote":
    "ppipac meminta {source} menutup polling jika API mengizinkannya. Jika jaringan menolak, polling tetap terbuka.",
  "poll.closeLocalNote":
    "Polling lokal ditutup dan hasilnya dikirim ke chat sebagai pesan biasa.",

  "pollComposer.title": "Buat polling",
  "pollComposer.create": "Buat polling",
  "pollComposer.creating": "Membuat polling…",
  "pollComposer.question": "Pertanyaan",
  "pollComposer.questionHint":
    "Satu kalimat. Semua orang di percakapan melihatnya.",
  "pollComposer.questionPlaceholder": "Di mana kita bertemu?",
  "pollComposer.options": "Opsi ({count}/{max})",
  "pollComposer.option": "Opsi {number}",
  "pollComposer.removeOption": "Hapus opsi {number}",
  "pollComposer.addOption": "Tambah opsi",
  "pollComposer.limits":
    "Minimal {min}, maksimal {max}. Opsi duplikat ditolak.",
  "pollComposer.multiple": "Izinkan lebih dari satu pilihan",
  "pollComposer.multipleHint": "Setiap pemilih dapat memilih beberapa opsi.",
  "pollComposer.anonymous": "Suara anonim",
  "pollComposer.anonymousHint": "Total ditampilkan; nama pemilih tidak.",
  "pollComposer.closes": "Ditutup",
  "pollComposer.closesHint":
    "Biarkan kosong agar polling tetap terbuka sampai seseorang menutupnya.",
  "pollComposer.nativeKindDetail":
    "Polling berada di {source}. Suara diberikan melalui jaringan dan dihitung di sana.",
  "pollComposer.localKindDetail":
    "Sumber ini tidak memiliki API polling. ppipac menyimpan polling di servermu dan menghitung suara di sana.",
  "pollComposer.nativeNote":
    "Polling ini dibuat di {source}. Memilih berfungsi dari sini, termasuk setelah dikirim.",
  "pollComposer.localNote":
    "ppipac menyimpan polling di servermu dan mengirim ringkasan yang mudah dibaca ke chat.",
  "pollComposer.createFailed": "Polling tidak dibuat.",
  "appearance.schemeLabel": "Colour scheme",
  "appearance.schemeSystem": "System",
  "appearance.schemeLight": "Light",
  "appearance.schemeDark": "Dark",
  "appearance.schemeFollows": "Follows the system theme (now {scheme}).",

  "notifications.title": "Notifikasi",
  "notifications.levelAll": "Semua pesan",
  "notifications.levelMentions": "Hanya sebutan",
  "notifications.levelNone": "Tidak ada pesan",
  "notifications.levelAllHint": "Setiap pesan memberi tahu kamu",
  "notifications.levelMentionsHint": "Hanya sebutan, @all, dan pesan langsung",
  "notifications.levelNoneHint": "Dibisukan — tanpa notifikasi atau suara",
  "notifications.hint.mentionsOnlyLocal": "Disimpan hanya di ppipac — platform ini tidak bisa hanya sebutan.",
  "notifications.hint.durationUnsupported": "Disimpan hanya di ppipac — platform ini tidak mendukung durasi bisu tersebut.",
  "notifications.hint.unsupportedBotApi": "Disimpan hanya di ppipac — akun bot tidak bisa mengubah notifikasi platform.",
  "notifications.hint.unsupportedApi": "Disimpan hanya di ppipac — platform ini tidak mengizinkan perubahan notifikasi.",
  "notifications.hint.bridgeError": "Disimpan di ppipac, tetapi platform tidak menerapkannya. Coba lagi saat koneksi kembali.",
  "notifications.hint.platformDiffers": "Platform menerapkan pengaturan lain: {mode}.",
  "notifications.hint.generic": "Disimpan hanya di ppipac — platform tidak menerapkan tingkat notifikasi ini.",
  "newChat.title": "Obrolan baru",
  "newChat.placeholder": "Cari orang atau ketik nomor",
  "newChat.recent": "Obrolan terbaru",
  "newChat.resultsFor": "Hasil untuk “{query}”",
  "newChat.quickActions": "Mulai dengan cara lain",
  "newChat.smsQuickAction": "SMS baru berdasarkan nomor",
  "newChat.ppipacQuickAction": "Obrolan ppipac baru",
  "newChat.ppipacRowTitle": "Obrolan ppipac baru dengan @{username}",
  "newChat.ppipacRowSubtitle": "Ruang lokal di server ini",
  "newChat.smsRowTitle": "SMS baru ke {phone}",
  "newChat.smsRowSubtitle": "Kirim pesan ke nomor ini",
  "newChat.searching": "Mencari…",
  "newChat.noResultsTitle": "Tidak ada yang ditemukan",
  "newChat.noResultsBody": "Tidak ada yang cocok dengan “{query}” di akun yang terhubung.",
  "newChat.emptyTitle": "Belum ada obrolan terbaru",
  "newChat.emptyBody": "Cari nama, @pengguna, atau nomor telepon untuk memulai obrolan.",
  "newChat.partial": "Beberapa akun tidak dapat dicari. Hasil mungkin tidak lengkap.",
  "newChat.actionOpen": "Buka",
  "newChat.actionCreate": "Obrolan baru",
  "newChat.actionUnavailable": "Tidak tersedia",
  "newChat.existingOnly": "Hanya bisa membuka obrolan yang ada di {source}.",
  "newChat.errOffline": "Kamu sedang offline. Coba lagi saat terhubung.",
  "newChat.errInvalid": "Permintaan itu tidak valid. Periksa kontaknya dan coba lagi.",
  "newChat.errUnsupportedSource": "Sumber ini tidak bisa memulai obrolan baru.",
  "newChat.errRateLimited": "Terlalu banyak percobaan. Tunggu sebentar dan coba lagi.",
  "newChat.errNotFound": "Kami tidak dapat menemukan kontak itu.",
  "newChat.errAccountNotFound": "Akun itu sudah tidak terhubung.",
  "newChat.errAccountRequired": "Pilih akun mana yang akan digunakan untuk sumber ini.",
  "newChat.errBridgeUnavailable": "Sumber ini tidak dapat dijangkau saat ini.",
  "newChat.errUnauthorized": "Sesi kamu berakhir. Masuk kembali.",
  "newChat.errLocked": "Brankas terkunci. Buka kunci untuk memulai obrolan.",
  "newChat.errForbidden": "Kamu tidak punya izin untuk memulai obrolan ini.",
  "newChat.errConflict": "Kontak itu berubah. Segarkan dan coba lagi.",
  "newChat.errGeneric": "Obrolan gagal dimulai. Coba lagi.",
  "chat.mentionsOnly": "Hanya sebutan",
  "message.sendError.format": "Sumber ini memerlukan foto JPEG atau video MP4.",
  "message.sendError.upload": "Lampiran gagal diunggah.",
  "message.sendError.tooLarge": "File terlalu besar untuk dikirim.",
  "message.sendError.unsupported": "Sumber ini tidak mendukung itu.",
  "message.sendError.bridgeDown": "Koneksi ke sumber ini terputus.",
  "message.sendError.rateLimited": "Terlalu banyak percobaan. Tunggu sebentar dan coba lagi.",
  "message.sendError.session": "Akun ini perlu terhubung ulang.",
  "message.sendError.network": "Tidak ada koneksi. Coba lagi saat online.",
  "message.sendError.generic": "Pesan tidak dapat dikirim.",
  "composer.pollsReadOnly": "Pembuatan polling tidak tersedia di sumber ini; polling yang ada tetap bisa dibaca.",
  "composer.mentionAll": "Tandai semua orang",
  "composer.mentions": "Sebut seseorang",
};
