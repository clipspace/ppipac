import { useEffect, useState } from "react";
import { View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useFonts } from "expo-font";
import {
  BricolageGrotesque_400Regular,
  BricolageGrotesque_600SemiBold,
  BricolageGrotesque_700Bold,
} from "@expo-google-fonts/bricolage-grotesque";
import {
  InstrumentSans_400Regular,
  InstrumentSans_400Regular_Italic,
  InstrumentSans_500Medium,
  InstrumentSans_600SemiBold,
  InstrumentSans_700Bold,
} from "@expo-google-fonts/instrument-sans";

import { AuthProvider } from "@/lib/auth";
import { I18nProvider } from "@/lib/i18n";
import { AutoLock } from "@/components/auto-lock";
import { DialogProvider } from "@/components/ui/dialog";
import { PushBridge } from "@/components/push-bridge";
import { markActivity } from "@/lib/auto-lock";
import { configureNotificationHandling } from "@/lib/push";
import { UpdateGate } from "@/components/update-gate";
import {
  hydrateQueryCache,
  queryClient,
  subscribeToQueryChanges,
} from "@/lib/query";
import { RealtimeProvider } from "@/lib/realtime";
import { ShareIntentRoot } from "@/lib/share-intent-native";
import { colors } from "@/lib/theme";

void SplashScreen.preventAutoHideAsync().catch(() => {});
configureNotificationHandling();

export default function RootLayout() {
  const [cacheReady, setCacheReady] = useState(false);
  const [fontsLoaded, fontError] = useFonts({
    BricolageGrotesque_400Regular,
    BricolageGrotesque_600SemiBold,
    BricolageGrotesque_700Bold,
    InstrumentSans_400Regular,
    InstrumentSans_400Regular_Italic,
    InstrumentSans_500Medium,
    InstrumentSans_600SemiBold,
    InstrumentSans_700Bold,
  });

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | null = null;
    void hydrateQueryCache().finally(() => {
      if (!active) return;
      setCacheReady(true);
      unsubscribe = subscribeToQueryChanges();
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  const ready = cacheReady && (fontsLoaded || Boolean(fontError));

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => {});
  }, [ready]);

  if (!ready) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <I18nProvider>
            <AuthProvider>
              <RealtimeProvider>
                <DialogProvider>
                  <ShareIntentRoot>
                    <StatusBar style="light" />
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
                    <UpdateGate />
                    <PushBridge />
                  </ShareIntentRoot>
                </DialogProvider>
              </RealtimeProvider>
            </AuthProvider>
          </I18nProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
