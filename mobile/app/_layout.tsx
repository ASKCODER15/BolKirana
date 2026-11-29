import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { BolKiranaProvider } from '../src/store';
import { MobileVoiceCapsule } from '../src/components/VoiceCapsule';
import { COLORS } from '../src/theme';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <BolKiranaProvider>
        <StatusBar style="dark" />
        <MobileVoiceCapsule />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: COLORS.canvas } }}>
          <Stack.Screen name="(tabs)" />
        </Stack>
      </BolKiranaProvider>
    </SafeAreaProvider>
  );
}
