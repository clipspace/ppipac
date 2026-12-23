//Co-created by ai DeepSeek V4.1 Flash 1017
import type { TranslationKey } from "./en";

export const pt: Record<TranslationKey, string> = {
  "common.appTagline": "Uma sala de controlo para conversas na sua máquina.",
  "common.noCloudAccount": "Sem conta na nuvem.",
  "common.noTelemetry": "Sem telemetria.",
  "common.yourServer": "O seu servidor.",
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
  "auth.maxUsersPlaceholder": "Ilimitado",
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
  "auth.usernameTaken":
    "Esse nome de usuário já está em uso neste servidor. Entre em vez disso.",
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
  "composer.recordVoiceNote": "Gravar uma mensagem de voz",
  "composer.recording": "Gravando",
  "composer.recordingHint": "Fale agora. Pare para anexar e depois envie.",
  "composer.stopRecording": "Parar",
  "composer.cancelRecording": "Descartar a gravação",
  "composer.recordingUnsupported": "Este navegador não consegue gravar áudio. Anexe um arquivo de áudio.",
  "composer.recordingEmpty": "Nada foi gravado. Tente de novo.",
  "composer.micDenied": "O acesso ao microfone foi negado. Permita no navegador e tente de novo.",
  "composer.recordingFailed": "Não foi possível iniciar o microfone.",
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

  "settings.preferences.title": "Preferências",
  "settings.preferences.lede":
    "Definições predefinidas de privacidade, arquivo, multimédia, mensagens e notificações para esta conta. As alterações são guardadas no servidor à medida que as faz.",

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

  "prefs.group.privacy": "Privacidade",
  "prefs.group.archive": "Arquivo",
  "prefs.group.media": "Multimédia",
  "prefs.group.messaging": "Mensagens",
  "prefs.group.notifications": "Notificações",
  "prefs.group.system": "Sistema",

  "prefs.privacy.read_receipts": "Recibos de leitura",
  "prefs.privacy.whatsapp_read_receipts": "Enviar confirmações de leitura ao WhatsApp",
  "prefs.privacy.typing_indicators": "Indicadores de escrita",
  "prefs.privacy.incognito": "Modo incógnito",
  "prefs.archive.keep_deleted": "Manter mensagens apagadas",
  "prefs.archive.keep_view_once": "Manter visualizações únicas abertas",
  "prefs.archive.confirm_reveal": "Confirmar antes de revelar",
  "prefs.media.auto_download": "Transferência automática de multimédia",
  "prefs.media.save_to_device": "Guardar multimédia no dispositivo",
  "prefs.messaging.send_voice_notes": "Enviar notas de voz",
  "prefs.messaging.local_polls": "Sondagens locais",
  "prefs.messaging.scheduler": "Agendamento de mensagens",
  "prefs.messaging.rules": "Regras de mensagens",
  "prefs.messaging.gen_z_mode": "Modo Gen Z",
  "prefs.notifications.mode": "Notificar-me sobre",
  "prefs.notifications.sound": "Som das notificações",
  "prefs.notifications.vibration": "Vibração",
  "prefs.system.auto_lock_minutes": "Bloqueio automático após",
  "prefs.system.auto_update": "Atualizações automáticas",
  "prefs.system.update_channel": "Canal de atualizações",

  "prefs.privacy.incognito.hint":
    "Os recibos de leitura e os indicadores de escrita ficam ocultos para todos até desativar o incógnito.",
  "prefs.archive.keep_deleted.hint":
    "As mensagens apagadas ficam no arquivo em vez de desaparecer.",
  "prefs.archive.keep_view_once.hint":
    "Guarda uma cópia da multimédia de visualização única depois de aberta.",
  "prefs.archive.confirm_reveal.hint":
    "Pede confirmação antes de revelar uma mensagem apagada ou multimédia de visualização única.",
  "prefs.media.auto_download.hint":
    "Se a multimédia é transferida automaticamente por Wi-Fi, dados móveis ou nunca.",
  "prefs.system.auto_lock_minutes.hint":
    "Minutos de inatividade antes de o cofre bloquear. 0 desativa o bloqueio.",

  "prefs.option.never": "Nunca",
  "prefs.option.wifi": "Apenas Wi-Fi",
  "prefs.option.always": "Sempre",
  "prefs.option.all": "Tudo",
  "prefs.option.mentions": "Apenas menções",
  "prefs.option.none": "Nada",
  "prefs.option.stable": "Estável",
  "prefs.option.beta": "Beta",

  "prefs.incognitoNote":
    "O incógnito está ativo, por isso os recibos de leitura e os indicadores de escrita estão em pausa.",
  "prefs.loading": "A carregar preferências…",
  "prefs.loadFailed": "Não foi possível carregar as preferências.",
  "prefs.pendingNote":
    "As definições esbatidas já ficam guardadas na tua conta, mas a aplicação só as aplica a partir da 0.5.0.",
  "prefs.saveFailed": "A alteração não foi guardada. Tente novamente.",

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
  "connections.login.sendCode": "Enviar código",
  "connections.login.sendingCode": "A enviar código…",
  "connections.login.code": "Código de início de sessão",
  "connections.login.codeHint": "Introduza o código que o Telegram enviou para {phone}.",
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

  "appearance.modeLabel": "Modo de cor",
  "appearance.scheme": "Claro ou escuro",
  "appearance.dark": "Escuro",
  "appearance.light": "Claro",
  "appearance.disclaimer":
    "Estudos de cor de outras aplicações de desktop. O ppipac não tem qualquer ligação com elas e não usa os respetivos logótipos, ícones ou marcas.",
  "appearance.note.ppipac": "Verde de corrida, creme e latão. O visual da casa.",
  "appearance.note.whatsapp":
    "Fundo verde-azulado profundo, bolhas verdes. Segundo o WhatsApp Desktop.",
  "appearance.note.beeper":
    "Cinzas neutros, um acento azul, linhas compactas. Segundo o Beeper Desktop.",
  "appearance.note.instagram":
    "Branco ou preto, bolhas cinzentas e azuis. Segundo as mensagens diretas do Instagram no desktop.",

  "settings.appearance.title": "Aparência",
  "settings.appearance.lede":
    "Um modo de cor para toda a interface — barra lateral, listas, bolhas, compositor. Guardado neste navegador antes da primeira pintura, por isso não pisca.",
  "settings.sound.title": "Som",
  "settings.sound.lede":
    "O ppipac pode tocar um bipe curto quando chega uma mensagem a outra conversa com a aplicação aberta.",
  "settings.sound.toggle": "Tocar som nas notificações",
  "settings.sound.hint":
    "As conversas silenciadas e «Notificar-me sobre» continuam a aplicar-se. As tuas mensagens e a conversa aberta ficam em silêncio.",
  "settings.sound.preview": "Ouvir",

  "poll.multipleChoice": "Várias opções",
  "poll.singleChoice": "Uma opção",
  "poll.votesOne": "{count} voto",
  "poll.votesMany": "{count} votos",
  "poll.anonymous": "Anónima",
  "poll.closes": "Fecha {time}",
  "poll.soon": "em breve",
  "poll.statusClosed": "Fechada",
  "poll.statusExpired": "Expirada",
  "poll.statusNative": "Sondagem nativa",
  "poll.statusLocal": "Sondagem local",
  "poll.options": "Opções da sondagem",
  "poll.anonymousVotes": "Votos anónimos",
  "poll.andMore": "e mais {count}",
  "poll.voted": "Votaste. Um segundo voto não é aceite.",
  "poll.yourVote": "O teu voto",
  "poll.resultsOnly": "Apenas resultados",
  "poll.vote": "Votar",
  "poll.recording": "A registar voto…",
  "poll.close": "Fechar sondagem",
  "poll.closing": "A fechar…",
  "poll.closed": "A votação está fechada.",
  "poll.countsPartial": "votos deste dispositivo",
  "poll.hintClosed": "Esta sondagem está fechada. Os totais ficam na conversa.",
  "poll.hintExpired": "Esta sondagem expirou. Os totais ficam na conversa.",
  "poll.hintNative":
    "Esta sondagem vive em {source}. Podes votar daqui e o voto é enviado como a tua conta ligada.",
  "poll.hintNativeReadOnly":
    "Esta sondagem vive em {source}. Vota-se lá; o ppipac mostra os totais que recebe.",
  "poll.hintLocal":
    "Esta é uma sondagem local. O ppipac conta os votos no teu servidor e publica o resultado na conversa.",
  "poll.voteFailed": "O voto não foi registado. Tenta novamente.",
  "poll.closeFailed": "A sondagem não foi fechada. Tenta novamente.",
  "poll.closeTitle": "Fechar esta sondagem?",
  "poll.closeDescription":
    "Não são aceites mais votos. Os totais ficam na conversa.",
  "poll.closeNativeNote":
    "O ppipac pede ao {source} para fechar a sondagem onde a API o permite. Se a rede recusar, a sondagem fica aberta.",
  "poll.closeLocalNote":
    "A sondagem local fecha e o resultado é publicado na conversa como uma mensagem normal.",

  "pollComposer.title": "Criar uma sondagem",
  "pollComposer.create": "Criar sondagem",
  "pollComposer.creating": "A criar sondagem…",
  "pollComposer.question": "Pergunta",
  "pollComposer.questionHint": "Uma frase. Todos na conversa a veem.",
  "pollComposer.questionPlaceholder": "Onde nos encontramos?",
  "pollComposer.options": "Opções ({count}/{max})",
  "pollComposer.option": "Opção {number}",
  "pollComposer.removeOption": "Remover opção {number}",
  "pollComposer.addOption": "Adicionar opção",
  "pollComposer.limits":
    "Pelo menos {min}, no máximo {max}. Opções duplicadas são recusadas.",
  "pollComposer.multiple": "Permitir mais de uma escolha",
  "pollComposer.multipleHint": "Cada votante pode escolher várias opções.",
  "pollComposer.anonymous": "Votos anónimos",
  "pollComposer.anonymousHint": "Os totais são mostrados; os nomes não.",
  "pollComposer.closes": "Fecha",
  "pollComposer.closesHint":
    "Deixa em branco para a sondagem ficar aberta até alguém a fechar.",
  "pollComposer.nativeKindDetail":
    "A sondagem vive em {source}. Os votos passam pela rede e são contados lá.",
  "pollComposer.localKindDetail":
    "Esta fonte não tem API de sondagens. O ppipac guarda a sondagem no teu servidor e conta os votos lá.",
  "pollComposer.nativeNote":
    "Esta sondagem é criada em {source}. Podes votar daqui, mesmo depois de a enviares.",
  "pollComposer.localNote":
    "O ppipac mantém a sondagem no teu servidor e publica um resumo legível na conversa.",
  "pollComposer.createFailed": "A sondagem não foi criada.",
  "appearance.schemeLabel": "Colour scheme",
  "appearance.schemeSystem": "System",
  "appearance.schemeLight": "Light",
  "appearance.schemeDark": "Dark",
  "appearance.schemeFollows": "Follows the system theme (now {scheme}).",
  "appearance.note.yord": "Black studio canvas, dark cards, hot pink accent. The YORD look.",
  "appearance.paletteLabel": "Colour palette",
  "appearance.paletteHint": "Repaints ppipac only; other looks keep their own colours.",
  "appearance.paletteOwnColours": "This look brings its own colours.",
  "appearance.paletteHouse": "Use house colours",
  "appearance.palette.graphite": "Graphite",
  "appearance.palette.moss": "Moss",
  "appearance.palette.cobalt": "Cobalt",
  "appearance.palette.violet": "Violet",
  "appearance.palette.clay": "Clay",
  "appearance.palette.custom": "Custom",
  "appearance.customPaletteTitle": "Custom palette",
  "appearance.customPaletteBody": "Start from one of the five, then pick four colours. Bubbles, links, timestamps and badges are derived so the text stays readable.",
  "appearance.customPaletteOpen": "Build a custom palette",
  "appearance.customPaletteEdit": "Edit palette",
  "appearance.storageSaveFailed":
    "Could not save this in the browser. Storage may be full.",
  "appearance.customPaletteBase": "Base palette",
  "appearance.customPaletteStartFrom": "Start from {name}",
  "appearance.customRole.ground": "Ground",
  "appearance.customRole.surface": "Surface",
  "appearance.customRole.ink": "Ink",
  "appearance.customRole.accent": "Accent",
  "appearance.customRole.groundHint": "The chat wall and every screen behind it.",
  "appearance.customRole.surfaceHint": "Cards, inbox rows and the composer.",
  "appearance.customRole.inkHint": "Body text; pushed to stay readable on the ground.",
  "appearance.customRole.accentHint": "One signal colour: send, badges, links.",
  "appearance.customPaletteSave": "Save palette",
  "appearance.wallpaperLabel": "Chat wallpaper",
  "appearance.wallpaperHint": "Behind every chat that has no image of its own.",
  "appearance.wallpaperOwnBackground": "YORD paints its own background; wallpaper is paused while it is active.",
  "appearance.wallpaperChoose": "Choose image",
  "appearance.wallpaperChange": "Change image",
  "appearance.wallpaperRemove": "Remove wallpaper",
  "appearance.wallpaperTooLarge": "That image is too large to store in this browser (max 2 MB).",
  "appearance.wallpaperTypeError": "Choose an image file.",
  "appearance.wallpaperReadFailed": "The image could not be read.",
  "appearance.avatarShape": "Avatar shape",
  "appearance.avatarCircle": "Circle",
  "appearance.avatarRounded": "Rounded",
  "appearance.avatarSquare": "Square",
  "appearance.avatarShapeHint": "Every profile photo follows it; circles by default.",
  "appearance.emojiOnlyBackground": "Background for emoji-only messages",
  "appearance.emojiOnlyBackgroundHint": "Off keeps a bubble behind every emoji.",

  "notifications.title": "Notifications",
  "notifications.levelAll": "All messages",
  "notifications.levelMentions": "Mentions only",
  "notifications.levelNone": "No messages",
  "notifications.levelAllHint": "Every message notifies you",
  "notifications.levelMentionsHint": "Only mentions, @all and direct messages",
  "notifications.levelNoneHint": "Silenced — no notifications or sounds",
  "notifications.hint.mentionsOnlyLocal": "Saved in ppipac only — this platform can't do mentions-only.",
  "notifications.hint.durationUnsupported": "Saved in ppipac only — this platform doesn't support that mute duration.",
  "notifications.hint.unsupportedBotApi": "Saved in ppipac only — bot accounts can't change platform notifications.",
  "notifications.hint.unsupportedApi": "Saved in ppipac only — this platform doesn't allow changing notifications.",
  "notifications.hint.bridgeError": "Saved in ppipac, but the platform didn't apply it. Try again when the connection is back.",
  "notifications.hint.platformDiffers": "The platform applied a different setting: {mode}.",
  "notifications.hint.generic": "Saved in ppipac only — the platform didn't apply this notification level.",
  "newChat.title": "New chat",
  "newChat.placeholder": "Search people or type a number",
  "newChat.recent": "Recent chats",
  "newChat.resultsFor": "Results for “{query}”",
  "newChat.quickActions": "Start another way",
  "newChat.smsQuickAction": "New SMS by number",
  "newChat.ppipacQuickAction": "New ppipac chat",
  "newChat.ppipacRowTitle": "New ppipac chat with @{username}",
  "newChat.ppipacRowSubtitle": "Local room on this server",
  "newChat.smsRowTitle": "New SMS to {phone}",
  "newChat.smsRowSubtitle": "Text this number",
  "newChat.searching": "Searching…",
  "newChat.noResultsTitle": "No one found",
  "newChat.noResultsBody": "Nothing matches “{query}” in your connected accounts.",
  "newChat.emptyTitle": "No recent chats yet",
  "newChat.emptyBody": "Search for a name, @username or phone number to start a chat.",
  "newChat.partial": "Some accounts couldn't be searched. Results may be incomplete.",
  "newChat.actionOpen": "Open",
  "newChat.actionCreate": "New chat",
  "newChat.actionUnavailable": "Unavailable",
  "newChat.existingOnly": "Can only open existing chats on {source}.",
  "newChat.errOffline": "You're offline. Try again when you're connected.",
  "newChat.errInvalid": "That request isn't valid. Check the contact and try again.",
  "newChat.errUnsupportedSource": "This source can't start a new chat.",
  "newChat.errRateLimited": "Too many attempts. Wait a moment and try again.",
  "newChat.errNotFound": "We couldn't find that contact.",
  "newChat.errAccountNotFound": "That account is no longer connected.",
  "newChat.errAccountRequired": "Pick which account to use for this source.",
  "newChat.errBridgeUnavailable": "This source is not reachable right now.",
  "newChat.errUnauthorized": "Your session has ended. Sign in again.",
  "newChat.errLocked": "The vault is locked. Unlock to start a chat.",
  "newChat.errForbidden": "You don't have permission to start this chat.",
  "newChat.errConflict": "That contact changed. Refresh and try again.",
  "newChat.errGeneric": "Couldn't start the chat. Try again.",
  "chat.mentionsOnly": "Mentions only",
  "message.sendError.format": "This source needs a JPEG photo or MP4 video.",
  "message.sendError.upload": "The attachment couldn't be uploaded.",
  "message.sendError.tooLarge": "The file is too large to send.",
  "message.sendError.unsupported": "This source doesn't support that.",
  "message.sendError.bridgeDown": "The connection to this source is down.",
  "message.sendError.rateLimited": "Too many attempts. Wait a moment and try again.",
  "message.sendError.session": "This account needs to reconnect.",
  "message.sendError.network": "No connection. Try again when you're online.",
  "message.sendError.generic": "The message could not be sent.",
  "composer.pollsReadOnly": "Poll creation isn't available on this source; existing polls stay readable.",
  "composer.mentionAll": "Tag everyone",
  "composer.mentions": "Mention someone",

  "prefs.messaging.custom_emoji_palette": "Custom emoji palette",
  "prefs.messaging.custom_emoji_palette.hint": "Choose quick reaction emojis and extra emojis for the picker.",
  "prefs.customEmoji.enabled": "Use custom palette",
  "prefs.customEmoji.quick": "Quick reactions",
  "prefs.customEmoji.emojis": "Picker emojis",
  "prefs.customEmoji.inputHint": "Separate emojis with spaces or commas.",
  "prefs.customEmoji.save": "Save palette",
};
