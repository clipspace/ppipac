/**
 * Reload the JS bundle: used only for the manual recovery action and OTA
 * installs, never for switching color scheme (which applies live).
 */
export function reloadBundle(): void {
  void import("expo-updates")
    .then((Updates) => Updates.reloadAsync())
    .catch(() => {
      void import("react-native")
        .then(({ DevSettings }) => {
          if (typeof DevSettings.reload === "function") DevSettings.reload();
        })
        .catch(() => {});
    });
}
