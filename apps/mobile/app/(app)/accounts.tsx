import { useMemo, useState, type ReactNode } from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";

import { AppText } from "@/components/ui/app-text";
import { Button, IconButton, TextButton } from "@/components/ui/button";
import { Field, Segmented } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { api, describeError } from "@/lib/api";
import {
  accountStatusLabel,
  applyLoginResult,
  buildAccountCredentials,
  EMPTY_LOGIN_FLOW,
  fieldsForMode,
  loginAcceptsInput,
  loginRequestFor,
  requiresRiskAcknowledgement,
  sourceLabel,
  sourceMeta,
  SOURCE_IDS,
  supportsInteractiveLogin,
  supportsUserMode,
  type AccountLoginFlow,
} from "@/lib/beta";
import { formatPhone } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useRealtime } from "@/lib/realtime";
import { colors, fonts } from "@/lib/theme";
import {
  removeAccountCache,
  useAccounts,
  useSources,
  upsertAccountCache,
} from "@/lib/use-beta";
import type {
  BridgeAccount,
  CredentialField,
  SignInMode,
  Source,
  SourceInfo,
} from "@/lib/types";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <AppText variant="label">{title}</AppText>
      <View style={styles.sectionBody}>{children}</View>
    </View>
  );
}

function statusTone(status: BridgeAccount["status"]): string {
  if (status === "connected") return colors.ink;
  if (status === "error") return colors.danger;
  if (status === "connecting") return colors.signal;
  return colors.moss;
}

export default function AccountsScreen() {
  const router = useRouter();
  const realtime = useRealtime();
  const {
    accounts,
    supported,
    error: accountsError,
    refetch,
  } = useAccounts();
  const {
    sources,
    supported: sourcesSupported,
    error: sourcesError,
  } = useSources();
  const [selected, setSelected] = useState<Source | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<SignInMode>("bot");
  const [riskAccepted, setRiskAccepted] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const [loginAccount, setLoginAccount] = useState<BridgeAccount | null>(null);
  const [login, setLogin] = useState<AccountLoginFlow>(EMPTY_LOGIN_FLOW);
  const [loginCode, setLoginCode] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginPhone, setLoginPhone] = useState("");
  const { t } = useI18n();

  const selectedInfo = useMemo(
    () => sources.find((source) => source.id === selected) ?? null,
    [selected, sources],
  );

  const selectedFields = selectedInfo?.credential_fields ?? [];
  const canUseOwnAccount = supportsUserMode(selectedFields);
  const visibleFields = fieldsForMode(selectedFields, mode);
  const needsRiskAcknowledgement =
    selected !== null && requiresRiskAcknowledgement(selected, mode);

  function resetLogin() {
    setLoginAccount(null);
    setLogin(EMPTY_LOGIN_FLOW);
    setLoginCode("");
    setLoginPassword("");
    setLoginBusy(false);
    setLoginError(null);
    setLoginPhone("");
  }

  function chooseSource(source: Source) {
    if (selected === source) {
      setSelected(null);
      resetLogin();
      return;
    }
    setSelected(source);
    setDisplayName(sourceMeta(source).label);
    setCredentials(
      Object.fromEntries(
        sourceMeta(source).credential_fields.map((field) => [field.name, ""]),
      ),
    );
    setMode("bot");
    setRiskAccepted(false);
    setError(null);
    setNotice(null);
    resetLogin();
  }

  function chooseMode(next: SignInMode) {
    if (next === "user" && !canUseOwnAccount) return;
    setMode(next);
    setRiskAccepted(false);
    setError(null);
  }

  async function connect() {
    if (!selected || !selectedInfo) return;
    if (needsRiskAcknowledgement && !riskAccepted) {
      setError(t("connections.acknowledgeRequired"));
      return;
    }
    const missing = visibleFields.find(
      (field) => field.required && !(credentials[field.name] ?? "").trim(),
    );
    if (missing) {
      setError(`${missing.label} is required.`);
      return;
    }
    const phone = (credentials.phone ?? "").trim();
    setFormBusy(true);
    setError(null);
    setNotice(null);
    try {
      const account = await api.createAccount({
        source: selected,
        display_name: displayName.trim() || selectedInfo.label,
        credentials: buildAccountCredentials(
          selectedInfo.credential_fields,
          credentials,
          mode,
        ),
      });
      upsertAccountCache(account);
      setCredentials(
        Object.fromEntries(
          selectedInfo.credential_fields.map((field) => [field.name, ""]),
        ),
      );
      setRiskAccepted(false);
      if (
        supportsInteractiveLogin(selected) &&
        mode === "user" &&
        account.status === "connecting"
      ) {
        // The account exists; Telegram still needs the code/2FA step.
        setLoginAccount(account);
        setLogin(EMPTY_LOGIN_FLOW);
        setLoginPhone(phone);
        refetch();
        return;
      }
      setNotice(
        `${account.display_name} was added. The bridge is ${accountStatusLabel(account.status).toLowerCase()}.`,
      );
      refetch();
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setFormBusy(false);
    }
  }

  function finishLogin() {
    resetLogin();
    setSelected(null);
    setNotice(t("connections.login.connected"));
    refetch();
  }

  function cancelLogin() {
    resetLogin();
    setSelected(null);
    setNotice(t("connections.login.abandoned"));
    refetch();
  }

  async function startLogin() {
    if (!loginAccount || loginBusy) return;
    setLoginBusy(true);
    setLoginError(null);
    try {
      const result = await api.startAccountLogin(loginAccount.id);
      const next = applyLoginResult(login, result);
      setLogin(next);
      setLoginPassword("");
      if (next.phase === "connected") {
        finishLogin();
        return;
      }
      if (next.phase === "error") {
        setLoginError(result.detail ?? t("connections.login.failed"));
      }
    } catch (cause) {
      setLoginError(describeError(cause));
    } finally {
      setLoginBusy(false);
    }
  }

  async function verifyLogin() {
    if (!loginAccount || loginBusy) return;
    const body = loginRequestFor(login, loginCode, loginPassword);
    if (!body) {
      setLoginError(
        login.phase === "password"
          ? t("connections.login.password")
          : t("connections.login.code"),
      );
      return;
    }
    setLoginBusy(true);
    setLoginError(null);
    try {
      const result = await api.verifyAccountLogin(loginAccount.id, body);
      const next = applyLoginResult(login, result);
      setLogin(next);
      if (next.phase === "connected") {
        finishLogin();
        return;
      }
      if (result.state === "code_invalid") {
        setLoginError(result.detail ?? t("connections.login.codeInvalid"));
        setLoginCode("");
      } else if (next.phase === "error") {
        setLoginError(result.detail ?? t("connections.login.failed"));
      } else if (next.phase === "password") {
        setLoginCode("");
        setLoginPassword("");
      }
    } catch (cause) {
      setLoginError(describeError(cause));
    } finally {
      setLoginBusy(false);
    }
  }

  async function act(account: BridgeAccount, action: "start" | "stop" | "logout") {
    setBusy(`${account.id}:${action}`);
    setError(null);
    try {
      const updated =
        action === "start"
          ? await api.startAccount(account.id)
          : action === "stop"
            ? await api.stopAccount(account.id)
            : await api.logoutAccount(account.id);
      if (updated) upsertAccountCache(updated);
      else refetch();
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(null);
    }
  }

  function confirmDelete(account: BridgeAccount) {
    Alert.alert(
      `Delete ${account.display_name}?`,
      "This stops the bridge and deletes the stored credentials, conversations and attachments for this account from your server. This cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            setBusy(`${account.id}:delete`);
            setError(null);
            void api
              .deleteAccount(account.id)
              .then(() => {
                removeAccountCache(account.id);
                refetch();
              })
              .catch((cause: unknown) => setError(describeError(cause)))
              .finally(() => setBusy(null));
          },
        },
      ],
    );
  }

  async function saveRename(account: BridgeAccount) {
    const name = renameText.trim();
    if (!name) return;
    setBusy(`${account.id}:rename`);
    setError(null);
    try {
      const updated = await api.patchAccount(account.id, { display_name: name });
      upsertAccountCache(updated);
      setRenameId(null);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Screen edges={["top"]}>
      <View style={styles.header}>
        <IconButton
          icon="back"
          label="Back"
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace("/(app)");
          }}
        />
        <AppText variant="section">Accounts</AppText>
      </View>
      <Rule />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {!supported ? (
          <Notice tone="warn">
            This server does not expose `/accounts`. Only WhatsApp pairing is
            available until the server is upgraded.
          </Notice>
        ) : null}
        {!sourcesSupported ? (
          <Notice tone="warn">
            This server does not expose `/sources`. The credential fields shown
            below are the beta defaults.
          </Notice>
        ) : null}
        {accountsError ? (
          <Notice tone="danger">{describeError(accountsError)}</Notice>
        ) : null}
        {sourcesError ? (
          <Notice tone="danger">{describeError(sourcesError)}</Notice>
        ) : null}

        {error ? <Notice tone="danger">{error}</Notice> : null}
        {notice ? <Notice tone="plain">{notice}</Notice> : null}

        <Section title="WhatsApp">
          <AppText variant="body">
            {realtime.whatsapp?.state === "connected"
              ? `Connected${realtime.whatsapp.phone_number ? ` · ${formatPhone(realtime.whatsapp.phone_number)}` : ""}`
              : (realtime.whatsapp?.state ?? "disconnected")}
          </AppText>
          <AppText variant="meta">
            WhatsApp uses the original pairing flow. Scan a QR from the phone; chats
            keep `account_id: null` until the server migrates them.
          </AppText>
          <TextButton onPress={() => router.push("/(app)/connect")}>
            {realtime.whatsapp?.state === "connected"
              ? "Manage WhatsApp"
              : "Connect WhatsApp"}
          </TextButton>
        </Section>

        <Rule />

        <Section title="Bridge accounts">
          {accounts.length === 0 ? (
            <AppText variant="meta">
              No bridge accounts yet. Connect Telegram, Discord, Slack, Matrix,
              Instagram or Facebook below.
            </AppText>
          ) : (
            accounts.map((account) => {
              const working = busy?.startsWith(account.id) ?? false;
              const connected = account.status === "connected";
              const canLogout = connected || account.status === "error";
              return (
                <View key={account.id} style={styles.account}>
                  <View style={styles.accountTop}>
                    <View
                      style={[styles.dot, { backgroundColor: statusTone(account.status) }]}
                    />
                    <View style={styles.accountBody}>
                      <AppText variant="body" style={styles.accountName}>
                        {account.display_name}
                      </AppText>
                      <AppText variant="micro">
                        {sourceLabel(account.source)} ·{" "}
                        {accountStatusLabel(account.status)}
                        {account.remote_account_id
                          ? ` · ${account.remote_account_id}`
                          : ""}
                      </AppText>
                    </View>
                  </View>
                  {account.last_error ? (
                    <AppText variant="micro" color={colors.danger}>
                      {account.last_error}
                    </AppText>
                  ) : null}

                  {renameId === account.id ? (
                    <View style={styles.renameRow}>
                      <TextInput
                        value={renameText}
                        onChangeText={setRenameText}
                        accessibilityLabel="Account display name"
                        placeholder="Display name"
                        placeholderTextColor={colors.moss}
                        selectionColor={colors.signal}
                        style={styles.renameInput}
                      />
                      <TextButton
                        onPress={() => void saveRename(account)}
                        disabled={working}
                      >
                        Save
                      </TextButton>
                      <TextButton onPress={() => setRenameId(null)} color={colors.moss}>
                        Cancel
                      </TextButton>
                    </View>
                  ) : (
                    <View style={styles.actions}>
                      <TextButton
                        onPress={() => void act(account, "start")}
                        disabled={working || account.status === "connecting"}
                      >
                        {connected ? "Restart" : "Start"}
                      </TextButton>
                      <TextButton
                        onPress={() => void act(account, "stop")}
                        disabled={working || account.status === "disconnected"}
                        color={colors.moss}
                      >
                        Stop
                      </TextButton>
                      {canLogout ? (
                        <TextButton
                          onPress={() => void act(account, "logout")}
                          disabled={working}
                          color={colors.moss}
                        >
                          Log out
                        </TextButton>
                      ) : null}
                      <TextButton
                        onPress={() => {
                          setRenameId(account.id);
                          setRenameText(account.display_name);
                        }}
                        disabled={working}
                        color={colors.moss}
                      >
                        Rename
                      </TextButton>
                      <TextButton
                        onPress={() => confirmDelete(account)}
                        disabled={working}
                        color={colors.danger}
                      >
                        {working ? "Working…" : "Delete"}
                      </TextButton>
                    </View>
                  )}
                </View>
              );
            })
          )}
        </Section>

        <Rule />

        <Section title="Connect a source">
          <View style={styles.sourceGrid}>
            {SOURCE_IDS.filter((source) => source !== "whatsapp").map((source) => (
              <SourceButton
                key={source}
                source={source}
                info={sources.find((entry) => entry.id === source)}
                active={selected === source}
                onPress={() => chooseSource(source)}
              />
            ))}
          </View>

          {selected && selectedInfo ? (
            loginAccount ? (
              <View style={styles.form}>
                <AppText variant="section">
                  {t("connections.login.title")}
                </AppText>
                <AppText variant="meta">
                  {loginAccount.last_error ?? t("connections.login.pending")}
                </AppText>

                {login.detail ? (
                  <AppText variant="meta">{login.detail}</AppText>
                ) : null}
                {loginError ?? login.error ? (
                  <Notice tone="danger">{loginError ?? login.error}</Notice>
                ) : null}

                {login.phase === "start" || login.phase === "error" ? (
                  <Button
                    variant="signal"
                    onPress={() => void startLogin()}
                    loading={loginBusy}
                  >
                    {login.phase === "error"
                      ? t("connections.login.retry")
                      : loginAccount.source === "telegram"
                        ? t("connections.login.sendCode")
                        : t("auth.signIn")}
                  </Button>
                ) : null}

                {loginAcceptsInput(login) ? (
                  <View style={styles.loginForm}>
                    {login.phase === "code" ? (
                      <Field
                        label={t("connections.login.code")}
                        value={loginCode}
                        onChangeText={setLoginCode}
                        {...(loginAccount.source === "telegram"
                          ? {
                              hint: t("connections.login.codeHint", {
                                phone: loginPhone || "…",
                              }),
                            }
                          : {})}
                        keyboardType={
                          loginAccount.source === "telegram"
                            ? "number-pad"
                            : "default"
                        }
                        autoCapitalize="none"
                        autoCorrect={false}
                        editable={!loginBusy}
                      />
                    ) : (
                      <Field
                        label={t("connections.login.password")}
                        value={loginPassword}
                        onChangeText={setLoginPassword}
                        hint={t("connections.login.passwordHint")}
                        secureTextEntry
                        autoCapitalize="none"
                        autoCorrect={false}
                        editable={!loginBusy}
                      />
                    )}
                    <Button
                      variant="signal"
                      onPress={() => void verifyLogin()}
                      loading={loginBusy}
                    >
                      {loginBusy
                        ? t("connections.login.verifying")
                        : t("connections.login.verify")}
                    </Button>
                  </View>
                ) : null}

                <TextButton
                  onPress={cancelLogin}
                  disabled={loginBusy}
                  color={colors.moss}
                >
                  {t("connections.login.cancel")}
                </TextButton>
              </View>
            ) : (
              <View style={styles.form}>
                <AppText variant="section">{selectedInfo.label}</AppText>
                <AppText variant="meta">{sourceMeta(selected).limit}</AppText>

                <View style={styles.modeBlock}>
                  <AppText variant="label">{t("connections.mode")}</AppText>
                  <Segmented
                    label={t("connections.mode")}
                    value={mode}
                    onChange={chooseMode}
                    options={[
                      { value: "bot", label: t("connections.modeBot") },
                      ...(canUseOwnAccount
                        ? [{ value: "user" as SignInMode, label: t("connections.modeUser") }]
                        : []),
                    ]}
                  />
                  <AppText variant="micro">
                    {mode === "user"
                      ? t("connections.modeUserHint")
                      : t("connections.modeBotHint")}
                  </AppText>
                  {!canUseOwnAccount ? (
                    <AppText variant="micro">
                      {t("connections.modeUnavailable")}
                    </AppText>
                  ) : null}
                </View>

                <Field
                  label="Display name"
                  value={displayName}
                  onChangeText={setDisplayName}
                  placeholder={selectedInfo.label}
                  editable={!formBusy}
                />

                {visibleFields.map((field) => (
                  <CredentialInput
                    key={field.name}
                    field={field}
                    value={credentials[field.name] ?? ""}
                    onChange={(value) =>
                      setCredentials((current) => ({
                        ...current,
                        [field.name]: value,
                      }))
                    }
                    editable={!formBusy}
                  />
                ))}

                {needsRiskAcknowledgement ? (
                  <Notice tone="warn">
                    {t("connections.unofficialWarning")}
                  </Notice>
                ) : null}
                {needsRiskAcknowledgement ? (
                  <Pressable
                    onPress={() => {
                      setRiskAccepted((current) => !current);
                      setError(null);
                    }}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: riskAccepted }}
                    accessibilityLabel={t("connections.unofficialAcknowledge")}
                    style={({ pressed }) => [
                      styles.ack,
                      pressed ? { opacity: 0.7 } : null,
                    ]}
                  >
                    <View
                      style={[styles.checkbox, riskAccepted ? styles.checkboxOn : null]}
                    />
                    <AppText variant="micro" style={styles.ackText}>
                      {t("connections.unofficialAcknowledge")}
                    </AppText>
                  </Pressable>
                ) : null}
                {needsRiskAcknowledgement && !riskAccepted ? (
                  <AppText variant="micro" color={colors.moss}>
                    {t("connections.acknowledgeRequired")}
                  </AppText>
                ) : null}

                {selectedInfo.docs_url ? (
                  <AppText variant="micro" selectable>
                    Docs: {selectedInfo.docs_url}
                  </AppText>
                ) : null}

                <AppText variant="micro">
                  Credentials are sent once to your own server and stored encrypted
                  there. They never appear in the app again.
                </AppText>

                <Button
                  variant="signal"
                  onPress={() => void connect()}
                  loading={formBusy}
                  disabled={
                    !supported || (needsRiskAcknowledgement && !riskAccepted)
                  }
                >
                  Connect {selectedInfo.label}
                </Button>
              </View>
            )
          ) : (
            <AppText variant="meta">
              Pick a source to see the credential fields it needs. Nothing is sent
              until you press Connect.
            </AppText>
          )}
        </Section>

        <Rule />

        <View style={styles.footer}>
          <AppText variant="micro" color={colors.moss}>
            Pinned, starred and labelled chats are device-local. Archive and mute
            come from the server and are read-only in this build.
          </AppText>
          <TextButton onPress={() => router.push("/(app)/settings")} color={colors.moss}>
            Settings
          </TextButton>
        </View>
      </ScrollView>
    </Screen>
  );
}

function SourceButton({
  source,
  info,
  active,
  onPress,
}: {
  source: Source;
  info: SourceInfo | undefined;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={`Connect ${info?.label ?? sourceLabel(source)}`}
      style={({ pressed }) => [
        styles.sourceButton,
        active ? styles.sourceButtonActive : null,
        pressed ? { opacity: 0.7 } : null,
      ]}
    >
      <AppText
        variant="body"
        color={active ? colors.paper : colors.ink}
        style={styles.sourceLabel}
      >
        {info?.label ?? sourceLabel(source)}
      </AppText>
      <AppText variant="micro" color={active ? colors.paper : colors.moss}>
        {fieldsForMode(info?.credential_fields ?? [], "bot").length} fields
      </AppText>
    </Pressable>
  );
}

function CredentialInput({
  field,
  value,
  onChange,
  editable,
}: {
  field: CredentialField;
  value: string;
  onChange: (value: string) => void;
  editable: boolean;
}) {
  if (field.type === "select" && field.options && field.options.length > 0) {
    return (
      <View style={styles.select}>
        <AppText variant="label">{field.label}</AppText>
        <View style={styles.selectRow}>
          {field.options.map((option) => {
            const active = value === option.value;
            return (
              <Pressable
                key={option.value}
                onPress={() => onChange(option.value)}
                disabled={!editable}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                accessibilityLabel={option.label}
                style={({ pressed }) => [
                  styles.selectChip,
                  active ? styles.selectChipActive : null,
                  pressed ? { opacity: 0.7 } : null,
                ]}
              >
                <AppText variant="micro" color={active ? colors.paper : colors.ink}>
                  {option.label}
                </AppText>
              </Pressable>
            );
          })}
        </View>
        {field.help ? <AppText variant="micro">{field.help}</AppText> : null}
      </View>
    );
  }

  const secure = field.type === "password";
  return (
    <Field
      label={`${field.label}${field.required ? "" : " (optional)"}`}
      value={value}
      onChangeText={onChange}
      placeholder={field.placeholder ?? undefined}
      hint={field.help ?? undefined}
      secureTextEntry={secure}
      autoCapitalize="none"
      autoCorrect={false}
      editable={editable}
      multiline={field.type === "textarea"}
      keyboardType={field.type === "url" ? "url" : field.type === "number" ? "numeric" : "default"}
    />
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 4,
    minHeight: 54,
  },
  content: {
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 40,
    gap: 18,
  },
  section: { gap: 7 },
  sectionBody: { gap: 10 },
  account: {
    gap: 7,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.rule,
  },
  accountTop: { flexDirection: "row", alignItems: "flex-start", gap: 9 },
  accountBody: { flex: 1, gap: 2 },
  accountName: { fontFamily: fonts.uiMedium },
  dot: { width: 7, height: 7, borderRadius: 4, marginTop: 5 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 14, alignItems: "center" },
  renameRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  renameInput: {
    flex: 1,
    minHeight: 40,
    borderBottomWidth: 1,
    borderBottomColor: colors.edge,
    color: colors.ink,
    fontSize: 15,
    paddingVertical: 8,
  },
  sourceGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  sourceButton: {
    minWidth: "46%",
    flexGrow: 1,
    borderWidth: 1,
    borderColor: colors.edge,
    borderRadius: 2,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 1,
  },
  sourceButtonActive: { backgroundColor: colors.ink, borderColor: colors.ink },
  sourceLabel: { fontFamily: fonts.uiMedium },
  form: { gap: 14, paddingTop: 6 },
  loginForm: { gap: 12 },
  modeBlock: { gap: 7 },
  ack: { flexDirection: "row", alignItems: "flex-start", gap: 9 },
  ackText: { flex: 1 },
  checkbox: {
    width: 16,
    height: 16,
    borderWidth: 1,
    borderColor: colors.edge,
    marginTop: 1,
  },
  checkboxOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  footer: { gap: 4, paddingTop: 4 },
  select: { gap: 6 },
  selectRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  selectChip: {
    minHeight: 32,
    justifyContent: "center",
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: colors.edge,
  },
  selectChipActive: { backgroundColor: colors.ink, borderColor: colors.ink },
});
