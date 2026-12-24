//Co-created by ai DeepSeek V4.1 Flash 1017
import type { TranslationKey } from "./en";

export const es: Record<TranslationKey, string> = {
  "common.appTagline": "Una sala de control para conversaciones en tu equipo.",
  "common.noCloudAccount": "Sin cuenta en la nube.",
  "common.noTelemetry": "Sin telemetría.",
  "common.yourServer": "Tu servidor.",
  "common.cancel": "Cancelar",
  "common.close": "Cerrar",
  "common.tryAgain": "Reintentar",
  "common.language": "Idioma",
  "common.suggestBetterTranslation": "Sugerir una mejor traducción",
  "common.currentText": "Texto actual",
  "common.suggestedTranslation": "Traducción sugerida",
  "common.openGitHubIssue": "Abrir incidencia en GitHub",
  "common.githubIssueNote":
    "Abre una incidencia de GitHub prerrellenada. No se envía nada hasta que la envíes allí.",

  "auth.signIn": "Iniciar sesión",
  "auth.signInLede":
    "Usa la contraseña de la cuenta de este servidor ppipac.",
  "auth.username": "Nombre de usuario",
  "auth.password": "Contraseña",
  "auth.confirmPassword": "Confirmar contraseña",
  "auth.signingIn": "Iniciando sesión…",
  "auth.createAccount": "Crear una cuenta",
  "auth.createAccountLede":
    "Esta cuenta vive en tu servidor ppipac, no en la nube.",
  "auth.newHere": "¿Eres nuevo?",
  "auth.alreadyHaveAccount": "¿Ya tienes cuenta?",
  "auth.registrationClosed": "Registro cerrado",
  "auth.registrationClosedLede":
    "Este servidor ppipac no acepta cuentas nuevas ahora.",
  "auth.registrationClosedHint":
    "Las cuentas existentes pueden iniciar sesión. El propietario puede subir o quitar el límite en Ajustes.",
  "auth.goToSignIn": "Ir a iniciar sesión",
  "auth.unlock": "Desbloquear",
  "auth.unlocking": "Desbloqueando…",
  "auth.unlockLede":
    "La bóveda de {username} está bloqueada. Desbloquéala para leer y enviar mensajes.",
  "auth.vaultPin": "PIN de la bóveda",
  "auth.accountPassword": "Contraseña de la cuenta",
  "auth.pinHint":
    "Tu PIN nunca sale de este dispositivo. De él se deriva la clave que protege tus mensajes.",
  "auth.passwordHint":
    "Tu contraseña nunca sale de este dispositivo. De ella se deriva la clave que protege tus mensajes.",
  "auth.notYou": "¿No eres tú? Cerrar sesión",
  "auth.signOut": "Cerrar sesión",
  "auth.signOutAndStartAgain": "Cerrar sesión y empezar de nuevo",
  "auth.noVault":
    "Esta pestaña no tiene una bóveda cifrada que desbloquear. Inicia sesión de nuevo para cargarla del servidor.",
  "auth.lockNote":
    "El servidor solo guarda la clave de la bóveda en memoria mientras está desbloqueada y la descarta tras el tiempo de inactividad.",
  "auth.setupTitle": "Configurar ppipac",
  "auth.setupLede":
    "Este servidor aún no tiene cuentas. Crea la cuenta de propietario para terminar la configuración.",
  "auth.publicDomain": "Dominio público",
  "auth.maxUsers": "Máx. usuarios",
  "auth.maxUsersPlaceholder": "Ilimitado",
  "auth.ownerAccount": "Cuenta de propietario",
  "auth.setupCheckFailed":
    "No se pudo comprobar si el servidor ya está configurado. Puedes intentarlo igualmente.",
  "auth.serverSection": "Este servidor",
  "auth.serverSectionHint":
    "Dónde se llega a él y cuántas cuentas acepta.",
  "auth.publicDomainHint":
    "La dirección con la que se llega a este servidor. Normalmente la de tu navegador.",
  "auth.maxUsersHint":
    "Opcional. Déjalo vacío o 0 para cuentas ilimitadas; la primera cuenta es el propietario y puede cambiarlo después.",
  "auth.ownerAccountHint":
    "Usa una contraseña para iniciar sesión. La bóveda cifrada se protege con la misma contraseña, así que no hay un PIN aparte.",
  "auth.passwordMin": "Al menos 8 caracteres.",
  "auth.finishSetupHint":
    "Si esta página dice que el servidor ya está configurado, alguien terminó antes. Inicia sesión con esa cuenta.",
  "auth.creatingOwnerAccount": "Creando la cuenta de propietario…",
  "auth.finishSetup": "Terminar configuración",
  "auth.creatingOwner": "Creando el propietario y la bóveda…",
  "auth.creatingAccount": "Creando tu cuenta…",
  "auth.creatingVault": "Creando tu bóveda…",
  "auth.passwordMinError": "Usa una contraseña de al menos 8 caracteres.",
  "auth.passwordsDontMatch": "Las contraseñas no coinciden.",
  "auth.usernameTaken":
    "Ese nombre de usuario ya está ocupado en este servidor. Inicia sesión en su lugar.",
  "auth.usernameHint":
    "3–64 caracteres. Letras, números, puntos, guiones y guiones bajos.",
  "auth.encryptedModeNote":
    "Los mensajes se cifran en reposo. La contraseña de la cuenta desbloquea la bóveda; no hay un PIN aparte.",
  "auth.plainModeNote":
    "Esta cuenta guarda mensajes sin cifrar. Cualquiera con acceso a los archivos del servidor puede leerlos.",
  "auth.signInAgainVault": "Inicia sesión de nuevo para cargar tu bóveda.",
  "auth.noVaultInTab":
    "Esta pestaña no tiene una bóveda que desbloquear. Inicia sesión de nuevo.",
  "auth.wrongPin": "Ese PIN no desbloqueó la bóveda.",
  "auth.unreadableVault": "No se pudo leer la bóveda guardada.",
  "auth.serverRejectedKey":
    "El servidor rechazó la clave desbloqueada. Comprueba el PIN y reinténtalo.",
  "auth.autoUnlockFailed":
    "Cuenta creada, pero la bóveda no se desbloqueó automáticamente. Desbloquéala con el PIN.",
  "auth.lockNotConfirmed":
    "Bloqueado en este dispositivo, pero el servidor no confirmó el bloqueo. Comprueba la conexión.",
  "auth.missingCredentials": "Escribe tu usuario y contraseña.",
  "auth.accountUnavailable": "Esa cuenta no se puede abrir ahora mismo.",
  "auth.serverNoAnswer":
    "El servidor no respondió. Comprueba la dirección y vuelve a intentarlo.",
  "auth.changeServer": "Cambiar dirección del servidor",
  "common.show": "Mostrar",
  "common.hide": "Ocultar",
  "auth.badCredentials": "El usuario o la contraseña no coinciden.",
  "auth.genericError": "Eso no funcionó. Inténtalo de nuevo.",
  "auth.sessionEnded": "Tu sesión terminó. Inicia sesión de nuevo.",
  "auth.vaultLockedNotice":
    "La bóveda está bloqueada. Desbloquéala para leer y enviar mensajes.",
  "auth.serverUnreachable":
    "No se puede alcanzar el servidor. Se muestra tu última sesión; las acciones se reintentarán cuando vuelva.",
  "auth.checkingServer": "Comprobando el servidor…",
  "auth.alreadySetUp":
    "Este servidor ya está configurado. Llevándote a iniciar sesión…",
  "auth.storageQuestion": "Elige cómo guarda este servidor los mensajes.",
  "auth.storageExplain":
    "El modo cifrado protege el contenido guardado. El modo sin cifrar lo guarda sin protección.",
  "auth.storageEncryptedAtRest": "Cifrado en reposo",
  "auth.storageEncryptedHint":
    "La contraseña de la cuenta deriva la clave en este dispositivo. No hay un PIN aparte ni recuperación si la olvidas.",
  "auth.storagePlainOption": "Sin cifrar",
  "auth.storagePlainHint":
    "Cualquiera que pueda leer los archivos del servidor puede leer tus mensajes. Nada está bloqueado.",
  "auth.storageHeading": "Almacenamiento",
  "auth.encrypted": "Cifrado",
  "auth.plain": "Sin cifrar",

  "nav.conversations": "Conversaciones",
  "nav.sources": "Fuentes",
  "nav.later": "Más tarde",
  "nav.settings": "Ajustes",
  "nav.search": "Buscar",
  "nav.lockNow": "Bloquear ahora",
  "nav.logOut": "Cerrar sesión",
  "nav.saved": "Mensajes guardados",
  "nav.scheduled": "Mensajes programados y recordatorios",

  "chat.unread": "{count} sin leer",
  "chat.searchPlaceholder": "Buscar conversaciones",
  "chat.searchAllMessages": "Buscar en todos los mensajes",
  "chat.newDirect": "Nuevo mensaje de ppipac",
  "chat.directHint": "Escribe el nombre de usuario de otra cuenta en este servidor. Los mensajes se quedan en esta instancia y son solo texto.",
  "chat.directPlaceholder": "nombre de usuario",
  "chat.directStart": "Abrir",
  "chat.directStarting": "Abriendo…",
  "chat.directFailed": "No se pudo abrir la conversación.",
  "chat.filterAll": "Todas",
  "chat.filterUnread": "Sin leer",
  "chat.filterSnoozed": "Pospuestas",
  "chat.filterArchived": "Archivadas",
  "chat.allAccounts": "Todas las cuentas",
  "chat.filterByAccount": "Filtrar por cuenta",
  "chat.filterBySource": "Filtrar por fuente",
  "chat.loading": "Cargando conversaciones",
  "chat.serverUnreachableTitle": "No se puede alcanzar el servidor.",
  "chat.loadFailedTitle": "No se pudieron cargar las conversaciones.",
  "chat.serverUnreachableBody":
    "Comprueba que el servidor ppipac esté en marcha y reinténtalo.",
  "chat.noChatsTitle": "Aún no hay conversaciones.",
  "chat.noChatsBody":
    "Conecta WhatsApp, Telegram, Discord, Slack, Matrix, Instagram o Facebook. Cada fuente aparece aquí con su insignia.",
  "chat.connectSource": "Conectar una fuente",
  "chat.nothingUnread": "Nada sin leer.",
  "chat.nothingArchived": "Nada archivado.",
  "chat.nothingSnoozed": "Nada pospuesto.",
  "chat.noMatches": "Ninguna conversación coincide.",
  "chat.nothingUnreadBody":
    "Todas las conversaciones de este filtro están leídas.",
  "chat.nothingArchivedBody":
    "Las conversaciones archivadas siguen aquí hasta que las desarchives.",
  "chat.nothingSnoozedBody":
    "Pospón una conversación desde sus detalles para dejarla aquí.",
  "chat.noMatchesBody": "Aquí no hay nada que coincida con «{query}».",
  "chat.clearFilters": "Borrar búsqueda y filtros",
  "chat.archived": "Archivada",
  "chat.muted": "Silenciada",
  "chat.snoozedUntil": "Pospuesta hasta {time}",
  "chat.unsnooze": "Quitar aplazamiento",
  "chat.filterStarred": "Destacadas",
  "chat.nothingStarred": "No hay conversaciones destacadas.",
  "chat.nothingStarredBody":
    "Destaca una conversación desde sus detalles. Las estrellas son de este dispositivo.",
  "chat.clearSearch": "Borrar búsqueda",
  "chat.snoozeTitle": "Aplazar conversación",
  "chat.snoozeHint":
    "{title} sale de la bandeja y vuelve cuando toque.",

  "composer.writeMessage": "Escribe un mensaje",
  "composer.editMessage": "Editar el mensaje",
  "composer.messageText": "Texto del mensaje",
  "composer.editMessageText": "Editar el texto del mensaje",
  "composer.sendMessage": "Enviar mensaje",
  "composer.saveEdit": "Guardar edición",
  "composer.cancelReply": "Cancelar respuesta",
  "composer.cancelEdit": "Cancelar edición",
  "composer.removeAttachment": "Quitar adjunto",
  "composer.attachFile": "Adjuntar foto, archivo o nota de voz",
  "composer.attach": "Adjuntar",
  "composer.voiceNote": "Nota de voz",
  "composer.recordVoiceNote": "Grabar una nota de voz",
  "composer.recording": "Grabando",
  "composer.recordingHint": "Habla ahora. Detén para adjuntarla y luego envíala.",
  "composer.stopRecording": "Detener",
  "composer.cancelRecording": "Descartar la grabación",
  "composer.recordingUnsupported": "Este navegador no puede grabar audio. Adjunta un archivo de audio.",
  "composer.recordingEmpty": "No se grabó nada. Inténtalo de nuevo.",
  "composer.micDenied": "Se denegó el acceso al micrófono. Permítelo en el navegador e inténtalo de nuevo.",
  "composer.recordingFailed": "No se pudo iniciar el micrófono.",
  "composer.sticker": "Pegatina",
  "composer.poll": "Encuesta",
  "composer.messageNotScheduled": "El mensaje no se programó. Inténtalo de nuevo.",
  "composer.attachVoice": "Adjuntar nota de voz",
  "composer.sendLater": "Enviar más tarde",
  "composer.editNotSaved": "La edición no se guardó.",
  "composer.attachFailed":
    "El adjunto no se subió. Sigue adjunto; inténtalo de nuevo.",
  "composer.messageNotSent": "El mensaje no se envió. Inténtalo de nuevo.",

  "settings.title": "Ajustes",
  "settings.lede":
    "Cuenta, almacenamiento y estado de la sala de control de este servidor.",
  "settings.account": "Cuenta",
  "settings.storageMode": "Modo de almacenamiento",
  "settings.accountCreated": "Cuenta creada",
  "settings.accountId": "ID de cuenta",
  "settings.sessionNote":
    "El token de sesión vive en el sessionStorage de esta pestaña y se olvida al cerrarla.",
  "settings.storageAndEncryption": "Almacenamiento y cifrado",
  "settings.vaultAndLock": "Bóveda y bloqueo",
  "settings.sourcesAndAccounts": "Fuentes y cuentas",
  "settings.openSourcesPage": "Abrir la página de fuentes",
  "settings.dangerZone": "Zona de peligro",
  "settings.logoutBody":
    "Cerrar sesión revoca el token y bloquea la bóveda. Los mensajes siguen en el servidor.",
  "settings.logoutTitle": "¿Cerrar sesión?",
  "settings.logoutDescription":
    "Revoca el token de sesión en el servidor y lo borra de esta pestaña.",
  "settings.logoutDetail":
    "Los mensajes siguen en el servidor y la bóveda se bloquea. Inicia sesión con tu contraseña y desbloquea de nuevo para volver.",
  "settings.language": "Idioma",
  "settings.languageLede":
    "Elige el idioma de este navegador. La elección se guarda en este dispositivo.",
  "settings.interfaceLanguage": "Idioma de la interfaz",
  "settings.languageHint":
    "Las traducciones las mantiene la comunidad. El texto que falta se muestra en inglés.",

  "settings.preferences.title": "Preferencias",
  "settings.preferences.lede":
    "Valores predeterminados de privacidad, archivo, medios, mensajería y notificaciones para esta cuenta. Los cambios se guardan en el servidor al instante.",

  "settings.encryptedNote1":
    "Los mensajes y los medios se cifran en reposo con una clave derivada de la contraseña de tu bóveda. El servidor mantiene la clave en memoria mientras la bóveda está desbloqueada para poder sincronizar con WhatsApp, y la descarta tras el tiempo de inactividad o cuando bloqueas.",
  "settings.encryptedNote2":
    "Esto es cifrado en reposo. Mientras está desbloqueada, el servidor puede leer el contenido para sincronizarlo. Un sistema que mantuviera el servidor sin acceso necesitaría otro diseño de claves.",
  "settings.encryptedNote3":
    "Quien robe la bóveda puede probar contraseñas débiles sin conexión. Una contraseña más larga o unas palabras sin relación es más seguro.",
  "settings.noPasswordRecovery":
    "No hay recuperación de contraseña. Perderla supone perder el contenido cifrado.",
  "settings.plainTitle": "Esta cuenta guarda mensajes sin cifrar.",
  "settings.plainBody":
    "Cualquiera que pueda leer los archivos o las copias del servidor puede leer tus mensajes y medios. Fue una elección explícita al registrarte; no es un recurso de reserva.",
  "settings.vaultLockedBody":
    "La bóveda está bloqueada. Leer y enviar siguen no disponibles hasta que la desbloquees con tu contraseña.",
  "settings.vaultUnlockedBody":
    "La bóveda está desbloqueada. Bloquear descarta la clave del servidor de inmediato; el contenido pendiente queda ilegible hasta el siguiente desbloqueo.",
  "settings.vaultPlainBody":
    "Las cuentas en modo sin cifrar siempre están desbloqueadas. No hay clave de bóveda que descartar.",
  "settings.autoLockNote":
    "Tras estos minutos sin actividad, la bóveda se bloquea en el servidor y en los clientes web, móvil y escritorio. 0 desactiva el bloqueo por inactividad; el botón de bloqueo sigue bloqueando al instante.",
  "settings.legalAndSource": "Legal y código fuente",
  "settings.legalBody":
    "Estos documentos son plantillas para quien gestiona esta instancia. No son asesoramiento jurídico. El operador debe rellenar los datos de contacto y el enlace al código de la versión exacta desplegada aquí.",
  "settings.dangerTitle": "Zona peligrosa",
  "settings.dangerBody":
    "Cerrar sesión revoca el token de sesión y bloquea la bóveda. Los mensajes siguen en el servidor. Borrar la cuenta no está disponible en esta compilación, y esta página no fingirá lo contrario.",
  "settings.logOut": "Cerrar sesión",

  "prefs.group.privacy": "Privacidad",
  "prefs.group.archive": "Archivo",
  "prefs.group.media": "Medios",
  "prefs.group.messaging": "Mensajería",
  "prefs.group.notifications": "Notificaciones",
  "prefs.group.system": "Sistema",

  "prefs.privacy.read_receipts": "Confirmaciones de lectura",
  "prefs.privacy.whatsapp_read_receipts": "Enviar confirmaciones de lectura a WhatsApp",
  "prefs.privacy.typing_indicators": "Indicadores de escritura",
  "prefs.privacy.incognito": "Modo incógnito",
  "prefs.archive.keep_deleted": "Conservar mensajes borrados",
  "prefs.archive.keep_view_once": "Conservar los abiertos de vista única",
  "prefs.archive.confirm_reveal": "Confirmar antes de revelar",
  "prefs.media.auto_download": "Descarga automática de medios",
  "prefs.media.save_to_device": "Guardar medios en el dispositivo",
  "prefs.messaging.send_voice_notes": "Enviar notas de voz",
  "prefs.messaging.local_polls": "Encuestas locales",
  "prefs.messaging.scheduler": "Programador de mensajes",
  "prefs.messaging.rules": "Reglas de mensajes",
  "prefs.messaging.gen_z_mode": "Modo Gen Z",
  "prefs.notifications.mode": "Avisarme de",
  "prefs.notifications.sound": "Sonido de notificación",
  "prefs.notifications.vibration": "Vibración",
  "prefs.system.auto_lock_minutes": "Bloqueo automático tras",
  "prefs.system.auto_update": "Actualizaciones automáticas",
  "prefs.system.update_channel": "Canal de actualizaciones",

  "prefs.privacy.incognito.hint":
    "Las confirmaciones de lectura y los indicadores de escritura quedan ocultos para todos hasta que desactives el modo incógnito.",
  "prefs.archive.keep_deleted.hint":
    "Los mensajes borrados se quedan en el archivo en lugar de desaparecer.",
  "prefs.archive.keep_view_once.hint":
    "Guarda una copia de los medios de vista única después de abrirlos.",
  "prefs.archive.confirm_reveal.hint":
    "Pregunta antes de revelar un mensaje borrado o un medio de vista única.",
  "prefs.media.auto_download.hint":
    "Si los medios se descargan automáticamente por Wi-Fi, datos móviles o nunca.",
  "prefs.system.auto_lock_minutes.hint":
    "Minutos de inactividad antes de bloquear la bóveda. 0 desactiva el bloqueo.",

  "prefs.option.never": "Nunca",
  "prefs.option.wifi": "Solo Wi-Fi",
  "prefs.option.always": "Siempre",
  "prefs.option.all": "Todo",
  "prefs.option.mentions": "Solo menciones",
  "prefs.option.none": "Nada",
  "prefs.option.stable": "Estable",
  "prefs.option.beta": "Beta",

  "prefs.incognitoNote":
    "El modo incógnito está activo, así que las confirmaciones de lectura y los indicadores de escritura están en pausa.",
  "prefs.loading": "Cargando preferencias…",
  "prefs.loadFailed": "No se pudieron cargar las preferencias.",
  "prefs.pendingNote":
    "Los ajustes atenuados ya se guardan en tu cuenta, pero la aplicación empezará a aplicarlos en la versión 0.5.0.",
  "prefs.saveFailed": "El cambio no se guardó. Inténtalo de nuevo.",

  "feedback.title": "Sugerir una mejor traducción",
  "feedback.description":
    "El texto actual y tu sugerencia se incluyen en una incidencia de GitHub. No se envía nada hasta que la envíes allí.",
  "feedback.key": "Clave de traducción",
  "feedback.suggestedPlaceholder": "Escribe una redacción mejor (opcional)",
  "feedback.open": "Abrir incidencia en GitHub",
  "feedback.note": "Sin telemetría. El enlace solo abre GitHub.",

  "connections.mode": "Modo de inicio de sesión",
  "connections.modeBot": "Bot / integración",
  "connections.modeUser": "Tu propia cuenta",
  "connections.modeBotHint": "Actúa como un bot. Solo ve los chats a los que se le añade.",
  "connections.modeUserHint": "Actúa como tú y ve lo que ve tu cuenta, como Beeper.",
  "connections.modeUnavailable": "Tu propia cuenta aún no está disponible para esta fuente. Usa un bot o un token de API.",
  "connections.unofficialWarning": "Esto usa una API no oficial. Puede dejar de funcionar sin aviso y la plataforma puede limitar o banear la cuenta.",
  "connections.unofficialAcknowledge": "Entiendo que esto puede fallar o hacer que baneen la cuenta.",
  "connections.acknowledgeRequired": "Confirma que entiendes el riesgo antes de conectar.",
  "connections.login.title": "Terminar inicio de sesión",
  "connections.login.pending": "La cuenta está guardada. Termina el inicio de sesión ahora o cancela y vuelve a conectar más tarde.",
  "connections.login.sendCode": "Enviar código",
  "connections.login.sendingCode": "Enviando código…",
  "connections.login.code": "Código de inicio de sesión",
  "connections.login.codeHint": "Introduce el código que Telegram envió a {phone}.",
  "connections.login.verify": "Verificar",
  "connections.login.verifying": "Verificando…",
  "connections.login.password": "Contraseña de verificación en dos pasos",
  "connections.login.passwordHint": "La verificación en dos pasos está activada. Introduce la contraseña de esta cuenta.",
  "connections.login.connected": "Sesión iniciada. El puente se está iniciando.",
  "connections.login.failed": "El inicio de sesión falló. Comprueba el código e inténtalo de nuevo.",
  "connections.login.codeInvalid": "El código no fue aceptado. Inténtalo de nuevo.",
  "connections.login.notSupported": "Esta fuente no usa un código interactivo. Vuelve a conectarla con las credenciales correctas.",
  "connections.login.retry": "Enviar un código nuevo",
  "connections.login.cancel": "Cancelar inicio de sesión",
  "connections.login.abandoned": "Cuenta guardada. El inicio de sesión no se completó; vuelve a conectar cuando quieras.",
  "appearance.scheme": "Claro u oscuro",

  "settings.appearance.title": "Apariencia",
  "settings.appearance.lede":
    "Un modo de color para toda la interfaz: barra lateral, listas, burbujas y compositor. Se guarda en este navegador antes del primer pintado, así que no parpadea.",
  "settings.sound.title": "Sonido",
  "settings.sound.lede":
    "ppipac puede reproducir un pitido corto cuando llega un mensaje a otra conversación con la aplicación abierta.",
  "settings.sound.toggle": "Reproducir sonido en las notificaciones",
  "settings.sound.hint":
    "Los chats silenciados y «Avisarme de» siguen aplicándose. Tus propios mensajes y la conversación abierta permanecen en silencio.",
  "settings.sound.preview": "Probar",

  "poll.multipleChoice": "Varias opciones",
  "poll.singleChoice": "Una opción",
  "poll.votesOne": "{count} voto",
  "poll.votesMany": "{count} votos",
  "poll.anonymous": "Anónima",
  "poll.closes": "Cierra {time}",
  "poll.soon": "pronto",
  "poll.statusClosed": "Cerrada",
  "poll.statusExpired": "Caducada",
  "poll.statusNative": "Encuesta nativa",
  "poll.statusLocal": "Encuesta local",
  "poll.options": "Opciones de la encuesta",
  "poll.anonymousVotes": "Votos anónimos",
  "poll.andMore": "y {count} más",
  "poll.voted": "Has votado. No se acepta un segundo voto.",
  "poll.yourVote": "Tu voto",
  "poll.resultsOnly": "Solo resultados",
  "poll.vote": "Votar",
  "poll.recording": "Registrando voto…",
  "poll.close": "Cerrar encuesta",
  "poll.closing": "Cerrando…",
  "poll.closed": "La votación está cerrada.",
  "poll.countsPartial": "votos de este dispositivo",
  "poll.hintClosed":
    "Esta encuesta está cerrada. Los totales se conservan en la conversación.",
  "poll.hintExpired":
    "Esta encuesta ha caducado. Los totales se conservan en la conversación.",
  "poll.hintNative":
    "Esta encuesta vive en {source}. Se puede votar desde aquí y se envía como tu cuenta vinculada.",
  "poll.hintNativeReadOnly":
    "Esta encuesta vive en {source}. Se vota allí; ppipac muestra los totales que recibe.",
  "poll.hintLocal":
    "Esta es una encuesta local. ppipac cuenta los votos en tu servidor y publica el resultado en la conversación.",
  "poll.voteFailed": "No se registró el voto. Inténtalo de nuevo.",
  "poll.closeFailed": "No se cerró la encuesta. Inténtalo de nuevo.",
  "poll.closeTitle": "¿Cerrar esta encuesta?",
  "poll.closeDescription":
    "No se aceptan más votos. Los totales permanecen en la conversación.",
  "poll.closeNativeNote":
    "ppipac pide a {source} que cierre la encuesta donde la API lo permite. Si la red lo rechaza, la encuesta sigue abierta.",
  "poll.closeLocalNote":
    "La encuesta local se cierra y su resultado se publica en la conversación como un mensaje normal.",

  "pollComposer.title": "Crear una encuesta",
  "pollComposer.create": "Crear encuesta",
  "pollComposer.creating": "Creando encuesta…",
  "pollComposer.question": "Pregunta",
  "pollComposer.questionHint":
    "Una frase. La ve todo el mundo en la conversación.",
  "pollComposer.questionPlaceholder": "¿Dónde nos encontramos?",
  "pollComposer.options": "Opciones ({count}/{max})",
  "pollComposer.option": "Opción {number}",
  "pollComposer.removeOption": "Quitar opción {number}",
  "pollComposer.addOption": "Añadir opción",
  "pollComposer.limits":
    "Como mínimo {min}, como máximo {max}. Las opciones duplicadas se rechazan.",
  "pollComposer.multiple": "Permitir más de una opción",
  "pollComposer.multipleHint": "Cada votante puede elegir varias opciones.",
  "pollComposer.anonymous": "Votos anónimos",
  "pollComposer.anonymousHint": "Se muestran los totales; los nombres no.",
  "pollComposer.closes": "Cierra",
  "pollComposer.closesHint":
    "Déjalo en blanco para que la encuesta siga abierta hasta que alguien la cierre.",
  "pollComposer.nativeKindDetail":
    "La encuesta vive en {source}. Los votos se emiten a través de la red y se cuentan allí.",
  "pollComposer.localKindDetail":
    "Esta fuente no tiene API de encuestas. ppipac guarda la encuesta en tu servidor y cuenta los votos allí.",
  "pollComposer.nativeNote":
    "Esta encuesta se crea en {source}. Se puede votar desde aquí, incluso después de enviarla.",
  "pollComposer.localNote":
    "ppipac guarda la encuesta en tu servidor y publica un resumen legible en la conversación.",
  "pollComposer.createFailed": "No se creó la encuesta.",
  "appearance.schemeLabel": "Colour scheme",
  "appearance.schemeSystem": "System",
  "appearance.schemeLight": "Light",
  "appearance.schemeDark": "Dark",
  "appearance.schemeFollows": "Follows the system theme (now {scheme}).",

  "notifications.title": "Notificaciones",
  "notifications.levelAll": "Todos los mensajes",
  "notifications.levelMentions": "Solo menciones",
  "notifications.levelNone": "Ningún mensaje",
  "notifications.levelAllHint": "Cada mensaje te notifica",
  "notifications.levelMentionsHint": "Solo menciones, @all y mensajes directos",
  "notifications.levelNoneHint": "Silenciado: sin notificaciones ni sonidos",
  "notifications.hint.mentionsOnlyLocal": "Guardado solo en ppipac: esta plataforma no puede hacer «solo menciones».",
  "notifications.hint.durationUnsupported": "Guardado solo en ppipac: esta plataforma no admite esa duración de silencio.",
  "notifications.hint.unsupportedBotApi": "Guardado solo en ppipac: las cuentas de bot no pueden cambiar las notificaciones de la plataforma.",
  "notifications.hint.unsupportedApi": "Guardado solo en ppipac: esta plataforma no permite cambiar las notificaciones.",
  "notifications.hint.bridgeError": "Guardado en ppipac, pero la plataforma no lo aplicó. Inténtalo de nuevo cuando vuelva la conexión.",
  "notifications.hint.platformDiffers": "La plataforma aplicó otra configuración: {mode}.",
  "notifications.hint.generic": "Guardado solo en ppipac: la plataforma no aplicó este nivel de notificación.",
  "newChat.title": "Nuevo chat",
  "newChat.placeholder": "Busca personas o escribe un número",
  "newChat.recent": "Chats recientes",
  "newChat.resultsFor": "Resultados para «{query}»",
  "newChat.quickActions": "Empezar de otra forma",
  "newChat.smsQuickAction": "Nuevo SMS por número",
  "newChat.ppipacQuickAction": "Nuevo chat de ppipac",
  "newChat.ppipacRowTitle": "Nuevo chat de ppipac con @{username}",
  "newChat.ppipacRowSubtitle": "Sala local en este servidor",
  "newChat.smsRowTitle": "Nuevo SMS a {phone}",
  "newChat.smsRowSubtitle": "Escribir a este número",
  "newChat.searching": "Buscando…",
  "newChat.noResultsTitle": "No se encontró a nadie",
  "newChat.noResultsBody": "Nada coincide con «{query}» en tus cuentas conectadas.",
  "newChat.emptyTitle": "Aún no hay chats recientes",
  "newChat.emptyBody": "Busca un nombre, @usuario o número de teléfono para iniciar un chat.",
  "newChat.partial": "No se pudieron buscar algunas cuentas. Los resultados pueden estar incompletos.",
  "newChat.actionOpen": "Abrir",
  "newChat.actionCreate": "Nuevo chat",
  "newChat.actionUnavailable": "No disponible",
  "newChat.existingOnly": "En {source} solo se pueden abrir chats existentes.",
  "newChat.errOffline": "Estás sin conexión. Inténtalo de nuevo cuando te conectes.",
  "newChat.errInvalid": "Esa solicitud no es válida. Comprueba el contacto e inténtalo de nuevo.",
  "newChat.errUnsupportedSource": "Esta fuente no puede iniciar un chat nuevo.",
  "newChat.errRateLimited": "Demasiados intentos. Espera un momento e inténtalo de nuevo.",
  "newChat.errNotFound": "No pudimos encontrar ese contacto.",
  "newChat.errAccountNotFound": "Esa cuenta ya no está conectada.",
  "newChat.errAccountRequired": "Elige qué cuenta usar para esta fuente.",
  "newChat.errBridgeUnavailable": "Esta fuente no está disponible en este momento.",
  "newChat.errUnauthorized": "Tu sesión ha terminado. Inicia sesión de nuevo.",
  "newChat.errLocked": "La bóveda está bloqueada. Desbloquéala para iniciar un chat.",
  "newChat.errForbidden": "No tienes permiso para iniciar este chat.",
  "newChat.errConflict": "Ese contacto cambió. Actualiza e inténtalo de nuevo.",
  "newChat.errGeneric": "No se pudo iniciar el chat. Inténtalo de nuevo.",
  "chat.mentionsOnly": "Solo menciones",
  "message.sendError.format": "Esta fuente necesita una foto JPEG o un vídeo MP4.",
  "message.sendError.upload": "No se pudo subir el adjunto.",
  "message.sendError.tooLarge": "El archivo es demasiado grande para enviarlo.",
  "message.sendError.unsupported": "Esta fuente no admite eso.",
  "message.sendError.bridgeDown": "La conexión con esta fuente está caída.",
  "message.sendError.rateLimited": "Demasiados intentos. Espera un momento e inténtalo de nuevo.",
  "message.sendError.session": "Esta cuenta debe volver a conectarse.",
  "message.sendError.network": "Sin conexión. Inténtalo de nuevo cuando estés en línea.",
  "message.sendError.generic": "No se pudo enviar el mensaje.",
  "composer.pollsReadOnly": "La creación de encuestas no está disponible en esta fuente; las encuestas existentes siguen siendo legibles.",
  "composer.mentionAll": "Etiquetar a todos",
  "composer.mentions": "Mencionar a alguien",
};
