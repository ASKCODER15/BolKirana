import type { ExpoConfig, ConfigContext } from 'expo/config';
import { withAndroidManifest, withDangerousMod, type ConfigPlugin } from 'expo/config-plugins';

declare function require(moduleName: string): {
  mkdirSync: (p: string, opts: { recursive: boolean }) => void;
  writeFileSync: (p: string, content: string, encoding: string) => void;
  join: (...parts: string[]) => string;
};
const fs = require('node:fs');
const path = require('node:path');

const variant = (process.env.APP_VARIANT || 'customer').toLowerCase() === 'shopkeeper'
  ? 'shopkeeper'
  : 'customer';

const isShopkeeper = variant === 'shopkeeper';
const brandIcon = isShopkeeper
  ? './assets/bolkirana-dukaan.png'
  : './assets/bolkirana-customer.png';
const backendMode = (process.env.EXPO_PUBLIC_BACKEND_MODE || 'firebase').toLowerCase() === 'express'
  ? 'express'
  : 'firebase';
const allowLanCleartext =
  process.env.BOLKIRANA_ALLOW_LAN_CLEARTEXT !== undefined
    ? process.env.BOLKIRANA_ALLOW_LAN_CLEARTEXT.toLowerCase() !== 'false'
    : backendMode === 'express';

/**
 * Configures Android's network_security_config.xml and manifest flags.
 * Controlled local/LAN HTTP testing is enabled only when BOLKIRANA_ALLOW_LAN_CLEARTEXT !== 'false'
 * (fictional hackathon demo data only); production builds set BOLKIRANA_ALLOW_LAN_CLEARTEXT=false
 * to enforce HTTPS-only transport.
 */
const withNetworkSecurityPolicy: ConfigPlugin = (cfg) => {
  const withXml = withDangerousMod(cfg, [
    'android',
    async (mod) => {
      const xmlDir = path.join(mod.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res', 'xml');
      fs.mkdirSync(xmlDir, { recursive: true });
      const xmlContent = allowLanCleartext
        ? `<?xml version="1.0" encoding="utf-8"?>
<!-- Controlled local/LAN demo policy only; do not send real PII/financial data over HTTP. Set BOLKIRANA_ALLOW_LAN_CLEARTEXT=false for HTTPS-only production builds. -->
<network-security-config>
  <base-config cleartextTrafficPermitted="true">
    <trust-anchors>
      <certificates src="system" />
    </trust-anchors>
  </base-config>
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="true">10.0.2.2</domain>
    <domain includeSubdomains="true">localhost</domain>
    <domain includeSubdomains="true">127.0.0.1</domain>
  </domain-config>
</network-security-config>
`
        : `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false">
    <trust-anchors>
      <certificates src="system" />
    </trust-anchors>
  </base-config>
</network-security-config>
`;
      fs.writeFileSync(path.join(xmlDir, 'network_security_config.xml'), xmlContent, 'utf8');
      return mod;
    },
  ]);

  return withAndroidManifest(withXml, (mod) => {
    const app = mod.modResults.manifest.application?.[0];
    if (app && app.$) {
      app.$['android:usesCleartextTraffic'] = allowLanCleartext ? 'true' : 'false';
      app.$['android:networkSecurityConfig'] = '@xml/network_security_config';
    }
    return mod;
  });
};

export default ({ config }: ConfigContext): ExpoConfig => {
  const firebaseCfg = {
    apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY || '',
    authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN || '',
    projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID || '',
    storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET || '',
    messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || '',
    appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID || '',
  };

  // Public OAuth Web Client ID from the existing Firebase/Google project.
  // It is not a secret: the native Google SDK needs it to mint the ID token
  // that Firebase Auth exchanges for a real signed-in user.
  const googleCfg = {
    webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || '',
  };

  if (
    backendMode === 'firebase' &&
    (!firebaseCfg.apiKey || !firebaseCfg.authDomain || !firebaseCfg.projectId)
  ) {
    throw new Error(
      'BolKirana Firebase build misconfigured: EXPO_PUBLIC_FIREBASE_API_KEY, EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN, and EXPO_PUBLIC_FIREBASE_PROJECT_ID are required when EXPO_PUBLIC_BACKEND_MODE=firebase.'
    );
  }

  const base: ExpoConfig = {
    ...config,
    name: isShopkeeper ? 'BolKirana Dukaan' : 'BolKirana',
    slug: 'bolkirana',
    scheme: isShopkeeper ? 'bolkirana-dukaan' : 'bolkirana',
    version: '1.1.4',
    orientation: 'portrait',
    userInterfaceStyle: 'light',
    icon: brandIcon,
    extra: {
      eas: { projectId: 'c14ee10f-c403-47b3-ad1c-d12c372a68da' },
      appVariant: variant,
      defaultRole: isShopkeeper ? 'SHOPKEEPER' : 'CUSTOMER',
      lockRole: true,
      backendMode,
      functionsEmulatorHost: process.env.EXPO_PUBLIC_FIREBASE_FUNCTIONS_EMULATOR_HOST || '',
      authEmulatorHost: process.env.EXPO_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST || '',
      firestoreEmulatorHost: process.env.EXPO_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_HOST || '',
      apiUrl: backendMode === 'express' ? (process.env.EXPO_PUBLIC_API_URL || 'http://10.0.2.2:3000') : '',
      suggestedLanUrl: backendMode === 'express' ? (process.env.EXPO_PUBLIC_LAN_API_URL || '') : '',
      allowLanCleartext,
      firebase: firebaseCfg,
      google: googleCfg,
    },
    android: {
      package: isShopkeeper
        ? 'com.askcoder15.bolkirana.shopkeeper'
        : 'com.askcoder15.bolkirana.customer',
      // Downloaded separately from the existing Firebase project. These are public
      // Android config files, not private keys. They are intentionally not generated here.
      googleServicesFile: isShopkeeper
        ? './google-services.shopkeeper.json'
        : './google-services.customer.json',
      versionCode: 7,
      icon: brandIcon,
      adaptiveIcon: {
        foregroundImage: brandIcon,
        backgroundColor: '#D66A10',
      },
      permissions: [
        'android.permission.RECORD_AUDIO',
        'android.permission.INTERNET',
      ],
    },
    ios: {
      bundleIdentifier: isShopkeeper
        ? 'com.askcoder15.bolkirana.shopkeeper'
        : 'com.askcoder15.bolkirana.customer',
      supportsTablet: true,
      infoPlist: {
        NSMicrophoneUsageDescription:
          'BolKirana uses your microphone to understand spoken grocery orders and dukaan commands in 7 Indian languages.',
        NSSpeechRecognitionUsageDescription:
          'BolKirana converts spoken grocery lists and shopkeeper commands into validated actions.',
      },
    },
    plugins: [
      'expo-router',
      '@react-native-google-signin/google-signin',
      [
        'expo-speech-recognition',
        {
          microphonePermission:
            'Allow BolKirana to use the microphone for voice grocery ordering and dukaan operations.',
          speechRecognitionPermission:
            'Allow BolKirana to recognize Hindi, Marathi, Tamil, Telugu, Kannada, Malayalam, and English speech.',
        },
      ],
    ],
  };

  return withNetworkSecurityPolicy(base);
};
