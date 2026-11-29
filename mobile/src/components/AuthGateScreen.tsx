import { useState } from 'react';
import { ScrollView, View, Text, TextInput, Pressable, Image, StyleSheet } from 'react-native';
import { Store, User, Lock, ShieldCheck } from 'lucide-react-native';
import { loginMobileAccount, registerMobileAccount, type MobileAuthProfile } from '../firebaseAuth';
import type { UserRole } from '../api';
import { COLORS, RADIUS, SPACING } from '../theme';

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
  const accent = isShopkeeper ? COLORS.shop : COLORS.customer;

  const [mode, setMode] = useState<'LOGIN' | 'REGISTER'>('LOGIN');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [storeName, setStoreName] = useState('');
  const [storeAddress, setStoreAddress] = useState('');
  const [upiId, setUpiId] = useState('');
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);

  async function handleSubmit() {
    setError('');
    if (!email.trim() || !email.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (mode === 'REGISTER' && !displayName.trim()) {
      setError('Please enter your full name.');
      return;
    }
    if (mode === 'REGISTER' && isShopkeeper && !storeName.trim()) {
      setError('Please enter your kirana store name.');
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
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={[styles.banner, { backgroundColor: accent }]}>
        <Image source={require('../../assets/bolkirana-mark.jpg')} style={styles.logo} />
        <View style={{ flex: 1 }}>
          <View style={styles.roleBadge}>
            {isShopkeeper ? <Store size={13} color="#F6D899" /> : <User size={13} color="#F6D899" />}
            <Text style={styles.roleBadgeText}>
              {isShopkeeper ? 'BOLKIRANA DUKAAN · SHOPKEEPER APP' : 'BOLKIRANA · CUSTOMER APP'}
            </Text>
          </View>
          <Text style={styles.bannerTitle}>
            {isShopkeeper ? 'Sign in to manage your Kirana' : 'Speak & order from your Kirana'}
          </Text>
          <Text style={styles.bannerSub}>
            Connected to shared Firebase cloud (`bolkirana-market-2026`)
          </Text>
        </View>
      </View>

      <View style={styles.card}>
        <View style={styles.tabRow}>
          <Pressable
            style={[styles.tabBtn, mode === 'LOGIN' && { backgroundColor: accent, borderColor: accent }]}
            onPress={() => {
              setMode('LOGIN');
              setError('');
            }}
          >
            <Text style={[styles.tabText, mode === 'LOGIN' && { color: '#FFFFFF' }]}>Sign In</Text>
          </Pressable>
          <Pressable
            style={[styles.tabBtn, mode === 'REGISTER' && { backgroundColor: accent, borderColor: accent }]}
            onPress={() => {
              setMode('REGISTER');
              setError('');
            }}
          >
            <Text style={[styles.tabText, mode === 'REGISTER' && { color: '#FFFFFF' }]}>Create Account</Text>
          </Pressable>
        </View>

        {error ? <Text style={styles.errorBox}>{error}</Text> : null}

        {mode === 'REGISTER' && (
          <>
            <TextInput
              style={styles.input}
              placeholder={isShopkeeper ? 'Proprietor full name (e.g. Rajesh Sharma)' : 'Your full name (e.g. Ananya Verma)'}
              value={displayName}
              onChangeText={setDisplayName}
            />
            <TextInput
              style={styles.input}
              placeholder="Phone number (+91 ...)"
              keyboardType="phone-pad"
              value={phone}
              onChangeText={setPhone}
            />
            {isShopkeeper ? (
              <>
                <TextInput
                  style={styles.input}
                  placeholder="Kirana store name (required)"
                  value={storeName}
                  onChangeText={setStoreName}
                />
                <TextInput
                  style={styles.input}
                  placeholder="Store address"
                  value={storeAddress}
                  onChangeText={setStoreAddress}
                />
                <TextInput
                  style={styles.input}
                  placeholder="Store UPI ID (optional, e.g. sharmakirana@upi)"
                  autoCapitalize="none"
                  value={upiId}
                  onChangeText={setUpiId}
                />
              </>
            ) : (
              <TextInput
                style={styles.input}
                placeholder="Delivery address (e.g. Flat 302, Green Park)"
                value={deliveryAddress}
                onChangeText={setDeliveryAddress}
              />
            )}
          </>
        )}

        <TextInput
          style={styles.input}
          placeholder="Email address"
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          value={email}
          onChangeText={setEmail}
        />
        <TextInput
          style={styles.input}
          placeholder="Password (min 6 characters)"
          secureTextEntry
          value={password}
          onChangeText={setPassword}
        />

        <Pressable
          style={[styles.submitBtn, { backgroundColor: accent }]}
          disabled={busy}
          onPress={() => void handleSubmit()}
        >
          <Lock size={16} color="#FFFFFF" />
          <Text style={styles.submitText}>
            {busy
              ? 'Please wait…'
              : mode === 'LOGIN'
                ? `Sign In as ${isShopkeeper ? 'Shopkeeper' : 'Customer'}`
                : `Create ${isShopkeeper ? 'Shopkeeper' : 'Customer'} Account`}
          </Text>
        </Pressable>

        <View style={styles.securityFoot}>
          <ShieldCheck size={14} color={COLORS.shop} />
          <Text style={styles.footText}>
            Role access is verified against Firestore Security Rules (`users/{'{uid}'}`). Your session persists across restarts.
          </Text>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.canvas },
  content: { padding: SPACING.md, gap: SPACING.md, paddingTop: 44, paddingBottom: 40 },
  banner: { borderRadius: RADIUS.lg, padding: SPACING.md, flexDirection: 'row', gap: 12, alignItems: 'center' },
  logo: { width: 56, height: 56, borderRadius: 14, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.4)' },
  roleBadge: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  roleBadgeText: { color: '#F6D899', fontSize: 10.5, fontWeight: '800', letterSpacing: 0.4 },
  bannerTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '800', marginTop: 2 },
  bannerSub: { color: 'rgba(255,255,255,0.82)', fontSize: 11.5, marginTop: 2 },
  card: { backgroundColor: COLORS.surface, borderRadius: RADIUS.lg, borderWidth: 1, borderColor: COLORS.border, padding: SPACING.md, gap: 10 },
  tabRow: { flexDirection: 'row', gap: 8 },
  tabBtn: { flex: 1, borderWidth: 1.5, borderColor: COLORS.border, borderRadius: RADIUS.sm, paddingVertical: 10, alignItems: 'center', backgroundColor: COLORS.canvas },
  tabText: { fontWeight: '700', fontSize: 13.5, color: COLORS.ink },
  input: { backgroundColor: COLORS.canvas, borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.sm, paddingHorizontal: 12, paddingVertical: 11, fontSize: 14, color: COLORS.ink },
  submitBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: RADIUS.sm, paddingVertical: 13, marginTop: 4 },
  submitText: { color: '#FFFFFF', fontWeight: '800', fontSize: 14.5 },
  errorBox: { backgroundColor: COLORS.dangerSoft, color: COLORS.danger, padding: 10, borderRadius: RADIUS.sm, fontSize: 12.5, fontWeight: '600' },
  securityFoot: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginTop: 4 },
  footText: { flex: 1, fontSize: 11.5, color: COLORS.inkMuted, lineHeight: 16 },
});
