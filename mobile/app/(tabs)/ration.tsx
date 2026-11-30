import { useState } from 'react';
import { ScrollView, View, Text, Pressable, Alert, StyleSheet } from 'react-native';
import { TextInput } from '../../src/components/TextInput';
import { Check, Pause, Play, Plus } from 'lucide-react-native';
import { useBolKirana } from '../../src/store';
import { apiFetch, formatPaise, type Order } from '../../src/api';
import { recordMobileUdhaarEntry } from '../../src/firebaseService';
import { COLORS, RADIUS, SPACING } from '../../src/theme';

export default function RationOrKhataScreen() {
  const {
    firebaseReady,
    authUser,
    apiUrl,
    role,
    customer,
    shopkeeperShopId,
    udhaarBalances,
    customerUdhaarPaise,
    budgetLimitPaise,
    budgetRemainingPaise,
    rationPreview,
    rationTotalPaise,
    rationNextDate,
    refreshAll,
  } = useBolKirana();

  const [budgetDraft, setBudgetDraft] = useState('');
  const [payDrafts, setPayDrafts] = useState<Record<string, string>>({});
  const [chargeCustName, setChargeCustName] = useState('');
  const [chargeAmt, setChargeAmt] = useState('');
  const [chargeNote, setChargeNote] = useState('');
  const [busy, setBusy] = useState(false);

  if (role === 'SHOPKEEPER') {
    async function recordPayment(customerId: string, customerName: string, balancePaise: number) {
      const customInr = Number(payDrafts[customerId]);
      const payInr = customInr > 0 ? customInr : Math.max(10, Math.round(balancePaise / 100));
      Alert.alert(
        'Record Udhaar Payment?',
        `Record ₹${payInr} repayment from ${customerName}?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Confirm Paid',
            onPress: async () => {
              if (firebaseReady && authUser) {
                await recordMobileUdhaarEntry(authUser, {
                  customerId,
                  customerName,
                  entryType: 'PAYMENT',
                  amountPaise: Math.round(payInr * 100),
                  note: 'Mobile Khata repayment',
                });
                setPayDrafts((prev) => ({ ...prev, [customerId]: '' }));
                return;
              }
              await apiFetch(apiUrl, `/api/shops/${shopkeeperShopId}/udhaar/payment`, {
                method: 'POST',
                role: 'SHOPKEEPER',
                body: JSON.stringify({ customerId, customerName, amount_inr: payInr }),
              });
              setPayDrafts((prev) => ({ ...prev, [customerId]: '' }));
              await refreshAll();
            },
          },
        ]
      );
    }

    async function addManualCharge() {
      const amt = Number(chargeAmt);
      if (!chargeCustName.trim() || !Number.isFinite(amt) || amt <= 0) {
        Alert.alert('Missing Details', 'Enter customer name and positive ₹ amount.');
        return;
      }
      setBusy(true);
      try {
        if (firebaseReady && authUser) {
          await recordMobileUdhaarEntry(authUser, {
            customerId: `manual_${chargeCustName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
            customerName: chargeCustName.trim(),
            entryType: 'CHARGE',
            amountPaise: Math.round(amt * 100),
            note: chargeNote.trim() || 'Manual khata entry (Mobile)',
          });
          setChargeCustName('');
          setChargeAmt('');
          setChargeNote('');
          return;
        }
        await apiFetch(apiUrl, `/api/shops/${shopkeeperShopId}/udhaar/charge`, {
          method: 'POST',
          role: 'SHOPKEEPER',
          body: JSON.stringify({
            customerName: chargeCustName.trim(),
            amount_inr: amt,
            note: chargeNote.trim() || 'Manual khata entry (Mobile)',
          }),
        });
        setChargeCustName('');
        setChargeAmt('');
        setChargeNote('');
        await refreshAll();
      } catch (e) {
        Alert.alert('Charge failed', e instanceof Error ? e.message : 'Error');
      } finally {
        setBusy(false);
      }
    }

    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Record New Udhaar Entry</Text>
          <TextInput
            style={styles.input}
            placeholder="Customer name (e.g. Sunita Devi)"
            value={chargeCustName}
            onChangeText={setChargeCustName}
          />
          <View style={styles.rowGap}>
            <TextInput
              style={[styles.input, { flex: 1 }]}
              placeholder="Amount ₹"
              keyboardType="numeric"
              value={chargeAmt}
              onChangeText={setChargeAmt}
            />
            <TextInput
              style={[styles.input, { flex: 1.5 }]}
              placeholder="Note (e.g. Tea + sugar)"
              value={chargeNote}
              onChangeText={setChargeNote}
            />
          </View>
          <Pressable style={styles.payBtn} disabled={busy} onPress={() => void addManualCharge()}>
            <View style={styles.rowGap}>
              <Plus size={14} color="#FFFFFF" />
              <Text style={styles.payBtnText}>{busy ? 'Saving…' : 'Add Udhaar Charge'}</Text>
            </View>
          </Pressable>
        </View>

        <Text style={styles.sectionTitle}>Customer Udhaar Khata ({udhaarBalances.length})</Text>
        {udhaarBalances.map((b) => (
          <View key={b.customer_id} style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>{b.customer_name}</Text>
              <Text style={styles.priceText}>{formatPaise(b.balance_paise)}</Text>
            </View>
            <Text style={styles.metaText}>
              Charged {formatPaise(b.total_charged_paise)} · Paid {formatPaise(b.total_paid_paise)}
            </Text>
            {b.balance_paise > 0 && (
              <View style={[styles.rowGap, { marginTop: 8 }]}>
                <TextInput
                  style={[styles.input, { flex: 1 }]}
                  placeholder={`₹ (default ${Math.round(b.balance_paise / 100)})`}
                  keyboardType="numeric"
                  value={payDrafts[b.customer_id] || ''}
                  onChangeText={(txt) => setPayDrafts((prev) => ({ ...prev, [b.customer_id]: txt }))}
                />
                <Pressable
                  style={[styles.payBtn, { marginTop: 0, paddingHorizontal: 14 }]}
                  onPress={() => void recordPayment(b.customer_id, b.customer_name, b.balance_paise)}
                >
                  <Text style={styles.payBtnText}>Record payment</Text>
                </Pressable>
              </View>
            )}
          </View>
        ))}
      </ScrollView>
    );
  }

  const custId = customer?.id || 'cust_ananya';
  const isPaused = Boolean(rationPreview?.plan?.is_paused);

  async function togglePause() {
    if (firebaseReady) {
      Alert.alert('Firebase Mode', 'Order directly from Shop or Voice tabs in live Firebase mode.');
      return;
    }
    setBusy(true);
    try {
      await apiFetch(apiUrl, `/api/customers/${custId}/ration-plan/pause`, {
        method: 'POST',
        role: 'CUSTOMER',
        body: JSON.stringify({ paused: !isPaused }),
      });
      await refreshAll();
    } finally {
      setBusy(false);
    }
  }

  async function approveRation() {
    if (firebaseReady) {
      Alert.alert('Firebase Mode', 'Use the Shop or Speak tabs to submit live Firebase orders.');
      return;
    }
    Alert.alert(
      'Approve Monthly Ration Order?',
      `Send your ${rationPreview?.items.length ?? 0}-item ration order (${formatPaise(rationTotalPaise)}) to your kirana?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Approve & Send',
          onPress: async () => {
            setBusy(true);
            try {
              const res = await apiFetch<{ order: Order }>(apiUrl, `/api/customers/${custId}/ration-plan/approve`, {
                method: 'POST',
                role: 'CUSTOMER',
                body: JSON.stringify({ idempotencyKey: `mob_rat_${Date.now()}` }),
              });
              await refreshAll();
              Alert.alert('Ration Order Submitted', `Order ${res.order.order_number} placed!`);
            } catch (e) {
              Alert.alert('Error', e instanceof Error ? e.message : 'Could not approve ration');
            } finally {
              setBusy(false);
            }
          },
        },
      ]
    );
  }

  async function updateBudget() {
    if (firebaseReady) {
      Alert.alert('Live Budget', 'Your remaining monthly budget is calculated automatically from live Firestore orders.');
      return;
    }
    const val = Number(budgetDraft);
    if (!Number.isFinite(val) || val < 100) {
      Alert.alert('Invalid Budget', 'Enter a positive monthly budget (e.g. 6000).');
      return;
    }
    setBusy(true);
    try {
      await apiFetch(apiUrl, `/api/customers/${custId}/budget`, {
        method: 'PUT',
        role: 'CUSTOMER',
        body: JSON.stringify({ budget_limit_inr: val }),
      });
      setBudgetDraft('');
      await refreshAll();
      Alert.alert('Budget Updated', `Monthly grocery limit set to ₹${val}.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>Monthly Ration Plan</Text>
          <Text style={styles.metaText}>{isPaused ? 'Paused' : rationNextDate}</Text>
        </View>
        <Text style={styles.bigFigure}>{formatPaise(rationTotalPaise)}</Text>
        <Text style={styles.metaText}>Approval-gated — orders never auto-submit without your confirmation.</Text>

        {rationPreview?.items.map((it) => (
          <View key={it.id} style={styles.rowBetween}>
            <Text style={styles.itemText}>
              • {it.productName} ({it.quantity} {it.unit})
            </Text>
            <Text style={styles.itemText}>{formatPaise(it.lineTotalPaise)}</Text>
          </View>
        ))}

        <View style={[styles.rowGap, { marginTop: 8 }]}>
          <Pressable
            style={[styles.custBtn, { flex: 1 }, isPaused && { opacity: 0.45 }]}
            disabled={busy || isPaused}
            onPress={() => void approveRation()}
          >
            <Check size={15} color="#FFFFFF" />
            <Text style={styles.payBtnText}>Approve &amp; Send</Text>
          </Pressable>
          <Pressable style={styles.outlineBtn} disabled={busy} onPress={() => void togglePause()}>
            {isPaused ? <Play size={14} color={COLORS.ink} /> : <Pause size={14} color={COLORS.ink} />}
            <Text style={styles.outlineText}>{isPaused ? 'Resume' : 'Pause'}</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Monthly Grocery Budget</Text>
        <Text style={styles.bigFigure}>{formatPaise(Math.max(0, budgetRemainingPaise))} left</Text>
        <Text style={styles.metaText}>Monthly limit: {formatPaise(budgetLimitPaise)} (completed orders only)</Text>
        <View style={[styles.rowGap, { marginTop: 8 }]}>
          <TextInput
            style={[styles.input, { flex: 1 }]}
            placeholder="New limit ₹ (e.g. 7000)"
            keyboardType="numeric"
            value={budgetDraft}
            onChangeText={setBudgetDraft}
          />
          <Pressable style={[styles.custBtn, { paddingHorizontal: 14 }]} disabled={busy} onPress={() => void updateBudget()}>
            <Text style={styles.payBtnText}>Update</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>My Udhaar Khata</Text>
        <Text style={styles.bigFigure}>{formatPaise(customerUdhaarPaise)} due</Text>
        <Text style={styles.metaText}>Synced directly with your neighbourhood shopkeeper&apos;s ledger.</Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.canvas },
  content: { padding: SPACING.md, gap: SPACING.sm, paddingBottom: 32 },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: COLORS.ink },
  card: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.md, padding: 16, gap: 7 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: COLORS.ink },
  bigFigure: { fontSize: 25, fontWeight: '800', color: COLORS.ink },
  metaText: { fontSize: 12.5, color: COLORS.inkMuted },
  itemText: { fontSize: 13, color: COLORS.ink },
  priceText: { fontSize: 16, fontWeight: '800', color: COLORS.ink },
  input: { backgroundColor: COLORS.canvas, borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.sm, paddingHorizontal: 11, paddingVertical: 9, fontSize: 14, color: COLORS.ink },
  payBtn: { marginTop: 6, backgroundColor: COLORS.shop, borderRadius: RADIUS.sm, paddingVertical: 11, alignItems: 'center' },
  custBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, backgroundColor: COLORS.customer, borderRadius: RADIUS.sm, paddingVertical: 11 },
  payBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13.5 },
  outlineBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.sm, paddingHorizontal: 12, paddingVertical: 10 },
  outlineText: { color: COLORS.ink, fontWeight: '700', fontSize: 13 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
