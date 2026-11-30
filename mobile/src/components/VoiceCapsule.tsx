import { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { TextInput } from './TextInput';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Speech from 'expo-speech';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { Mic, Square, Check, X, Sparkles, Volume2 } from 'lucide-react-native';
import { useBolKirana } from '../store';
import { apiFetch, formatPaise, type Order } from '../api';
import {
  createMobileFirebaseOrder,
  makeMobileCheckoutKey,
  matchMobileVoiceTranscript,
  updateMobileFirebaseProduct,
} from '../firebaseService';
import { COLORS, RADIUS } from '../theme';

type CapsuleState =
  | 'IDLE'
  | 'PERMISSION_REQUEST'
  | 'LISTENING'
  | 'TRANSCRIBING'
  | 'UNDERSTANDING'
  | 'REVIEW_READY'
  | 'CONFIRMATION_REQUIRED'
  | 'SUCCESS'
  | 'ERROR';

const LANGS = [
  { code: 'hi-IN', label: 'हिन्दी' },
  { code: 'mr-IN', label: 'मराठी' },
  { code: 'ta-IN', label: 'தமிழ்' },
  { code: 'te-IN', label: 'తెలుగు' },
  { code: 'kn-IN', label: 'ಕನ್ನಡ' },
  { code: 'ml-IN', label: 'മലയാളം' },
  { code: 'en-IN', label: 'EN' },
] as const;

export function MobileVoiceCapsule() {
  const checkoutKeyRef = useRef(makeMobileCheckoutKey('mobcap'));
  const insets = useSafeAreaInsets();
  const {
    firebaseReady,
    authUser,
    apiUrl,
    role,
    selectedShopId,
    shopkeeperShopId,
    shops,
    firebaseStores,
    products,
    shopProducts,
    firebaseOrders,
    refreshAll,
  } = useBolKirana();
  const [expanded, setExpanded] = useState(false);
  const [state, setState] = useState<CapsuleState>('IDLE');
  const [lang, setLang] = useState<(typeof LANGS)[number]['code']>('hi-IN');
  const [transcript, setTranscript] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [timerSec, setTimerSec] = useState(0);
  const [busy, setBusy] = useState(false);

  const [matched, setMatched] = useState<Array<{ productId: string; name: string; qty: number; unit: string; linePaise: number }>>([]);
  const [semanticNotes, setSemanticNotes] = useState<string[]>([]);
  const [shopProposal, setShopProposal] = useState<{
    kind: string;
    requiresConfirmation: boolean;
    targetLabel: string;
    previousValue: string;
    proposedValue: string;
    expectedOutcome: string;
    spokenSummary: string;
    payload: Record<string, unknown>;
  } | null>(null);
  const [successMsg, setSuccessMsg] = useState('');

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const accent = role === 'SHOPKEEPER' ? COLORS.shop : COLORS.customer;
  const bgShell = role === 'SHOPKEEPER' ? '#0B3A27' : '#1C1915';

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  useSpeechRecognitionEvent('start', () => {
    setState('LISTENING');
    setTimerSec(0);
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => setTimerSec((s) => s + 1), 1000);
  });

  useSpeechRecognitionEvent('end', () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setState((prev) => (prev === 'LISTENING' ? 'IDLE' : prev));
  });

  useSpeechRecognitionEvent('result', (event) => {
    const text = Array.from(event.results ?? [])
      .map((result) => result?.transcript?.trim() ?? '')
      .filter(Boolean)
      .join(' ')
      .trim();
    if (!text) return;
    setTranscript(text);
    setState('TRANSCRIBING');
    if (event.isFinal) {
      void handleInterpret(text);
    }
  });

  useSpeechRecognitionEvent('error', (event) => {
    if (timerRef.current) clearInterval(timerRef.current);
    setErrorMsg(`Mic notice (${event.error}). Edit or type below.`);
    setState('ERROR');
  });

  async function toggleMic() {
    setExpanded(true);
    setErrorMsg('');
    if (state === 'LISTENING') {
      try {
        ExpoSpeechRecognitionModule.stop();
      } catch {
        // ignore
      }
      if (transcript.trim()) void handleInterpret(transcript);
      else setState('IDLE');
      return;
    }
    setState('PERMISSION_REQUEST');
    try {
      const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!perm.granted) {
        setErrorMsg('Microphone permission denied. Grant RECORD_AUDIO in Android settings.');
        setState('ERROR');
        return;
      }
      ExpoSpeechRecognitionModule.start({ lang, interimResults: true, continuous: false });
    } catch {
      setErrorMsg('Native STT unavailable in this runtime. Type your request below.');
      setState('ERROR');
    }
  }

  async function handleInterpret(text: string) {
    if (!text.trim()) return;
    setExpanded(true);
    setState('UNDERSTANDING');
    setErrorMsg('');
    setSemanticNotes([]);
    try {
      if (role === 'SHOPKEEPER') {
        if (firebaseReady) {
          const lower = text.toLowerCase();
          const numMatch = text.match(/(\d+(?:\.\d+)?)/);
          const numVal = numMatch ? Number(numMatch[1]) : null;
          if (lower.includes('order') || lower.includes('ऑर्डर') || lower.includes('कितने')) {
            const pending = firebaseOrders.filter((o) =>
              ['PENDING_STORE_REVIEW', 'AWAITING_CUSTOMER_CONFIRMATION'].includes(o.status)
            ).length;
            const summary = `Total ${firebaseOrders.length} orders, ${pending} pending review.`;
            setShopProposal({
              kind: 'SUMMARY',
              requiresConfirmation: false,
              targetLabel: 'Store Orders',
              previousValue: `${firebaseOrders.length} total`,
              proposedValue: `${pending} pending`,
              expectedOutcome: summary,
              spokenSummary: summary,
              payload: {},
            });
            Speech.speak(summary, { language: lang });
            setState('REVIEW_READY');
            return;
          }
          const prod = shopProducts.find(
            (p) =>
              lower.includes(p.name.toLowerCase()) ||
              lower.includes(p.local_name.toLowerCase()) ||
              p.name.toLowerCase().split(/\s+/).some((w) => w.length >= 3 && lower.includes(w))
          );
          if (prod && numVal !== null && (lower.includes('price') || lower.includes('rate') || lower.includes('रुपये') || lower.includes('₹'))) {
            const nextPaise = Math.round(numVal * 100);
            const summary = `Update ${prod.name} price to ${formatPaise(nextPaise)}.`;
            setShopProposal({
              kind: 'PRICE_UPDATE',
              requiresConfirmation: true,
              targetLabel: `Price: ${prod.name}`,
              previousValue: formatPaise(prod.price_paise),
              proposedValue: formatPaise(nextPaise),
              expectedOutcome: 'Saves directly to live Firestore shelf.',
              spokenSummary: summary,
              payload: { productId: prod.id, price_paise: nextPaise },
            });
            Speech.speak(summary, { language: lang });
            setState('CONFIRMATION_REQUIRED');
            return;
          }
          if (prod && numVal !== null) {
            const summary = `Set ${prod.name} stock to ${numVal} ${prod.unit}.`;
            setShopProposal({
              kind: 'STOCK_ADJUSTMENT',
              requiresConfirmation: true,
              targetLabel: `Stock: ${prod.name}`,
              previousValue: `${prod.stock_quantity} ${prod.unit}`,
              proposedValue: `${numVal} ${prod.unit}`,
              expectedOutcome: 'Saves directly to live Firestore inventory.',
              spokenSummary: summary,
              payload: { productId: prod.id, quantity: numVal },
            });
            Speech.speak(summary, { language: lang });
            setState('CONFIRMATION_REQUIRED');
            return;
          }
          setErrorMsg('Say a product name + stock/price number, or ask for order count.');
          setState('ERROR');
          return;
        }

        const res = await apiFetch<NonNullable<typeof shopProposal>>(apiUrl, '/api/voice/interpret-shopkeeper-command', {
          method: 'POST',
          role: 'SHOPKEEPER',
          body: JSON.stringify({ transcript: text, shopId: shopkeeperShopId }),
        });
        setShopProposal(res);
        if (res.spokenSummary) Speech.speak(res.spokenSummary, { language: lang });
        setState(res.requiresConfirmation ? 'CONFIRMATION_REQUIRED' : 'REVIEW_READY');
        return;
      }

      if (firebaseReady) {
        const res = matchMobileVoiceTranscript(text, products);
        setSemanticNotes(res.semanticNotes);
        const list = res.matchedItems.map((m) => ({
          productId: m.productId,
          name: m.productName,
          qty: m.quantity,
          unit: m.unit,
          linePaise: m.lineTotalPaise,
        }));
        setMatched(list);
        if (list.length === 0) {
          setErrorMsg('No matching products found in this shop.');
          setState('ERROR');
          return;
        }
        const total = list.reduce((s, i) => s + i.linePaise, 0);
        const shopName = shops.find((s) => s.id === selectedShopId)?.name ?? 'Kirana store';
        Speech.speak(`${shopName} total ${formatPaise(total)}. Kya main yeh order dukaan par bhej doon?`, {
          language: lang,
        });
        setState('CONFIRMATION_REQUIRED');
        return;
      }

      const res = await apiFetch<{
        matchedItems: Array<{ productId: string; quantity: number }>;
        semanticNotes?: string[];
      }>(apiUrl, '/api/voice/interpret-order', {
        method: 'POST',
        role: 'CUSTOMER',
        body: JSON.stringify({ transcript: text, shopId: selectedShopId }),
      });

      setSemanticNotes(res.semanticNotes || []);
      const byId = new Map(products.map((p) => [p.id, p]));
      const list = res.matchedItems
        .map((m) => {
          const p = byId.get(m.productId);
          if (!p) return null;
          return {
            productId: p.id,
            name: p.name,
            qty: m.quantity,
            unit: p.unit,
            linePaise: Math.round(m.quantity * p.price_paise),
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      setMatched(list);
      if (list.length === 0) {
        setErrorMsg('No matching products found in this shop.');
        setState('ERROR');
        return;
      }
      const total = list.reduce((s, i) => s + i.linePaise, 0);
      const shopName = shops.find((s) => s.id === selectedShopId)?.name ?? 'Kirana store';
      Speech.speak(`${shopName} total ${formatPaise(total)}. Kya main yeh order dukaan par bhej doon?`, {
        language: lang,
      });
      setState('CONFIRMATION_REQUIRED');
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Network error');
      setState('ERROR');
    }
  }

  async function confirmAction() {
    if (busy) return;
    setBusy(true);
    try {
      if (role === 'CUSTOMER') {
        if (firebaseReady && authUser) {
          const fbStore = firebaseStores.find((s) => s.id === selectedShopId);
          if (!fbStore) throw new Error('Selected store is still syncing.');
          const created = await createMobileFirebaseOrder(authUser, fbStore, {
            items: matched.map((m) => ({ productId: m.productId, quantity: m.qty })),
            fulfillmentType: 'PICKUP',
            paymentMethod: 'PAY_AT_PICKUP',
            deliveryAddress: authUser.deliveryAddress || 'Neighbourhood Pickup',
            customerNote: `Voice Capsule: ${transcript}`,
            idempotencyKey: checkoutKeyRef.current,
          });
          checkoutKeyRef.current = makeMobileCheckoutKey('mobcap');
          setSuccessMsg(`Order ${created.order_number} sent (${formatPaise(created.total_paise)})`);
          setState('SUCCESS');
          return;
        }
        const res = await apiFetch<{ order: Order }>(apiUrl, '/api/orders', {
          method: 'POST',
          role: 'CUSTOMER',
          body: JSON.stringify({
            shopId: selectedShopId,
            items: matched.map((m) => ({ productId: m.productId, quantity: m.qty })),
            fulfillmentType: 'PICKUP',
            paymentMethod: 'Pay at Pickup (Demo)',
            source: 'VOICE',
            idempotencyKey: `mobcap_${Date.now()}`,
          }),
        });
        setSuccessMsg(`Order ${res.order.order_number} placed (${formatPaise(res.order.total_paise)})`);
        setState('SUCCESS');
        await refreshAll();
      } else if (shopProposal) {
        const p = shopProposal.payload;
        if (firebaseReady) {
          if (shopProposal.kind === 'STOCK_ADJUSTMENT' && p.productId) {
            await updateMobileFirebaseProduct(String(p.productId), { stockQuantity: Number(p.quantity) });
          } else if (shopProposal.kind === 'PRICE_UPDATE' && p.productId) {
            await updateMobileFirebaseProduct(String(p.productId), { pricePaise: Number(p.price_paise) });
          }
          setSuccessMsg(`${shopProposal.targetLabel} → ${shopProposal.proposedValue}`);
          setState('SUCCESS');
          return;
        }
        if (shopProposal.kind === 'STOCK_ADJUSTMENT' && p.productId) {
          await apiFetch(apiUrl, `/api/products/${String(p.productId)}/stock-adjustments`, {
            method: 'POST',
            role: 'SHOPKEEPER',
            body: JSON.stringify({ action: p.action, quantity: Number(p.quantity), note: 'Mobile Voice Capsule' }),
          });
        } else if (shopProposal.kind === 'PRICE_UPDATE' && p.productId) {
          await apiFetch(apiUrl, `/api/products/${String(p.productId)}`, {
            method: 'PATCH',
            role: 'SHOPKEEPER',
            body: JSON.stringify({ price_paise: Number(p.price_paise) }),
          });
        } else if (shopProposal.kind === 'CREATE_PRODUCT') {
          await apiFetch(apiUrl, `/api/shops/${shopkeeperShopId}/products`, {
            method: 'POST',
            role: 'SHOPKEEPER',
            body: JSON.stringify(p),
          });
        } else if (shopProposal.kind === 'SHOP_PROFILE_UPDATE') {
          await apiFetch(apiUrl, `/api/shops/${shopkeeperShopId}`, {
            method: 'PATCH',
            role: 'SHOPKEEPER',
            body: JSON.stringify({ phone: String(p.phone || '') }),
          });
        } else if (shopProposal.kind === 'ORDER_STATUS' && p.orderId && p.status) {
          await apiFetch(apiUrl, `/api/orders/${String(p.orderId)}/status`, {
            method: 'PATCH',
            role: 'SHOPKEEPER',
            body: JSON.stringify({ status: String(p.status) }),
          });
        }
        setSuccessMsg(`${shopProposal.targetLabel} → ${shopProposal.proposedValue}`);
        setState('SUCCESS');
        await refreshAll();
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Action failed');
      setState('ERROR');
    } finally {
      setBusy(false);
    }
  }

  const totalPaise = matched.reduce((s, i) => s + i.linePaise, 0);
  const activeLang = LANGS.find((l) => l.code === lang) ?? LANGS[0];

  return (
    <View style={[styles.wrap, { paddingTop: Math.max(insets.top, 8) + 4 }]}>
      <View style={[styles.pill, { backgroundColor: bgShell }]}>
        <View style={styles.bar}>
          <Pressable style={styles.trigger} onPress={() => setExpanded((v) => !v)}>
            <View style={[styles.dot, { backgroundColor: state === 'LISTENING' ? COLORS.danger : COLORS.brass }]} />
            <Text style={styles.statusText} numberOfLines={1}>
              {state === 'LISTENING'
                ? `Listening 00:${String(timerSec).padStart(2, '0')}`
                : role === 'SHOPKEEPER'
                  ? 'Dukaan Voice · Tap to speak'
                  : 'BolKirana · Tap to speak'}
            </Text>
            <View style={styles.langBadge}>
              <Text style={styles.langBadgeText}>{activeLang.label}</Text>
            </View>
          </Pressable>
          <Pressable
            style={[styles.micBtn, { backgroundColor: state === 'LISTENING' ? COLORS.danger : accent }]}
            onPress={() => void toggleMic()}
            accessibilityLabel="Voice Capsule Microphone"
          >
            {state === 'LISTENING' ? <Square size={14} color="#FFFFFF" /> : <Mic size={16} color="#FFFFFF" />}
          </Pressable>
        </View>

        {expanded && (
          <View style={styles.panel}>
            <View style={styles.langRow}>
              {LANGS.map((l) => (
                <Pressable
                  key={l.code}
                  style={[styles.chip, lang === l.code && styles.chipActive]}
                  onPress={() => setLang(l.code)}
                >
                  <Text style={[styles.chipText, lang === l.code && styles.chipTextActive]}>{l.label}</Text>
                </Pressable>
              ))}
              <Pressable style={styles.closeBtn} onPress={() => { setExpanded(false); setState('IDLE'); }}>
                <X size={14} color="#FFFFFF" />
              </Pressable>
            </View>

            {errorMsg ? <Text style={styles.errText}>{errorMsg}</Text> : null}

            <View style={styles.inputRow}>
              <TextInput
                style={styles.input}
                placeholder={role === 'SHOPKEEPER' ? 'आटा का stock 20 किलो कर दो' : '2 kilo atta, 1 kilo chini, 2 packet doodh'}
                placeholderTextColor="rgba(255,255,255,0.78)"
                value={transcript}
                onChangeText={setTranscript}
              />
              <Pressable style={styles.goBtn} onPress={() => void handleInterpret(transcript)}>
                <Sparkles size={13} color="#1C1915" />
                <Text style={styles.goBtnText}>Go</Text>
              </Pressable>
            </View>

            {role === 'CUSTOMER' && state === 'CONFIRMATION_REQUIRED' && (
              <View style={styles.confirmBox}>
                <Text style={styles.confirmTitle}>क्या मैं यह ऑर्डर दुकान पर भेज दूँ? ({formatPaise(totalPaise)})</Text>
                {semanticNotes.length > 0 && (
                  <Text style={styles.noteOk}>{semanticNotes[0]}</Text>
                )}
                {matched.map((m) => (
                  <Text key={m.productId} style={styles.itemText}>
                    • {m.name} ({m.qty} {m.unit}) — {formatPaise(m.linePaise)}
                  </Text>
                ))}
                <View style={styles.actionRow}>
                  <Pressable style={styles.goBtn} disabled={busy} onPress={() => void confirmAction()}>
                    <Check size={14} color="#1C1915" />
                    <Text style={styles.goBtnText}>{busy ? 'Sending…' : 'Yes, send order'}</Text>
                  </Pressable>
                  <Pressable style={styles.ghostBtn} onPress={() => setState('IDLE')}>
                    <Text style={styles.ghostText}>Cancel</Text>
                  </Pressable>
                </View>
              </View>
            )}

            {role === 'SHOPKEEPER' && (state === 'CONFIRMATION_REQUIRED' || state === 'REVIEW_READY') && shopProposal && (
              <View style={styles.confirmBox}>
                <View style={styles.rowBetween}>
                  <Text style={styles.confirmTitle}>{shopProposal.targetLabel}</Text>
                  <Pressable onPress={() => Speech.speak(shopProposal.spokenSummary, { language: lang })}>
                    <Volume2 size={15} color="#F6D899" />
                  </Pressable>
                </View>
                <Text style={styles.itemText}>
                  {shopProposal.previousValue} → {shopProposal.proposedValue}
                </Text>
                <Text style={styles.itemText}>{shopProposal.expectedOutcome}</Text>
                {shopProposal.requiresConfirmation && (
                  <View style={styles.actionRow}>
                    <Pressable style={styles.goBtn} disabled={busy} onPress={() => void confirmAction()}>
                      <Check size={14} color="#1C1915" />
                      <Text style={styles.goBtnText}>Confirm &amp; apply</Text>
                    </Pressable>
                    <Pressable style={styles.ghostBtn} onPress={() => setState('IDLE')}>
                      <Text style={styles.ghostText}>Cancel</Text>
                    </Pressable>
                  </View>
                )}
              </View>
            )}

            {state === 'SUCCESS' && (
              <View style={styles.successBox}>
                <Check size={16} color="#D1FAE5" />
                <Text style={styles.successText}>{successMsg}</Text>
              </View>
            )}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: 14, paddingBottom: 6, backgroundColor: COLORS.canvas },
  pill: { borderRadius: 24, padding: 6, borderWidth: 1, borderColor: 'rgba(246,216,153,0.28)' },
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  trigger: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 6 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  statusText: { color: '#FAF7F0', fontWeight: '700', fontSize: 13, flex: 1 },
  langBadge: { backgroundColor: 'rgba(255,255,255,0.14)', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 99 },
  langBadgeText: { color: '#F6D899', fontSize: 11, fontWeight: '700' },
  micBtn: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  panel: { paddingTop: 10, paddingHorizontal: 6, paddingBottom: 6, gap: 8 },
  langRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, alignItems: 'center' },
  chip: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 99, backgroundColor: 'rgba(255,255,255,0.1)' },
  chipActive: { backgroundColor: '#F6D899' },
  chipText: { color: '#FAF7F0', fontSize: 11, fontWeight: '600' },
  chipTextActive: { color: '#1C1915', fontWeight: '800' },
  closeBtn: { marginLeft: 'auto', padding: 4 },
  inputRow: { flexDirection: 'row', gap: 6 },
  input: { flex: 1, backgroundColor: 'rgba(255,255,255,0.1)', color: '#FFFFFF', borderRadius: RADIUS.sm, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13 },
  goBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#F6D899', paddingHorizontal: 12, paddingVertical: 8, borderRadius: RADIUS.sm },
  goBtnText: { color: '#1C1915', fontWeight: '800', fontSize: 12 },
  ghostBtn: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: RADIUS.sm, backgroundColor: 'rgba(255,255,255,0.14)' },
  ghostText: { color: '#FFFFFF', fontWeight: '700', fontSize: 12 },
  confirmBox: { backgroundColor: 'rgba(255,255,255,0.08)', borderRadius: RADIUS.sm, padding: 10, gap: 6 },
  confirmTitle: { color: '#F6D899', fontWeight: '700', fontSize: 13 },
  noteOk: { color: '#D1FAE5', backgroundColor: 'rgba(24,106,72,0.4)', padding: 6, borderRadius: 6, fontSize: 11 },
  itemText: { color: '#FAF7F0', fontSize: 12 },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  errText: { color: '#FECACA', fontSize: 12 },
  successBox: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(24,106,72,0.45)', padding: 8, borderRadius: RADIUS.sm },
  successText: { color: '#ECFDF5', fontWeight: '700', fontSize: 12, flex: 1 },
});
