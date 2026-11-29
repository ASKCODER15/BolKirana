import { ActivityIndicator, View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { APP_DEFAULT_ROLE, BolKiranaProvider, useBolKirana } from '../src/store';
import { MobileVoiceCapsule } from '../src/components/VoiceCapsule';
import { AuthGateScreen } from '../src/components/AuthGateScreen';
import { COLORS } from '../src/theme';

function RootNavigator() {
  const { firebaseReady, authReady, authUser, authRoleError, setAuthUser } = useBolKirana();

  if (firebaseReady && !authReady) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: COLORS.canvas }}>
        <ActivityIndicator size="large" color={APP_DEFAULT_ROLE === 'SHOPKEEPER' ? COLORS.shop : COLORS.customer} />
      </View>
    );
  }

  if (firebaseReady && !authUser) {
    return (
      <AuthGateScreen
        expectedRole={APP_DEFAULT_ROLE}
        initialError={authRoleError}
        onAuthenticated={(profile) => setAuthUser(profile)}
      />
    );
  }

  return (
    <>
      <MobileVoiceCapsule />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: COLORS.canvas } }}>
        <Stack.Screen name="(tabs)" />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <BolKiranaProvider>
        <StatusBar style="dark" />
        <RootNavigator />
      </BolKiranaProvider>
    </SafeAreaProvider>
  );
}
