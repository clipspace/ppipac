import { useEffect, useState } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useFonts } from "expo-font";
import { BricolageGrotesque_400Regular } from "@expo-google-fonts/bricolage-grotesque/400Regular";
import { BricolageGrotesque_600SemiBold } from "@expo-google-fonts/bricolage-grotesque/600SemiBold";
import { BricolageGrotesque_700Bold } from "@expo-google-fonts/bricolage-grotesque/700Bold";
import { InstrumentSans_400Regular } from "@expo-google-fonts/instrument-sans/400Regular";
import { InstrumentSans_400Regular_Italic } from "@expo-google-fonts/instrument-sans/400Regular_Italic";
import { InstrumentSans_500Medium } from "@expo-google-fonts/instrument-sans/500Medium";
import { InstrumentSans_600SemiBold } from "@expo-google-fonts/instrument-sans/600SemiBold";
import { InstrumentSans_700Bold } from "@expo-google-fonts/instrument-sans/700Bold";
import { Jost_400Regular } from "@expo-google-fonts/jost/400Regular";
import { Jost_500Medium } from "@expo-google-fonts/jost/500Medium";
import { Jost_600SemiBold } from "@expo-google-fonts/jost/600SemiBold";
import { Unbounded_700Bold } from "@expo-google-fonts/unbounded/700Bold";

import { AuthProvider } from "@/lib/auth";
import { I18nProvider } from "@/lib/i18n";
import { AutoLock, RestoreOnResume } from "@/components/auto-lock";
import { OutboxBridge } from "@/components/outbox-bridge";
import { DriveRestoreProvider } from "@/components/drive-restore-provider";
import { AppErrorBoundary } from "@/components/error-boundary";
import { DialogProvider } from "@/components/ui/dialog";
import { PushBridge } from "@/components/push-bridge";
import { markActivity } from "@/lib/auto-lock";
import { configureNotificationHandling } from "@/lib/push";
import { UpdateGate } from "@/components/update-gate";
import {
  flushQueryCacheSave,
  hydrateQueryCache,
  queryClient,
  subscribeToQueryChanges,
} from "@/lib/query";
import { clearAvatarFailures } from "@/lib/avatars";
import { flushDraftSave } from "@/lib/local-prefs";
import { RealtimeProvider } from "@/lib/realtime";
import { ShareIntentRoot } from "@/lib/share-intent-native";
import {
  BOOT_DEADLINE_MS,
  BOOT_FALLBACK_TEXT,
  resolveBootSurface,
} from "@/lib/startup";
import { installCrashHandler } from "@/lib/crash-report";
import { colors, scheme, appearanceMode } from "@/lib/theme";
import { bootFontKeysForMode } from "@/lib/font-plan";

void SplashScreen.preventAutoHideAsync().catch(() => {});
// Before React renders: an uncaught JS error is stored for Settings → This
// device instead of vanishing with the red screen.
installCrashHandler();
try {
  // A native notification handler is a convenience; a failure there must not
  // take the whole window down before React ever renders.
  configureNotificationHandling();
} catch {
  // Banners stay on the platform default.
}

function BootFallback({ message }: { message: string }) {
  // Deliberately plain View/Text: no providers, fonts, or Reanimated have
  // mounted yet when the root layout is still waiting on boot.
  return (
    <>
      <StatusBar style={scheme === "light" ? "dark" : "light"} />
      <View style={bootStyles.wrap}>
        <View>
          <Text style={bootStyles.wordmark}>ppipac</Text>
          <Text style={bootStyles.message}>{message}</Text>
        </View>
      </View>
    </>
  );
}

const bootStyles = StyleSheet.create({
  wrap: {
    flex: 1,
    backgroundColor: colors.wall,
    paddingHorizontal: 24,
    paddingTop: 64,
    paddingBottom: 32,
    justifyContent: "space-between",
  },
  wordmark: {
    color: colors.ink,
    fontSize: 34,
    lineHeight: 36,
    fontWeight: "600",
    letterSpacing: -1.5,
  },
  message: {
    color: colors.moss,
    fontSize: 15,
    lineHeight: 21,
    marginTop: 14,
  },
});

const FONT_ASSETS = {
  BricolageGrotesque_400Regular,
  BricolageGrotesque_600SemiBold,
  BricolageGrotesque_700Bold,
  InstrumentSans_400Regular,
  InstrumentSans_400Regular_Italic,
  InstrumentSans_500Medium,
  InstrumentSans_600SemiBold,
  InstrumentSans_700Bold,
  Jost_400Regular,
  Jost_500Medium,
  Jost_600SemiBold,
  Unbounded_700Bold,
} as const;

/**
 * Load only the bundled faces the active look paints with: four for the
 * default YORD (Jost + Unbounded) instead of all twelve, eight for the other
 * modes. A mode switch reloads the bundle, so the other set is never needed
 * in this process. Loading starts on the first render, alongside cache/auth.
 */
const bootFonts = Object.fromEntries(
  bootFontKeysForMode(appearanceMode.id).map((key) => [key, FONT_ASSETS[key]]),
);

export default function RootLayout() {
  const [cacheReady, setCacheReady] = useState(false);
  const [bootTimedOut, setBootTimedOut] = useState(false);
  const [fontsLoaded, fontError] = useFonts(bootFonts);

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | null = null;
    // Let the first commit paint and start auth restore/fonts before the
    // persisted JSON cache is parsed; the parse is the one synchronous block
    // left in the boot path. A frame delay costs nothing when the deadline is
    // four seconds and keeps the JS thread responsive during startup.
    const frame = requestAnimationFrame(() => {
      if (!active) return;
      void hydrateQueryCache().finally(() => {
        if (!active) return;
        setCacheReady(true);
        unsubscribe = subscribeToQueryChanges();
      });
    });
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      // Leaving the foreground is the last reliable JS moment to flush the
      // debounced query cache; a native kill right after backgrounding must
      // not lose the last burst of messages/chats.
      if (next === "background" || next === "inactive") {
        flushQueryCacheSave();
        // The draft store is debounced too; a native kill right after
        // backgrounding must not lose the last keystrokes typed in a chat.
        void flushDraftSave();
      } else if (next === "active") {
        // Profile photos may have appeared while the app was away.
        clearAvatarFailures();
      }
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setBootTimedOut(true), BOOT_DEADLINE_MS);
    return () => clearTimeout(timer);
  }, []);

  const boot = resolveBootSurface({
    cacheReady,
    fontsLoaded,
    fontError: Boolean(fontError),
    timedOut: bootTimedOut,
  });

  useEffect(() => {
    if (!boot.ready) return;
    void SplashScreen.hideAsync().catch(() => {});
  }, [boot.ready]);

  // Providers that own startup work (auth restore, locale import) mount
  // immediately, even while the boot fallback is on screen. Previously the
  // whole tree waited for fonts + cache, so the session/unlock/network chain
  // only started after both settled. The navigator still waits for the cache
  // and active-mode fonts so the first workspace frame has data and no FOUT.
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <AppErrorBoundary>
          <QueryClientProvider client={queryClient}>
            <I18nProvider>
              <AuthProvider>
                {!boot.ready ? (
                  // Paint the wordmark while boot is pending. The splash is
                  // one-shot per process, so an Activity re-creation (or an OTA
                  // reload in the same process) would otherwise leave the
                  // window bare until fonts and cache settle.
                  <BootFallback message={boot.fallback ?? BOOT_FALLBACK_TEXT} />
                ) : (
                  <DriveRestoreProvider>
                    <RealtimeProvider>
                      <DialogProvider>
                        <ShareIntentRoot>
                          <StatusBar style={scheme === "light" ? "dark" : "light"} />
                          <View
                            style={{ flex: 1, backgroundColor: colors.paper }}
                            onStartShouldSetResponderCapture={() => {
                              // Any touch keeps the idle lock from firing; returning
                              // false leaves the touch for the child that owns it.
                              markActivity();
                              return false;
                            }}
                          >
                            <Stack
                              screenOptions={{
                                headerShown: false,
                                contentStyle: { backgroundColor: colors.paper },
                                animation: "fade",
                                animationDuration: 180,
                              }}
                            >
                              <Stack.Screen name="index" />
                              <Stack.Screen
                                name="setup"
                                options={{ animation: "slide_from_right" }}
                              />
                              <Stack.Screen name="(auth)" />
                              <Stack.Screen name="(app)" />
                              <Stack.Screen
                                name="share"
                                options={{
                                  animation: "slide_from_bottom",
                                  gestureEnabled: false,
                                }}
                              />
                            </Stack>
                          </View>
                          <AutoLock />
                          <RestoreOnResume />
                          <OutboxBridge />
                          <UpdateGate />
                          <PushBridge />
                        </ShareIntentRoot>
                      </DialogProvider>
                    </RealtimeProvider>
                  </DriveRestoreProvider>
                )}
              </AuthProvider>
            </I18nProvider>
          </QueryClientProvider>
        </AppErrorBoundary>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
