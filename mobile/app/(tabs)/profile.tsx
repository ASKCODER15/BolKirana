import { useState, useEffect, useRef } from 'react';
import { ScrollView, View, Text, Pressable, Alert, StyleSheet } from 'react-native';
import { TextInput } from '../../src/components/TextInput';
import { Sparkles, Zap, CheckCircle2, Globe, Bell, LogOut, ShieldCheck } from 'lucide-react-native';
import { useBolKirana } from '../../src/store';
import { apiFetch, formatPaise, type Order } from '../../src/api';
import {
  createMobileFirebaseOrder,
  makeMobileCheckoutKey,
  updateMobileStoreProfile,
  updateMobileUserProfile,
} from '../../src/firebaseService';
import { ServerSettingsCard } from '../../src/components/ServerSettingsCard';
import { FirebaseConnectionCard } from '../../src/components/FirebaseConnectionCard';
import { COLORS, RADIUS, SPACING } from '../../src/theme';

const LANGUAGES = [
  { id: 'MARATHI', label: 'मराठी' },
  { id: 'HINDI', label: 'हिन्दी' },
  { id: 'HINGLISH', label: 'Hinglish' },
  { id: 'TAMIL', label: 'தமிழ்' },
  { id: 'TELUGU', label: 'తెలుగు' },
  { id: 'KANNADA', label: 'ಕನ್ನಡ' },
  { id: 'MALAYALAM', label: 'മലയാളം' },
  { id: 'ENGLISH', label: 'English' },
] as const;

export default function ProfileOrOpsScreen() {
  const checkoutKeyRef = useRef(makeMobileCheckoutKey('mob_auto'));
  const {
    firebaseReady,
    authUser,
    signOut,
    role,
    apiUrl,
    customer,
    shops,
    firebaseStores,
    products,
    selectedShopId,
    shopkeeperShopId,
    customerOrders,
    notifications,
    markNotificationRead,
    shopInsights,
    shopCustomers,
    budgetRemainingPaise,
    customerUdhaarPaise,
    refreshAll,
  } = useBolKirana();

  // Customer editable profile & Smart Auto-Order state
  const [nameDraft, setNameDraft] = useState(customer?.display_name || 'Ananya Verma');
  const [addrDraft, setAddrDraft] = useState(customer?.delivery_address || 'Flat 302, Green Park Residency');
  const [langDraft, setLangDraft] = useState(customer?.preferred_language || 'HINGLISH');
  const [budgetInr, setBudgetInr] = useState('500');
  const [goalText, setGoalText] = useState('I want to make Dal Chawal and Chai');
  const [autoPlan, setAutoPlan] = useState<{
    goalSummary: string;
    totalPaise: number;
    remainingBudgetPaise: number;
    rationale: string;
    items: Array<{ productId: string; productName: string; quantity: number; unit: string; lineTotalPaise: number }>;
  } | null>(null);

  // Shopkeeper shop profile edit state
  const activeShop = shops.find((s) => s.id === shopkeeperShopId) ?? shops[0];
  const activeFbStore = firebaseStores.find((s) => s.id === (authUser?.storeId || shopkeeperShopId));
  const [shopPhoneDraft, setShopPhoneDraft] = useState(activeShop?.phone || '');
  const [shopAddrDraft, setShopAddrDraft] = useState(activeShop?.address || '');
  const [shopUpiDraft, setShopUpiDraft] = useState(activeFbStore?.upi_id || '');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (customer) {
      setNameDraft(customer.display_name);
      setAddrDraft(customer.delivery_address);
      setLangDraft(customer.preferred_language);
    }
  }, [customer]);

  useEffect(() => {
    if (activeShop) {
      setShopPhoneDraft(activeShop.phone || '');
      setShopAddrDraft(activeShop.address || '');
    }
    if (activeFbStore) {
      setShopUpiDraft(activeFbStore.upi_id || '');
    }
  }, [activeShop, activeFbStore]);

  const renderFirebaseAccountAndAlerts = (accent: string) => {
    if (!firebaseReady || !authUser) return null;
    return (
      <>
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <View style={styles.rowGap}>
              <ShieldCheck size={16} color={accent} />
              <Text style={styles.cardTitle}>Firebase Account ({authUser.role})</Text>
            </View>
            <Pressable
              style={styles.logoutBtn}
              onPress={() =>
                Alert.alert('Sign Out?', 'Sign out of this BolKirana account?', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Sign Out', style: 'destructive', onPress: () => void signOut() },
                ])
              }
            >
              <LogOut size={13} color={COLORS.danger} />
              <Text style={{ color: COLORS.danger, fontSize: 12, fontWeight: '700' }}>Sign Out</Text>
            </Pressable>
          </View>
          <Text style={styles.metaText}>{authUser.displayName} · {authUser.email}</Text>
          <Text style={styles.metaText}>Signed in to the BolKirana Firebase account.</Text>
        </View>

        <FirebaseConnectionCard uid={authUser.uid} />

        <View style={styles.card}>
          <View style={styles.rowGap}>
            <Bell size={16} color={accent} />
            <Text style={styles.cardTitle}>Notifications ({notifications.filter((n) => !n.read).length} unread)</Text>
          </View>
          {notifications.length === 0 ? (
            <Text style={styles.metaText}>Order updates, receipts, and payment verifications will appear here live.</Text>
          ) : (
            notifications.slice(0, 8).map((n) => (
              <Pressable
                key={n.id}
                style={[styles.notifItem, !n.read && styles.notifUnread]}
                onPress={() => {
                  if (!n.read) void markNotificationRead(n.id);
                }}
              >
                <Text style={styles.cardTitle}>{n.title}</Text>
                <Text style={styles.metaText}>{n.body}</Text>
                {!n.read && <Text style={{ fontSize: 10.5, fontWeight: '700', color: accent }}>Tap to mark read</Text>}
              </Pressable>
            ))
          )}
        </View>
      </>
    );
  };

  if (role === 'SHOPKEEPER') {
    async function saveShopProfile() {
      setBusy(true);
      try {
        if (firebaseReady && (activeFbStore?.id || authUser?.storeId)) {
          await updateMobileStoreProfile(activeFbStore?.id || authUser!.storeId!, {
            phone: shopPhoneDraft.trim(),
            address: shopAddrDraft.trim(),
            upiId: shopUpiDraft.trim(),
          });
          Alert.alert('Saved', 'Live Firestore store profile & UPI ID updated.');
          return;
        }
        await apiFetch(apiUrl, `/api/shops/${shopkeeperShopId}`, {
          method: 'PATCH',
          role: 'SHOPKEEPER',
          body: JSON.stringify({ phone: shopPhoneDraft.trim(), address: shopAddrDraft.trim() }),
        });
        await refreshAll();
        Alert.alert('Saved', 'Shop profile updated.');
      } catch (e) {
        Alert.alert('Save failed', e instanceof Error ? e.message : 'Error');
      } finally {
        setBusy(false);
      }
    }

    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        <Text style={styles.sectionTitle}>Shop Operations &amp; Grahak</Text>

        {renderFirebaseAccountAndAlerts(COLORS.shop)}

        {shopInsights && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Gross Sales vs Recorded Outflow</Text>
            <Text style={styles.metaText}>
              Monthly Gross Sales: {formatPaise(shopInsights.monthlyGrossSalesPaise)}
            </Text>
            <Text style={styles.metaText}>
              Recorded Outflow: {formatPaise(shopInsights.recordedOutflowPaise)}
            </Text>
            <Text style={styles.disclaimer}>{shopInsights.grossSalesDisclaimer}</Text>
          </View>
        )}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Neighbourhood Grahak ({shopCustomers.length})</Text>
          {shopCustomers.length === 0 ? (
            <Text style={styles.metaText}>No completed customer orders yet.</Text>
          ) : (
            shopCustomers.slice(0, 6).map((c) => (
              <View key={c.customer_id} style={styles.rowBetween}>
                <Text style={styles.metaText}>• {c.customer_name} ({c.order_count} orders)</Text>
                <Text style={styles.cardTitle}>{formatPaise(c.completed_total_paise)}</Text>
              </View>
            ))
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Shop Profile ({activeShop?.name})</Text>
          <TextInput style={styles.input} value={shopPhoneDraft} onChangeText={setShopPhoneDraft} placeholder="Shop phone" />
          <TextInput style={styles.input} value={shopAddrDraft} onChangeText={setShopAddrDraft} placeholder="Shop address" />
          {firebaseReady && (
            <TextInput
              style={styles.input}
              value={shopUpiDraft}
              onChangeText={setShopUpiDraft}
              placeholder="Store UPI ID (e.g. sharmakirana@upi)"
              autoCapitalize="none"
            />
          )}
          <Pressable style={[styles.saveBtn, { backgroundColor: COLORS.shop }]} disabled={busy} onPress={() => void saveShopProfile()}>
            <Text style={styles.saveBtnText}>{busy ? 'Saving…' : 'Update shop info'}</Text>
          </Pressable>
        </View>

        {!firebaseReady && <ServerSettingsCard accentColor={COLORS.shop} />}
      </ScrollView>
    );
  }

  async function buildAutoPlan() {
    setBusy(true);
    try {
      if (firebaseReady) {
        const budgetPaise = Math.max(5000, Math.round((Number(budgetInr) || 500) * 100));
        const goalLower = goalText.toLowerCase();
        const available = products.filter((p) => p.is_available && p.available_quantity > 0);
        const prioritized = [...available].sort((a, b) => {
          const aHit = goalLower.includes(a.name.toLowerCase().split(' ')[0]) || goalLower.includes(a.local_name.toLowerCase()) ? 1 : 0;
          const bHit = goalLower.includes(b.name.toLowerCase().split(' ')[0]) || goalLower.includes(b.local_name.toLowerCase()) ? 1 : 0;
          if (aHit !== bHit) return bHit - aHit;
          return a.price_paise - b.price_paise;
        });
        const picked: NonNullable<typeof autoPlan>['items'] = [];
        let spent = 0;
        for (const p of prioritized) {
          if (spent + p.price_paise <= budgetPaise && picked.length < 5) {
            picked.push({
              productId: p.id,
              productName: p.name,
              quantity: 1,
              unit: p.unit,
              lineTotalPaise: p.price_paise,
            });
            spent += p.price_paise;
          }
        }
        setAutoPlan({
          goalSummary: goalText.trim() || 'Smart Kirana Basket',
          totalPaise: spent,
          remainingBudgetPaise: Math.max(0, budgetPaise - spent),
          rationale: `Built from live Firestore shelf within ${formatPaise(budgetPaise)} budget.`,
          items: picked,
        });
        return;
      }

      const res = await apiFetch<NonNullable<typeof autoPlan>>(apiUrl, '/api/voice/auto-plan', {
        method: 'POST',
        role: 'CUSTOMER',
        body: JSON.stringify({ shopId: selectedShopId, budgetInr: Number(budgetInr) || 500, goalText }),
      });
      setAutoPlan(res);
    } catch (e) {
      Alert.alert('Plan Failed', e instanceof Error ? e.message : 'Error');
    } finally {
      setBusy(false);
    }
  }

  async function placeAutoOrder() {
    if (!autoPlan || autoPlan.items.length === 0 || busy) return;
    setBusy(true);
    try {
      if (firebaseReady && authUser) {
        const fbStore = firebaseStores.find((s) => s.id === selectedShopId);
        if (!fbStore) throw new Error('Selected store is still syncing.');
        const created = await createMobileFirebaseOrder(authUser, fbStore, {
          items: autoPlan.items.map((it) => ({ productId: it.productId, quantity: it.quantity })),
          fulfillmentType: 'PICKUP',
          paymentMethod: 'PAY_AT_PICKUP',
          deliveryAddress: addrDraft.trim() || authUser.deliveryAddress || 'Neighbourhood Pickup',
          customerNote: `Auto-Order: ${autoPlan.goalSummary}`,
          idempotencyKey: checkoutKeyRef.current,
        });
        checkoutKeyRef.current = makeMobileCheckoutKey('mob_auto');
        Alert.alert(
          'Auto-Order Sent for Store Review!',
          `Order ${created.order_number} submitted (${formatPaise(created.total_paise)}).`
        );
        return;
      }

      const res = await apiFetch<{ order: Order }>(apiUrl, '/api/orders', {
        method: 'POST',
        role: 'CUSTOMER',
        body: JSON.stringify({
          shopId: selectedShopId,
          items: autoPlan.items.map((it) => ({ productId: it.productId, quantity: it.quantity })),
          fulfillmentType: 'PICKUP',
          paymentMethod: 'Pay at Pickup (Demo)',
          customerNote: `Auto-Order: ${autoPlan.goalSummary}`,
          source: 'VOICE',
          idempotencyKey: `mob_auto_${Date.now()}`,
        }),
      });
      await refreshAll();
      Alert.alert('Auto-Order Sent!', `Order ${res.order.order_number} placed (${formatPaise(res.order.total_paise)}).`);
    } catch (e) {
      Alert.alert('Order Failed', e instanceof Error ? e.message : 'Error');
    } finally {
      setBusy(false);
    }
  }

  async function saveProfile() {
    setBusy(true);
    try {
      if (firebaseReady && authUser) {
        await updateMobileUserProfile(authUser.uid, {
          displayName: nameDraft.trim(),
          deliveryAddress: addrDraft.trim(),
          preferredLanguage: langDraft,
        });
        Alert.alert('Profile Saved', 'Live Firestore household profile updated.');
        return;
      }

      await apiFetch(apiUrl, '/api/demo/profile', {
        method: 'PATCH',
        role: 'CUSTOMER',
        body: JSON.stringify({
          display_name: nameDraft.trim(),
          delivery_address: addrDraft.trim(),
          preferred_language: langDraft,
        }),
      });
      await refreshAll();
      Alert.alert('Profile Saved', 'Household profile and language updated.');
    } catch (e) {
      Alert.alert('Error', e instanceof Error ? e.message : 'Failed to save');
    } finally {
      setBusy(false);
    }
  }

  const latestOrder = customerOrders[0];

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {/* Rich Household Member Banner */}
      <View style={styles.memberCard}>
        <View style={styles.rowGap}>
          <Globe size={14} color="#F6D899" />
          <Text style={styles.memberBadge}>{langDraft} · BolKirana Household</Text>
        </View>
        <Text style={styles.memberName}>{nameDraft}</Text>
        <Text style={styles.memberSub}>{addrDraft}</Text>
        <View style={styles.statStrip}>
          <View style={styles.statPill}>
            <Text style={styles.statLbl}>Orders</Text>
            <Text style={styles.statVal}>{customerOrders.length}</Text>
          </View>
          <View style={styles.statPill}>
            <Text style={styles.statLbl}>Budget Left</Text>
            <Text style={styles.statVal}>{formatPaise(Math.max(0, budgetRemainingPaise))}</Text>
          </View>
          <View style={styles.statPill}>
            <Text style={styles.statLbl}>Udhaar</Text>
            <Text style={styles.statVal}>{formatPaise(customerUdhaarPaise)}</Text>
          </View>
        </View>
      </View>

      {/* Auto-Made Smart Budget Order & Tracker */}
      <View style={[styles.card, { borderColor: COLORS.customer, borderWidth: 1.5 }]}>
        <View style={styles.rowGap}>
          <Zap size={17} color={COLORS.customer} />
          <Text style={styles.cardTitle}>Auto-Made Smart Budget Order</Text>
        </View>
        <Text style={styles.metaText}>Set your budget &amp; meal goal to build and place a verified basket.</Text>
        <View style={styles.rowGap}>
          <TextInput
            style={[styles.input, { width: 92 }]}
            keyboardType="numeric"
            value={budgetInr}
            onChangeText={setBudgetInr}
            placeholder="₹500"
          />
          <TextInput
            style={[styles.input, { flex: 1 }]}
            value={goalText}
            onChangeText={setGoalText}
            placeholder="Dal Chawal & Chai..."
          />
        </View>
        <Pressable style={styles.saveBtn} disabled={busy} onPress={() => void buildAutoPlan()}>
          <View style={styles.rowGap}>
            <Sparkles size={15} color="#FFFFFF" />
            <Text style={styles.saveBtnText}>Auto-Build Basket</Text>
          </View>
        </Pressable>

        {autoPlan && (
          <View style={styles.planBox}>
            <Text style={styles.metaText}>{autoPlan.rationale}</Text>
            {autoPlan.items.map((it) => (
              <Text key={it.productId} style={styles.metaText}>
                • {it.productName} ({it.quantity} {it.unit}) — {formatPaise(it.lineTotalPaise)}
              </Text>
            ))}
            <Pressable style={[styles.saveBtn, { backgroundColor: COLORS.shop }]} disabled={busy} onPress={() => void placeAutoOrder()}>
              <Text style={styles.saveBtnText}>Auto-Order &amp; Track ({formatPaise(autoPlan.totalPaise)})</Text>
            </Pressable>
          </View>
        )}

        {latestOrder && (
          <View style={styles.trackBox}>
            <View style={styles.rowGap}>
              <CheckCircle2 size={15} color={COLORS.shop} />
              <Text style={styles.cardTitle}>Latest Order: {latestOrder.order_number}</Text>
            </View>
            <Text style={styles.metaText}>
              {latestOrder.shop_name} · {latestOrder.status.replace(/_/g, ' ')} · {formatPaise(latestOrder.total_paise)}
            </Text>
          </View>
        )}
      </View>

      {/* Editable Household Preferences & 7-Language Selector */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Household Preferences (7 Languages)</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
          {LANGUAGES.map((l) => (
            <Pressable
              key={l.id}
              style={[styles.langChip, langDraft === l.id && styles.langChipActive]}
              onPress={() => setLangDraft(l.id)}
            >
              <Text style={[styles.langText, langDraft === l.id && { color: '#FFFFFF' }]}>{l.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
        <TextInput style={styles.input} value={nameDraft} onChangeText={setNameDraft} placeholder="Household name" />
        <TextInput style={styles.input} value={addrDraft} onChangeText={setAddrDraft} placeholder="Delivery address" />
        <Pressable style={styles.saveBtn} disabled={busy} onPress={() => void saveProfile()}>
          <Text style={styles.saveBtnText}>Save household profile</Text>
        </Pressable>
      </View>

      {renderFirebaseAccountAndAlerts(COLORS.customer)}

      {!firebaseReady && <ServerSettingsCard accentColor={COLORS.customer} />}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.canvas },
  content: { padding: SPACING.md, gap: SPACING.sm, paddingBottom: 32 },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: COLORS.ink },
  card: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.md, padding: 14, gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: COLORS.ink },
  metaText: { fontSize: 12.5, color: COLORS.inkMuted },
  disclaimer: { fontSize: 12, color: COLORS.inkMuted, backgroundColor: COLORS.well, padding: 10, borderRadius: RADIUS.sm },
  input: { backgroundColor: COLORS.canvas, borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.sm, paddingHorizontal: 11, paddingVertical: 9, fontSize: 14, color: COLORS.ink },
  saveBtn: { backgroundColor: COLORS.customer, borderRadius: RADIUS.sm, paddingVertical: 11, alignItems: 'center' },
  saveBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  logoutBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderColor: COLORS.danger, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 5 },
  notifItem: { backgroundColor: COLORS.canvas, borderRadius: RADIUS.sm, padding: 10, gap: 3, borderWidth: 1, borderColor: COLORS.border },
  notifUnread: { borderColor: COLORS.customer, backgroundColor: COLORS.customerSoft },
  memberCard: { backgroundColor: '#163E2F', borderRadius: RADIUS.lg, padding: 16, gap: 6, borderBottomWidth: 4, borderBottomColor: COLORS.brass },
  memberBadge: { color: '#F6D899', fontSize: 12, fontWeight: '700' },
  memberName: { color: '#FFFFFF', fontSize: 20, fontWeight: '800' },
  memberSub: { color: 'rgba(255,255,255,0.82)', fontSize: 12.5 },
  statStrip: { flexDirection: 'row', gap: 8, marginTop: 6 },
  statPill: { flex: 1, backgroundColor: 'rgba(255,255,255,0.12)', borderRadius: RADIUS.sm, padding: 8 },
  statLbl: { color: 'rgba(255,255,255,0.75)', fontSize: 11 },
  statVal: { color: '#FFFFFF', fontSize: 14, fontWeight: '800', marginTop: 2 },
  planBox: { backgroundColor: COLORS.canvas, borderRadius: RADIUS.sm, padding: 10, gap: 6, borderWidth: 1, borderColor: COLORS.border },
  trackBox: { backgroundColor: COLORS.shopSoft, borderRadius: RADIUS.sm, padding: 10, gap: 3 },
  langChip: { borderWidth: 1, borderColor: COLORS.border, borderRadius: 99, paddingHorizontal: 11, paddingVertical: 6, backgroundColor: COLORS.canvas },
  langChipActive: { backgroundColor: COLORS.ink, borderColor: COLORS.ink },
  langText: { fontSize: 12, fontWeight: '700', color: COLORS.ink },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
