//Co-created by ai DeepSeek V4.1 Flash 1017
import type { TranslationKey } from "./en";

export const ru: Record<TranslationKey, string> = {
  "common.appTagline":
    "Комната управления разговорами на вашем компьютере.",
  "common.noCloudAccount": "Без облачной учётной записи.",
  "common.noTelemetry": "Без телеметрии.",
  "common.yourServer": "Ваш сервер.",
  "common.back": "Назад",
  "common.cancel": "Отмена",
  "common.close": "Закрыть",
  "common.tryAgain": "Повторить",
  "common.language": "Язык",
  "common.suggestBetterTranslation": "Предложить лучший перевод",
  "common.currentText": "Текущий текст",
  "common.suggestedTranslation": "Предлагаемый перевод",
  "common.openGitHubIssue": "Открыть issue на GitHub",
  "common.githubIssueNote":
    "Открывает предзаполненный issue на GitHub. Ничего не отправляется, пока вы не отправите его там.",

  "auth.signIn": "Войти",
  "auth.signInLede":
    "Используйте пароль учётной записи на этом сервере ppipac.",
  "auth.username": "Имя пользователя",
  "auth.password": "Пароль",
  "auth.confirmPassword": "Подтвердите пароль",
  "auth.signingIn": "Вход…",
  "auth.createAccount": "Создать учётную запись",
  "auth.createAccountLede":
    "Эта учётная запись живёт на вашем сервере ppipac, а не в облаке.",
  "auth.newHere": "Впервые здесь?",
  "auth.alreadyHaveAccount": "Уже есть учётная запись?",
  "auth.registrationClosed": "Регистрация закрыта",
  "auth.registrationClosedLede":
    "Этот сервер ppipac сейчас не принимает новые учётные записи.",
  "auth.registrationClosedHint":
    "Существующие учётные записи могут войти. Владелец может поднять лимит в Настройках.",
  "auth.goToSignIn": "Перейти ко входу",
  "auth.unlock": "Разблокировать",
  "auth.unlocking": "Разблокировка…",
  "auth.unlockLede":
    "Хранилище {username} заблокировано. Разблокируйте его, чтобы читать и отправлять сообщения.",
  "auth.vaultPin": "PIN хранилища",
  "auth.accountPassword": "Пароль учётной записи",
  "auth.pinHint":
    "Ваш PIN никогда не покидает это устройство. Из него выводится ключ, защищающий сообщения.",
  "auth.passwordHint":
    "Ваш пароль никогда не покидает это устройство. Из него выводится ключ, защищающий сообщения.",
  "auth.notYou": "Не вы? Выйти",
  "auth.signOut": "Выйти",
  "auth.signOutAndStartAgain": "Выйти и начать заново",
  "auth.noVault":
    "В этой вкладке нет зашифрованного хранилища для разблокировки. Войдите снова, чтобы получить его с сервера.",
  "auth.lockNote":
    "Сервер держит ключ хранилища в памяти только пока оно разблокировано и отбрасывает его после тайм-аута бездействия.",
  "auth.setupTitle": "Настроить ppipac",
  "auth.setupLede":
    "На этом сервере ещё нет учётных записей. Создайте учётную запись владельца, чтобы завершить настройку.",
  "auth.publicDomain": "Публичный домен",
  "auth.maxUsers": "Макс. пользователей",
  "auth.ownerAccount": "Учётная запись владельца",
  "auth.setupCheckFailed":
    "Не удалось проверить, настроен ли сервер. Можно всё равно попробовать.",
  "auth.serverSection": "Этот сервер",
  "auth.serverSectionHint":
    "Где он доступен и сколько учётных записей принимает.",
  "auth.publicDomainHint":
    "Адрес, по которому люди попадают на этот сервер. Обычно адрес из браузера.",
  "auth.maxUsersHint":
    "Первая учётная запись — владелец, он может позже поднять лимит.",
  "auth.ownerAccountHint":
    "Для входа используется пароль. Зашифрованное хранилище защищено тем же паролем, отдельного PIN нет.",
  "auth.passwordMin": "Не короче 8 символов.",
  "auth.finishSetupHint":
    "Если страница говорит, что сервер уже настроен, кто-то успел раньше. Войдите с той учётной записью.",
  "auth.creatingOwnerAccount": "Создание учётной записи владельца…",
  "auth.finishSetup": "Завершить настройку",
  "auth.creatingOwner": "Создание владельца и хранилища…",
  "auth.creatingAccount": "Создание учётной записи…",
  "auth.creatingVault": "Создание хранилища…",
  "auth.passwordMinError": "Используйте пароль не короче 8 символов.",
  "auth.passwordsDontMatch": "Пароли не совпадают.",
  "auth.usernameHint":
    "3–64 символа. Буквы, цифры, точки, дефисы и подчёркивания.",
  "auth.encryptedModeNote":
    "Сообщения шифруются в состоянии покоя. Пароль учётной записи разблокирует хранилище; отдельного PIN нет.",
  "auth.plainModeNote":
    "Эта учётная запись хранит сообщения без шифрования. Любой с доступом к файлам сервера может их прочитать.",
  "auth.signInAgainVault": "Войдите снова, чтобы получить хранилище.",
  "auth.noVaultInTab":
    "В этой вкладке нет хранилища для разблокировки. Войдите снова.",
  "auth.wrongPin": "Этот PIN не разблокировал хранилище.",
  "auth.unreadableVault": "Не удалось прочитать сохранённое хранилище.",
  "auth.serverRejectedKey":
    "Сервер отклонил разблокированный ключ. Проверьте PIN и повторите.",
  "auth.autoUnlockFailed":
    "Учётная запись создана, но хранилище не разблокировалось автоматически. Разблокируйте его PIN-кодом.",
  "auth.lockNotConfirmed":
    "Заблокировано на этом устройстве, но сервер не подтвердил блокировку. Проверьте подключение.",
  "auth.missingCredentials": "Введите имя пользователя и пароль.",
  "auth.accountUnavailable": "Эту учётную запись сейчас нельзя открыть.",
  "auth.serverNoAnswer":
    "Сервер не ответил. Проверьте адрес и повторите.",
  "auth.changeServer": "Изменить адрес сервера",
  "common.show": "Показать",
  "common.hide": "Скрыть",
  "auth.badCredentials": "Имя пользователя или пароль не совпадают.",
  "auth.genericError": "Не получилось. Попробуйте снова.",
  "auth.sessionEnded": "Сеанс завершён. Войдите снова.",
  "auth.vaultLockedNotice":
    "Хранилище заблокировано. Разблокируйте его, чтобы читать и отправлять сообщения.",
  "auth.serverUnreachable":
    "Сервер недоступен. Показан последний сеанс; действия повторятся, когда он вернётся.",
  "auth.checkingServer": "Проверка сервера…",
  "auth.alreadySetUp": "Сервер уже настроен. Переходим ко входу…",
  "auth.storageQuestion": "Выберите, как этот сервер хранит сообщения.",
  "auth.storageExplain":
    "Зашифрованный режим защищает сохранённое содержимое. Незашифрованный режим хранит его без защиты.",
  "auth.storageEncryptedAtRest": "Зашифровано в состоянии покоя",
  "auth.storageEncryptedHint":
    "Пароль учётной записи выводит ключ на этом устройстве. Отдельного PIN нет, и восстановления при забытом пароле тоже.",
  "auth.storagePlainOption": "Без шифрования",
  "auth.storagePlainHint":
    "Любой, кто может читать файлы сервера, может читать ваши сообщения. Ничего не заблокировано.",
  "auth.storageHeading": "Хранилище",
  "auth.encrypted": "Зашифровано",
  "auth.plain": "Без шифрования",

  "nav.conversations": "Разговоры",
  "nav.sources": "Источники",
  "nav.later": "Позже",
  "nav.settings": "Настройки",
  "nav.search": "Поиск",
  "nav.lockNow": "Заблокировать",
  "nav.logOut": "Выйти",
  "nav.saved": "Сохранённые сообщения",
  "nav.scheduled": "Запланированные сообщения и напоминания",

  "chat.unread": "{count} непрочитанных",
  "chat.searchPlaceholder": "Поиск разговоров",
  "chat.searchAllMessages": "Искать во всех сообщениях",
  "chat.newDirect": "Новое сообщение ppipac",
  "chat.directHint": "Введите имя пользователя другого аккаунта на этом сервере. Сообщения остаются на этом экземпляре и содержат только текст.",
  "chat.directPlaceholder": "имя пользователя",
  "chat.directStart": "Открыть",
  "chat.directStarting": "Открытие…",
  "chat.directFailed": "Не удалось открыть беседу.",
  "chat.filterAll": "Все",
  "chat.filterUnread": "Непрочитанные",
  "chat.filterSnoozed": "Отложенные",
  "chat.filterArchived": "В архиве",
  "chat.allAccounts": "Все учётные записи",
  "chat.filterByAccount": "Фильтр по учётной записи",
  "chat.filterBySource": "Фильтр по источнику",
  "chat.loading": "Загрузка разговоров",
  "chat.serverUnreachableTitle": "Сервер недоступен.",
  "chat.loadFailedTitle": "Не удалось загрузить разговоры.",
  "chat.serverUnreachableBody":
    "Проверьте, работает ли сервер ppipac, и повторите.",
  "chat.noChatsTitle": "Разговоров пока нет.",
  "chat.noChatsBody":
    "Подключите WhatsApp, Telegram, Discord, Slack, Matrix, Instagram или Facebook. Каждый источник появится здесь со своим значком.",
  "chat.connectSource": "Подключить источник",
  "chat.sourceConnected": "Connected",
  "chat.sourceOff": "Off",
  "chat.nothingUnread": "Ничего непрочитанного.",
  "chat.nothingArchived": "Ничего в архиве.",
  "chat.nothingSnoozed": "Ничего отложенного.",
  "chat.noMatches": "Нет подходящих разговоров.",
  "chat.nothingUnreadBody": "Все разговоры в этом фильтре прочитаны.",
  "chat.nothingArchivedBody":
    "Архивные разговоры остаются здесь, пока вы их не восстановите.",
  "chat.nothingSnoozedBody":
    "Отложите разговор в его деталях, чтобы он появился здесь.",
  "chat.noMatchesBody": "Здесь ничего не совпадает с «{query}».",
  "chat.clearFilters": "Очистить поиск и фильтры",
  "chat.archived": "В архиве",
  "chat.muted": "Без звука",
  "chat.snoozedUntil": "Отложено до {time}",
  "chat.unsnooze": "Отменить отложение",
  "chat.filterStarred": "Избранные",
  "chat.nothingStarred": "Нет избранных разговоров.",
  "chat.nothingStarredBody":
    "Отметьте разговор в его деталях. Избранное хранится только на этом устройстве.",
  "chat.clearSearch": "Очистить поиск",
  "chat.snoozeTitle": "Отложить разговор",
  "chat.snoozeHint":
    "{title} исчезает из входящих и возвращается, когда придёт время.",

  "composer.writeMessage": "Напишите сообщение",
  "composer.caption": "Добавить подпись",
  "compose.open": "Открыть меню действий",
  "compose.close": "Закрыть меню действий",
  "composer.editMessage": "Изменить сообщение",
  "composer.messageText": "Текст сообщения",
  "composer.editMessageText": "Изменить текст сообщения",
  "composer.sendMessage": "Отправить сообщение",
  "composer.saveEdit": "Сохранить изменение",
  "composer.cancelReply": "Отменить ответ",
  "composer.cancelEdit": "Отменить редактирование",
  "composer.removeAttachment": "Убрать вложение",
  "composer.attachFile": "Прикрепить фото, файл или голосовое",
  "composer.attach": "Прикрепить",
  "composer.voiceNote": "Голосовое",
  "composer.recording": "Запись",
  "composer.stopRecording": "Стоп",
  "composer.cancelRecording": "Удалить запись",
  "composer.recordingFailed": "Не удалось включить микрофон.",
  "composer.micDenied": "Доступ к микрофону запрещён. Разрешите его в настройках системы и попробуйте снова.",
  "composer.audioFile": "Аудиофайл",
  "composer.sticker": "Стикер",
  "composer.poll": "Опрос",
  "composer.messageNotScheduled": "Сообщение не удалось запланировать. Повторите.",
  "composer.attachVoice": "Прикрепить голосовое",
  "composer.sendLater": "Отправить позже",
  "composer.editNotSaved": "Изменение не сохранено.",
  "composer.attachFailed":
    "Вложение не загрузилось. Оно всё ещё прикреплено; повторите.",
  "composer.messageNotSent": "Сообщение не отправлено. Повторите.",

  "settings.title": "Настройки",
  "settings.lede":
    "Учётная запись, хранилище и состояние комнаты управления этого сервера.",
  "settings.account": "Учётная запись",
  "settings.storageMode": "Режим хранилища",
  "settings.accountCreated": "Учётная запись создана",
  "settings.accountId": "ID учётной записи",
  "settings.sessionNote":
    "Токен сеанса живёт в sessionStorage этой вкладки и забывается при её закрытии.",
  "settings.storageAndEncryption": "Хранилище и шифрование",
  "settings.vaultAndLock": "Хранилище и блокировка",
  "settings.sourcesAndAccounts": "Источники и учётные записи",
  "settings.openSourcesPage": "Открыть страницу источников",
  "settings.dangerZone": "Опасная зона",
  "settings.logoutBody":
    "Выход отзывает токен сеанса и блокирует хранилище. Сообщения остаются на сервере.",
  "settings.logoutTitle": "Выйти?",
  "settings.logoutDescription":
    "Отзывает токен сеанса на сервере и очищает его из этой вкладки.",
  "settings.logoutDetail":
    "Сообщения остаются на сервере, а хранилище блокируется. Чтобы вернуться, войдите с паролем и разблокируйте снова.",
  "settings.language": "Язык",
  "settings.languageLede":
    "Выберите язык для этого браузера. Выбор сохраняется на этом устройстве.",
  "settings.interfaceLanguage": "Язык интерфейса",
  "settings.languageHint":
    "Переводы поддерживает сообщество. Отсутствующий текст показывается на английском.",

  "settings.encryptedNote1":
    "Сообщения и медиа шифруются в состоянии покоя ключом, выведенным из пароля хранилища. Сервер держит ключ в памяти, пока хранилище разблокировано, чтобы синхронизироваться с WhatsApp, и отбрасывает его после тайм-аута бездействия или при блокировке.",
  "settings.encryptedNote2":
    "Это шифрование в состоянии покоя. Пока хранилище разблокировано, сервер может читать содержимое для синхронизации. Системе, которая держала бы сервер без доступа, понадобился бы другой дизайн ключей.",
  "settings.encryptedNote3":
    "Тот, кто украдёт хранилище, может подбирать слабый пароль офлайн. Более длинный пароль или несколько несвязанных слов надёжнее.",
  "settings.noPasswordRecovery":
    "Восстановления пароля нет. Потеря пароля означает потерю зашифрованного содержимого.",
  "settings.plainTitle": "Эта учётная запись хранит сообщения без шифрования.",
  "settings.plainBody":
    "Любой, кто может читать файлы сервера или резервные копии, может читать ваши сообщения и медиа. Это был явный выбор при регистрации, а не запасной вариант.",
  "settings.vaultLockedBody":
    "Хранилище заблокировано. Чтение и отправка недоступны, пока вы не разблокируете его паролем.",
  "settings.vaultUnlockedBody":
    "Хранилище разблокировано. Блокировка сразу отбрасывает ключ на сервере; ожидающее содержимое станет нечитаемым до следующей разблокировки.",
  "settings.vaultPlainBody":
    "Учётные записи в незашифрованном режиме всегда разблокированы. Ключа хранилища, который можно отбросить, нет.",
  "settings.autoLockNote":
    "Через столько минут бездействия хранилище блокируется на сервере и в веб-, мобильном и настольном клиентах. 0 отключает блокировку по бездействию; кнопка блокировки по-прежнему блокирует сразу.",
  "settings.legalAndSource": "Правовая информация и исходный код",
  "settings.legalBody":
    "Эти документы — шаблоны для того, кто управляет этим экземпляром. Они не являются юридической консультацией. Оператор должен заполнить контакты и ссылку на исходный код именно развёрнутой здесь версии.",
  "settings.dangerTitle": "Опасная зона",
  "settings.dangerBody":
    "Выход отзывает токен сеанса и блокирует хранилище. Сообщения остаются на сервере. Удаление учётной записи в этой сборке недоступно, и страница не будет делать вид, что это не так.",
  "settings.logOut": "Выйти",

  "settings.preferences.title": "Предпочтения",
  "settings.preferences.lede":
    "Синхронизируется с вашей учётной записью на этом сервере. Изменения сохраняются сразу.",
  "settings.preferences.saveFailed":
    "Изменение не сохранено. Попробуйте снова.",

  "prefs.group.privacy": "Приватность",
  "prefs.group.archive": "Архив",
  "prefs.group.media": "Медиа",
  "prefs.group.messaging": "Сообщения",
  "prefs.group.notifications": "Уведомления",
  "prefs.group.system": "Система",
  "prefs.incognitoGating": "Приостановлено, пока включено инкогнито.",
  "prefs.pendingNote":
    "Неактивные настройки уже сохраняются в аккаунте; приложение начнёт применять их в версии 0.5.0.",
  "prefs.option.never": "Никогда",
  "prefs.option.wifi": "Только Wi-Fi",
  "prefs.option.always": "Всегда",
  "prefs.option.all": "Все сообщения",
  "prefs.option.mentions": "Только упоминания",
  "prefs.option.none": "Нет",
  "prefs.option.stable": "Стабильный",
  "prefs.option.beta": "Бета",
  "prefs.privacy.read_receipts": "Отчёты о прочтении",
  "prefs.privacy.whatsapp_read_receipts": "Отправлять отчёты о прочтении в WhatsApp",
  "prefs.privacy.whatsapp_read_receipts.hint":
    "Если выключено, чтение в ppipac никогда не помечает сообщения прочитанными в WhatsApp.",
  "prefs.privacy.typing_indicators": "Индикаторы набора",
  "prefs.privacy.incognito": "Инкогнито",
  "prefs.privacy.incognito.hint":
    "Приостанавливает отчёты о прочтении и индикаторы набора везде, пока включено.",
  "prefs.archive.keep_deleted": "Хранить удалённые сообщения",
  "prefs.archive.keep_deleted.hint":
    "Удалённые сообщения остаются в архиве, пока вы их не уберёте.",
  "prefs.archive.keep_view_once":
    "Хранить открытые медиа с одним просмотром",
  "prefs.archive.keep_view_once.hint":
    "Открытые медиа с одним просмотром остаются на этом сервере.",
  "prefs.archive.confirm_reveal": "Спрашивать перед раскрытием",
  "prefs.archive.confirm_reveal.hint":
    "Запрашивает подтверждение перед раскрытием удалённого сообщения или медиа с одним просмотром.",
  "prefs.media.auto_download": "Автозагрузка",
  "prefs.media.auto_download.hint":
    "Только Wi-Fi загружает лишь в сетях без тарификации. Всегда использует и мобильные данные.",
  "prefs.media.save_to_device": "Сохранять на устройство",
  "prefs.messaging.send_voice_notes": "Отправлять голосовые сообщения",
  "prefs.messaging.local_polls": "Создавать локальные опросы",
  "prefs.messaging.scheduler": "Отложенные сообщения",
  "prefs.messaging.rules": "Правила автоматизации",
  "prefs.messaging.gen_z_mode": "Режим Gen Z",
  "prefs.notifications.mode": "Уровень уведомлений",
  "prefs.notifications.sound": "Звук",
  "prefs.notifications.vibration": "Вибрация",
  "prefs.system.auto_lock_minutes": "Автоблокировка через",
  "prefs.system.auto_lock_minutes.hint":
    "Минуты бездействия до блокировки хранилища. 0 отключает автоблокировку.",
  "prefs.system.auto_update": "Автоматические обновления",
  "prefs.system.update_channel": "Канал обновлений",

  "feedback.title": "Предложить лучший перевод",
  "feedback.description":
    "Текущий текст и ваше предложение попадут в issue на GitHub. Ничего не отправляется, пока вы не отправите его там.",
  "feedback.key": "Ключ перевода",
  "feedback.suggestedPlaceholder":
    "Напишите лучшую формулировку (необязательно)",
  "feedback.open": "Открыть issue на GitHub",
  "feedback.note": "Без телеметрии. Ссылка только открывает GitHub.",

  "connections.mode": "Способ входа",
  "connections.modeBot": "Бот / интеграция",
  "connections.modeUser": "Ваш аккаунт",
  "connections.modeBotHint": "Работает как бот. Видит только чаты, в которые его добавили.",
  "connections.modeUserHint": "Работает как вы и видит то же, что ваш аккаунт, как Beeper.",
  "connections.modeUnavailable": "Ваш аккаунт пока недоступен для этого источника. Используйте бота или API-токен.",
  "connections.unofficialWarning": "Используется неофициальный API. Он может перестать работать без предупреждения, а платформа может ограничить или забанить аккаунт.",
  "connections.unofficialAcknowledge": "Я понимаю, что это может сломаться или привести к бану аккаунта.",
  "connections.acknowledgeRequired": "Подтвердите, что понимаете риск, прежде чем подключать.",
  "connections.login.title": "Завершить вход",
  "connections.login.pending": "Аккаунт сохранён. Завершите вход сейчас или отмените и подключитесь позже.",
  "connections.login.continue": "Continue",
  "connections.login.sendCode": "Отправить код",
  "connections.login.sendingCode": "Отправка кода…",
  "connections.login.code": "Код входа",
  "connections.login.codeHint": "Введите код, который Telegram отправил на {phone}.",
  "connections.login.mfaApp": "Введите код из приложения-аутентификатора (Google Authenticator, Aegis, …).",
  "connections.login.mfaSms": "Код отправлен на ваш телефон по SMS.",
  "connections.login.mfaSmsTo": "Код отправлен на {destination}.",
  "connections.login.mfaEmail": "Код отправлен на вашу электронную почту.",
  "connections.login.mfaEmailTo": "Код отправлен на {destination}.",
  "connections.login.mfaBackup": "Введите резервный код.",
  "connections.login.mfaSecurityKey": "Подтвердите вход с помощью ключа безопасности.",
  "connections.login.verify": "Проверить",
  "connections.login.verifying": "Проверка…",
  "connections.login.password": "Пароль двухэтапной проверки",
  "connections.login.passwordHint": "Включена двухэтапная проверка. Введите пароль этого аккаунта.",
  "connections.login.connected": "Вход выполнен. Мост запускается.",
  "connections.login.failed": "Не удалось войти. Проверьте код и повторите попытку.",
  "connections.login.codeInvalid": "Код не принят. Повторите попытку.",
  "connections.login.notSupported": "Этот источник не использует интерактивный код. Подключите его снова с правильными данными.",
  "connections.login.retry": "Отправить новый код",
  "connections.login.cancel": "Отменить вход",
  "connections.login.abandoned": "Аккаунт сохранён. Вход не завершён; подключитесь, когда будете готовы.",

  "setup.lede": "Ваши сообщения живут на машине, которую контролируете вы.",
  "setup.server": "Адрес сервера",
  "setup.serverHint": "Экземпляр ppipac, который вы хотите использовать. Укажите адрес, доступный с телефона.",
  "setup.address": "Адрес",
  "setup.continue": "Сохранить и продолжить",
  "setup.test": "Проверить подключение",
  "setup.reachable": "ppipac {version} отвечает.",
  "setup.switchWarning": "Сохранение другого сервера завершит сеанс {username} на этом устройстве. Старый сервер сохранит свои данные.",
  "setup.advanced": "Дополнительно",
  "setup.hideAdvanced": "Скрыть дополнительные параметры",
  "setup.advancedHint": "Свой сервер дома? Используйте LAN-адрес компьютера, вне дома — Tailscale или VPN. Публичные серверы должны использовать HTTPS.",
  "setup.emulatorHint": "Эмулятор Android: http://10.0.2.2:8080. Физический телефон не может использовать localhost.",
  "setup.footer": "Адрес сохраняется только на этом устройстве.",
  "setup.invalid": "Этот адрес недействителен.",
  "setup.saveFailed": "Не удалось сохранить адрес.",
};
