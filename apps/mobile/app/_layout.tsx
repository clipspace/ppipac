import { useEffect, useState } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";

import { AuthProvider } from "@/lib/auth";
import { I18nProvider } from "@/lib/i18n";
import { AutoLock, RestoreOnResume } from "@/components/auto-lock";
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
import { m3MotionPatterns } from "@/lib/m3-motion";
import { colors, createStyles, useResolvedScheme, useThemeVersion } from "@/lib/theme";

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
  useThemeVersion();
  const scheme = useResolvedScheme();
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

const bootStyles = createStyles(() => ({
  wrap: {
    flex: 1,
    backgroundColor: colors.surface,
    paddingHorizontal: 24,
    paddingTop: 64,
    paddingBottom: 32,
    justifyContent: "space-between",
  },
  wordmark: {
    color: colors.onSurface,
    fontSize: 36,
    lineHeight: 44,
    fontWeight: "400",
    letterSpacing: 0,
  },
  message: {
    color: colors.onSurfaceVariant,
    fontSize: 14,
    lineHeight: 20,
    letterSpacing: 0.25,
    marginTop: 14,
  },
}));


export default function RootLayout() {
  useThemeVersion();
  const scheme = useResolvedScheme();
  const [cacheReady, setCacheReady] = useState(false);
  const [bootTimedOut, setBootTimedOut] = useState(false);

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
    fontsLoaded: true,
    fontError: false,
    timedOut: bootTimedOut,
  });

  useEffect(() => {
    if (!boot.ready) return;
    void SplashScreen.hideAsync().catch(() => {});
  }, [boot.ready]);

  // Providers that own startup work (auth restore, locale import) mount
  // immediately, even while the boot fallback is on screen. M3 typography uses
  // system fonts, so only the persisted cache gates the first navigator frame.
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
                  <RealtimeProvider>
                    <DialogProvider>
                      <ShareIntentRoot>
                        <StatusBar style={scheme === "light" ? "dark" : "light"} />
                        <View
                          style={{ flex: 1, backgroundColor: colors.surface }}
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
                              contentStyle: { backgroundColor: colors.surface },
                              animation: "fade",
                              animationDuration:
                                m3MotionPatterns.screenTransition.duration,
                            }}
                          >
                            <Stack.Screen name="index" />
                            <Stack.Screen
                              name="setup"
                              options={{
                                animation: "slide_from_right",
                                animationDuration:
                                  m3MotionPatterns.screenTransition.duration,
                              }}
                            />
                            <Stack.Screen name="(auth)" />
                            <Stack.Screen name="(app)" />
                            <Stack.Screen
                              name="share"
                              options={{
                                animation: "slide_from_bottom",
                                animationDuration:
                                  m3MotionPatterns.screenTransition.duration,
                                gestureEnabled: false,
                              }}
                            />
                          </Stack>
                        </View>
                        <AutoLock />
                        <RestoreOnResume />
                        <UpdateGate />
                        <PushBridge />
                      </ShareIntentRoot>
                    </DialogProvider>
                  </RealtimeProvider>
                )}
              </AuthProvider>
            </I18nProvider>
          </QueryClientProvider>
        </AppErrorBoundary>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
