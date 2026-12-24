//Co-created by ai DeepSeek V4.1 Flash 1017
import type { TranslationKey } from "./en";

export const ru: Record<TranslationKey, string> = {
  "common.appTagline":
    "Комната управления разговорами на вашем компьютере.",
  "common.noCloudAccount": "Без облачной учётной записи.",
  "common.noTelemetry": "Без телеметрии.",
  "common.yourServer": "Ваш сервер.",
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
    "Существующие учётные записи могут войти. Владелец может поднять или снять лимит в Настройках.",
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
  "auth.maxUsersPlaceholder": "Без ограничения",
  "auth.ownerAccount": "Учётная запись владельца",
  "auth.setupCheckFailed":
    "Не удалось проверить, настроен ли сервер. Можно всё равно попробовать.",
  "auth.serverSection": "Этот сервер",
  "auth.serverSectionHint":
    "Где он доступен и сколько учётных записей принимает.",
  "auth.publicDomainHint":
    "Адрес, по которому люди попадают на этот сервер. Обычно адрес из браузера.",
  "auth.maxUsersHint":
    "Необязательно. Оставьте пустым или 0 — без ограничения; первая учётная запись — владелец, он может изменить это позже.",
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
  "auth.usernameTaken":
    "Это имя пользователя уже занято на этом сервере. Войдите вместо этого.",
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
  "composer.recordVoiceNote": "Записать голосовое сообщение",
  "composer.recording": "Запись",
  "composer.recordingHint": "Говорите. Остановите, чтобы прикрепить, затем отправьте.",
  "composer.stopRecording": "Стоп",
  "composer.cancelRecording": "Удалить запись",
  "composer.recordingUnsupported": "Этот браузер не умеет записывать звук. Прикрепите аудиофайл.",
  "composer.recordingEmpty": "Ничего не записано. Попробуйте снова.",
  "composer.micDenied": "Доступ к микрофону запрещён. Разрешите его в браузере и попробуйте снова.",
  "composer.recordingFailed": "Не удалось включить микрофон.",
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

  "settings.preferences.title": "Предпочтения",
  "settings.preferences.lede":
    "Параметры по умолчанию для конфиденциальности, архива, медиа, сообщений и уведомлений этой учётной записи. Изменения сразу сохраняются на сервере.",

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

  "prefs.group.privacy": "Конфиденциальность",
  "prefs.group.archive": "Архив",
  "prefs.group.media": "Медиа",
  "prefs.group.messaging": "Сообщения",
  "prefs.group.notifications": "Уведомления",
  "prefs.group.system": "Система",

  "prefs.privacy.read_receipts": "Уведомления о прочтении",
  "prefs.privacy.whatsapp_read_receipts": "Отправлять отчёты о прочтении в WhatsApp",
  "prefs.privacy.typing_indicators": "Индикаторы набора",
  "prefs.privacy.incognito": "Режим инкогнито",
  "prefs.archive.keep_deleted": "Хранить удалённые сообщения",
  "prefs.archive.keep_view_once": "Хранить открытые одноразовые",
  "prefs.archive.confirm_reveal": "Спрашивать перед раскрытием",
  "prefs.media.auto_download": "Автозагрузка медиа",
  "prefs.media.save_to_device": "Сохранять медиа на устройство",
  "prefs.messaging.send_voice_notes": "Отправлять голосовые",
  "prefs.messaging.local_polls": "Локальные опросы",
  "prefs.messaging.scheduler": "Планирование сообщений",
  "prefs.messaging.rules": "Правила сообщений",
  "prefs.messaging.gen_z_mode": "Режим Gen Z",
  "prefs.notifications.mode": "Уведомлять о",
  "prefs.notifications.sound": "Звук уведомлений",
  "prefs.notifications.vibration": "Вибрация",
  "prefs.system.auto_lock_minutes": "Автоблокировка через",
  "prefs.system.auto_update": "Автообновления",
  "prefs.system.update_channel": "Канал обновлений",

  "prefs.privacy.incognito.hint":
    "Уведомления о прочтении и индикаторы набора скрыты от всех, пока инкогнито включён.",
  "prefs.archive.keep_deleted.hint":
    "Удалённые сообщения остаются в архиве, а не исчезают.",
  "prefs.archive.keep_view_once.hint":
    "Сохраняет копию одноразовых медиа после открытия.",
  "prefs.archive.confirm_reveal.hint":
    "Спрашивает перед раскрытием удалённого сообщения или одноразового медиа.",
  "prefs.media.auto_download.hint":
    "Загружать медиа автоматически по Wi-Fi, мобильной сети или никогда.",
  "prefs.system.auto_lock_minutes.hint":
    "Минуты бездействия до блокировки хранилища. 0 отключает автоблокировку.",

  "prefs.option.never": "Никогда",
  "prefs.option.wifi": "Только Wi-Fi",
  "prefs.option.always": "Всегда",
  "prefs.option.all": "Всё",
  "prefs.option.mentions": "Только упоминания",
  "prefs.option.none": "Ничего",
  "prefs.option.stable": "Стабильный",
  "prefs.option.beta": "Бета",

  "prefs.incognitoNote":
    "Инкогнито включён, поэтому уведомления о прочтении и индикаторы набора приостановлены.",
  "prefs.loading": "Загрузка предпочтений…",
  "prefs.loadFailed": "Не удалось загрузить предпочтения.",
  "prefs.pendingNote":
    "Неактивные настройки уже сохраняются в аккаунте, но приложение начнёт применять их только в версии 0.5.0.",
  "prefs.saveFailed": "Изменение не сохранено. Попробуйте ещё раз.",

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
  "connections.login.sendCode": "Отправить код",
  "connections.login.sendingCode": "Отправка кода…",
  "connections.login.code": "Код входа",
  "connections.login.codeHint": "Введите код, который Telegram отправил на {phone}.",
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
  "appearance.scheme": "Светлый или тёмный",

  "settings.appearance.title": "Оформление",
  "settings.appearance.lede":
    "Цветовой режим для всей оболочки: боковая панель, списки, пузыри, поле ввода. Сохраняется в этом браузере до первой отрисовки, поэтому без вспышки.",
  "settings.sound.title": "Звук",
  "settings.sound.lede":
    "ppipac может коротко пискнуть, когда сообщение приходит в другую беседу, а приложение открыто.",
  "settings.sound.toggle": "Проигрывать звук уведомлений",
  "settings.sound.hint":
    "Беззвучные чаты и «Уведомлять о» по-прежнему действуют. Свои сообщения и открытая беседа остаются без звука.",
  "settings.sound.preview": "Прослушать",

  "poll.multipleChoice": "Несколько вариантов",
  "poll.singleChoice": "Один вариант",
  "poll.votesOne": "{count} голос",
  "poll.votesMany": "{count} голосов",
  "poll.anonymous": "Анонимный",
  "poll.closes": "Закрывается {time}",
  "poll.soon": "скоро",
  "poll.statusClosed": "Закрыт",
  "poll.statusExpired": "Истёк",
  "poll.statusNative": "Нативный опрос",
  "poll.statusLocal": "Локальный опрос",
  "poll.options": "Варианты опроса",
  "poll.anonymousVotes": "Анонимные голоса",
  "poll.andMore": "и ещё {count}",
  "poll.voted": "Вы проголосовали. Второй голос не принимается.",
  "poll.yourVote": "Ваш голос",
  "poll.resultsOnly": "Только итоги",
  "poll.vote": "Голосовать",
  "poll.recording": "Записываю голос…",
  "poll.close": "Закрыть опрос",
  "poll.closing": "Закрываю…",
  "poll.closed": "Голосование закрыто.",
  "poll.countsPartial": "голоса с этого устройства",
  "poll.hintClosed": "Этот опрос закрыт. Итоги остаются в беседе.",
  "poll.hintExpired": "Срок этого опроса истёк. Итоги остаются в беседе.",
  "poll.hintNative":
    "Этот опрос живёт на {source}. Голосовать можно отсюда; голос отправляется как ваш привязанный аккаунт.",
  "poll.hintNativeReadOnly":
    "Этот опрос живёт на {source}. Голосуют там; ppipac показывает полученные итоги.",
  "poll.hintLocal":
    "Это локальный опрос. ppipac считает голоса на вашем сервере и публикует результат в беседе.",
  "poll.voteFailed": "Голос не записан. Попробуйте ещё раз.",
  "poll.closeFailed": "Опрос не удалось закрыть. Попробуйте ещё раз.",
  "poll.closeTitle": "Закрыть этот опрос?",
  "poll.closeDescription":
    "Новые голоса больше не принимаются. Итоги остаются в беседе.",
  "poll.closeNativeNote":
    "ppipac просит {source} закрыть опрос, где это разрешает API. Если сеть откажет, опрос останется открытым.",
  "poll.closeLocalNote":
    "Локальный опрос закрывается, а его результат публикуется в беседе как обычное сообщение.",

  "pollComposer.title": "Создать опрос",
  "pollComposer.create": "Создать опрос",
  "pollComposer.creating": "Создаю опрос…",
  "pollComposer.question": "Вопрос",
  "pollComposer.questionHint":
    "Одно предложение. Его увидят все в беседе.",
  "pollComposer.questionPlaceholder": "Где встретимся?",
  "pollComposer.options": "Варианты ({count}/{max})",
  "pollComposer.option": "Вариант {number}",
  "pollComposer.removeOption": "Удалить вариант {number}",
  "pollComposer.addOption": "Добавить вариант",
  "pollComposer.limits":
    "Не меньше {min}, не больше {max}. Повторяющиеся варианты отклоняются.",
  "pollComposer.multiple": "Разрешить несколько вариантов",
  "pollComposer.multipleHint":
    "Каждый участник может выбрать несколько вариантов.",
  "pollComposer.anonymous": "Анонимные голоса",
  "pollComposer.anonymousHint": "Итоги видны, имена — нет.",
  "pollComposer.closes": "Закрывается",
  "pollComposer.closesHint":
    "Оставьте пустым, чтобы опрос оставался открытым, пока кто-нибудь его не закроет.",
  "pollComposer.nativeKindDetail":
    "Опрос живёт на {source}. Голоса проходят через сеть и считаются там.",
  "pollComposer.localKindDetail":
    "У этого источника нет API опросов. ppipac хранит опрос на вашем сервере и считает голоса там.",
  "pollComposer.nativeNote":
    "Этот опрос создаётся на {source}. Голосовать можно отсюда, в том числе после отправки.",
  "pollComposer.localNote":
    "ppipac хранит опрос на вашем сервере и публикует читаемое резюме в беседе.",
  "pollComposer.createFailed": "Опрос не создан.",
  "appearance.schemeLabel": "Colour scheme",
  "appearance.schemeSystem": "System",
  "appearance.schemeLight": "Light",
  "appearance.schemeDark": "Dark",
  "appearance.schemeFollows": "Follows the system theme (now {scheme}).",

  "notifications.title": "Уведомления",
  "notifications.levelAll": "Все сообщения",
  "notifications.levelMentions": "Только упоминания",
  "notifications.levelNone": "Никаких сообщений",
  "notifications.levelAllHint": "Уведомление о каждом сообщении",
  "notifications.levelMentionsHint": "Только упоминания, @all и личные сообщения",
  "notifications.levelNoneHint": "Без звука — никаких уведомлений и звуков",
  "notifications.hint.mentionsOnlyLocal": "Сохранено только в ppipac — эта платформа не умеет «только упоминания».",
  "notifications.hint.durationUnsupported": "Сохранено только в ppipac — эта платформа не поддерживает такую длительность отключения звука.",
  "notifications.hint.unsupportedBotApi": "Сохранено только в ppipac — бот-аккаунты не могут менять уведомления платформы.",
  "notifications.hint.unsupportedApi": "Сохранено только в ppipac — эта платформа не позволяет менять уведомления.",
  "notifications.hint.bridgeError": "Сохранено в ppipac, но платформа не применила настройку. Повторите, когда связь восстановится.",
  "notifications.hint.platformDiffers": "Платформа применила другую настройку: {mode}.",
  "notifications.hint.generic": "Сохранено только в ppipac — платформа не применила этот уровень уведомлений.",
  "newChat.title": "Новый чат",
  "newChat.placeholder": "Поиск людей или ввод номера",
  "newChat.recent": "Недавние чаты",
  "newChat.resultsFor": "Результаты по «{query}»",
  "newChat.quickActions": "Начать иначе",
  "newChat.smsQuickAction": "Новое SMS по номеру",
  "newChat.ppipacQuickAction": "Новый чат ppipac",
  "newChat.ppipacRowTitle": "Новый чат ppipac с @{username}",
  "newChat.ppipacRowSubtitle": "Локальная комната на этом сервере",
  "newChat.smsRowTitle": "Новое SMS на {phone}",
  "newChat.smsRowSubtitle": "Написать на этот номер",
  "newChat.searching": "Поиск…",
  "newChat.noResultsTitle": "Никого не нашли",
  "newChat.noResultsBody": "В подключённых аккаунтах нет совпадений с «{query}».",
  "newChat.emptyTitle": "Недавних чатов пока нет",
  "newChat.emptyBody": "Найдите имя, @пользователя или номер телефона, чтобы начать чат.",
  "newChat.partial": "Некоторые аккаунты не удалось проверить. Результаты могут быть неполными.",
  "newChat.actionOpen": "Открыть",
  "newChat.actionCreate": "Новый чат",
  "newChat.actionUnavailable": "Недоступно",
  "newChat.existingOnly": "В {source} можно открыть только существующие чаты.",
  "newChat.errOffline": "Вы офлайн. Повторите, когда появится подключение.",
  "newChat.errInvalid": "Запрос недействителен. Проверьте контакт и повторите.",
  "newChat.errUnsupportedSource": "Этот источник не может начать новый чат.",
  "newChat.errRateLimited": "Слишком много попыток. Подождите немного и повторите.",
  "newChat.errNotFound": "Не удалось найти этот контакт.",
  "newChat.errAccountNotFound": "Этот аккаунт больше не подключён.",
  "newChat.errAccountRequired": "Выберите аккаунт для этого источника.",
  "newChat.errBridgeUnavailable": "Этот источник сейчас недоступен.",
  "newChat.errUnauthorized": "Сеанс завершён. Войдите снова.",
  "newChat.errLocked": "Хранилище заблокировано. Разблокируйте, чтобы начать чат.",
  "newChat.errForbidden": "У вас нет прав начать этот чат.",
  "newChat.errConflict": "Контакт изменился. Обновите и повторите.",
  "newChat.errGeneric": "Не удалось начать чат. Повторите.",
  "chat.mentionsOnly": "Только упоминания",
  "message.sendError.format": "Этот источник принимает только фото JPEG или видео MP4.",
  "message.sendError.upload": "Не удалось загрузить вложение.",
  "message.sendError.tooLarge": "Файл слишком большой для отправки.",
  "message.sendError.unsupported": "Этот источник это не поддерживает.",
  "message.sendError.bridgeDown": "Соединение с этим источником потеряно.",
  "message.sendError.rateLimited": "Слишком много попыток. Подождите немного и повторите.",
  "message.sendError.session": "Этот аккаунт нужно переподключить.",
  "message.sendError.network": "Нет подключения. Повторите, когда будете онлайн.",
  "message.sendError.generic": "Не удалось отправить сообщение.",
  "composer.pollsReadOnly": "Создание опросов недоступно в этом источнике; существующие опросы остаются читаемыми.",
  "composer.mentionAll": "Отметить всех",
  "composer.mentions": "Упомянуть кого-то",
};
