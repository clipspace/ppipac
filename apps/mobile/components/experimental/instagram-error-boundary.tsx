/**
 * Small local error boundary for the experimental Instagram screens.
 *
 * The root AppErrorBoundary reloads the whole bundle, which is too heavy for
 * one experimental tab throwing during render. This keeps the rest of the app
 * alive and offers a retry (re-mount the children) or a way back.
 */

import { Component, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { createStyles, useThemeVersion, space } from "@/lib/theme";

interface InstagramErrorBoundaryProps {
  children: ReactNode;
  /** Changing this key (tab/account) clears a caught error automatically. */
  resetKey?: string | number | null;
  title: string;
  body: string;
  retryLabel: string;
  backLabel?: string;
  onBack?: () => void;
}

interface InstagramErrorBoundaryState {
  error: Error | null;
}

export class InstagramErrorBoundary extends Component<
  InstagramErrorBoundaryProps,
  InstagramErrorBoundaryState
> {
  state: InstagramErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): InstagramErrorBoundaryState {
    return {
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }): void {
    if (__DEV__) {
      console.error("experimental Instagram view crashed", error, info.componentStack);
    }
  }

  componentDidUpdate(prevProps: InstagramErrorBoundaryProps): void {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  private retry = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    const { title, body, retryLabel, backLabel, onBack } = this.props;
    return (
      <View style={styles.wrap}>
        <EmptyState
          title={title}
          body={body}
          action={
            <View style={styles.actions}>
              <Button onPress={this.retry}>{retryLabel}</Button>
              {onBack ? (
                <Button variant="outline" onPress={onBack}>
                  {backLabel ?? retryLabel}
                </Button>
              ) : null}
            </View>
          }
        />
      </View>
    );
  }
}

const styles = createStyles(() => ({
  wrap: { flex: 1, justifyContent: "center" },
  actions: { flexDirection: "row", alignItems: "center", gap: space.sm },
}));
