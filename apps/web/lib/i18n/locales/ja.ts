import type { TranslationKey } from "./en";

export const ja: Record<TranslationKey, string> = {
  "common.appTagline": "あなたのマシン上の会話のためのコントロールルーム。",
  "common.noCloudAccount": "クラウドアカウントは不要。",
  "common.noTelemetry": "テレメトリなし。",
  "common.yourServer": "あなたのサーバー。",
  "common.cancel": "キャンセル",
  "common.close": "閉じる",
  "common.tryAgain": "もう一度試す",
  "common.language": "言語",
  "common.suggestBetterTranslation": "より良い翻訳を提案",
  "common.currentText": "現在のテキスト",
  "common.suggestedTranslation": "提案する翻訳",
  "common.openGitHubIssue": "GitHub で Issue を開く",
  "common.githubIssueNote":
    "GitHub の Issue が入力済みの状態で開きます。そこで送信するまで何も送信されません。",

  "auth.signIn": "サインイン",
  "auth.signInLede": "この ppipac サーバーのアカウントパスワードを使用します。",
  "auth.username": "ユーザー名",
  "auth.password": "パスワード",
  "auth.confirmPassword": "パスワード（確認）",
  "auth.signingIn": "サインインしています…",
  "auth.createAccount": "アカウントを作成",
  "auth.createAccountLede":
    "このアカウントはクラウドサービスではなく、あなたの ppipac サーバーに保存されます。",
  "auth.newHere": "初めてですか？",
  "auth.alreadyHaveAccount": "アカウントをお持ちですか？",
  "auth.registrationClosed": "登録受付終了",
  "auth.registrationClosedLede":
    "この ppipac サーバーは現在、新しいアカウントを受け付けていません。",
  "auth.registrationClosedHint":
    "既存のアカウントは引き続きサインインできます。オーナーは設定から上限を引き上げるか削除できます。",
  "auth.goToSignIn": "サインインへ",
  "auth.unlock": "ロック解除",
  "auth.unlocking": "ロック解除しています…",
  "auth.unlockLede":
    "{username} のボルトはロックされています。メッセージを読んだり送信したりするにはロックを解除してください。",
  "auth.vaultPin": "ボルト PIN",
  "auth.accountPassword": "アカウントのパスワード",
  "auth.pinHint":
    "PIN はこのデバイスから出ません。メッセージを保護する鍵を生成します。",
  "auth.passwordHint":
    "アカウントのパスワードはこのデバイスから出ません。メッセージを保護する鍵を生成します。",
  "auth.notYou": "別のアカウントですか？ サインアウト",
  "auth.signOut": "サインアウト",
  "auth.signOutAndStartAgain": "サインアウトして最初からやり直す",
  "auth.noVault":
    "このタブには解除する暗号化ボルトがありません。サーバーから取得するにはもう一度サインインしてください。",
  "auth.lockNote":
    "サーバーはロック解除中のみボルトの鍵をメモリに保持し、アイドルタイムアウト後に破棄します。",
  "auth.setupTitle": "ppipac をセットアップ",
  "auth.setupLede":
    "このサーバーにはまだアカウントがありません。オーナーアカウントを作成してセットアップを完了してください。",
  "auth.publicDomain": "公開ドメイン",
  "auth.maxUsers": "最大ユーザー数",
  "auth.maxUsersPlaceholder": "無制限",
  "auth.ownerAccount": "オーナーアカウント",
  "auth.setupCheckFailed":
    "サーバーに接続できず、セットアップ済みか確認できませんでした。続行して試すことはできます。",
  "auth.serverSection": "このサーバー",
  "auth.serverSectionHint":
    "アクセスに使うアドレスと、受け付けるアカウント数。",
  "auth.publicDomainHint":
    "このサーバーにアクセスするためのアドレス。通常はブラウザーのアドレスです。",
  "auth.maxUsersHint":
    "任意。空欄または 0 でアカウント数無制限。最初のアカウントがオーナーとなり、後から変更できます。",
  "auth.ownerAccountHint":
    "サインインにはパスワードを使います。暗号化ボルトも同じパスワードで保護されるため、別の PIN はありません。",
  "auth.passwordMin": "8 文字以上。",
  "auth.finishSetupHint":
    "このページでセットアップ済みと表示された場合、先に誰かがセットアップを完了しています。代わりにそのアカウントでサインインしてください。",
  "auth.creatingOwnerAccount": "オーナーアカウントを作成しています…",
  "auth.finishSetup": "セットアップを完了",
  "auth.creatingOwner": "オーナーとボルトを作成しています…",
  "auth.creatingAccount": "アカウントを作成しています…",
  "auth.creatingVault": "ボルトを作成しています…",
  "auth.passwordMinError": "8 文字以上のパスワードを使用してください。",
  "auth.passwordsDontMatch": "パスワードが一致しません。",
  "auth.usernameTaken":
    "そのユーザー名はこのサーバーですでに使われています。代わりにサインインしてください。",
  "auth.usernameHint":
    "3〜64 文字。英字、数字、ピリオド、ハイフン、アンダースコア。",
  "auth.encryptedModeNote":
    "メッセージは保存時に暗号化されます。アカウントのパスワードでボルトを解除します。別の PIN はありません。",
  "auth.plainModeNote":
    "このアカウントはメッセージを暗号化せずに保存します。サーバーファイルにアクセスできる人は誰でも読めます。",
  "auth.signInAgainVault": "ボルトを取得するにはもう一度サインインしてください。",
  "auth.noVaultInTab": "このタブに解除するボルトがありません。もう一度サインインしてください。",
  "auth.wrongPin": "その PIN ではボルトを解除できませんでした。",
  "auth.unreadableVault": "保存されたボルトを読み取れませんでした。",
  "auth.serverRejectedKey":
    "サーバーが解除後の鍵を拒否しました。PIN を確認してもう一度試してください。",
  "auth.autoUnlockFailed":
    "アカウントは作成されましたが、ボルトは自動で解除されませんでした。PIN で解除してください。",
  "auth.lockNotConfirmed":
    "このデバイスではロックされましたが、サーバーがロックを確認しませんでした。接続を確認してください。",
  "auth.missingCredentials": "ユーザー名とパスワードを入力してください。",
  "auth.accountUnavailable": "そのアカウントは現在開けません。",
  "auth.serverNoAnswer":
    "サーバーから応答がありません。アドレスを確認してもう一度試してください。",
  "auth.changeServer": "サーバーアドレスを変更",
  "common.show": "表示",
  "common.hide": "非表示",
  "auth.badCredentials": "ユーザー名またはパスワードが一致しませんでした。",
  "auth.genericError": "失敗しました。もう一度試してください。",
  "auth.sessionEnded": "セッションが終了しました。もう一度サインインしてください。",
  "auth.vaultLockedNotice":
    "ボルトはロックされています。メッセージを読んだり送信したりするにはロックを解除してください。",
  "auth.serverUnreachable":
    "サーバーに接続できません。前回のセッションを表示しています。復旧後、操作は再試行されます。",
  "auth.checkingServer": "このサーバーを確認しています…",
  "auth.alreadySetUp":
    "このサーバーはセットアップ済みです。サインインへ移動しています…",
  "auth.storageQuestion": "このサーバーのメッセージ保存方法を選んでください。",
  "auth.storageExplain":
    "暗号化モードは保存内容を保護します。プレーンモードは暗号化せずに保存します。",
  "auth.storageEncryptedAtRest": "保存時に暗号化",
  "auth.storageEncryptedHint":
    "アカウントのパスワードがこのデバイスで鍵を生成します。別の PIN はなく、忘れても復旧できません。",
  "auth.storagePlainOption": "プレーン（暗号化なし）",
  "auth.storagePlainHint":
    "サーバーファイルを読める人は誰でもメッセージを読めます。何もロックされません。",
  "auth.storageHeading": "ストレージ",
  "auth.encrypted": "暗号化",
  "auth.plain": "プレーン",

  "nav.conversations": "会話",
  "nav.sources": "ソース",
  "nav.later": "後で",
  "nav.settings": "設定",
  "nav.search": "検索",
  "nav.lockNow": "今すぐロック",
  "nav.logOut": "ログアウト",
  "nav.saved": "保存したメッセージ",
  "nav.scheduled": "予約メッセージとリマインダー",

  "chat.unread": "未読 {count} 件",
  "chat.searchPlaceholder": "会話を検索",
  "chat.searchAllMessages": "すべてのメッセージを検索",
  "chat.newDirect": "新しい ppipac メッセージ",
  "chat.directHint": "このサーバー上の別のアカウントのユーザー名を入力してください。メッセージはこのインスタンスに留まり、テキストのみです。",
  "chat.directPlaceholder": "ユーザー名",
  "chat.directStart": "開く",
  "chat.directStarting": "開いています…",
  "chat.directFailed": "会話を開けませんでした。",
  "chat.filterAll": "すべて",
  "chat.filterUnread": "未読",
  "chat.filterSnoozed": "スヌーズ中",
  "chat.filterArchived": "アーカイブ済み",
  "chat.allAccounts": "すべてのアカウント",
  "chat.filterByAccount": "アカウントで絞り込み",
  "chat.filterBySource": "ソースで絞り込み",
  "chat.loading": "会話を読み込んでいます",
  "chat.serverUnreachableTitle": "サーバーに接続できません。",
  "chat.loadFailedTitle": "会話を読み込めませんでした。",
  "chat.serverUnreachableBody":
    "ppipac サーバーが稼働しているか確認して、もう一度試してください。",
  "chat.noChatsTitle": "会話はまだありません。",
  "chat.noChatsBody":
    "WhatsApp、Telegram、Discord、Slack、Matrix、Instagram、Facebook を接続してください。各ソースは独自のバッジ付きでここに表示されます。",
  "chat.connectSource": "ソースを接続",
  "chat.nothingUnread": "未読はありません。",
  "chat.nothingArchived": "アーカイブはありません。",
  "chat.nothingSnoozed": "スヌーズ中はありません。",
  "chat.noMatches": "一致する会話はありません。",
  "chat.nothingUnreadBody":
    "このフィルターの会話はすべて既読です。",
  "chat.nothingArchivedBody":
    "アーカイブした会話は、解除するまでここに残ります。",
  "chat.nothingSnoozedBody":
    "会話の詳細からスヌーズすると、ここに移動します。",
  "chat.noMatchesBody": "「{query}」に一致するものはありません。",
  "chat.clearFilters": "検索とフィルターをクリア",
  "chat.archived": "アーカイブ済み",
  "chat.muted": "ミュート",
  "chat.snoozedUntil": "{time} までスヌーズ中",
  "chat.unsnooze": "スヌーズ解除",
  "chat.filterStarred": "スター付き",
  "chat.nothingStarred": "スター付きの会話はありません。",
  "chat.nothingStarredBody":
    "会話の詳細からスターを付けます。スターはこのデバイスにのみ保存されます。",
  "chat.clearSearch": "検索をクリア",
  "chat.snoozeTitle": "会話をスヌーズ",
  "chat.snoozeHint": "{title} は受信箱から外れ、時刻になると戻ります。",

  "composer.writeMessage": "メッセージを書く",
  "composer.editMessage": "メッセージを編集",
  "composer.messageText": "メッセージ本文",
  "composer.editMessageText": "メッセージ本文を編集",
  "composer.sendMessage": "送信",
  "composer.saveEdit": "編集を保存",
  "composer.cancelReply": "返信をキャンセル",
  "composer.cancelEdit": "編集をキャンセル",
  "composer.removeAttachment": "添付ファイルを削除",
  "composer.attachFile": "写真、ファイル、ボイスメモを添付",
  "composer.attach": "添付",
  "composer.voiceNote": "ボイスメモ",
  "composer.recordVoiceNote": "ボイスメモを録音",
  "composer.recording": "録音中",
  "composer.recordingHint": "今話してください。停止して添付し、送信します。",
  "composer.stopRecording": "停止",
  "composer.cancelRecording": "録音を破棄",
  "composer.recordingUnsupported": "このブラウザーは音声を録音できません。代わりに音声ファイルを添付してください。",
  "composer.recordingEmpty": "何も録音されませんでした。もう一度試してください。",
  "composer.micDenied": "マイクへのアクセスが拒否されました。ブラウザーで許可してもう一度試してください。",
  "composer.recordingFailed": "マイクを起動できませんでした。",
  "composer.sticker": "ステッカー",
  "composer.poll": "投票",
  "composer.messageNotScheduled": "メッセージを予約できませんでした。もう一度試してください。",
  "composer.attachVoice": "ボイスメモを添付",
  "composer.sendLater": "後で送信",
  "composer.editNotSaved": "編集を保存できませんでした。",
  "composer.attachFailed":
    "添付ファイルをアップロードできませんでした。添付されたままです。もう一度試してください。",
  "composer.messageNotSent": "メッセージを送信できませんでした。もう一度試してください。",

  "settings.title": "設定",
  "settings.lede":
    "このサーバーのアカウント、ストレージ、コントロールルームの状態。",
  "settings.account": "アカウント",
  "settings.storageMode": "ストレージモード",
  "settings.accountCreated": "アカウント作成日",
  "settings.accountId": "アカウント ID",
  "settings.sessionNote":
    "セッショントークンはこのタブの sessionStorage に保存され、タブを閉じると忘れられます。",
  "settings.storageAndEncryption": "ストレージと暗号化",
  "settings.vaultAndLock": "ボルトとロックの動作",
  "settings.sourcesAndAccounts": "ソースとアカウント",
  "settings.openSourcesPage": "ソースページを開く",
  "settings.dangerZone": "危険ゾーン",
  "settings.logoutBody":
    "ログアウトするとセッショントークンが無効になり、ボルトがロックされます。メッセージはサーバーに残ります。",
  "settings.logoutTitle": "ログアウトしますか？",
  "settings.logoutDescription":
    "サーバー上のセッショントークンを無効にし、このタブから削除します。",
  "settings.logoutDetail":
    "メッセージはサーバーに残り、ボルトはロックされます。戻るにはパスワードでサインインして再度ロックを解除してください。",
  "settings.language": "言語",
  "settings.languageLede":
    "このブラウザーの言語を選択します。選択内容はこのデバイスに保存されます。",
  "settings.interfaceLanguage": "表示言語",
  "settings.languageHint":
    "翻訳はコミュニティによって管理されています。翻訳がないテキストは英語で表示されます。",

  "settings.preferences.title": "環境設定",
  "settings.preferences.lede":
    "このアカウントのプライバシー、アーカイブ、メディア、メッセージング、通知の既定値。変更するとサーバーに保存されます。",

  "settings.encryptedNote1":
    "メッセージとメディアは、ボルトのパスワードから生成した鍵で保存時に暗号化されます。サーバーはボルトのロック解除中、WhatsApp と同期するために鍵をメモリ内に保持し、アイドルタイムアウト後またはロック時に破棄します。",
  "settings.encryptedNote2":
    "これは保存時の暗号化です。ロック解除中は、同期のためにサーバーがメッセージ内容を読めます。サーバーから常に鍵を締め出す方式には、別の鍵設計が必要です。",
  "settings.encryptedNote3":
    "ボルトを盗んだ人は、弱いパスワードをオフラインで推測できます。より長いパスワードか、無関係な単語をいくつか組み合わせる方が安全です。",
  "settings.noPasswordRecovery":
    "パスワードの復旧手段はありません。パスワードを失うと暗号化された内容も失われます。",
  "settings.plainTitle":
    "このアカウントはメッセージを暗号化せずに保存します。",
  "settings.plainBody":
    "サーバーファイルやバックアップを読める人は誰でも、メッセージとメディアを読めます。これは登録時に明示的に選択されたもので、フォールバックではありません。",
  "settings.vaultLockedBody":
    "ボルトはロックされています。パスワードでロックを解除するまで、読むことと送信は利用できません。",
  "settings.vaultUnlockedBody":
    "ボルトはロック解除されています。ロックするとサーバーの鍵は即座に破棄され、次にロック解除するまで保留中の内容は読めなくなります。",
  "settings.vaultPlainBody":
    "プレーンモードのアカウントは常にロック解除されています。破棄すべきボルトの鍵はありません。",
  "settings.autoLockNote":
    "この分数だけ操作がないと、サーバーおよび Web・モバイル・デスクトップのクライアントでボルトがロックされます。0 でアイドルロックを無効にできますが、ロックボタンは即座にロックします。",
  "settings.legalAndSource": "法的情報とソース",
  "settings.legalBody":
    "これらの文書はこのインスタンスを運営する人向けのテンプレートであり、法的助言ではありません。運営者は連絡先と、ここで展開されている正確なバージョンのソースリンクを記入する必要があります。",
  "settings.dangerTitle": "危険ゾーン",
  "settings.dangerBody":
    "ログアウトするとセッショントークンが無効になり、ボルトがロックされます。メッセージはサーバーに残ります。このビルドではアカウント削除は提供されておらず、このページはそれを偽りません。",
  "settings.logOut": "ログアウト",

  "prefs.group.privacy": "プライバシー",
  "prefs.group.archive": "アーカイブ",
  "prefs.group.media": "メディア",
  "prefs.group.messaging": "メッセージング",
  "prefs.group.notifications": "通知",
  "prefs.group.system": "システム",

  "prefs.privacy.read_receipts": "既読通知",
  "prefs.privacy.whatsapp_read_receipts": "WhatsApp に既読通知を送信",
  "prefs.privacy.typing_indicators": "入力中表示",
  "prefs.privacy.incognito": "シークレットモード",
  "prefs.archive.keep_deleted": "削除されたメッセージを保持",
  "prefs.archive.keep_view_once": "開いた一度きりメディアを保持",
  "prefs.archive.confirm_reveal": "表示前に確認",
  "prefs.media.auto_download": "メディアを自動ダウンロード",
  "prefs.media.save_to_device": "メディアをデバイスに保存",
  "prefs.messaging.send_voice_notes": "ボイスメモを送信",
  "prefs.messaging.local_polls": "ローカル投票",
  "prefs.messaging.scheduler": "メッセージスケジューラー",
  "prefs.messaging.rules": "メッセージルール",
  "prefs.messaging.gen_z_mode": "Z 世代モード",
  "prefs.notifications.mode": "通知する対象",
  "prefs.notifications.sound": "通知音",
  "prefs.notifications.vibration": "振動",
  "prefs.system.auto_lock_minutes": "自動ロックまでの時間",
  "prefs.system.auto_update": "自動更新",
  "prefs.system.update_channel": "更新チャンネル",

  "prefs.privacy.incognito.hint":
    "既読通知と入力中表示は、シークレットをオフにするまで全員に対してオフのままです。",
  "prefs.archive.keep_deleted.hint":
    "削除されたメッセージは消えずにアーカイブに残ります。",
  "prefs.archive.keep_view_once.hint":
    "開いた一度きりメディアのコピーを保持します。",
  "prefs.archive.confirm_reveal.hint":
    "削除されたメッセージや一度きりメディアを表示する前に確認します。",
  "prefs.media.auto_download.hint":
    "メディアを Wi-Fi、モバイルデータ、または一切自動でダウンロードするかを選びます。",
  "prefs.system.auto_lock_minutes.hint":
    "ボルトがロックされるまでの無操作時間（分）。0 で自動ロックを無効にします。",

  "prefs.option.never": "しない",
  "prefs.option.wifi": "Wi-Fi のみ",
  "prefs.option.always": "常に",
  "prefs.option.all": "すべて",
  "prefs.option.mentions": "メンションのみ",
  "prefs.option.none": "なし",
  "prefs.option.stable": "安定版",
  "prefs.option.beta": "ベータ版",

  "prefs.incognitoNote":
    "シークレットがオンになっているため、既読通知と入力中表示は一時停止されています。",
  "prefs.loading": "環境設定を読み込んでいます…",
  "prefs.loadFailed": "環境設定を読み込めませんでした。",
  "prefs.pendingNote":
    "グレーの設定はアカウントに保存済みです。アプリは 0.5.0 から適用を開始します。",
  "prefs.saveFailed": "その変更は保存されませんでした。もう一度試してください。",

  "feedback.title": "より良い翻訳を提案",
  "feedback.description":
    "現在のテキストと提案内容が GitHub の Issue に含まれます。そこで送信するまで何も送信されません。",
  "feedback.key": "翻訳キー",
  "feedback.suggestedPlaceholder": "より良い表現を入力（任意）",
  "feedback.open": "GitHub で Issue を開く",
  "feedback.note": "テレメトリはありません。リンクは GitHub を開くだけです。",

  "connections.mode": "サインインモード",
  "connections.modeBot": "ボット / インテグレーション",
  "connections.modeUser": "あなた自身のアカウント",
  "connections.modeBotHint": "ボットとして動作します。追加されたチャットのみ表示されます。",
  "connections.modeUserHint": "あなたとして動作し、あなたのアカウントに見えるものが見えます。Beeper のように。",
  "connections.modeUnavailable": "このソースでは、あなた自身のアカウントはまだ利用できません。ボットまたは API トークンを使用してください。",
  "connections.unofficialWarning": "これは非公式 API を使用します。予告なく動作しなくなる可能性があり、プラットフォームがアカウントを制限または BAN する可能性があります。",
  "connections.unofficialAcknowledge": "動作しなくなることやアカウントが BAN される可能性があることを理解しました。",
  "connections.acknowledgeRequired": "接続する前にリスクを理解したことを確認してください。",
  "connections.login.title": "サインインを完了",
  "connections.login.pending": "アカウントは保存されました。今すぐサインインを完了するか、キャンセルして後で再接続してください。",
  "connections.login.sendCode": "コードを送信",
  "connections.login.sendingCode": "コードを送信しています…",
  "connections.login.code": "ログインコード",
  "connections.login.codeHint": "Telegram が {phone} に送信したコードを入力してください。",
  "connections.login.verify": "確認",
  "connections.login.verifying": "確認しています…",
  "connections.login.password": "2 段階認証パスワード",
  "connections.login.passwordHint": "2 段階認証が有効です。このアカウントのパスワードを入力してください。",
  "connections.login.connected": "サインインしました。ブリッジを起動しています。",
  "connections.login.failed": "サインインに失敗しました。コードを確認してもう一度試してください。",
  "connections.login.codeInvalid": "そのコードは受け付けられませんでした。もう一度試してください。",
  "connections.login.notSupported": "このソースは対話式のコードを使用しません。正しい認証情報で再接続してください。",
  "connections.login.retry": "新しいコードを送信",
  "connections.login.cancel": "サインインをキャンセル",
  "connections.login.abandoned": "アカウントは保存されました。サインインは完了していません。準備ができたら再接続してください。",
  "appearance.scheme": "ライトまたはダーク",

  "settings.appearance.title": "外観",
  "settings.appearance.lede":
    "シェル全体（サイドバー、リスト、バブル、コンポーザー）のカラーモード。最初の描画前にこのブラウザーに保存されるため、ちらつきません。",
  "settings.sound.title": "サウンド",
  "settings.sound.lede":
    "アプリを開いている間に別の会話へメッセージが届くと、ppipac は短い通知音を再生できます。",
  "settings.sound.toggle": "通知でサウンドを再生",
  "settings.sound.hint":
    "ミュートしたチャットや通知の「通知する対象」は引き続き適用されます。自分のメッセージと開いている会話は無音のままです。",
  "settings.sound.preview": "試聴",

  "poll.multipleChoice": "複数選択",
  "poll.singleChoice": "単一選択",
  "poll.votesOne": "{count} 票",
  "poll.votesMany": "{count} 票",
  "poll.anonymous": "匿名",
  "poll.closes": "{time} に終了",
  "poll.soon": "まもなく",
  "poll.statusClosed": "終了",
  "poll.statusExpired": "期限切れ",
  "poll.statusNative": "ネイティブ投票",
  "poll.statusLocal": "ローカル投票",
  "poll.options": "投票の選択肢",
  "poll.anonymousVotes": "匿名投票",
  "poll.andMore": "ほか {count} 件",
  "poll.voted": "投票しました。2 回目の投票は受け付けられません。",
  "poll.yourVote": "あなたの投票",
  "poll.resultsOnly": "結果のみ",
  "poll.vote": "投票",
  "poll.recording": "投票を記録しています…",
  "poll.close": "投票を終了",
  "poll.closing": "終了しています…",
  "poll.closed": "投票は終了しました。",
  "poll.countsPartial": "このデバイスでの集計",
  "poll.hintClosed": "この投票は終了しています。集計結果は会話に保持されます。",
  "poll.hintExpired": "この投票は期限切れです。集計結果は会話に保持されます。",
  "poll.hintNative":
    "この投票は {source} 上にあります。ここから投票でき、ペアリングされたアカウントとして送信されます。",
  "poll.hintNativeReadOnly":
    "この投票は {source} 上にあります。投票はそこで行われ、ppipac は受け取った集計を表示します。",
  "poll.hintLocal":
    "これはローカル投票です。ppipac はあなたのサーバーで票を集計し、結果をチャットに投稿します。",
  "poll.voteFailed": "投票を記録できませんでした。もう一度試してください。",
  "poll.closeFailed": "投票を終了できませんでした。もう一度試してください。",
  "poll.closeTitle": "この投票を終了しますか？",
  "poll.closeDescription":
    "これ以上投票は受け付けられません。集計結果は会話に残ります。",
  "poll.closeNativeNote":
    "ppipac は API が許可する場合、{source} に投票の終了を依頼します。ネットワークが拒否した場合、投票は開いたままです。",
  "poll.closeLocalNote":
    "ローカル投票が終了し、結果が通常のメッセージとしてチャットに投稿されます。",

  "pollComposer.title": "投票を作成",
  "pollComposer.create": "投票を作成",
  "pollComposer.creating": "投票を作成しています…",
  "pollComposer.question": "質問",
  "pollComposer.questionHint":
    "一文で。会話の全員に表示されます。",
  "pollComposer.questionPlaceholder": "どこで会いましょうか？",
  "pollComposer.options": "選択肢（{count}/{max}）",
  "pollComposer.option": "選択肢 {number}",
  "pollComposer.removeOption": "選択肢 {number} を削除",
  "pollComposer.addOption": "選択肢を追加",
  "pollComposer.limits":
    "最小 {min}、最大 {max}。重複する選択肢は拒否されます。",
  "pollComposer.multiple": "複数選択を許可",
  "pollComposer.multipleHint": "投票者はそれぞれ複数の選択肢を選べます。",
  "pollComposer.anonymous": "匿名投票",
  "pollComposer.anonymousHint": "集計は表示されますが、投票者の名前は表示されません。",
  "pollComposer.closes": "終了日時",
  "pollComposer.closesHint":
    "空欄にすると、誰かが終了するまで投票は開いたままです。",
  "pollComposer.nativeKindDetail":
    "投票は {source} 上に置かれます。投票はネットワーク経由で行われ、そこで集計されます。",
  "pollComposer.localKindDetail":
    "このソースには投票 API がありません。ppipac はあなたのサーバーに投票を保存し、そこで票を集計します。",
  "pollComposer.nativeNote":
    "この投票は {source} 上に作成されます。送信後も含め、ここから投票できます。",
  "pollComposer.localNote":
    "ppipac はあなたのサーバーに投票を保存し、読みやすい要約をチャットに投稿します。",
  "pollComposer.createFailed": "投票を作成できませんでした。",
  "appearance.schemeLabel": "Colour scheme",
  "appearance.schemeSystem": "System",
  "appearance.schemeLight": "Light",
  "appearance.schemeDark": "Dark",
  "appearance.schemeFollows": "Follows the system theme (now {scheme}).",

  "notifications.title": "通知",
  "notifications.levelAll": "すべてのメッセージ",
  "notifications.levelMentions": "メンションのみ",
  "notifications.levelNone": "メッセージなし",
  "notifications.levelAllHint": "すべてのメッセージで通知します",
  "notifications.levelMentionsHint": "メンション、@all、ダイレクトメッセージのみ",
  "notifications.levelNoneHint": "サイレント — 通知もサウンドもありません",
  "notifications.hint.mentionsOnlyLocal": "ppipac にのみ保存 — このプラットフォームはメンションのみに対応していません。",
  "notifications.hint.durationUnsupported": "ppipac にのみ保存 — このプラットフォームはそのミュート期間に対応していません。",
  "notifications.hint.unsupportedBotApi": "ppipac にのみ保存 — ボットアカウントはプラットフォームの通知を変更できません。",
  "notifications.hint.unsupportedApi": "ppipac にのみ保存 — このプラットフォームは通知の変更を許可していません。",
  "notifications.hint.bridgeError": "ppipac に保存しましたが、プラットフォームには適用されませんでした。接続が戻ったらもう一度試してください。",
  "notifications.hint.platformDiffers": "プラットフォームでは別の設定が適用されました: {mode}。",
  "notifications.hint.generic": "ppipac にのみ保存 — プラットフォームはこの通知レベルを適用しませんでした。",
  "newChat.title": "新しいチャット",
  "newChat.placeholder": "人を検索するか番号を入力",
  "newChat.recent": "最近のチャット",
  "newChat.resultsFor": "「{query}」の結果",
  "newChat.quickActions": "別の方法で始める",
  "newChat.smsQuickAction": "番号で新しい SMS",
  "newChat.ppipacQuickAction": "新しい ppipac チャット",
  "newChat.ppipacRowTitle": "@{username} との新しい ppipac チャット",
  "newChat.ppipacRowSubtitle": "このサーバーのローカルルーム",
  "newChat.smsRowTitle": "{phone} への新しい SMS",
  "newChat.smsRowSubtitle": "この番号にメッセージを送る",
  "newChat.searching": "検索中…",
  "newChat.noResultsTitle": "誰も見つかりませんでした",
  "newChat.noResultsBody": "接続済みのアカウントに「{query}」と一致するものはありません。",
  "newChat.emptyTitle": "最近のチャットはまだありません",
  "newChat.emptyBody": "チャットを始めるには、名前、@ユーザー名、電話番号を検索してください。",
  "newChat.partial": "一部のアカウントを検索できませんでした。結果が不完全な場合があります。",
  "newChat.actionOpen": "開く",
  "newChat.actionCreate": "新しいチャット",
  "newChat.actionUnavailable": "利用不可",
  "newChat.existingOnly": "{source} では既存のチャットのみ開けます。",
  "newChat.errOffline": "オフラインです。接続してからもう一度試してください。",
  "newChat.errInvalid": "そのリクエストは無効です。連絡先を確認してもう一度試してください。",
  "newChat.errUnsupportedSource": "このソースでは新しいチャットを開始できません。",
  "newChat.errRateLimited": "試行回数が多すぎます。少し待ってからもう一度試してください。",
  "newChat.errNotFound": "その連絡先は見つかりませんでした。",
  "newChat.errAccountNotFound": "そのアカウントはもう接続されていません。",
  "newChat.errAccountRequired": "このソースで使うアカウントを選択してください。",
  "newChat.errBridgeUnavailable": "このソースには現在到達できません。",
  "newChat.errUnauthorized": "セッションが終了しました。再度サインインしてください。",
  "newChat.errLocked": "ボルトがロックされています。ロックを解除してチャットを始めてください。",
  "newChat.errForbidden": "このチャットを開始する権限がありません。",
  "newChat.errConflict": "連絡先が変更されました。更新してもう一度試してください。",
  "newChat.errGeneric": "チャットを開始できませんでした。もう一度試してください。",
  "chat.mentionsOnly": "メンションのみ",
  "message.sendError.format": "このソースには JPEG 写真または MP4 動画が必要です。",
  "message.sendError.upload": "添付ファイルをアップロードできませんでした。",
  "message.sendError.tooLarge": "ファイルが送信できるサイズを超えています。",
  "message.sendError.unsupported": "このソースはそれに対応していません。",
  "message.sendError.bridgeDown": "このソースへの接続が切断されています。",
  "message.sendError.rateLimited": "試行回数が多すぎます。少し待ってからもう一度試してください。",
  "message.sendError.session": "このアカウントは再接続が必要です。",
  "message.sendError.network": "接続がありません。オンラインになってからもう一度試してください。",
  "message.sendError.generic": "メッセージを送信できませんでした。",
  "composer.pollsReadOnly": "このソースでは投票を作成できません。既存の投票は引き続き閲覧できます。",
  "composer.mentionAll": "全員にメンション",
  "composer.mentions": "誰かにメンション",
};
