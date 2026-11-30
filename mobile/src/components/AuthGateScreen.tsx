import { useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type TextInputProps,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Svg, Path } from 'react-native-svg';
import {
  ArrowRight,
  Eye,
  EyeOff,
  Lock,
  Mail,
  MapPin,
  Phone,
  ShieldCheck,
  Store,
  User,
} from 'lucide-react-native';
import {
  completeGoogleProfile,
  loginMobileAccount,
  loginMobileWithGoogle,
  logoutMobileAccount,
  registerMobileAccount,
  type GoogleProfileDraft,
  type MobileAuthProfile,
} from '../firebaseAuth';
import { isGoogleSignInConfigured } from '../firebaseClient';
import type { UserRole } from '../api';
import { COLORS, RADIUS, SPACING } from '../theme';

type AuthMode = 'LOGIN' | 'REGISTER';

export function AuthGateScreen({
  expectedRole,
  initialError = '',
  onAuthenticated,
}: {
  expectedRole: UserRole;
  initialError?: string;
  onAuthenticated: (profile: MobileAuthProfile) => void;
}) {
  const isShopkeeper = expectedRole === 'SHOPKEEPER';
  const brandLogo = isShopkeeper
    ? require('../../assets/bolkirana-dukaan-256.png')
    : require('../../assets/bolkirana-customer-256.png');
  const accent = isShopkeeper ? COLORS.shop : COLORS.customer;
  const accentSoft = isShopkeeper ? COLORS.shopSoft : COLORS.customerSoft;
  const appName = isShopkeeper ? 'BolKirana Dukaan' : 'BolKirana';
  const roleLabel = isShopkeeper ? 'Shopkeeper app' : 'Customer app';
  const googleEnabled = isGoogleSignInConfigured && Platform.OS !== 'web';
  const { width } = useWindowDimensions();
  const contentWidth = Math.max(280, Math.min(width - SPACING.md * 2, 520));

  const [mode, setMode] = useState<AuthMode>('LOGIN');
  const [googleDraft, setGoogleDraft] = useState<GoogleProfileDraft | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [storeName, setStoreName] = useState('');
  const [storeAddress, setStoreAddress] = useState('');
  const [upiId, setUpiId] = useState('');
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  function clearForm() {
    setEmail('');
    setPassword('');
    setDisplayName('');
    setPhone('');
    setDeliveryAddress('');
    setStoreName('');
    setStoreAddress('');
    setUpiId('');
    setShowPassword(false);
  }

  function switchMode(next: AuthMode) {
    setError('');
    setMode(next);
  }

  async function cancelGoogleSetup() {
    await logoutMobileAccount().catch(() => undefined);
    setGoogleDraft(null);
    clearForm();
    setMode('LOGIN');
    setError('');
  }

  async function handleGoogleSignIn() {
    setError('');
    setGoogleBusy(true);
    try {
      const result = await loginMobileWithGoogle(expectedRole);
      if (result.kind === 'profile') {
        onAuthenticated(result.profile);
        return;
      }
      setGoogleDraft(result.draft);
      setDisplayName(result.draft.displayName);
      setEmail(result.draft.email);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in could not be completed.');
    } finally {
      setGoogleBusy(false);
    }
  }

  async function handleGoogleProfileSubmit() {
    if (!googleDraft) return;
    setError('');
    setBusy(true);
    try {
      const profile = await completeGoogleProfile(googleDraft, {
        displayName,
        phone,
        deliveryAddress,
        storeName,
        storeAddress,
        upiId,
      });
      onAuthenticated(profile);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not save your profile.');
    } finally {
      setBusy(false);
    }
  }

  async function handleEmailSubmit() {
    setError('');
    if (!email.trim() || !email.includes('@')) {
      setError('Enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setError('Use a password with at least 6 characters.');
      return;
    }
    if (mode === 'REGISTER' && !displayName.trim()) {
      setError('Enter your full name.');
      return;
    }
    if (mode === 'REGISTER' && isShopkeeper && !storeName.trim()) {
      setError('Enter your kirana store name.');
      return;
    }

    setBusy(true);
    try {
      const profile =
        mode === 'REGISTER'
          ? await registerMobileAccount({
              email,
              password,
              displayName,
              phone,
              role: expectedRole,
              deliveryAddress,
              storeName,
              storeAddress,
              upiId,
            })
          : await loginMobileAccount(email, password, expectedRole);
      onAuthenticated(profile);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const title = googleDraft
    ? isShopkeeper
      ? 'Complete your shop profile'
      : 'Complete your customer profile'
    : mode === 'REGISTER'
      ? isShopkeeper
        ? 'Create your shop account'
        : 'Create your customer account'
      : isShopkeeper
        ? 'Sign in to manage your kirana'
        : 'Order from your neighbourhood kirana';

  const subtitle = googleDraft
    ? 'A few details are needed before you continue.'
    : mode === 'REGISTER'
      ? 'Set up your account in a few simple steps.'
      : `Sign in to continue with your ${isShopkeeper ? 'store tools' : 'orders and saved details'}.`;

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={[styles.content, { width: contentWidth }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.brandRow}>
            <View style={[styles.logoWrap, { backgroundColor: accentSoft }]}>
              <Image source={brandLogo} style={styles.logoImage} resizeMode="contain" />
            </View>
            <View style={styles.brandText}>
              <Text style={styles.brandName}>{appName}</Text>
              <Text style={[styles.roleLabel, { color: accent }]}>{roleLabel}</Text>
            </View>
            <ShieldCheck size={22} color={accent} />
          </View>

          <View style={styles.intro}>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.subtitle}>{subtitle}</Text>
          </View>

          <View style={styles.card}>
            {!googleDraft && (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Continue with Google"
                  disabled={!googleEnabled || busy || googleBusy}
                  onPress={() => void handleGoogleSignIn()}
                  style={({ pressed }) => [
                    styles.googleButton,
                    pressed && styles.pressed,
                    (!googleEnabled || busy || googleBusy) && styles.disabled,
                  ]}
                >
                  {googleBusy ? (
                    <ActivityIndicator size="small" color={COLORS.ink} />
                  ) : (
                    <GoogleMark />
                  )}
                  <Text style={styles.googleButtonText}>Continue with Google</Text>
                </Pressable>
                {!googleEnabled && (
                  <Text style={styles.googleNotice}>
                    Google sign-in is not enabled in this build. Email sign-in still works.
                  </Text>
                )}

                <View style={styles.dividerRow}>
                  <View style={styles.dividerLine} />
                  <Text style={styles.dividerText}>or use email and password</Text>
                  <View style={styles.dividerLine} />
                </View>

                <View style={styles.segment}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Sign in with email and password"
                    onPress={() => switchMode('LOGIN')}
                    style={[
                      styles.segmentButton,
                      mode === 'LOGIN' && { backgroundColor: accent, borderColor: accent },
                    ]}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        mode === 'LOGIN' && styles.segmentTextActive,
                      ]}
                    >
                      Sign In
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Create a new account with email and password"
                    onPress={() => switchMode('REGISTER')}
                    style={[
                      styles.segmentButton,
                      mode === 'REGISTER' && { backgroundColor: accent, borderColor: accent },
                    ]}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        mode === 'REGISTER' && styles.segmentTextActive,
                      ]}
                    >
                      Create Account
                    </Text>
                  </Pressable>
                </View>
              </>
            )}

            {googleDraft && (
              <View style={styles.googleSummary}>
                <GoogleMark />
                <View style={styles.googleSummaryText}>
                  <Text style={styles.googleSummaryTitle}>Google account verified</Text>
                  <Text style={styles.googleSummaryEmail} numberOfLines={1}>
                    {googleDraft.email}
                  </Text>
                </View>
              </View>
            )}

            {error ? <Text style={styles.errorBox}>{error}</Text> : null}

            {(mode === 'REGISTER' || googleDraft) && (
              <FormField
                label={isShopkeeper ? "Proprietor's full name" : 'Full name'}
                placeholder="Enter your full name"
                icon={<User size={17} color={COLORS.inkMuted} />}
                value={displayName}
                onChangeText={setDisplayName}
                autoCapitalize="words"
                autoComplete="name"
                textContentType="name"
                returnKeyType="next"
              />
            )}

            {(mode === 'REGISTER' || googleDraft) && (
              <FormField
                label="Phone number"
                placeholder="Enter your phone number"
                icon={<Phone size={17} color={COLORS.inkMuted} />}
                value={phone}
                onChangeText={setPhone}
                keyboardType="phone-pad"
                autoComplete="tel"
                textContentType="telephoneNumber"
                returnKeyType="next"
              />
            )}

            {(mode === 'REGISTER' || googleDraft) && isShopkeeper && (
              <>
                <FormField
                  label="Kirana store name"
                  placeholder="Enter your store name"
                  icon={<Store size={17} color={COLORS.inkMuted} />}
                  value={storeName}
                  onChangeText={setStoreName}
                  autoCapitalize="words"
                  returnKeyType="next"
                />
                <FormField
                  label="Store address"
                  placeholder="Enter your store address"
                  icon={<MapPin size={17} color={COLORS.inkMuted} />}
                  value={storeAddress}
                  onChangeText={setStoreAddress}
                  returnKeyType="next"
                />
                <FormField
                  label="Store UPI ID"
                  placeholder="Optional, for example shop@upi"
                  icon={<Mail size={17} color={COLORS.inkMuted} />}
                  value={upiId}
                  onChangeText={setUpiId}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="done"
                />
              </>
            )}

            {(mode === 'REGISTER' || googleDraft) && !isShopkeeper && (
              <FormField
                label="Delivery address"
                placeholder="Flat, building, street or area"
                icon={<MapPin size={17} color={COLORS.inkMuted} />}
                value={deliveryAddress}
                onChangeText={setDeliveryAddress}
                returnKeyType="done"
              />
            )}

            {!googleDraft && (
              <>
                <FormField
                  label="Email address"
                  placeholder="you@example.com"
                  icon={<Mail size={17} color={COLORS.inkMuted} />}
                  value={email}
                  onChangeText={setEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="email"
                  textContentType="emailAddress"
                  returnKeyType="next"
                />
                <FormField
                  label="Password"
                  placeholder="At least 6 characters"
                  icon={<Lock size={17} color={COLORS.inkMuted} />}
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete={mode === 'REGISTER' ? 'new-password' : 'password'}
                  textContentType={mode === 'REGISTER' ? 'newPassword' : 'password'}
                  returnKeyType="done"
                  onSubmitEditing={() => void handleEmailSubmit()}
                  rightSlot={
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                      onPress={() => setShowPassword((current) => !current)}
                      style={styles.togglePassword}
                    >
                      {showPassword ? (
                        <EyeOff size={18} color={COLORS.inkMuted} />
                      ) : (
                        <Eye size={18} color={COLORS.inkMuted} />
                      )}
                    </Pressable>
                  }
                />
              </>
            )}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={googleDraft ? 'Save profile and continue' : 'Continue'}
              disabled={busy || googleBusy}
              onPress={() => void (googleDraft ? handleGoogleProfileSubmit() : handleEmailSubmit())}
              style={({ pressed }) => [
                styles.primaryButton,
                { backgroundColor: accent },
                pressed && styles.pressed,
                (busy || googleBusy) && styles.disabled,
              ]}
            >
              {busy ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <Text style={styles.primaryButtonText}>
                    {googleDraft
                      ? 'Save profile & continue'
                      : mode === 'REGISTER'
                        ? 'Create account'
                        : 'Sign in'}
                  </Text>
                  <ArrowRight size={18} color="#FFFFFF" />
                </>
              )}
            </Pressable>

            {googleDraft && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancel Google profile setup"
                disabled={busy}
                onPress={() => void cancelGoogleSetup()}
                style={styles.secondaryButton}
              >
                <Text style={styles.secondaryButtonText}>Cancel and use another method</Text>
              </Pressable>
            )}
          </View>

          <View style={styles.trustNote}>
            <ShieldCheck size={15} color={accent} />
            <Text style={styles.trustText}>
              Your account details are protected. Your orders and store information stay linked
              together.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function GoogleMark() {
  return (
    <Svg width={20} height={20} viewBox="0 0 24 24" accessible={false}>
      <Path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <Path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <Path
        fill="#FBBC05"
        d="M5.84 14.1c-.22-.66-.35-1.36-.35-2.1s.13-1.44.35-2.1V7.06H2.18A11 11 0 0 0 1 12c0 1.77.42 3.44 1.18 4.94l3.66-2.84z"
      />
      <Path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z"
      />
    </Svg>
  );
}

function FormField({
  label,
  icon,
  rightSlot,
  ...inputProps
}: TextInputProps & {
  label: string;
  icon?: ReactNode;
  rightSlot?: ReactNode;
}) {
  const [focused, setFocused] = useState(false);

  return (
    <View style={styles.fieldGap}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={[styles.inputShell, focused && styles.inputShellFocused]}>
        {icon ? <View style={styles.inputIcon}>{icon}</View> : null}
        <TextInput
          {...inputProps}
          accessibilityLabel={label}
          placeholderTextColor={COLORS.inkMuted}
          style={[styles.input, inputProps.style]}
          onFocus={(event) => {
            setFocused(true);
            inputProps.onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            inputProps.onBlur?.(event);
          }}
        />
        {rightSlot ? <View style={styles.inputRight}>{rightSlot}</View> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.canvas },
  flex: { flex: 1 },
  content: {
    alignSelf: 'center',
    flexGrow: 1,
    paddingTop: SPACING.lg,
    paddingBottom: SPACING.lg,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: SPACING.md },
  logoWrap: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  logoImage: { width: 42, height: 42, borderRadius: 14 },
  brandText: { flex: 1 },
  brandName: { fontSize: 18, fontWeight: '800', color: COLORS.ink, letterSpacing: -0.3 },
  roleLabel: { fontSize: 11.5, fontWeight: '800', letterSpacing: 0.7, textTransform: 'uppercase' },
  intro: { marginBottom: SPACING.md },
  title: { fontSize: 25, lineHeight: 31, fontWeight: '800', color: COLORS.ink, letterSpacing: -0.5 },
  subtitle: { fontSize: 14, lineHeight: 20, color: COLORS.inkMuted, marginTop: 6 },
  card: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.lg,
    padding: SPACING.md,
    shadowColor: '#493E31',
    shadowOpacity: 0.06,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  googleButton: {
    minHeight: 50,
    borderRadius: RADIUS.sm,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  googleButtonText: { fontSize: 14.5, fontWeight: '700', color: COLORS.ink },
  googleNotice: { fontSize: 11.5, color: COLORS.inkMuted, marginTop: 7, lineHeight: 16 },
  dividerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: SPACING.md },
  dividerLine: { flex: 1, height: 1, backgroundColor: COLORS.border },
  dividerText: { fontSize: 11.5, color: COLORS.inkMuted, fontWeight: '600' },
  segment: {
    flexDirection: 'row',
    gap: 8,
    padding: 4,
    backgroundColor: COLORS.well,
    borderRadius: RADIUS.sm,
    marginBottom: SPACING.md,
  },
  segmentButton: {
    flex: 1,
    borderWidth: 1,
    borderColor: 'transparent',
    borderRadius: 8,
    paddingVertical: 9,
    alignItems: 'center',
  },
  segmentText: { fontSize: 13, fontWeight: '700', color: COLORS.inkMuted },
  segmentTextActive: { color: '#FFFFFF' },
  googleSummary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.well,
    marginBottom: SPACING.md,
  },
  googleSummaryText: { flex: 1 },
  googleSummaryTitle: { fontSize: 12.5, fontWeight: '800', color: COLORS.ink },
  googleSummaryEmail: { fontSize: 12, color: COLORS.inkMuted, marginTop: 2 },
  errorBox: {
    backgroundColor: COLORS.dangerSoft,
    color: COLORS.danger,
    padding: 11,
    borderRadius: RADIUS.sm,
    fontSize: 12.5,
    fontWeight: '700',
    lineHeight: 17,
    marginBottom: SPACING.sm,
  },
  fieldGap: { marginBottom: 11 },
  fieldLabel: { fontSize: 12, fontWeight: '700', color: COLORS.ink, marginBottom: 5 },
  inputShell: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 11,
  },
  inputShellFocused: { borderColor: COLORS.inkMuted },
  inputIcon: { width: 24, alignItems: 'center', marginRight: 4 },
  input: {
    flex: 1,
    minHeight: 46,
    fontSize: 14,
    color: COLORS.ink,
    paddingVertical: 0,
  },
  inputRight: { marginLeft: 6 },
  togglePassword: { width: 30, height: 34, alignItems: 'center', justifyContent: 'center' },
  primaryButton: {
    minHeight: 50,
    borderRadius: RADIUS.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 6,
  },
  primaryButtonText: { color: '#FFFFFF', fontSize: 14.5, fontWeight: '800' },
  secondaryButton: { minHeight: 40, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  secondaryButtonText: { color: COLORS.inkMuted, fontSize: 12.5, fontWeight: '700' },
  pressed: { opacity: 0.82 },
  disabled: { opacity: 0.55 },
  trustNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingHorizontal: 4,
    marginTop: SPACING.md,
  },
  trustText: { flex: 1, fontSize: 11.5, lineHeight: 17, color: COLORS.inkMuted },
});
