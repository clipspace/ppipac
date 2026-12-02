// Must be first: @ppipac/client-core generates keys with
// globalThis.crypto.getRandomValues, which React Native does not provide.
import "react-native-get-random-values";
import "react-native-gesture-handler";
import "expo-router/entry";
