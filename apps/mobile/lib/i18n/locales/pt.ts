//Co-created by ai DeepSeek V4.1 Flash 1017
import type { TranslationKey } from "./en";

export const pt: Record<TranslationKey, string> = {
  "common.appTagline": "Uma sala de controlo para conversas na sua máquina.",
  "common.noCloudAccount": "Sem conta na nuvem.",
  "common.noTelemetry": "Sem telemetria.",
  "common.yourServer": "O seu servidor.",
  "common.back": "Voltar",
  "common.cancel": "Cancelar",
  "common.close": "Fechar",
  "common.tryAgain": "Tentar novamente",
  "common.language": "Idioma",
  "common.suggestBetterTranslation": "Sugerir uma tradução melhor",
  "common.currentText": "Texto atual",
  "common.suggestedTranslation": "Tradução sugerida",
  "common.openGitHubIssue": "Abrir issue no GitHub",
  "common.githubIssueNote":
    "Abre uma issue pré-preenchida no GitHub. Nada é enviado até a submeter lá.",

  "auth.signIn": "Iniciar sessão",
  "auth.signInLede":
    "Use a palavra-passe da conta neste servidor ppipac.",
  "auth.username": "Nome de utilizador",
  "auth.password": "Palavra-passe",
  "auth.confirmPassword": "Confirmar palavra-passe",
  "auth.signingIn": "A iniciar sessão…",
  "auth.createAccount": "Criar uma conta",
  "auth.createAccountLede":
    "Esta conta vive no seu servidor ppipac, não na nuvem.",
  "auth.newHere": "É novo por aqui?",
  "auth.alreadyHaveAccount": "Já tem conta?",
  "auth.registrationClosed": "Registo fechado",
  "auth.registrationClosedLede":
    "Este servidor ppipac não está a aceitar novas contas neste momento.",
  "auth.registrationClosedHint":
    "As contas existentes ainda podem iniciar sessão. O proprietário pode aumentar ou remover o limite nas Definições.",
  "auth.goToSignIn": "Ir para iniciar sessão",
  "auth.unlock": "Desbloquear",
  "auth.unlocking": "A desbloquear…",
  "auth.unlockLede":
    "O cofre de {username} está bloqueado. Desbloqueie-o para ler e enviar mensagens.",
  "auth.vaultPin": "PIN do cofre",
  "auth.accountPassword": "Palavra-passe da conta",
  "auth.pinHint":
    "O seu PIN nunca sai deste dispositivo. Dele deriva a chave que protege as mensagens.",
  "auth.passwordHint":
    "A sua palavra-passe nunca sai deste dispositivo. Dela deriva a chave que protege as mensagens.",
  "auth.notYou": "Não é você? Terminar sessão",
  "auth.signOut": "Terminar sessão",
  "auth.signOutAndStartAgain": "Terminar sessão e recomeçar",
  "auth.noVault":
    "Este separador não tem um cofre cifrado para desbloquear. Inicie sessão novamente para o obter do servidor.",
  "auth.lockNote":
    "O servidor mantém a chave do cofre em memória apenas enquanto está desbloqueado e elimina-a após o tempo de inatividade.",
  "auth.setupTitle": "Configurar o ppipac",
  "auth.setupLede":
    "Este servidor ainda não tem contas. Crie a conta de proprietário para concluir a configuração.",
  "auth.publicDomain": "Domínio público",
  "auth.maxUsers": "Máx. utilizadores",
  "auth.ownerAccount": "Conta de proprietário",
  "auth.setupCheckFailed":
    "Não foi possível verificar se o servidor já está configurado. Pode tentar mesmo assim.",
  "auth.serverSection": "Este servidor",
  "auth.serverSectionHint":
    "Onde é alcançado e quantas contas aceita.",
  "auth.publicDomainHint":
    "O endereço que as pessoas usam para chegar a este servidor. Normalmente o do seu navegador.",
  "auth.maxUsersHint":
    "Opcional. Deixe vazio ou 0 para contas ilimitadas; a primeira conta é o proprietário e pode alterar isto mais tarde.",
  "auth.ownerAccountHint":
    "Use uma palavra-passe para iniciar sessão. O cofre cifrado é protegido pela mesma palavra-passe, por isso não há um PIN separado.",
  "auth.passwordMin": "Pelo menos 8 caracteres.",
  "auth.finishSetupHint":
    "Se esta página disser que o servidor já está configurado, alguém terminou primeiro. Inicie sessão com essa conta.",
  "auth.creatingOwnerAccount": "A criar a conta de proprietário…",
  "auth.finishSetup": "Concluir configuração",
  "auth.creatingOwner": "A criar o proprietário e o cofre…",
  "auth.creatingAccount": "A criar a sua conta…",
  "auth.creatingVault": "A criar o seu cofre…",
  "auth.passwordMinError":
    "Use uma palavra-passe com pelo menos 8 caracteres.",
  "auth.passwordsDontMatch": "As palavras-passe não coincidem.",
  "auth.usernameHint":
    "3–64 caracteres. Letras, números, pontos, hífenes e sublinhados.",
  "auth.encryptedModeNote":
    "As mensagens são cifradas em repouso. A palavra-passe da conta desbloqueia o cofre; não há um PIN separado.",
  "auth.plainModeNote":
    "Esta conta guarda mensagens sem cifra. Qualquer pessoa com acesso aos ficheiros do servidor pode lê-las.",
  "auth.signInAgainVault":
    "Inicie sessão novamente para obter o seu cofre.",
  "auth.noVaultInTab":
    "Este separador não tem um cofre para desbloquear. Inicie sessão novamente.",
  "auth.wrongPin": "Esse PIN não desbloqueou o cofre.",
  "auth.unreadableVault": "Não foi possível ler o cofre guardado.",
  "auth.serverRejectedKey":
    "O servidor rejeitou a chave desbloqueada. Verifique o PIN e tente novamente.",
  "auth.autoUnlockFailed":
    "Conta criada, mas o cofre não foi desbloqueado automaticamente. Desbloqueie-o com o PIN.",
  "auth.lockNotConfirmed":
    "Bloqueado neste dispositivo, mas o servidor não confirmou o bloqueio. Verifique a ligação.",
  "auth.missingCredentials": "Introduza o nome de utilizador e a palavra-passe.",
  "auth.accountUnavailable": "Essa conta não pode ser aberta agora.",
  "auth.serverNoAnswer":
    "O servidor não respondeu. Verifique o endereço e tente novamente.",
  "auth.changeServer": "Alterar endereço do servidor",
  "common.show": "Mostrar",
  "common.hide": "Ocultar",
  "auth.badCredentials":
    "O nome de utilizador ou a palavra-passe não coincidem.",
  "auth.genericError": "Isso não funcionou. Tente novamente.",
  "auth.sessionEnded": "A sua sessão terminou. Inicie sessão novamente.",
  "auth.vaultLockedNotice":
    "O cofre está bloqueado. Desbloqueie-o para ler e enviar mensagens.",
  "auth.serverUnreachable":
    "Não é possível alcançar o servidor. A mostrar a última sessão; as ações serão repetidas quando voltar.",
  "auth.checkingServer": "A verificar o servidor…",
  "auth.alreadySetUp":
    "Este servidor já está configurado. A encaminhar para iniciar sessão…",
  "auth.storageQuestion": "Escolha como este servidor guarda as mensagens.",
  "auth.storageExplain":
    "O modo cifrado protege o conteúdo guardado. O modo sem cifra guarda-o sem proteção.",
  "auth.storageEncryptedAtRest": "Cifrado em repouso",
  "auth.storageEncryptedHint":
    "A palavra-passe da conta deriva a chave neste dispositivo. Não há um PIN separado nem recuperação se a esquecer.",
  "auth.storagePlainOption": "Sem cifra",
  "auth.storagePlainHint":
    "Qualquer pessoa que possa ler os ficheiros do servidor pode ler as suas mensagens. Nada está bloqueado.",
  "auth.storageHeading": "Armazenamento",
  "auth.encrypted": "Cifrado",
  "auth.plain": "Sem cifra",

  "nav.conversations": "Conversas",
  "nav.sources": "Fontes",
  "nav.later": "Mais tarde",
  "nav.settings": "Definições",
  "nav.search": "Pesquisar",
  "nav.lockNow": "Bloquear agora",
  "nav.logOut": "Terminar sessão",
  "nav.saved": "Mensagens guardadas",
  "nav.scheduled": "Mensagens agendadas e lembretes",

  "chat.unread": "{count} por ler",
  "chat.searchPlaceholder": "Pesquisar conversas",
  "chat.searchAllMessages": "Pesquisar em todas as mensagens",
  "chat.newDirect": "Nova mensagem ppipac",
  "chat.directHint": "Introduz o nome de utilizador de outra conta neste servidor. As mensagens ficam nesta instância e são apenas texto.",
  "chat.directPlaceholder": "nome de utilizador",
  "chat.directStart": "Abrir",
  "chat.directStarting": "A abrir…",
  "chat.directFailed": "Não foi possível abrir a conversa.",
  "chat.replyPrivately": "Responder em privado",
  "chat.replyPrivatelyUnsupported": "As respostas privadas não estão disponíveis neste chat.",
  "chat.replyPrivatelyUnavailable": "Não é possível enviar mensagem privada a esse remetente.",
  "chat.replyPrivatelyFailed": "Não foi possível abrir o chat privado. Tente novamente.",
  "chat.filterAll": "Todas",
  "chat.filterUnread": "Por ler",
  "chat.filterSnoozed": "Adiadas",
  "chat.filterArchived": "Arquivadas",
  "chat.allAccounts": "Todas as contas",
  "chat.filterByAccount": "Filtrar por conta",
  "chat.filterBySource": "Filtrar por fonte",
  "chat.loading": "A carregar conversas",
  "chat.serverUnreachableTitle": "Não é possível alcançar o servidor.",
  "chat.loadFailedTitle": "Não foi possível carregar as conversas.",
  "chat.serverUnreachableBody":
    "Verifique se o servidor ppipac está a funcionar e tente novamente.",
  "chat.noChatsTitle": "Ainda não há conversas.",
  "chat.noChatsBody":
    "Ligue WhatsApp, Telegram, Discord, Slack, Matrix, Instagram ou Facebook. Cada fonte aparece aqui com o seu símbolo.",
  "chat.connectSource": "Ligar uma fonte",
  "chat.sourceConnected": "Connected",
  "chat.sourceOff": "Off",
  "chat.nothingUnread": "Nada por ler.",
  "chat.nothingArchived": "Nada arquivado.",
  "chat.nothingSnoozed": "Nada adiado.",
  "chat.noMatches": "Nenhuma conversa corresponde.",
  "chat.nothingUnreadBody":
    "Todas as conversas deste filtro foram lidas.",
  "chat.nothingArchivedBody":
    "As conversas arquivadas ficam aqui até as desarquivar.",
  "chat.nothingSnoozedBody":
    "Adie uma conversa nos detalhes para a guardar aqui.",
  "chat.noMatchesBody": "Nada aqui corresponde a «{query}».",
  "chat.clearFilters": "Limpar pesquisa e filtros",
  "chat.archived": "Arquivada",
  "chat.muted": "Silenciada",
  "chat.snoozedUntil": "Adiada até {time}",
  "chat.unsnooze": "Cancelar adiamento",
  "chat.filterStarred": "Favoritas",
  "chat.nothingStarred": "Nenhuma conversa favorita.",
  "chat.nothingStarredBody":
    "Marque uma conversa nos detalhes. As favoritas são locais a este dispositivo.",
  "chat.clearSearch": "Limpar pesquisa",
  "chat.snoozeTitle": "Adiar conversa",
  "chat.snoozeHint":
    "{title} sai da caixa de entrada e volta quando for altura.",

  "composer.writeMessage": "Escreva uma mensagem",
  "composer.caption": "Adicionar legenda",
  "compose.open": "Abrir o menu de ações",
  "compose.close": "Fechar o menu de ações",
  "composer.editMessage": "Editar a mensagem",
  "composer.messageText": "Texto da mensagem",
  "composer.editMessageText": "Editar o texto da mensagem",
  "composer.sendMessage": "Enviar mensagem",
  "composer.saveEdit": "Guardar edição",
  "composer.cancelReply": "Cancelar resposta",
  "composer.cancelEdit": "Cancelar edição",
  "composer.removeAttachment": "Remover anexo",
  "composer.attachFile": "Anexar foto, ficheiro ou nota de voz",
  "composer.attach": "Anexar",
  "composer.voiceNote": "Nota de voz",
  "composer.recording": "Gravando",
  "composer.stopRecording": "Parar",
  "composer.cancelRecording": "Descartar a gravação",
  "composer.recordingFailed": "Não foi possível iniciar o microfone.",
  "composer.micDenied": "O acesso ao microfone foi negado. Permita nas configurações do sistema e tente de novo.",
  "composer.audioFile": "Arquivo de áudio",
  "composer.sticker": "Autocolante",
  "composer.poll": "Sondagem",
  "composer.messageNotScheduled": "A mensagem não foi agendada. Tente novamente.",
  "composer.attachVoice": "Anexar nota de voz",
  "composer.sendLater": "Enviar mais tarde",
  "composer.editNotSaved": "A edição não foi guardada.",
  "composer.attachFailed":
    "O anexo não foi enviado. Continua anexado; tente novamente.",
  "composer.messageNotSent":
    "A mensagem não foi enviada. Tente novamente.",

  "settings.title": "Definições",
  "settings.lede":
    "Conta, armazenamento e estado da sala de controlo deste servidor.",
  "settings.account": "Conta",
  "settings.storageMode": "Modo de armazenamento",
  "settings.accountCreated": "Conta criada",
  "settings.accountId": "ID da conta",
  "settings.sessionNote":
    "O token de sessão vive no sessionStorage deste separador e é esquecido quando o fecha.",
  "settings.storageAndEncryption": "Armazenamento e cifra",
  "settings.vaultAndLock": "Cofre e bloqueio",
  "settings.sourcesAndAccounts": "Fontes e contas",
  "settings.openSourcesPage": "Abrir a página de fontes",
  "settings.dangerZone": "Zona de perigo",
  "settings.logoutBody":
    "Terminar sessão revoga o token e bloqueia o cofre. As mensagens ficam no servidor.",
  "settings.logoutTitle": "Terminar sessão?",
  "settings.logoutDescription":
    "Revoga o token de sessão no servidor e limpa-o deste separador.",
  "settings.logoutDetail":
    "As mensagens ficam no servidor e o cofre bloqueia. Para voltar, inicie sessão com a palavra-passe e desbloqueie novamente.",
  "settings.language": "Idioma",
  "settings.languageLede":
    "Escolha o idioma para este navegador. A escolha é guardada neste dispositivo.",
  "settings.interfaceLanguage": "Idioma da interface",
  "settings.languageHint":
    "As traduções são mantidas pela comunidade. O texto em falta aparece em inglês.",

  "settings.encryptedNote1":
    "As mensagens e os media são cifrados em repouso com uma chave derivada da palavra-passe do cofre. O servidor mantém a chave em memória enquanto o cofre está desbloqueado para poder sincronizar com o WhatsApp, e descarta-a após o tempo de inatividade ou quando bloqueia.",
  "settings.encryptedNote2":
    "Isto é cifra em repouso. Enquanto desbloqueado, o servidor pode ler o conteúdo para o sincronizar. Um sistema que mantivesse o servidor sem acesso precisaria de outro desenho de chaves.",
  "settings.encryptedNote3":
    "Quem roubar o cofre pode testar palavras-passe fracas offline. Uma palavra-passe mais longa ou algumas palavras sem relação é mais seguro.",
  "settings.noPasswordRecovery":
    "Não há recuperação da palavra-passe. Perdê-la significa perder o conteúdo cifrado.",
  "settings.plainTitle": "Esta conta guarda mensagens sem cifra.",
  "settings.plainBody":
    "Qualquer pessoa que possa ler os ficheiros ou as cópias do servidor pode ler as suas mensagens e media. Foi uma escolha explícita no registo; não é um recurso de último caso.",
  "settings.vaultLockedBody":
    "O cofre está bloqueado. Ler e enviar continuam indisponíveis até o desbloquear com a palavra-passe.",
  "settings.vaultUnlockedBody":
    "O cofre está desbloqueado. Bloquear descarta imediatamente a chave do servidor; o conteúdo pendente fica ilegível até ao próximo desbloqueio.",
  "settings.vaultPlainBody":
    "As contas em modo sem cifra estão sempre desbloqueadas. Não há chave de cofre a descartar.",
  "settings.autoLockNote":
    "Após estes minutos sem atividade, o cofre bloqueia no servidor e nos clientes web, móvel e desktop. 0 desativa o bloqueio por inatividade; o botão de bloqueio continua a bloquear de imediato.",
  "settings.legalAndSource": "Informação legal e código-fonte",
  "settings.legalBody":
    "Estes documentos são modelos para quem gere esta instância. Não são aconselhamento jurídico. O operador tem de preencher os contactos e a ligação ao código da versão exata aqui implementada.",
  "settings.dangerTitle": "Zona de perigo",
  "settings.dangerBody":
    "Terminar sessão revoga o token de sessão e bloqueia o cofre. As mensagens ficam no servidor. Apagar a conta não está disponível nesta versão, e esta página não vai fingir o contrário.",
  "settings.logOut": "Terminar sessão",

  "settings.preferences.title": "Preferências",
  "settings.preferences.lede":
    "Sincronizadas com a sua conta neste servidor. As alterações são guardadas à medida que as faz.",
  "settings.preferences.saveFailed":
    "Essa alteração não foi guardada. Tente novamente.",

  "prefs.group.privacy": "Privacidade",
  "prefs.group.archive": "Arquivo",
  "prefs.group.media": "Multimédia",
  "prefs.group.messaging": "Mensagens",
  "prefs.group.notifications": "Notificações",
  "prefs.group.system": "Sistema",
  "prefs.incognitoGating": "Suspenso enquanto o incógnito está ativo.",
  "prefs.pendingNote":
    "As definições esbatidas já ficam guardadas na tua conta; a aplicação só as aplica a partir da 0.5.0.",
  "prefs.option.never": "Nunca",
  "prefs.option.wifi": "Apenas Wi-Fi",
  "prefs.option.always": "Sempre",
  "prefs.option.all": "Todas as mensagens",
  "prefs.option.mentions": "Apenas menções",
  "prefs.option.none": "Nenhuma",
  "prefs.option.stable": "Estável",
  "prefs.option.beta": "Beta",
  "prefs.privacy.read_receipts": "Confirmações de leitura",
  "prefs.privacy.whatsapp_read_receipts": "Enviar confirmações de leitura ao WhatsApp",
  "prefs.privacy.whatsapp_read_receipts.hint":
    "Quando desligado, ler no ppipac nunca marca mensagens como lidas no WhatsApp.",
  "prefs.privacy.typing_indicators": "Indicadores de escrita",
  "prefs.privacy.incognito": "Incógnito",
  "prefs.privacy.incognito.hint":
    "Suspende as confirmações de leitura e os indicadores de escrita em todo o lado enquanto estiver ativo.",
  "prefs.archive.keep_deleted": "Manter mensagens apagadas",
  "prefs.archive.keep_deleted.hint":
    "As mensagens apagadas ficam no arquivo até as remover.",
  "prefs.archive.keep_view_once":
    "Manter multimédia de visualização única aberta",
  "prefs.archive.keep_view_once.hint":
    "A multimédia de visualização única aberta fica guardada neste servidor.",
  "prefs.archive.confirm_reveal": "Confirmar antes de revelar",
  "prefs.archive.confirm_reveal.hint":
    "Pede confirmação antes de revelar uma mensagem apagada ou multimédia de visualização única.",
  "prefs.media.auto_download": "Transferência automática",
  "prefs.media.auto_download.hint":
    "Apenas Wi-Fi transfere apenas em redes sem custos. Sempre usa também dados móveis.",
  "prefs.media.save_to_device": "Guardar no dispositivo",
  "prefs.messaging.send_voice_notes": "Enviar notas de voz",
  "prefs.messaging.local_polls": "Criar sondagens locais",
  "prefs.messaging.scheduler": "Mensagens agendadas",
  "prefs.messaging.rules": "Regras de automatização",
  "prefs.messaging.gen_z_mode": "Modo Gen Z",
  "prefs.notifications.mode": "Nível de notificação",
  "prefs.notifications.sound": "Som",
  "prefs.notifications.vibration": "Vibração",
  "prefs.system.auto_lock_minutes": "Bloqueio automático após",
  "prefs.system.auto_lock_minutes.hint":
    "Minutos de inatividade antes de bloquear o cofre. 0 desativa o bloqueio por inatividade.",
  "prefs.system.auto_update": "Atualizações automáticas",
  "prefs.system.update_channel": "Canal de atualização",

  "feedback.title": "Sugerir uma tradução melhor",
  "feedback.description":
    "O texto atual e a sua sugestão vão para uma issue no GitHub. Nada é enviado até a submeter lá.",
  "feedback.key": "Chave de tradução",
  "feedback.suggestedPlaceholder":
    "Escreva uma formulação melhor (opcional)",
  "feedback.open": "Abrir issue no GitHub",
  "feedback.note": "Sem telemetria. A ligação apenas abre o GitHub.",

  "connections.mode": "Modo de início de sessão",
  "connections.modeBot": "Bot / integração",
  "connections.modeUser": "A sua conta",
  "connections.modeBotHint": "Age como um bot. Só vê as conversas a que foi adicionado.",
  "connections.modeUserHint": "Age como você e vê o que a sua conta vê, como o Beeper.",
  "connections.modeUnavailable": "A sua conta ainda não está disponível para esta fonte. Use um bot ou um token de API.",
  "connections.unofficialWarning": "Isto usa uma API não oficial. Pode deixar de funcionar sem aviso e a plataforma pode limitar ou banir a conta.",
  "connections.unofficialAcknowledge": "Compreendo que isto pode falhar ou levar ao banimento da conta.",
  "connections.acknowledgeRequired": "Confirme que compreende o risco antes de ligar.",
  "connections.login.title": "Terminar início de sessão",
  "connections.login.pending": "A conta está guardada. Termine o início de sessão agora ou cancele e volte a ligar mais tarde.",
  "connections.login.continue": "Continue",
  "connections.login.sendCode": "Enviar código",
  "connections.login.sendingCode": "A enviar código…",
  "connections.login.code": "Código de início de sessão",
  "connections.login.codeHint": "Introduza o código que o Telegram enviou para {phone}.",
  "connections.login.mfaApp": "Introduza o código da sua aplicação de autenticação (Google Authenticator, Aegis, …).",
  "connections.login.mfaSms": "O código foi enviado para o seu telefone por SMS.",
  "connections.login.mfaSmsTo": "O código foi enviado para {destination}.",
  "connections.login.mfaEmail": "O código foi enviado para o seu e-mail.",
  "connections.login.mfaEmailTo": "O código foi enviado para {destination}.",
  "connections.login.mfaBackup": "Introduza um código de reserva.",
  "connections.login.mfaSecurityKey": "Confirme o início de sessão com a sua chave de segurança.",
  "connections.login.verify": "Verificar",
  "connections.login.verifying": "A verificar…",
  "connections.login.password": "Palavra-passe da verificação em dois passos",
  "connections.login.passwordHint": "A verificação em dois passos está ativa. Introduza a palavra-passe desta conta.",
  "connections.login.connected": "Sessão iniciada. O bridge está a arrancar.",
  "connections.login.failed": "O início de sessão falhou. Verifique o código e tente novamente.",
  "connections.login.codeInvalid": "O código não foi aceite. Tente novamente.",
  "connections.login.notSupported": "Esta fonte não usa um código interativo. Volte a ligá-la com as credenciais corretas.",
  "connections.login.retry": "Enviar novo código",
  "connections.login.cancel": "Cancelar início de sessão",
  "connections.login.abandoned": "Conta guardada. O início de sessão não foi concluído; volte a ligar quando quiser.",

  "setup.lede": "As suas mensagens vivem numa máquina que controla.",
  "setup.server": "Endereço do servidor",
  "setup.serverHint": "A instância ppipac que quer usar. Use o endereço a que o telemóvel chega.",
  "setup.address": "Endereço",
  "setup.continue": "Guardar e continuar",
  "setup.test": "Testar ligação",
  "setup.reachable": "ppipac {version} respondeu.",
  "setup.switchWarning": "Ao guardar outro servidor, termina a sessão de {username} neste dispositivo. O servidor antigo mantém os dados.",
  "setup.advanced": "Avançado",
  "setup.hideAdvanced": "Ocultar opções avançadas",
  "setup.advancedHint": "Auto-hospedado em casa? Use o endereço LAN do computador; fora de casa, Tailscale ou uma VPN. Servidores públicos têm de usar HTTPS.",
  "setup.emulatorHint": "Emulador Android: http://10.0.2.2:8080. Um telemóvel físico não pode usar localhost.",
  "setup.footer": "O endereço é guardado apenas neste dispositivo.",
  "setup.invalid": "Esse endereço não é válido.",
  "setup.saveFailed": "O endereço não foi guardado.",
  "settings.experimental.title": "Experimental",
  "settings.experimental.lede": "Experimentos iniciais só de leitura. Podem mudar ou desaparecer sem aviso.",
  "settings.experimental.instagram": "Instagram",
  "settings.experimental.toggle": "Feed e reels do Instagram",
  "settings.experimental.toggleHint": "Explore publicações e reels do Instagram dentro do ppipac sem a app Instagram. Usa a sessão da conta ligada; só leitura.",
  "settings.experimental.openFeed": "Abrir feed",
  "settings.experimental.noAccountCopy": "Ligue primeiro uma conta Instagram em Contas.",
  "settings.experimental.toggleOffCopy": "Ative primeiro o feed e os reels do Instagram.",
  "settings.experimental.reconnectCopy": "A sessão precisa de ser religada em Contas.",
  "settings.experimental.connectedAs": "Ligado como {name}",
  "settings.experimental.localNote": "As funcionalidades experimentais são guardadas neste dispositivo. Nada é publicado, gostado ou partilhado a partir do ppipac.",
  "settings.experimental.accounts": "Contas",
  "settings.experimental.noAccountNotice": "Ainda não há nenhuma conta Instagram ligada. Adicione uma em Contas e volte para abrir o feed.",
  "settings.experimental.reconnect": "Religar",
  "experimental.title": "Instagram",
  "experimental.lede": "Experimental · só leitura",
  "experimental.tabFeed": "Feed",
  "experimental.tabReels": "Reels",
  "experimental.tabsLabel": "Vista experimental do Instagram",
  "experimental.offTitle": "O feed experimental está desligado",
  "experimental.offNoAccountBody": "Ligue uma conta Instagram em Contas e depois ative o feed e os reels do Instagram em Definições → Experimental.",
  "experimental.offToggleBody": "Ative o feed e os reels do Instagram em Definições → Experimental para explorar publicações e reels aqui.",
  "experimental.openAccounts": "Abrir Contas",
  "experimental.openSettings": "Abrir definições experimentais",
  "experimental.retry": "Tentar de novo",
  "experimental.loadMore": "Carregar mais",
  "experimental.feed.loading": "A carregar feed do Instagram",
  "experimental.feed.loadingMore": "A carregar mais…",
  "experimental.feed.noPostsTitle": "Ainda sem publicações",
  "experimental.feed.noPostsBody": "Esta conta Instagram não tem publicações para mostrar. Puxe para baixo para verificar de novo.",
  "experimental.feed.listLabel": "Feed do Instagram",
  "experimental.feed.commentOne": "comentário",
  "experimental.feed.commentMany": "comentários",
  "experimental.feed.noPreview": "Este conteúdo não tem pré-visualização.",
  "experimental.feed.video": "Vídeo",
  "experimental.feed.photo": "Foto",
  "experimental.reels.loading": "A carregar reels…",
  "experimental.reels.loadingMore": "A carregar mais reels…",
  "experimental.reels.noReelsTitle": "Ainda sem reels",
  "experimental.reels.noReelsBody": "Esta conta Instagram ligada não tem reels para mostrar agora. Aparecem aqui quando o Instagram os devolver.",
  "experimental.reels.listLabel": "Reels do Instagram",
  "experimental.reels.tapToUnmute": "Toque para ativar o som",
  "experimental.reels.unmute": "Ativar som",
  "experimental.reels.mute": "Silenciar reel",
  "experimental.reels.play": "Reproduzir reel",
  "experimental.reels.pause": "Pausar reel",
  "experimental.reels.noVideoPlayer": "Esta versão não tem reprodutor de vídeo.",
  "experimental.reels.playbackFailed": "Não foi possível reproduzir este reel.",
  "experimental.reels.views": "{count} visualizações",
  "experimental.reels.likes": "{count} gostos",
};
