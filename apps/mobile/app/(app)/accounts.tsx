//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Alert,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";

import { AccountQrSheet } from "@/components/account-qr-sheet";
import { AppText } from "@/components/ui/app-text";
import { Button, IconButton, TextButton } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, Segmented } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { PressableScale } from "@/components/ui/pressable-scale";
import { Reveal } from "@/components/ui/reveal";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { api, describeError } from "@/lib/api";
import {
  accountStatusLabel,
  applyLoginResult,
  buildAccountCredentials,
  credentialFields,
  EMPTY_LOGIN_FLOW,
  firstMissingCredential,
  loginAcceptsInput,
  loginRequestFor,
  requiresRiskAcknowledgement,
  signInModeFor,
  sourceFromRouteParam,
  sourceLabel,
  sourceMeta,
  SOURCE_IDS,
  supportsInteractiveLogin,
  supportsQrLogin,
  type AccountLoginFlow,
} from "@/lib/beta";
import { formatPhone } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useRealtime } from "@/lib/realtime";
import { colors, fonts } from "@/lib/theme";
import { useKeyboardInset } from "@/lib/use-keyboard";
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
  if (status === "connected") return colors.signal;
  if (status === "error") return colors.danger;
  if (status === "connecting") return colors.moss;
  return colors.edge;
}

export default function AccountsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ source?: string }>();
  const realtime = useRealtime();
  const { t } = useI18n();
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
  const [chosenMode, setChosenMode] = useState<SignInMode | null>(null);
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [riskAccepted, setRiskAccepted] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loginAccount, setLoginAccount] = useState<BridgeAccount | null>(null);
  const [login, setLogin] = useState<AccountLoginFlow>(EMPTY_LOGIN_FLOW);
  const [loginCode, setLoginCode] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginPhone, setLoginPhone] = useState("");
  /** A QR sign-in needs an account first; it stays here while the sheet polls. */
  const [qrAccount, setQrAccount] = useState<BridgeAccount | null>(null);
  /** Android edge-to-edge does not resize for the IME; see `useKeyboardInset`. */
  const keyboardInset = useKeyboardInset();

  const selectedInfo = useMemo(
    () => sources.find((source) => source.id === selected) ?? null,
    [selected, sources],
  );

  /** "Add apps" opens this screen with the tapped source in the route. */
  const routeSource = sourceFromRouteParam(
    params.source,
    sources.map((source) => source.id),
  );
  const appliedRouteSource = useRef<Source | null>(null);

  /**
   * The mode is only a real choice for Instagram: the private password login
   * or Meta's official Graph API. Everything else keeps its one mode.
   */
  const activeMode = selected ? signInModeFor(selected, chosenMode) : "user";

  const fields = selectedInfo
    ? credentialFields(selectedInfo.credential_fields, activeMode)
    : [];
  const requiredFields = fields.filter((field) => field.required);
  const optionalFields = fields.filter((field) => !field.required);
  const needsRisk = selected !== null && requiresRiskAcknowledgement(selected);

  function resetLogin() {
    setLoginAccount(null);
    setLogin(EMPTY_LOGIN_FLOW);
    setLoginCode("");
    setLoginBusy(false);
    setLoginError(null);
    setLoginPhone("");
  }

  function clearForm() {
    setSelected(null);
    setChosenMode(null);
    setCredentials({});
    setRiskAccepted(false);
    setError(null);
    resetLogin();
  }

  function chooseSource(source: Source) {
    if (selected === source) {
      clearForm();
      return;
    }
    setSelected(source);
    setChosenMode(null);
    setCredentials(
      Object.fromEntries(
        sourceMeta(source).credential_fields.map((field) => [field.name, ""]),
      ),
    );
    setRiskAccepted(false);
    setError(null);
    setNotice(null);
    resetLogin();
  }

  // Selecting the source from the route reuses `chooseSource`, so the form
  // (fields, mode, login state) is set up exactly as a grid tap would.
  useEffect(() => {
    if (!routeSource || appliedRouteSource.current === routeSource) return;
    appliedRouteSource.current = routeSource;
    if (selected !== routeSource) chooseSource(routeSource);
  }, [routeSource, selected]);

  async function connect() {
    if (!selected || !selectedInfo) return;
    if (needsRisk && !riskAccepted) {
      setError(t("connections.acknowledgeRequired"));
      return;
    }
    const missing = firstMissingCredential(fields, credentials);
    if (missing) {
      setError(`${missing.label} required.`);
      return;
    }
    const phone = (credentials.phone ?? "").trim();
    setFormBusy(true);
    setError(null);
    setNotice(null);
    try {
      const account = await api.createAccount({
        source: selected,
        display_name: selectedInfo.label,
        credentials: buildAccountCredentials(
          selectedInfo.credential_fields,
          credentials,
          activeMode,
        ),
      });
      upsertAccountCache(account);
      setCredentials({});
      setRiskAccepted(false);
      if (
        supportsInteractiveLogin(selected) &&
        activeMode === "user" &&
        account.status === "connecting"
      ) {
        // The account exists but still needs a code (Telegram) or the 2FA code
        // Instagram asks for. Ask for it right away instead of making the
        // person press a second button.
        setLoginAccount(account);
        setLoginPhone(phone);
        refetch();
        await beginLogin(account);
        return;
      }
      clearForm();
      setNotice(`${account.display_name} added.`);
      refetch();
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setFormBusy(false);
    }
  }

  function finishLogin() {
    setSelected(null);
    resetLogin();
    setNotice(t("connections.login.connected"));
    refetch();
  }

  /**
   * Discord can skip the password entirely: the account is created with only
   * the sign-in mode and the QR ticket signs it in. Nothing is typed, so there
   * is no credential form to validate first.
   */
  async function connectWithQr() {
    if (!selected || !selectedInfo || !supportsQrLogin(selected)) return;
    setFormBusy(true);
    setError(null);
    setNotice(null);
    try {
      const account = await api.createAccount({
        source: selected,
        display_name: selectedInfo.label,
        credentials: { mode: activeMode },
      });
      upsertAccountCache(account);
      setQrAccount(account);
      refetch();
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setFormBusy(false);
    }
  }

  /** The scan landed: the account is real now, so only the list needs a refill. */
  function finishQrLogin() {
    setQrAccount(null);
    setSelected(null);
    setCredentials({});
    refetch();
  }

  function cancelQrLogin() {
    const pending = qrAccount;
    setQrAccount(null);
    // A scan that never landed leaves an account that can never connect.
    if (pending) {
      removeAccountCache(pending.id);
      void api.deleteAccount(pending.id).then(refetch).catch(refetch);
    }
    refetch();
  }

  function cancelLogin() {
    const pending = loginAccount;
    setSelected(null);
    resetLogin();
    // A half-finished sign-in leaves an account that can never connect. Drop it
    // instead of parking it in the list.
    if (pending) void api.deleteAccount(pending.id).then(refetch).catch(refetch);
    refetch();
  }

  async function beginLogin(account: BridgeAccount) {
    setLoginBusy(true);
    setLoginError(null);
    try {
      const result = await api.startAccountLogin(account.id);
      const next = applyLoginResult(EMPTY_LOGIN_FLOW, result);
      setLogin(next);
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

  async function startLogin() {
    if (!loginAccount || loginBusy) return;
    await beginLogin(loginAccount);
  }

  async function verifyLogin() {
    if (!loginAccount || loginBusy) return;
    // One input serves both steps: the code pad and the 2FA password.
    const body = loginRequestFor(login, loginCode, loginCode);
    if (!body) {
      setLoginError(t("connections.login.code"));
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
      }
    } catch (cause) {
      setLoginError(describeError(cause));
    } finally {
      setLoginBusy(false);
    }
  }

  async function act(account: BridgeAccount, action: "start" | "logout") {
    setBusy(`${account.id}:${action}`);
    setError(null);
    try {
      const updated =
        action === "start"
          ? await api.startAccount(account.id)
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
      "Removes its chats and files from this server.",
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

  const whatsapp = realtime.whatsapp;
  const whatsappOn = whatsapp?.state === "connected";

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
        contentContainerStyle={[
          styles.content,
          // The login code and credential fields live at the bottom of the
          // form; a plain ScrollView would otherwise end under the keys.
          { paddingBottom: styles.content.paddingBottom + keyboardInset },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {!supported ? (
          <Notice tone="warn">This server only supports WhatsApp.</Notice>
        ) : null}
        {!sourcesSupported ? (
          <Notice tone="warn">Using default fields.</Notice>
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
            {whatsappOn
              ? whatsapp?.phone_number
                ? formatPhone(whatsapp.phone_number)
                : "Linked"
              : whatsapp?.state === "pairing"
                ? "Waiting for the scan…"
                : "Not linked"}
          </AppText>
          <Button variant="signal" onPress={() => router.push("/(app)/connect")}>
            <AppText variant="button" color={colors.accentInk}>
              {whatsappOn ? "Manage WhatsApp" : "Pair WhatsApp"}
            </AppText>
          </Button>
        </Section>

        <Rule />

        <Section title="Apps">
          {accounts.length === 0 ? (
            <AppText variant="meta">Nothing connected yet.</AppText>
          ) : (
            accounts.map((account, index) => {
              const working = busy?.startsWith(account.id) ?? false;
              const connected = account.status === "connected";
              return (
                <Reveal
                  key={account.id}
                  delay={Math.min(index, 4) * 35}
                  distance={6}
                  style={styles.account}
                >
                  <View style={styles.accountTop}>
                    <View
                      style={[styles.dot, { backgroundColor: statusTone(account.status) }]}
                    />
                    <View style={styles.accountBody}>
                      <AppText variant="body" style={styles.accountName}>
                        {account.display_name}
                      </AppText>
                      <AppText variant="micro">
                        {sourceLabel(account.source)}
                        {connected ? "" : ` · ${accountStatusLabel(account.status)}`}
                      </AppText>
                    </View>
                  </View>
                  {account.last_error ? (
                    <AppText variant="micro" color={colors.danger}>
                      {account.last_error}
                    </AppText>
                  ) : null}
                  <View style={styles.actions}>
                    {connected ? (
                      <TextButton
                        onPress={() => void act(account, "logout")}
                        disabled={working}
                        color={colors.moss}
                      >
                        Log out
                      </TextButton>
                    ) : (
                      <TextButton
                        onPress={() => void act(account, "start")}
                        disabled={working || account.status === "connecting"}
                      >
                        Reconnect
                      </TextButton>
                    )}
                    <TextButton
                      onPress={() => confirmDelete(account)}
                      disabled={working}
                      color={colors.danger}
                    >
                      {working ? "Working…" : "Delete"}
                    </TextButton>
                  </View>
                </Reveal>
              );
            })
          )}
        </Section>

        <Rule />

        <Section title={t("chat.connectSource")}>
          <View style={styles.sourceGrid}>
            {(selected
              ? [selected]
              : SOURCE_IDS.filter((source) => source !== "whatsapp")
            ).map((source) => (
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
              <Reveal
                key={`login-${loginAccount.id}`}
                style={styles.form}
                distance={6}
              >
                <AppText variant="section">
                  {login.phase === "password"
                    ? t("connections.login.password")
                    : t("connections.login.code")}
                </AppText>
                {login.detail ? (
                  <AppText variant="meta">{login.detail}</AppText>
                ) : loginPhone && loginAccount.source === "telegram" ? (
                  <AppText variant="meta">
                    {t("connections.login.codeHint", { phone: formatPhone(loginPhone) })}
                  </AppText>
                ) : null}

                {loginAcceptsInput(login) ? (
                  <Reveal style={styles.loginForm} distance={4}>
                    <Field
                      label={
                        login.phase === "password"
                          ? t("connections.login.passwordHint")
                          : "Code"
                      }
                      appearance="filled"
                      value={loginCode}
                      onChangeText={setLoginCode}
                      keyboardType={
                        login.phase === "password" ? "default" : "number-pad"
                      }
                      secureTextEntry={login.phase === "password"}
                      autoCapitalize="none"
                      autoCorrect={false}
                      editable={!loginBusy}
                    />
                    <Button
                      variant="signal"
                      onPress={() => void verifyLogin()}
                      loading={loginBusy}
                    >
                      <AppText variant="button" color={colors.accentInk}>
                        {t("connections.login.verify")}
                      </AppText>
                    </Button>
                  </Reveal>
                ) : (
                  <Button
                    variant="signal"
                    onPress={() => void startLogin()}
                    loading={loginBusy}
                  >
                    <AppText variant="button" color={colors.accentInk}>
                      {login.phase === "error"
                        ? t("connections.login.retry")
                        : t("connections.login.sendCode")}
                    </AppText>
                  </Button>
                )}

                {loginError ? <Notice tone="danger">{loginError}</Notice> : null}

                <TextButton
                  onPress={cancelLogin}
                  disabled={loginBusy}
                  color={colors.moss}
                >
                  {t("connections.login.cancel")}
                </TextButton>
              </Reveal>
            ) : (
              <Reveal key={`source-${selected}`} style={styles.form} distance={6}>
                {selected === "instagram" ? (
                  <View style={styles.modeGroup}>
                    <Segmented
                      label="Sign-in method"
                      variant="pill"
                      value={activeMode}
                      options={[
                        { value: "user" as const, label: "Password" },
                        { value: "bot" as const, label: "Graph API" },
                      ]}
                      onChange={(option) => {
                        setChosenMode(option);
                        setError(null);
                      }}
                    />
                    <AppText variant="micro">
                      {activeMode === "user"
                        ? "Unsupported: Instagram's private API no longer signs in."
                        : "Needs a Meta app and a professional Instagram account."}
                    </AppText>
                  </View>
                ) : null}

                <AppText variant="micro">{sourceMeta(selected).limit}</AppText>

                {requiredFields.length > 0 ? (
                  <View style={styles.fieldGroup}>
                    <AppText variant="label">Required</AppText>
                    {requiredFields.map((field) => (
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
                  </View>
                ) : null}

                {optionalFields.length > 0 ? (
                  <View style={styles.fieldGroup}>
                    <AppText variant="label">Optional</AppText>
                    {optionalFields.map((field) => (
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
                  </View>
                ) : null}

                {needsRisk ? (
                  <Checkbox
                    checked={riskAccepted}
                    onChange={(next) => {
                      setRiskAccepted(next);
                      setError(null);
                    }}
                    label={t("connections.unofficialAcknowledge")}
                  >
                    <AppText variant="micro">
                      {t("connections.unofficialAcknowledge")}
                    </AppText>
                  </Checkbox>
                ) : null}

                {supportsQrLogin(selected) ? (
                  <TextButton
                    onPress={() => void connectWithQr()}
                    disabled={formBusy}
                    color={colors.moss}
                  >
                    Connect with a QR code
                  </TextButton>
                ) : null}
                <TextButton
                  onPress={clearForm}
                  disabled={formBusy}
                  color={colors.moss}
                >
                  {t("connections.login.cancel")}
                </TextButton>
              </Reveal>
            )
          ) : null}
        </Section>

        <View style={styles.footer}>
          <TextButton onPress={() => router.push("/(app)/settings")} color={colors.moss}>
            Settings
          </TextButton>
        </View>
      </ScrollView>

      {selected && selectedInfo && !loginAccount ? (
        <View
          style={[
            styles.stickyBar,
            { paddingBottom: Math.max(keyboardInset, 24) },
          ]}
        >
          <Button
            variant="signal"
            onPress={() => void connect()}
            loading={formBusy}
            disabled={!supported || (needsRisk && !riskAccepted)}
          >
            <AppText variant="button" color={colors.accentInk}>
              {t("connections.login.continue")}
            </AppText>
          </Button>
        </View>
      ) : null}

      <AccountQrSheet
        account={qrAccount}
        onConnected={finishQrLogin}
        onCancel={cancelQrLogin}
      />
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
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={`${active ? "Cancel" : "Add"} ${info?.label ?? sourceLabel(source)}`}
      containerStyle={styles.sourceButtonWrap}
      style={({ pressed }) => [
        styles.sourceButton,
        active ? styles.sourceButtonActive : null,
        pressed ? { opacity: 0.7 } : null,
      ]}
    >
      <AppText
        variant="body"
        color={active ? colors.accentInk : colors.ink}
        style={styles.sourceLabel}
      >
        {info?.label ?? sourceLabel(source)}
      </AppText>
    </PressableScale>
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
  const secure = field.type === "password";
  return (
    <Field
      label={field.label}
      appearance="filled"
      value={value}
      onChangeText={onChange}
      placeholder={field.placeholder ?? undefined}
      hint={field.help ?? undefined}
      secureTextEntry={secure}
      autoCapitalize="none"
      autoCorrect={false}
      editable={editable}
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
  section: { gap: 8 },
  sectionBody: { gap: 12 },
  account: {
    gap: 8,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.rule,
  },
  accountTop: { flexDirection: "row", alignItems: "flex-start", gap: 9 },
  accountBody: { flex: 1, gap: 2 },
  accountName: { fontFamily: fonts.uiMedium },
  dot: { width: 7, height: 7, borderRadius: 4, marginTop: 5 },
  actions: { flexDirection: "row", gap: 18, alignItems: "center" },
  sourceGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  sourceButtonWrap: { width: "48%", flexGrow: 1 },
  sourceButton: {
    width: "100%",
    minHeight: 52,
    justifyContent: "center",
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.edge,
  },
  sourceButtonActive: {
    backgroundColor: colors.signal,
    borderColor: colors.signal,
  },
  sourceLabel: { fontFamily: fonts.uiMedium },
  form: { gap: 16, paddingTop: 6 },
  fieldGroup: { gap: 12 },
  loginForm: { gap: 16 },
  modeGroup: { gap: 8 },
  stickyBar: {
    gap: 8,
    paddingHorizontal: 20,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.rule,
    backgroundColor: colors.ground,
  },
  footer: { paddingTop: 4 },
});
