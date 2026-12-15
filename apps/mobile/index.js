// Must be first: @ppipac/client-core generates keys with
// globalThis.crypto.getRandomValues, which React Native does not provide.
import "react-native-get-random-values";
import "react-native-gesture-handler";
// Defines the background update task at bundle scope: a headless WorkManager
// run mounts no components, so the definition has to load from the entry.
import "./lib/update-task";
import "expo-router/entry";
