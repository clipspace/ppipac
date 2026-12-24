import {
  Component,
  useEffect,
  useRef,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { AppState, StyleSheet, View } from "react-native";
import {
  useNavigationContainerRef,
  usePathname,
  useRouter,
} from "expo-router";

import { BootScreen } from "@/components/boot-screen";
import { AppText } from "@/components/ui/app-text";
import { Button } from "@/components/ui/button";
import { Screen } from "@/components/ui/screen";
import {
  focusedPathFromRouteChain,
  focusedRouteChain,
  redirectMessage,
  shouldIssueAuthRedirect,
} from "@/lib/auth-route";
import { reloadBundle } from "@/lib/reload";
import { translateCurrent } from "@/lib/i18n/locales";
import { createStyles, useThemeVersion, colors, space } from "@/lib/theme";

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
              {translateCurrent("error.title")}
            </AppText>
            <AppText variant="meta" color={colors.moss} style={styles.message}>
              {error.message || translateCurrent("a11y.screenDrawFailed")}
            </AppText>
          </View>
          <Button
            variant="signal"
            onPress={this.reload}
            accessibilityLabel={translateCurrent("a11y.reloadApp")}
          >
            {translateCurrent("error.reload")}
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
  useThemeVersion();
  const router = useRouter();
  const pathname = usePathname();
  const navigationRef = useNavigationContainerRef();
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;

  useEffect(() => {
    const livePathname = () => {
      try {
        if (!navigationRef.isReady()) return pathnameRef.current;
        // Read the focused route from the container at event time: a hidden
        // layout underneath /share may be frozen, leaving its render props and
        // refs stale when the app resumes.
        const chain = focusedRouteChain(navigationRef.getRootState());
        const live = focusedPathFromRouteChain(chain);
        if (live) return live;
      } catch {
        // Fall back to the last rendered pathname while the router boots.
      }
      return pathnameRef.current;
    };
    const go = () => {
      // Never clobber /share or a deeper workspace screen from a stale
      // redirect (for example a hidden (auth) group resuming in the background).
      if (!shouldIssueAuthRedirect(livePathname(), href)) return;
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
  }, [href, navigationRef, router]);

  return <BootScreen message={redirectMessage(href)} />;
}

const styles = createStyles(() => ({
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
}));
