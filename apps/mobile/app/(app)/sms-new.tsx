/**
 * Start a new SMS conversation by phone number. The number is normalized to
 * E.164 with the picked country, the server opens (or reuses) the SMS chat,
 * and the normal chat screen takes over.
 */

import { useEffect, useMemo, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";

import { AppText } from "@/components/ui/app-text";
import { Button, IconButton } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { Sheet } from "@/components/ui/sheet";
import { api, describeError } from "@/lib/api";
import { openChatFromNewChat } from "@/lib/chat-nav";
import {
  loadDeviceContacts,
  suggestFor,
  type DeviceContact,
} from "@/lib/device-contacts";
import { offlineCopy } from "@/lib/offline";
import { formatPhone } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { sanitizeSmsPhonePrefill } from "@/lib/new-chat";
import {
  COUNTRIES,
  countryForRegion,
  flagEmoji,
  preferredRegion,
  rememberRegion,
  type Country,
} from "@/lib/phone";
import { queryClient, queryKeys } from "@/lib/query";
import { isSmsEnabled, smsPhoneToE164 } from "@/lib/sms";
import { createStyles, useThemeVersion, colors } from "@/lib/theme";
import { useKeyboardInset } from "@/lib/use-keyboard";
import { useOffline } from "@/lib/use-offline";

export default function NewSmsScreen() {
  useThemeVersion();
  const router = useRouter();
  const params = useLocalSearchParams<{ phone?: string | string[] }>();
  const initialPhone = sanitizeSmsPhonePrefill(params.phone);
  const { t } = useI18n();
  const { offline } = useOffline();
  const keyboardInset = useKeyboardInset();
  const [phone, setPhone] = useState(initialPhone);
  const [country, setCountry] = useState<Country>(() =>
    countryForRegion(preferredRegion()),
  );
  const [countrySheet, setCountrySheet] = useState(false);
  const [countryQuery, setCountryQuery] = useState("");
  const [contacts, setContacts] = useState<DeviceContact[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gateway, setGateway] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    void isSmsEnabled().then((value) => {
      if (active) setGateway(value);
    });
    // The address book is only read when the person is picking a recipient;
    // the permission prompt belongs to this screen, not app start.
    void loadDeviceContacts().then((list) => {
      if (active) setContacts(list);
    });
    return () => {
      active = false;
    };
  }, []);

  const suggestions = useMemo(() => {
    const needle = phone.trim();
    if (needle === "") return [];
    return suggestFor(needle).slice(0, 5);
  }, [phone, contacts]);

  const filteredCountries = useMemo(() => {
    const needle = countryQuery.trim().toLowerCase();
    if (!needle) return COUNTRIES;
    return COUNTRIES.filter(
      (item) =>
        item.name.toLowerCase().includes(needle) ||
        item.dial.includes(needle.replace(/\D/g, "")) ||
        item.region.toLowerCase() === needle,
    );
  }, [countryQuery]);

  const e164 = smsPhoneToE164(phone, country.region);

  function pickCountry(next: Country) {
    rememberRegion(next.region);
    setCountry(next);
    setCountrySheet(false);
    setCountryQuery("");
    setError(null);
  }

  async function start() {
    if (busy) return;
    if (offline) {
      setError(offlineCopy("create-chat"));
      return;
    }
    if (!e164) {
      setError(t("sms.phoneInvalid"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const chat = await api.createSmsChat(e164);
      rememberRegion(country.region);
      await queryClient.invalidateQueries({ queryKey: queryKeys.chats });
      openChatFromNewChat(router, chat.id);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen edges={["top", "bottom"]}>
      <View style={styles.header}>
        <IconButton
          icon="back"
          label={t("common.back")}
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace("/(app)");
          }}
        />
        <AppText variant="section">{t("sms.newTitle")}</AppText>
        <View style={styles.headerSpacer} />
      </View>
      <Rule />
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: styles.content.paddingBottom + keyboardInset },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {gateway === false ? (
          <Notice
            tone="plain"
            action={
              <Button
                variant="quiet"
                size="sm"
                onPress={() => router.push("/(app)/sms-setup")}
              >
                {t("sms.setupAction")}
              </Button>
            }
          >
            {t("sms.gatewayOffHint")}
          </Notice>
        ) : null}

        <Field
          label={t("sms.phoneLabel")}
          value={phone}
          onChangeText={(text) => {
            setPhone(text);
            if (error) setError(null);
          }}
          keyboardType="phone-pad"
          autoComplete="tel"
          textContentType="telephoneNumber"
          placeholder="777 123 456"
          returnKeyType="go"
          editable={!busy}
          error={error}
          hint={t("sms.phoneHint", { dial: country.dial })}
          onSubmitEditing={() => void start()}
          leading={
            <Pressable
              onPress={() => {
                setCountryQuery("");
                setCountrySheet(true);
              }}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t("connect.countryAccessibility", {
                country: country.name,
                dial: country.dial,
              })}
              style={({ pressed }) => [
                styles.countryButton,
                pressed ? { opacity: 0.6 } : null,
              ]}
            >
              <AppText variant="body">
                {flagEmoji(country.region)} +{country.dial}
              </AppText>
              <AppText variant="meta" color={colors.moss}>
                ▾
              </AppText>
            </Pressable>
          }
        />

        {suggestions.length > 0 ? (
          <View style={styles.suggestions}>
            <AppText variant="label">{t("sms.contactSuggestions")}</AppText>
            {suggestions.map((contact) => (
              <Pressable
                key={`${contact.name}\u0000${contact.phoneDigits}`}
                accessibilityRole="button"
                accessibilityLabel={`${contact.name}, ${contact.phoneDigits}`}
                onPress={() => {
                  setPhone(contact.phoneDigits);
                  setError(null);
                }}
                style={({ pressed }) => [
                  styles.suggestion,
                  pressed ? { opacity: 0.6 } : null,
                ]}
              >
                <AppText variant="body" numberOfLines={1}>
                  {contact.name}
                </AppText>
                <AppText variant="meta" color={colors.moss}>
                  {contact.phoneDigits}
                </AppText>
              </Pressable>
            ))}
          </View>
        ) : null}

        <Button
          variant="signal"
          onPress={() => void start()}
          loading={busy}
          disabled={busy || phone.trim().length === 0}
        >
          {busy ? t("sms.starting") : t("sms.start")}
        </Button>
        {e164 ? (
          <AppText variant="micro" color={colors.moss}>
            {formatPhone(e164)}
          </AppText>
        ) : null}
      </ScrollView>

      <Sheet
        visible={countrySheet}
        onClose={() => setCountrySheet(false)}
        maxHeightRatio={0.8}
      >
        <AppText variant="section">{t("connect.country")}</AppText>
        <Field
          label={t("connect.search")}
          value={countryQuery}
          onChangeText={setCountryQuery}
          placeholder={t("connect.searchPlaceholder")}
          autoFocus
          autoCorrect={false}
          autoCapitalize="none"
        />
        {filteredCountries.map((item) => {
          const selected = item.region === country.region;
          return (
            <Pressable
              key={item.region}
              onPress={() => pickCountry(item)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={t("connect.countryOption", {
                country: item.name,
                dial: item.dial,
              })}
              style={({ pressed }) => [
                styles.countryRow,
                pressed ? { opacity: 0.6 } : null,
              ]}
            >
              <AppText variant="body">
                {flagEmoji(item.region)}  {item.name}
              </AppText>
              <AppText
                variant="meta"
                color={selected ? colors.ink : colors.moss}
              >
                +{item.dial}
                {selected ? "  ✓" : ""}
              </AppText>
            </Pressable>
          );
        })}
      </Sheet>
    </Screen>
  );
}

const styles = createStyles(() => ({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 6,
    minHeight: 54,
  },
  headerSpacer: { flex: 1 },
  content: { paddingHorizontal: 20, paddingTop: 22, paddingBottom: 32, gap: 20 },
  countryButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingVertical: 10,
  },
  suggestions: { gap: 2 },
  suggestion: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.edge,
  },
  countryRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: colors.edge,
  },
}));
