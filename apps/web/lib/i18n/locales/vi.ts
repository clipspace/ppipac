import type { TranslationKey } from "./en";

export const vi: Record<TranslationKey, string> = {
  "common.appTagline": "Phòng điều khiển cho các cuộc trò chuyện trên máy của bạn.",
  "common.noCloudAccount": "Không cần tài khoản đám mây.",
  "common.noTelemetry": "Không thu thập thông tin đo lường.",
  "common.yourServer": "Máy chủ của bạn.",
  "common.cancel": "Hủy",
  "common.close": "Đóng",
  "common.tryAgain": "Thử lại",
  "common.language": "Ngôn ngữ",
  "common.suggestBetterTranslation": "Đề xuất bản dịch tốt hơn",
  "common.currentText": "Văn bản hiện tại",
  "common.suggestedTranslation": "Bản dịch đề xuất",
  "common.openGitHubIssue": "Mở issue trên GitHub",
  "common.githubIssueNote":
    "Thao tác này mở một issue GitHub đã điền sẵn. Không có gì được gửi đi cho đến khi bạn gửi nó ở đó.",

  "auth.signIn": "Đăng nhập",
  "auth.signInLede": "Dùng mật khẩu tài khoản cho máy chủ ppipac này.",
  "auth.username": "Tên người dùng",
  "auth.password": "Mật khẩu",
  "auth.confirmPassword": "Xác nhận mật khẩu",
  "auth.signingIn": "Đang đăng nhập…",
  "auth.createAccount": "Tạo tài khoản",
  "auth.createAccountLede":
    "Tài khoản này nằm trên máy chủ ppipac của bạn, không phải dịch vụ đám mây.",
  "auth.newHere": "Người mới?",
  "auth.alreadyHaveAccount": "Đã có tài khoản?",
  "auth.registrationClosed": "Đã đóng đăng ký",
  "auth.registrationClosedLede":
    "Máy chủ ppipac này hiện không nhận tài khoản mới.",
  "auth.registrationClosedHint":
    "Tài khoản hiện có vẫn có thể đăng nhập. Chủ sở hữu có thể tăng hoặc bỏ giới hạn trong Cài đặt.",
  "auth.goToSignIn": "Đến trang đăng nhập",
  "auth.unlock": "Mở khóa",
  "auth.unlocking": "Đang mở khóa…",
  "auth.unlockLede":
    "Két của {username} đang khóa. Hãy mở khóa để đọc và gửi tin nhắn.",
  "auth.vaultPin": "Mã PIN két",
  "auth.accountPassword": "Mật khẩu tài khoản",
  "auth.pinHint":
    "Mã PIN của bạn không bao giờ rời khỏi thiết bị này. Nó tạo khóa bảo vệ tin nhắn của bạn.",
  "auth.passwordHint":
    "Mật khẩu tài khoản của bạn không bao giờ rời khỏi thiết bị này. Nó tạo khóa bảo vệ tin nhắn của bạn.",
  "auth.notYou": "Không phải bạn? Đăng xuất",
  "auth.signOut": "Đăng xuất",
  "auth.signOutAndStartAgain": "Đăng xuất và bắt đầu lại",
  "auth.noVault":
    "Thẻ này không có két mã hóa để mở khóa. Hãy đăng nhập lại để tải két từ máy chủ.",
  "auth.lockNote":
    "Máy chủ chỉ giữ khóa két trong bộ nhớ khi đang mở khóa và xóa khóa khỏi bộ nhớ sau khi hết thời gian chờ không hoạt động.",
  "auth.setupTitle": "Thiết lập ppipac",
  "auth.setupLede":
    "Máy chủ này chưa có tài khoản nào. Hãy tạo tài khoản chủ sở hữu để hoàn tất thiết lập.",
  "auth.publicDomain": "Tên miền công khai",
  "auth.maxUsers": "Số người dùng tối đa",
  "auth.maxUsersPlaceholder": "Không giới hạn",
  "auth.ownerAccount": "Tài khoản chủ sở hữu",
  "auth.setupCheckFailed":
    "Không thể kết nối tới máy chủ để kiểm tra xem nó đã được thiết lập chưa. Bạn vẫn có thể thử.",
  "auth.serverSection": "Máy chủ này",
  "auth.serverSectionHint":
    "Nơi mọi người truy cập và số tài khoản máy chủ chấp nhận.",
  "auth.publicDomainHint":
    "Địa chỉ mọi người dùng để truy cập máy chủ này. Thường là địa chỉ trên trình duyệt của bạn.",
  "auth.maxUsersHint":
    "Không bắt buộc. Để trống hoặc nhập 0 để không giới hạn số tài khoản; tài khoản đầu tiên là chủ sở hữu và có thể thay đổi sau.",
  "auth.ownerAccountHint":
    "Dùng mật khẩu để đăng nhập. Két mã hóa được bảo vệ bằng chính mật khẩu đó nên không có mã PIN riêng.",
  "auth.passwordMin": "Ít nhất 8 ký tự.",
  "auth.finishSetupHint":
    "Nếu trang này báo máy chủ đã được thiết lập, nghĩa là ai đó đã hoàn tất thiết lập trước. Hãy đăng nhập bằng tài khoản đó.",
  "auth.creatingOwnerAccount": "Đang tạo tài khoản chủ sở hữu…",
  "auth.finishSetup": "Hoàn tất thiết lập",
  "auth.creatingOwner": "Đang tạo chủ sở hữu và két…",
  "auth.creatingAccount": "Đang tạo tài khoản của bạn…",
  "auth.creatingVault": "Đang tạo két của bạn…",
  "auth.passwordMinError": "Hãy dùng mật khẩu dài ít nhất 8 ký tự.",
  "auth.passwordsDontMatch": "Mật khẩu không khớp.",
  "auth.usernameTaken":
    "Tên người dùng đó đã được sử dụng trên máy chủ này. Hãy đăng nhập thay thế.",
  "auth.usernameHint":
    "3–64 ký tự. Gồm chữ cái, số, dấu chấm, dấu gạch nối và dấu gạch dưới.",
  "auth.encryptedModeNote":
    "Tin nhắn được mã hóa khi lưu trữ. Mật khẩu tài khoản mở khóa két; không có mã PIN riêng.",
  "auth.plainModeNote":
    "Tài khoản này lưu tin nhắn không mã hóa. Bất kỳ ai truy cập được các tệp trên máy chủ đều có thể đọc chúng.",
  "auth.signInAgainVault": "Hãy đăng nhập lại để tải két của bạn.",
  "auth.noVaultInTab": "Thẻ này không có két để mở khóa. Hãy đăng nhập lại.",
  "auth.wrongPin": "Mã PIN đó không mở được két.",
  "auth.unreadableVault": "Không thể đọc két đã lưu.",
  "auth.serverRejectedKey":
    "Máy chủ từ chối khóa đã mở. Hãy kiểm tra mã PIN và thử lại.",
  "auth.autoUnlockFailed":
    "Đã tạo tài khoản nhưng két chưa được tự động mở khóa. Hãy mở khóa bằng mã PIN.",
  "auth.lockNotConfirmed":
    "Đã khóa trên thiết bị này nhưng máy chủ không xác nhận lệnh khóa. Hãy kiểm tra kết nối.",
  "auth.missingCredentials": "Hãy nhập tên người dùng và mật khẩu của bạn.",
  "auth.accountUnavailable": "Không thể mở tài khoản đó ngay bây giờ.",
  "auth.serverNoAnswer":
    "Máy chủ không phản hồi. Hãy kiểm tra địa chỉ và thử lại.",
  "auth.changeServer": "Đổi địa chỉ máy chủ",
  "common.show": "Hiện",
  "common.hide": "Ẩn",
  "auth.badCredentials": "Tên người dùng hoặc mật khẩu không đúng.",
  "auth.genericError": "Không thành công. Hãy thử lại.",
  "auth.sessionEnded": "Phiên của bạn đã kết thúc. Hãy đăng nhập lại.",
  "auth.vaultLockedNotice":
    "Két đang khóa. Hãy mở khóa để đọc và gửi tin nhắn.",
  "auth.serverUnreachable":
    "Không thể kết nối tới máy chủ. Đang hiển thị phiên gần nhất của bạn; các thao tác sẽ được thử lại khi kết nối trở lại.",
  "auth.checkingServer": "Đang kiểm tra máy chủ này…",
  "auth.alreadySetUp":
    "Máy chủ này đã được thiết lập. Đang chuyển đến trang đăng nhập…",
  "auth.storageQuestion": "Chọn cách máy chủ này lưu trữ tin nhắn.",
  "auth.storageExplain":
    "Chế độ mã hóa bảo vệ nội dung đã lưu. Chế độ thường lưu không mã hóa.",
  "auth.storageEncryptedAtRest": "Mã hóa khi lưu trữ",
  "auth.storageEncryptedHint":
    "Mật khẩu tài khoản của bạn tạo khóa trên thiết bị này. Không có mã PIN riêng và không thể khôi phục nếu bạn quên mật khẩu.",
  "auth.storagePlainOption": "Thường, không mã hóa",
  "auth.storagePlainHint":
    "Bất kỳ ai đọc được tệp trên máy chủ đều có thể đọc tin nhắn của bạn. Không có gì được khóa.",
  "auth.storageHeading": "Lưu trữ",
  "auth.encrypted": "Mã hóa",
  "auth.plain": "Thường",

  "nav.conversations": "Cuộc trò chuyện",
  "nav.sources": "Nguồn",
  "nav.later": "Để sau",
  "nav.settings": "Cài đặt",
  "nav.search": "Tìm kiếm",
  "nav.lockNow": "Khóa ngay",
  "nav.logOut": "Đăng xuất",
  "nav.saved": "Tin nhắn đã lưu",
  "nav.scheduled": "Tin nhắn và nhắc nhở đã lên lịch",

  "chat.unread": "{count} chưa đọc",
  "chat.searchPlaceholder": "Tìm kiếm cuộc trò chuyện",
  "chat.searchAllMessages": "Tìm kiếm tất cả tin nhắn",
  "chat.newDirect": "Tin nhắn ppipac mới",
  "chat.directHint": "Nhập tên người dùng của tài khoản khác trên máy chủ này. Tin nhắn được giữ trên phiên bản này và chỉ gồm văn bản.",
  "chat.directPlaceholder": "tên người dùng",
  "chat.directStart": "Mở",
  "chat.directStarting": "Đang mở…",
  "chat.directFailed": "Không thể mở cuộc trò chuyện.",
  "chat.filterAll": "Tất cả",
  "chat.filterUnread": "Chưa đọc",
  "chat.filterSnoozed": "Đã tạm hoãn",
  "chat.filterArchived": "Đã lưu trữ",
  "chat.allAccounts": "Tất cả tài khoản",
  "chat.filterByAccount": "Lọc theo tài khoản",
  "chat.filterBySource": "Lọc theo nguồn",
  "chat.loading": "Đang tải cuộc trò chuyện",
  "chat.serverUnreachableTitle": "Không thể kết nối tới máy chủ.",
  "chat.loadFailedTitle": "Không thể tải cuộc trò chuyện.",
  "chat.serverUnreachableBody":
    "Kiểm tra xem máy chủ ppipac có đang chạy không rồi thử lại.",
  "chat.noChatsTitle": "Chưa có cuộc trò chuyện nào.",
  "chat.noChatsBody":
    "Kết nối WhatsApp, Telegram, Discord, Slack, Matrix, Instagram hoặc Facebook. Mỗi nguồn xuất hiện tại đây với huy hiệu riêng.",
  "chat.connectSource": "Kết nối nguồn",
  "chat.nothingUnread": "Không có tin chưa đọc.",
  "chat.nothingArchived": "Không có mục đã lưu trữ.",
  "chat.nothingSnoozed": "Không có mục đã tạm hoãn.",
  "chat.noMatches": "Không có cuộc trò chuyện nào khớp.",
  "chat.nothingUnreadBody":
    "Mọi cuộc trò chuyện trong bộ lọc này đều đã được đọc.",
  "chat.nothingArchivedBody":
    "Cuộc trò chuyện đã lưu trữ sẽ ở đây cho đến khi bạn bỏ lưu trữ.",
  "chat.nothingSnoozedBody":
    "Tạm hoãn một cuộc trò chuyện từ phần chi tiết để xếp nó vào đây.",
  "chat.noMatchesBody": "Không có mục nào khớp với “{query}”.",
  "chat.clearFilters": "Xóa tìm kiếm và bộ lọc",
  "chat.archived": "Đã lưu trữ",
  "chat.muted": "Đã tắt tiếng",
  "chat.snoozedUntil": "Tạm hoãn đến {time}",
  "chat.unsnooze": "Bỏ tạm hoãn",
  "chat.filterStarred": "Đã gắn sao",
  "chat.nothingStarred": "Không có cuộc trò chuyện nào được gắn sao.",
  "chat.nothingStarredBody":
    "Gắn sao một cuộc trò chuyện từ phần chi tiết. Sao chỉ lưu trên thiết bị này.",
  "chat.clearSearch": "Xóa tìm kiếm",
  "chat.snoozeTitle": "Tạm hoãn cuộc trò chuyện",
  "chat.snoozeHint": "{title} sẽ rời hộp thư đến và quay lại khi đến hạn.",

  "composer.writeMessage": "Viết tin nhắn",
  "composer.editMessage": "Sửa tin nhắn",
  "composer.messageText": "Nội dung tin nhắn",
  "composer.editMessageText": "Sửa nội dung tin nhắn",
  "composer.sendMessage": "Gửi tin nhắn",
  "composer.saveEdit": "Lưu chỉnh sửa",
  "composer.cancelReply": "Hủy trả lời",
  "composer.cancelEdit": "Hủy chỉnh sửa",
  "composer.removeAttachment": "Xóa tệp đính kèm",
  "composer.attachFile": "Đính kèm ảnh, tệp hoặc tin nhắn thoại",
  "composer.attach": "Đính kèm",
  "composer.voiceNote": "Tin nhắn thoại",
  "composer.recordVoiceNote": "Ghi tin nhắn thoại",
  "composer.recording": "Đang ghi âm",
  "composer.recordingHint": "Hãy nói ngay. Dừng lại để đính kèm rồi gửi.",
  "composer.stopRecording": "Dừng",
  "composer.cancelRecording": "Hủy bản ghi âm",
  "composer.recordingUnsupported": "Trình duyệt này không thể ghi âm. Hãy đính kèm tệp âm thanh thay thế.",
  "composer.recordingEmpty": "Không ghi được gì. Hãy thử lại.",
  "composer.micDenied": "Quyền truy cập micrô bị từ chối. Hãy cho phép trong trình duyệt và thử lại.",
  "composer.recordingFailed": "Không thể khởi động micrô.",
  "composer.sticker": "Nhãn dán",
  "composer.poll": "Bình chọn",
  "composer.messageNotScheduled": "Tin nhắn chưa được lên lịch. Hãy thử lại.",
  "composer.attachVoice": "Đính kèm tin nhắn thoại",
  "composer.sendLater": "Gửi sau",
  "composer.editNotSaved": "Chỉnh sửa chưa được lưu.",
  "composer.attachFailed":
    "Tệp đính kèm chưa được tải lên. Nó vẫn được đính kèm; hãy thử lại.",
  "composer.messageNotSent": "Tin nhắn chưa được gửi. Hãy thử lại.",

  "settings.title": "Cài đặt",
  "settings.lede":
    "Tài khoản, lưu trữ và trạng thái phòng điều khiển của máy chủ này.",
  "settings.account": "Tài khoản",
  "settings.storageMode": "Chế độ lưu trữ",
  "settings.accountCreated": "Ngày tạo tài khoản",
  "settings.accountId": "ID tài khoản",
  "settings.sessionNote":
    "Token phiên nằm trong sessionStorage của thẻ này và sẽ bị quên khi đóng thẻ.",
  "settings.storageAndEncryption": "Lưu trữ và mã hóa",
  "settings.vaultAndLock": "Két và hành vi khóa",
  "settings.sourcesAndAccounts": "Nguồn và tài khoản",
  "settings.openSourcesPage": "Mở trang nguồn",
  "settings.dangerZone": "Vùng nguy hiểm",
  "settings.logoutBody":
    "Đăng xuất sẽ thu hồi token phiên và khóa két. Tin nhắn vẫn ở trên máy chủ.",
  "settings.logoutTitle": "Đăng xuất?",
  "settings.logoutDescription":
    "Thao tác này thu hồi token phiên trên máy chủ và xóa token khỏi thẻ này.",
  "settings.logoutDetail":
    "Tin nhắn vẫn ở trên máy chủ và két sẽ bị khóa. Hãy đăng nhập bằng mật khẩu và mở khóa lại để quay về.",
  "settings.language": "Ngôn ngữ",
  "settings.languageLede":
    "Chọn ngôn ngữ cho trình duyệt này. Lựa chọn được lưu trên thiết bị này.",
  "settings.interfaceLanguage": "Ngôn ngữ giao diện",
  "settings.languageHint":
    "Bản dịch do cộng đồng duy trì. Phần văn bản còn thiếu sẽ hiển thị bằng tiếng Anh.",

  "settings.preferences.title": "Tùy chọn",
  "settings.preferences.lede":
    "Mặc định về quyền riêng tư, lưu trữ, phương tiện, nhắn tin và thông báo cho tài khoản này. Thay đổi được lưu lên máy chủ ngay khi bạn thực hiện.",

  "settings.encryptedNote1":
    "Tin nhắn và phương tiện được mã hóa khi lưu trữ bằng khóa dẫn xuất từ mật khẩu két của bạn. Máy chủ giữ khóa trong bộ nhớ khi két đang mở khóa để đồng bộ với WhatsApp, và xóa khóa khỏi bộ nhớ sau khi hết thời gian chờ không hoạt động hoặc khi bạn khóa.",
  "settings.encryptedNote2":
    "Đây là mã hóa khi lưu trữ. Khi mở khóa, máy chủ có thể đọc nội dung tin nhắn để đồng bộ. Một hệ thống giữ máy chủ bị khóa hoàn toàn sẽ cần thiết kế khóa khác.",
  "settings.encryptedNote3":
    "Người lấy được két có thể đoán mật khẩu yếu ngoại tuyến. Mật khẩu dài hơn hoặc vài từ không liên quan sẽ an toàn hơn.",
  "settings.noPasswordRecovery":
    "Không có khôi phục mật khẩu. Mất mật khẩu đồng nghĩa mất nội dung đã mã hóa.",
  "settings.plainTitle":
    "Tài khoản này lưu tin nhắn không mã hóa.",
  "settings.plainBody":
    "Bất kỳ ai đọc được tệp hoặc bản sao lưu trên máy chủ đều có thể đọc tin nhắn và phương tiện của bạn. Đây là lựa chọn rõ ràng khi đăng ký; không phải phương án dự phòng.",
  "settings.vaultLockedBody":
    "Két đang khóa. Không thể đọc và gửi cho đến khi bạn mở khóa bằng mật khẩu.",
  "settings.vaultUnlockedBody":
    "Két đang mở khóa. Khóa két sẽ xóa khóa của máy chủ khỏi bộ nhớ ngay lập tức; nội dung đang chờ sẽ không đọc được cho đến lần mở khóa tiếp theo.",
  "settings.vaultPlainBody":
    "Tài khoản chế độ thường luôn ở trạng thái mở khóa. Không có khóa két nào cần xóa.",
  "settings.autoLockNote":
    "Sau số phút này không có hoạt động, két sẽ khóa trên máy chủ và trong ứng dụng web, di động và máy tính để bàn. 0 tắt khóa khi không hoạt động; nút khóa vẫn khóa ngay lập tức.",
  "settings.legalAndSource": "Pháp lý và mã nguồn",
  "settings.legalBody":
    "Các tài liệu này là mẫu cho người vận hành phiên bản này. Chúng không phải tư vấn pháp lý. Người vận hành phải điền thông tin liên hệ và liên kết mã nguồn cho đúng phiên bản đang triển khai tại đây.",
  "settings.dangerTitle": "Vùng nguy hiểm",
  "settings.dangerBody":
    "Đăng xuất sẽ thu hồi token phiên và khóa két. Tin nhắn vẫn ở trên máy chủ. Bản dựng này chưa hỗ trợ xóa tài khoản, và trang này sẽ không giả vờ là có.",
  "settings.logOut": "Đăng xuất",

  "prefs.group.privacy": "Quyền riêng tư",
  "prefs.group.archive": "Lưu trữ",
  "prefs.group.media": "Phương tiện",
  "prefs.group.messaging": "Nhắn tin",
  "prefs.group.notifications": "Thông báo",
  "prefs.group.system": "Hệ thống",

  "prefs.privacy.read_receipts": "Xác nhận đã đọc",
  "prefs.privacy.whatsapp_read_receipts": "Gửi xác nhận đã đọc tới WhatsApp",
  "prefs.privacy.typing_indicators": "Chỉ báo đang nhập",
  "prefs.privacy.incognito": "Chế độ ẩn danh",
  "prefs.archive.keep_deleted": "Giữ tin nhắn đã xóa",
  "prefs.archive.keep_view_once": "Giữ phương tiện xem một lần đã mở",
  "prefs.archive.confirm_reveal": "Xác nhận trước khi hiển thị",
  "prefs.media.auto_download": "Tự động tải xuống phương tiện",
  "prefs.media.save_to_device": "Lưu phương tiện vào thiết bị",
  "prefs.messaging.send_voice_notes": "Gửi tin nhắn thoại",
  "prefs.messaging.local_polls": "Bình chọn cục bộ",
  "prefs.messaging.scheduler": "Lên lịch tin nhắn",
  "prefs.messaging.rules": "Quy tắc tin nhắn",
  "prefs.messaging.gen_z_mode": "Chế độ Gen Z",
  "prefs.notifications.mode": "Thông báo khi",
  "prefs.notifications.sound": "Âm thanh thông báo",
  "prefs.notifications.vibration": "Rung",
  "prefs.system.auto_lock_minutes": "Tự động khóa sau",
  "prefs.system.auto_update": "Tự động cập nhật",
  "prefs.system.update_channel": "Kênh cập nhật",

  "prefs.privacy.incognito.hint":
    "Xác nhận đã đọc và chỉ báo đang nhập được tắt cho mọi người cho đến khi tắt chế độ ẩn danh.",
  "prefs.archive.keep_deleted.hint":
    "Tin nhắn đã xóa vẫn ở trong lưu trữ thay vì biến mất.",
  "prefs.archive.keep_view_once.hint":
    "Giữ một bản sao phương tiện xem một lần sau khi đã mở.",
  "prefs.archive.confirm_reveal.hint":
    "Hỏi trước khi hiển thị tin nhắn đã xóa hoặc phương tiện xem một lần.",
  "prefs.media.auto_download.hint":
    "Có tự động tải phương tiện qua Wi-Fi, dữ liệu di động hay không bao giờ.",
  "prefs.system.auto_lock_minutes.hint":
    "Số phút không hoạt động trước khi két khóa. 0 tắt tự động khóa.",

  "prefs.option.never": "Không bao giờ",
  "prefs.option.wifi": "Chỉ Wi-Fi",
  "prefs.option.always": "Luôn luôn",
  "prefs.option.all": "Mọi thứ",
  "prefs.option.mentions": "Chỉ khi được nhắc đến",
  "prefs.option.none": "Không gì cả",
  "prefs.option.stable": "Ổn định",
  "prefs.option.beta": "Beta",

  "prefs.incognitoNote":
    "Chế độ ẩn danh đang bật nên xác nhận đã đọc và chỉ báo đang nhập đang tạm dừng.",
  "prefs.loading": "Đang tải tùy chọn…",
  "prefs.loadFailed": "Không thể tải tùy chọn.",
  "prefs.pendingNote":
    "Các cài đặt bị làm mờ đã được lưu vào tài khoản của bạn; ứng dụng sẽ bắt đầu áp dụng chúng trong phiên bản 0.5.0.",
  "prefs.saveFailed": "Thay đổi đó chưa được lưu. Hãy thử lại.",

  "feedback.title": "Đề xuất bản dịch tốt hơn",
  "feedback.description":
    "Văn bản hiện tại và đề xuất của bạn sẽ được đưa vào một issue GitHub. Không có gì được gửi đi cho đến khi bạn gửi nó ở đó.",
  "feedback.key": "Khóa dịch",
  "feedback.suggestedPlaceholder": "Viết cách diễn đạt tốt hơn (không bắt buộc)",
  "feedback.open": "Mở issue trên GitHub",
  "feedback.note": "Không thu thập thông tin đo lường. Liên kết chỉ mở GitHub.",

  "connections.mode": "Chế độ đăng nhập",
  "connections.modeBot": "Bot / tích hợp",
  "connections.modeUser": "Tài khoản của riêng bạn",
  "connections.modeBotHint": "Hoạt động như một bot. Chỉ nhìn thấy những cuộc trò chuyện mà nó được thêm vào.",
  "connections.modeUserHint": "Hoạt động như bạn và nhìn thấy những gì tài khoản của bạn nhìn thấy, giống Beeper.",
  "connections.modeUnavailable": "Tài khoản của riêng bạn chưa khả dụng cho nguồn này. Hãy dùng bot hoặc token API.",
  "connections.unofficialWarning": "Tính năng này dùng API không chính thức. Nó có thể ngừng hoạt động mà không báo trước, và nền tảng có thể giới hạn hoặc cấm tài khoản.",
  "connections.unofficialAcknowledge": "Tôi hiểu tính năng này có thể ngừng hoạt động hoặc khiến tài khoản bị cấm.",
  "connections.acknowledgeRequired": "Hãy xác nhận rằng bạn hiểu rủi ro trước khi kết nối.",
  "connections.login.title": "Hoàn tất đăng nhập",
  "connections.login.pending": "Tài khoản đã được lưu. Hãy hoàn tất đăng nhập ngay bây giờ, hoặc hủy và kết nối lại sau.",
  "connections.login.sendCode": "Gửi mã",
  "connections.login.sendingCode": "Đang gửi mã…",
  "connections.login.code": "Mã đăng nhập",
  "connections.login.codeHint": "Nhập mã Telegram đã gửi tới {phone}.",
  "connections.login.verify": "Xác minh",
  "connections.login.verifying": "Đang xác minh…",
  "connections.login.password": "Mật khẩu hai bước",
  "connections.login.passwordHint": "Xác thực hai bước đang bật. Hãy nhập mật khẩu của tài khoản này.",
  "connections.login.connected": "Đã đăng nhập. Cầu nối đang khởi động.",
  "connections.login.failed": "Đăng nhập thất bại. Hãy kiểm tra mã và thử lại.",
  "connections.login.codeInvalid": "Mã đó không được chấp nhận. Hãy thử lại.",
  "connections.login.notSupported": "Nguồn này không dùng mã tương tác. Hãy kết nối lại với thông tin xác thực phù hợp.",
  "connections.login.retry": "Gửi mã mới",
  "connections.login.cancel": "Hủy đăng nhập",
  "connections.login.abandoned": "Tài khoản đã được lưu. Chưa hoàn tất đăng nhập; hãy kết nối lại khi bạn sẵn sàng.",
  "appearance.scheme": "Sáng hoặc tối",

  "settings.appearance.title": "Giao diện",
  "settings.appearance.lede":
    "Chế độ màu cho toàn bộ giao diện — thanh bên, danh sách, bong bóng, khung soạn tin. Được lưu trong trình duyệt này trước lần hiển thị đầu tiên nên không có nháy sáng.",
  "settings.sound.title": "Âm thanh",
  "settings.sound.lede":
    "ppipac có thể phát một tiếng bíp ngắn khi có tin nhắn mới ở cuộc trò chuyện khác trong lúc ứng dụng đang mở.",
  "settings.sound.toggle": "Phát âm thanh khi có thông báo",
  "settings.sound.hint":
    "Cuộc trò chuyện đã tắt tiếng và mục “Thông báo khi” trong Thông báo vẫn được áp dụng. Tin nhắn của bạn và cuộc trò chuyện đang mở sẽ im lặng.",
  "settings.sound.preview": "Nghe thử",

  "poll.multipleChoice": "Nhiều lựa chọn",
  "poll.singleChoice": "Một lựa chọn",
  "poll.votesOne": "{count} phiếu bầu",
  "poll.votesMany": "{count} phiếu bầu",
  "poll.anonymous": "Ẩn danh",
  "poll.closes": "Đóng lúc {time}",
  "poll.soon": "sắp tới",
  "poll.statusClosed": "Đã đóng",
  "poll.statusExpired": "Đã hết hạn",
  "poll.statusNative": "Bình chọn gốc",
  "poll.statusLocal": "Bình chọn cục bộ",
  "poll.options": "Các lựa chọn bình chọn",
  "poll.anonymousVotes": "Phiếu bầu ẩn danh",
  "poll.andMore": "và {count} mục khác",
  "poll.voted": "Bạn đã bình chọn. Không chấp nhận phiếu thứ hai.",
  "poll.yourVote": "Lựa chọn của bạn",
  "poll.resultsOnly": "Chỉ kết quả",
  "poll.vote": "Bình chọn",
  "poll.recording": "Đang ghi phiếu…",
  "poll.close": "Đóng bình chọn",
  "poll.closing": "Đang đóng…",
  "poll.closed": "Đã đóng bình chọn.",
  "poll.countsPartial": "số liệu từ thiết bị này",
  "poll.hintClosed": "Bình chọn này đã đóng. Tổng số được giữ trong cuộc trò chuyện.",
  "poll.hintExpired": "Bình chọn này đã hết hạn. Tổng số được giữ trong cuộc trò chuyện.",
  "poll.hintNative":
    "Bình chọn này nằm trên {source}. Có thể bình chọn từ đây và phiếu được gửi bằng tài khoản đã ghép nối của bạn.",
  "poll.hintNativeReadOnly":
    "Bình chọn này nằm trên {source}. Việc bình chọn diễn ra ở đó; ppipac hiển thị tổng số mà nó nhận được.",
  "poll.hintLocal":
    "Đây là bình chọn cục bộ. ppipac đếm phiếu trên máy chủ của bạn và đăng kết quả vào cuộc trò chuyện.",
  "poll.voteFailed": "Phiếu bầu chưa được ghi nhận. Hãy thử lại.",
  "poll.closeFailed": "Chưa đóng được bình chọn. Hãy thử lại.",
  "poll.closeTitle": "Đóng bình chọn này?",
  "poll.closeDescription":
    "Không chấp nhận thêm phiếu nào. Tổng số vẫn được giữ trong cuộc trò chuyện.",
  "poll.closeNativeNote":
    "ppipac yêu cầu {source} đóng bình chọn ở nơi API cho phép. Nếu mạng từ chối, bình chọn vẫn mở.",
  "poll.closeLocalNote":
    "Bình chọn cục bộ sẽ đóng và kết quả được đăng vào cuộc trò chuyện như một tin nhắn thường.",

  "pollComposer.title": "Tạo bình chọn",
  "pollComposer.create": "Tạo bình chọn",
  "pollComposer.creating": "Đang tạo bình chọn…",
  "pollComposer.question": "Câu hỏi",
  "pollComposer.questionHint":
    "Một câu. Mọi người trong cuộc trò chuyện đều thấy.",
  "pollComposer.questionPlaceholder": "Chúng ta nên gặp nhau ở đâu?",
  "pollComposer.options": "Lựa chọn ({count}/{max})",
  "pollComposer.option": "Lựa chọn {number}",
  "pollComposer.removeOption": "Xóa lựa chọn {number}",
  "pollComposer.addOption": "Thêm lựa chọn",
  "pollComposer.limits":
    "Ít nhất {min}, nhiều nhất {max}. Các lựa chọn trùng nhau sẽ bị từ chối.",
  "pollComposer.multiple": "Cho phép chọn nhiều hơn một",
  "pollComposer.multipleHint": "Mỗi người bình chọn có thể chọn nhiều lựa chọn.",
  "pollComposer.anonymous": "Phiếu bầu ẩn danh",
  "pollComposer.anonymousHint": "Tổng số được hiển thị; tên người bình chọn thì không.",
  "pollComposer.closes": "Đóng lúc",
  "pollComposer.closesHint":
    "Để trống để giữ bình chọn mở cho đến khi có người đóng.",
  "pollComposer.nativeKindDetail":
    "Bình chọn nằm trên {source}. Phiếu được bầu qua mạng và được đếm ở đó.",
  "pollComposer.localKindDetail":
    "Nguồn này không có API bình chọn. ppipac lưu bình chọn trên máy chủ của bạn và đếm phiếu ở đó.",
  "pollComposer.nativeNote":
    "Bình chọn này được tạo trên {source}. Có thể bình chọn từ đây, kể cả sau khi đã gửi.",
  "pollComposer.localNote":
    "ppipac giữ bình chọn trên máy chủ của bạn và đăng bản tóm tắt dễ đọc vào cuộc trò chuyện.",
  "pollComposer.createFailed": "Bình chọn chưa được tạo.",
  "appearance.schemeLabel": "Colour scheme",
  "appearance.schemeSystem": "System",
  "appearance.schemeLight": "Light",
  "appearance.schemeDark": "Dark",
  "appearance.schemeFollows": "Follows the system theme (now {scheme}).",

  "notifications.title": "Thông báo",
  "notifications.levelAll": "Tất cả tin nhắn",
  "notifications.levelMentions": "Chỉ khi được nhắc đến",
  "notifications.levelNone": "Không có tin nhắn",
  "notifications.levelAllHint": "Mọi tin nhắn đều thông báo cho bạn",
  "notifications.levelMentionsHint": "Chỉ khi được nhắc đến, @all và tin nhắn trực tiếp",
  "notifications.levelNoneHint": "Đã tắt tiếng — không thông báo hay âm thanh",
  "notifications.hint.mentionsOnlyLocal": "Chỉ lưu trong ppipac — nền tảng này không hỗ trợ chế độ chỉ nhắc đến.",
  "notifications.hint.durationUnsupported": "Chỉ lưu trong ppipac — nền tảng này không hỗ trợ thời lượng tắt tiếng đó.",
  "notifications.hint.unsupportedBotApi": "Chỉ lưu trong ppipac — tài khoản bot không thể thay đổi thông báo của nền tảng.",
  "notifications.hint.unsupportedApi": "Chỉ lưu trong ppipac — nền tảng này không cho phép thay đổi thông báo.",
  "notifications.hint.bridgeError": "Đã lưu trong ppipac, nhưng nền tảng chưa áp dụng. Hãy thử lại khi có kết nối.",
  "notifications.hint.platformDiffers": "Nền tảng đã áp dụng cài đặt khác: {mode}.",
  "notifications.hint.generic": "Chỉ lưu trong ppipac — nền tảng chưa áp dụng mức thông báo này.",
  "newChat.title": "Cuộc trò chuyện mới",
  "newChat.placeholder": "Tìm người hoặc nhập số",
  "newChat.recent": "Cuộc trò chuyện gần đây",
  "newChat.resultsFor": "Kết quả cho “{query}”",
  "newChat.quickActions": "Bắt đầu theo cách khác",
  "newChat.smsQuickAction": "SMS mới theo số",
  "newChat.ppipacQuickAction": "Cuộc trò chuyện ppipac mới",
  "newChat.ppipacRowTitle": "Cuộc trò chuyện ppipac mới với @{username}",
  "newChat.ppipacRowSubtitle": "Phòng cục bộ trên máy chủ này",
  "newChat.smsRowTitle": "SMS mới đến {phone}",
  "newChat.smsRowSubtitle": "Nhắn tin đến số này",
  "newChat.searching": "Đang tìm kiếm…",
  "newChat.noResultsTitle": "Không tìm thấy ai",
  "newChat.noResultsBody": "Không có gì khớp với “{query}” trong các tài khoản đã kết nối.",
  "newChat.emptyTitle": "Chưa có cuộc trò chuyện gần đây",
  "newChat.emptyBody": "Tìm tên, @người dùng hoặc số điện thoại để bắt đầu cuộc trò chuyện.",
  "newChat.partial": "Không thể tìm kiếm một số tài khoản. Kết quả có thể không đầy đủ.",
  "newChat.actionOpen": "Mở",
  "newChat.actionCreate": "Cuộc trò chuyện mới",
  "newChat.actionUnavailable": "Không khả dụng",
  "newChat.existingOnly": "Trên {source} chỉ có thể mở cuộc trò chuyện hiện có.",
  "newChat.errOffline": "Bạn đang ngoại tuyến. Hãy thử lại khi có kết nối.",
  "newChat.errInvalid": "Yêu cầu đó không hợp lệ. Hãy kiểm tra liên hệ và thử lại.",
  "newChat.errUnsupportedSource": "Nguồn này không thể bắt đầu cuộc trò chuyện mới.",
  "newChat.errRateLimited": "Quá nhiều lần thử. Hãy đợi một lát rồi thử lại.",
  "newChat.errNotFound": "Không tìm thấy liên hệ đó.",
  "newChat.errAccountNotFound": "Tài khoản đó không còn được kết nối.",
  "newChat.errAccountRequired": "Chọn tài khoản để dùng cho nguồn này.",
  "newChat.errBridgeUnavailable": "Nguồn này hiện không thể truy cập.",
  "newChat.errUnauthorized": "Phiên của bạn đã kết thúc. Hãy đăng nhập lại.",
  "newChat.errLocked": "Két đang khóa. Hãy mở khóa để bắt đầu cuộc trò chuyện.",
  "newChat.errForbidden": "Bạn không có quyền bắt đầu cuộc trò chuyện này.",
  "newChat.errConflict": "Liên hệ đó đã thay đổi. Hãy làm mới và thử lại.",
  "newChat.errGeneric": "Không thể bắt đầu cuộc trò chuyện. Hãy thử lại.",
  "chat.mentionsOnly": "Chỉ khi được nhắc đến",
  "message.sendError.format": "Nguồn này cần ảnh JPEG hoặc video MP4.",
  "message.sendError.upload": "Không thể tải tệp đính kèm lên.",
  "message.sendError.tooLarge": "Tệp quá lớn để gửi.",
  "message.sendError.unsupported": "Nguồn này không hỗ trợ điều đó.",
  "message.sendError.bridgeDown": "Kết nối tới nguồn này đã bị ngắt.",
  "message.sendError.rateLimited": "Quá nhiều lần thử. Hãy đợi một lát rồi thử lại.",
  "message.sendError.session": "Tài khoản này cần kết nối lại.",
  "message.sendError.network": "Không có kết nối. Hãy thử lại khi trực tuyến.",
  "message.sendError.generic": "Không thể gửi tin nhắn.",
  "composer.pollsReadOnly": "Nguồn này không hỗ trợ tạo bình chọn; các bình chọn hiện có vẫn có thể đọc được.",
  "composer.mentionAll": "Gắn thẻ mọi người",
  "composer.mentions": "Nhắc đến ai đó",
};
