import {
  Component,
  useEffect,
  useRef,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { AppState, StyleSheet, View } from "react-native";
import { usePathname, useRouter } from "expo-router";

import { BootScreen } from "@/components/boot-screen";
import { AppText } from "@/components/ui/app-text";
import { Button } from "@/components/ui/button";
import { Screen } from "@/components/ui/screen";
import { redirectAlreadyAt, redirectMessage } from "@/lib/auth-route";
import { reloadBundle } from "@/lib/palettes";
import { colors, space } from "@/lib/theme";

/**
 * The root navigator's last line of defence.
 *
 * Without it a render-time exception unmounts the whole tree and leaves the
 * native window (brand green) with nothing drawn on top. A boundary turns that
 * void into a readable screen with a way out.
 */
export class AppErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown): { error: Error } {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (__DEV__) console.error("ppipac root crashed", error, info.componentStack);
  }

  private reload = (): void => {
    reloadBundle();
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <Screen edges={["top", "bottom"]}>
        <View style={styles.wrap}>
          <View>
            <AppText variant="display" style={styles.wordmark}>
              ppipac
            </AppText>
            <AppText variant="title" style={styles.title}>
              Something broke
            </AppText>
            <AppText variant="meta" color={colors.moss} style={styles.message}>
              {error.message || "The screen could not be drawn."}
            </AppText>
          </View>
          <Button
            variant="signal"
            onPress={this.reload}
            accessibilityLabel="Reload the app"
          >
            Reload
          </Button>
        </View>
      </Screen>
    );
  }
}

/**
 * A redirect that always paints something and retries on resume.
 *
 * `<Redirect>` draws null and navigates once from a focus effect, swallowing
 * navigation errors. Right after a resume the replace can be a no-op and
 * nothing re-runs it (see `lib/auth-route.ts`), which is how the router ended
 * up empty. This keeps the boot screen on display and re-issues the replace
 * whenever the app comes back to the foreground.
 */
export function AuthRedirect({ href }: { href: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;

  useEffect(() => {
    const go = () => {
      // The system biometric prompt returns focus with AppState "active"; if
      // the redirect already landed, re-issuing it would churn the route.
      if (redirectAlreadyAt(pathnameRef.current, href)) return;
      try {
        router.replace(href);
      } catch {
        // The router may not be ready yet; the resume handler tries again.
      }
    };
    go();
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") go();
    });
    return () => subscription.remove();
  }, [href, router]);

  return <BootScreen message={redirectMessage(href)} />;
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    paddingHorizontal: 24,
    paddingVertical: 22,
    justifyContent: "space-between",
    gap: space.xxl,
  },
  wordmark: { fontSize: 34, lineHeight: 36, letterSpacing: -1.5 },
  title: { marginTop: 26 },
  message: { marginTop: 10, maxWidth: 340 },
});
