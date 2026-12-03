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
  FamiljenGrotesk_400Regular,
  FamiljenGrotesk_500Medium,
  FamiljenGrotesk_600SemiBold,
  FamiljenGrotesk_700Bold,
} from "@expo-google-fonts/familjen-grotesk";
import {
  Literata_400Regular,
  Literata_400Regular_Italic,
  Literata_500Medium,
} from "@expo-google-fonts/literata";

import { AuthProvider } from "@/lib/auth";
import { UpdateGate } from "@/components/update-gate";
import {
  hydrateQueryCache,
  queryClient,
  subscribeToQueryChanges,
} from "@/lib/query";
import { RealtimeProvider } from "@/lib/realtime";
import { colors } from "@/lib/theme";

void SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const [cacheReady, setCacheReady] = useState(false);
  const [fontsLoaded, fontError] = useFonts({
    FamiljenGrotesk_400Regular,
    FamiljenGrotesk_500Medium,
    FamiljenGrotesk_600SemiBold,
    FamiljenGrotesk_700Bold,
    Literata_400Regular,
    Literata_400Regular_Italic,
    Literata_500Medium,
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
          <AuthProvider>
            <RealtimeProvider>
                <StatusBar style="dark" />
                <View style={{ flex: 1, backgroundColor: colors.paper }}>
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
                  </Stack>
                </View>
                <UpdateGate />
            </RealtimeProvider>
          </AuthProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
