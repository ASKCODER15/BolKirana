import { useState, useEffect, useRef } from 'react';
import { ScrollView, View, Text, Pressable, Alert, StyleSheet } from 'react-native';
import { TextInput } from '../../src/components/TextInput';
import * as Speech from 'expo-speech';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { Mic, MicOff, Volume2, Check, X, Sparkles, Plus, Minus, Trash2 } from 'lucide-react-native';
import { useBolKirana } from '../../src/store';
import { apiFetch, formatPaise, type FulfillmentType, type Order } from '../../src/api';
import {
  createMobileFirebaseOrder,
  makeMobileCheckoutKey,
  matchMobileVoiceTranscript,
  updateMobileFirebaseProduct,
  type MobileFirebaseOrder,
  type MobilePaymentMethod,
} from '../../src/firebaseService';
import { OrderWorkflowModal } from '../../src/components/OrderWorkflowModal';
import { COLORS, RADIUS, SPACING } from '../../src/theme';

const VOICE_LANGS = [
  { code: 'hi-IN', label: 'हिन्दी' },
  { code: 'mr-IN', label: 'मराठी' },
  { code: 'ta-IN', label: 'தமிழ்' },
  { code: 'te-IN', label: 'తెలుగు' },
  { code: 'kn-IN', label: 'ಕನ್ನಡ' },
  { code: 'ml-IN', label: 'മലയാളം' },
  { code: 'en-IN', label: 'English' },
] as const;

const SAMPLE_PHRASES = [
  'दो kilo atta और one packet milk, please deliver to my home',
  'एक kilo sugar aur two packet दूध भेज देना',
  'Raju bhaiya, do kilo atta, ek kilo chini aur do packet doodh bhej dena',
  '1 kilo sugar and 1 kilo chini, 2 kg rice (semantic dedup)',
  'दादा, २ किलो तांदूळ, १ किलो साखर आणि २ पॅकेट दूध घरी पाठवा',
  '2 kilo arisi, 1 kilo sarkkarai, 2 packet paal',
  '2 kilo biyyam, 1 kilo chakkera, 2 packet paalu',
  '2 kilo akki, 1 kilo sakkare, 2 packet haalu',
  '2 kilo ari, 1 kilo panchasara, 2 packet paal',
];

const SHOP_VOICE_SAMPLES = [
  'आज कितने orders आए?',
  'आटा का stock 20 किलो कर दो',
  'चाय का price 150 रुपये कर दो',
  'Ananya का उधार कितना है?',
];

function nextStatusFor(ord: Order): { label: string; status: string } | null {
  switch (ord.status) {
    case 'PENDING': return { label: 'Accept', status: 'ACCEPTED' };
    case 'ACCEPTED': return { label: 'Pack', status: 'PREPARING' };
    case 'PREPARING': return { label: 'Ready', status: 'READY_FOR_PICKUP' };
    case 'READY_FOR_PICKUP':
      return ord.fulfillment_type === 'DELIVERY'
        ? { label: 'Dispatch', status: 'OUT_FOR_DELIVERY' }
        : { label: 'Complete', status: 'COMPLETED' };
    case 'OUT_FOR_DELIVERY': return { label: 'Delivered', status: 'COMPLETED' };
    default: return null;
  }
}

interface ShopkeeperProposal {
  kind: string;
  requiresConfirmation: boolean;
  confirmationPrompt: string;
  targetLabel: string;
  previousValue: string;
  proposedValue: string;
  expectedOutcome: string;
  spokenSummary: string;
  payload: Record<string, unknown>;
}

export default function SpeakOrOrdersInboxScreen() {
  const checkoutKeyRef = useRef(makeMobileCheckoutKey('mob_voice'));
  const {
    firebaseReady,
    authUser,
    apiUrl,
    role,
    customer,
    selectedShopId,
    shopkeeperShopId,
    shops,
    firebaseStores,
    products,
    shopProducts,
    cart,
    updateCart,
    removeFromCart,
    setCartItems,
    shopOrders,
    firebaseOrders,
    refreshAll,
  } = useBolKirana();

  const [lang, setLang] = useState<(typeof VOICE_LANGS)[number]['code']>('hi-IN');
  const [transcript, setTranscript] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [sttAvailable, setSttAvailable] = useState(true);
  const [statusNote, setStatusNote] = useState(
    'Tap microphone and speak in your preferred language. You can mix Hindi and English in the same grocery request.'
  );
  const [semanticNotes, setSemanticNotes] = useState<string[]>([]);
  const [unmatchedItems, setUnmatchedItems] = useState<string[]>([]);
  const [fulfillment, setFulfillment] = useState<FulfillmentType>('PICKUP');
  const [paymentMethod, setPaymentMethod] = useState('Pay at Pickup (Demo)');
  const [fbPayMethod, setFbPayMethod] = useState<MobilePaymentMethod>('PAY_AT_PICKUP');
  const [orderFilter, setOrderFilter] = useState('ALL');
  const [busy, setBusy] = useState(false);
  const [shopCmdText, setShopCmdText] = useState('');
  const [shopProposal, setShopProposal] = useState<ShopkeeperProposal | null>(null);
  const [selectedFbOrder, setSelectedFbOrder] = useState<MobileFirebaseOrder | null>(null);

  useEffect(() => {
    try {
      const ok =
        typeof ExpoSpeechRecognitionModule?.isRecognitionAvailable === 'function'
          ? ExpoSpeechRecognitionModule.isRecognitionAvailable()
          : false;
      setSttAvailable(Boolean(ok));
    } catch {
      setSttAvailable(false);
    }
  }, []);

  useSpeechRecognitionEvent('start', () => setIsListening(true));
  useSpeechRecognitionEvent('end', () => setIsListening(false));
  useSpeechRecognitionEvent('result', (event) => {
    const text = Array.from(event.results ?? [])
      .map((result) => result?.transcript?.trim() ?? '')
      .filter(Boolean)
      .join(' ')
      .trim();
    if (!text) return;
    if (role === 'SHOPKEEPER') {
      setShopCmdText(text);
      if (event.isFinal) void interpretShopCommand(text);
    } else {
      setTranscript(text);
      if (event.isFinal) void matchTranscript(text);
    }
  });
  useSpeechRecognitionEvent('error', (event) => {
    setIsListening(false);
    setStatusNote(`Speech recognition notice (${event.error}): you can edit or type below.`);
  });

  async function toggleNativeMic() {
    if (isListening) {
      try {
        ExpoSpeechRecognitionModule.stop();
      } catch {
        // ignore
      }
      setIsListening(false);
      return;
    }
    try {
      const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Microphone Permission Required', 'Please grant microphone permission in Android settings.');
        return;
      }
      ExpoSpeechRecognitionModule.start({ lang, interimResults: true, continuous: false });
    } catch {
      setSttAvailable(false);
      Alert.alert(
        'Native Speech Recognition Notice',
        'Android SpeechRecognizer could not start in this runtime. You can edit text or tap any sample phrase below.'
      );
    }
  }

  async function interpretShopCommand(text: string) {
    if (!text.trim()) return;
    setBusy(true);
    try {
      if (firebaseReady) {
        const lower = text.toLowerCase();
        const numMatch = text.match(/(\d+(?:\.\d+)?)/);
        const numVal = numMatch ? Number(numMatch[1]) : null;
        if (lower.includes('order') || lower.includes('ऑर्डर') || lower.includes('कितने')) {
          const pending = firebaseOrders.filter((o) =>
            ['PENDING_STORE_REVIEW', 'AWAITING_CUSTOMER_CONFIRMATION'].includes(o.status)
          ).length;
          const summary = `Total ${firebaseOrders.length} orders in your store, ${pending} awaiting review or confirmation.`;
          setShopProposal({
            kind: 'SUMMARY',
            requiresConfirmation: false,
            confirmationPrompt: '',
            targetLabel: 'Store Orders Summary',
            previousValue: `${firebaseOrders.length} total`,
            proposedValue: `${pending} pending`,
            expectedOutcome: summary,
            spokenSummary: summary,
            payload: {},
          });
          Speech.speak(summary, { language: lang });
          return;
        }
        const matchedProd = shopProducts.find(
          (p) =>
            lower.includes(p.name.toLowerCase()) ||
            lower.includes(p.local_name.toLowerCase()) ||
            p.name
              .toLowerCase()
              .split(/\s+/)
              .some((w) => w.length >= 3 && lower.includes(w))
        );
        if (matchedProd && numVal !== null && (lower.includes('price') || lower.includes('rate') || lower.includes('रुपये') || lower.includes('₹'))) {
          const nextPaise = Math.round(numVal * 100);
          const summary = `Update ${matchedProd.name} price from ${formatPaise(matchedProd.price_paise)} to ${formatPaise(nextPaise)}. Confirm to save.`;
          setShopProposal({
            kind: 'PRICE_UPDATE',
            requiresConfirmation: true,
            confirmationPrompt: summary,
            targetLabel: `Price Update: ${matchedProd.name}`,
            previousValue: formatPaise(matchedProd.price_paise),
            proposedValue: formatPaise(nextPaise),
            expectedOutcome: `Updates live Firestore shelf price for ${matchedProd.name}.`,
            spokenSummary: summary,
            payload: { productId: matchedProd.id, price_paise: nextPaise },
          });
          Speech.speak(summary, { language: lang });
          return;
        }
        if (matchedProd && numVal !== null) {
          const summary = `Set ${matchedProd.name} stock from ${matchedProd.stock_quantity} to ${numVal} ${matchedProd.unit}. Confirm to save.`;
          setShopProposal({
            kind: 'STOCK_ADJUSTMENT',
            requiresConfirmation: true,
            confirmationPrompt: summary,
            targetLabel: `Stock Update: ${matchedProd.name}`,
            previousValue: `${matchedProd.stock_quantity} ${matchedProd.unit}`,
            proposedValue: `${numVal} ${matchedProd.unit}`,
            expectedOutcome: `Updates live Firestore inventory for ${matchedProd.name}.`,
            spokenSummary: summary,
            payload: { productId: matchedProd.id, quantity: numVal },
          });
          Speech.speak(summary, { language: lang });
          return;
        }
        Alert.alert('Command Notice', 'Say a product name with a stock or price number, or ask how many orders arrived.');
        return;
      }

      const res = await apiFetch<ShopkeeperProposal>(apiUrl, '/api/voice/interpret-shopkeeper-command', {
        method: 'POST',
        role: 'SHOPKEEPER',
        body: JSON.stringify({ transcript: text, shopId: shopkeeperShopId }),
      });
      setShopProposal(res);
      if (res.spokenSummary) Speech.speak(res.spokenSummary, { language: lang });
    } catch (e) {
      Alert.alert('Command Error', e instanceof Error ? e.message : 'Could not parse command');
    } finally {
      setBusy(false);
    }
  }

  async function confirmShopProposal() {
    if (!shopProposal || !shopProposal.requiresConfirmation || busy) return;
    setBusy(true);
    try {
      const p = shopProposal.payload;
      if (firebaseReady) {
        if (shopProposal.kind === 'STOCK_ADJUSTMENT' && p.productId) {
          await updateMobileFirebaseProduct(String(p.productId), { stockQuantity: Number(p.quantity) });
        } else if (shopProposal.kind === 'PRICE_UPDATE' && p.productId) {
          await updateMobileFirebaseProduct(String(p.productId), { pricePaise: Number(p.price_paise) });
        }
        setShopProposal(null);
        setShopCmdText('');
        Alert.alert('Updated', 'Confirmed change applied to your live Firestore dukaan.');
        return;
      }

      if (shopProposal.kind === 'STOCK_ADJUSTMENT' && p.productId) {
        await apiFetch(apiUrl, `/api/products/${String(p.productId)}/stock-adjustments`, {
          method: 'POST',
          role: 'SHOPKEEPER',
          body: JSON.stringify({ action: p.action, quantity: Number(p.quantity), note: 'Mobile Voice Command' }),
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
      setShopProposal(null);
      setShopCmdText('');
      await refreshAll();
      Alert.alert('Updated', 'Confirmed change applied to your dukaan.');
    } catch (e) {
      Alert.alert('Update Failed', e instanceof Error ? e.message : 'Error');
    } finally {
      setBusy(false);
    }
  }

  if (role === 'SHOPKEEPER') {
    async function advance(ordId: string, status: string) {
      try {
        await apiFetch(apiUrl, `/api/orders/${ordId}/status`, {
          method: 'PATCH',
          role: 'SHOPKEEPER',
          body: JSON.stringify({ status }),
        });
        await refreshAll();
      } catch (e) {
        Alert.alert('Order update failed', e instanceof Error ? e.message : 'Error');
      }
    }

    async function markPaid(ordId: string) {
      try {
        await apiFetch(apiUrl, `/api/orders/${ordId}/payment-status`, {
          method: 'POST',
          role: 'SHOPKEEPER',
          body: JSON.stringify({ paymentStatus: 'Paid via UPI (Demo)' }),
        });
        await refreshAll();
      } catch (e) {
        Alert.alert('Payment error', e instanceof Error ? e.message : 'Error');
      }
    }

    function speakOrder(ord: Order) {
      const itemsStr = ord.items.map((i) => `${i.quantity} ${i.unit_snapshot} ${i.product_name_snapshot}`).join(', ');
      Speech.speak(
        `Order ${ord.order_number} from ${ord.customer_name}. ${itemsStr}. Total ${formatPaise(ord.total_paise)}.`,
        { language: 'en-IN' }
      );
    }

    const filteredOrders =
      orderFilter === 'ALL' ? shopOrders : shopOrders.filter((o) => o.status === orderFilter);

    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Dukaan Voice Command (Confirmed before applying)</Text>
          <View style={styles.rowGap}>
            <Pressable
              style={[styles.actionBtn, { backgroundColor: isListening ? COLORS.danger : COLORS.shop }]}
              onPress={() => void toggleNativeMic()}
            >
              {isListening ? <MicOff size={15} color="#FFFFFF" /> : <Mic size={15} color="#FFFFFF" />}
              <Text style={styles.actionBtnText}>{isListening ? 'Stop' : 'Speak'}</Text>
            </Pressable>
            <TextInput
              style={[styles.input, { flex: 1 }]}
              placeholder='e.g. "आटा का stock 20 किलो कर दो"'
              placeholderTextColor={COLORS.inkMuted}
              value={shopCmdText}
              onChangeText={setShopCmdText}
            />
          </View>
          <Pressable
            style={[styles.outlineBtn, { justifyContent: 'center' }]}
            disabled={busy || !shopCmdText.trim()}
            onPress={() => void interpretShopCommand(shopCmdText)}
          >
            <Sparkles size={14} color={COLORS.shop} />
            <Text style={styles.outlineText}>Preview dukaan action</Text>
          </Pressable>
          <View style={{ gap: 6 }}>
            {SHOP_VOICE_SAMPLES.map((s) => (
              <Pressable key={s} style={styles.phraseChip} onPress={() => { setShopCmdText(s); void interpretShopCommand(s); }}>
                <Text style={{ fontSize: 12, color: COLORS.ink }}>“{s}”</Text>
              </Pressable>
            ))}
          </View>
          {shopProposal && (
            <View style={[styles.card, { borderColor: COLORS.shop, backgroundColor: COLORS.canvas }]}>
              <Text style={styles.cardTitle}>{shopProposal.targetLabel}</Text>
              <Text style={styles.metaText}>
                Current: {shopProposal.previousValue} → Proposed: {shopProposal.proposedValue}
              </Text>
              <Text style={styles.itemLine}>{shopProposal.expectedOutcome}</Text>
              {shopProposal.requiresConfirmation && (
                <View style={styles.rowGap}>
                  <Pressable style={[styles.actionBtn, { backgroundColor: COLORS.shop, flex: 1 }]} onPress={() => void confirmShopProposal()}>
                    <Check size={14} color="#FFFFFF" />
                    <Text style={styles.actionBtnText}>Confirm &amp; apply</Text>
                  </Pressable>
                  <Pressable style={styles.outlineBtn} onPress={() => setShopProposal(null)}>
                    <Text style={styles.outlineText}>Cancel</Text>
                  </Pressable>
                </View>
              )}
            </View>
          )}
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
          {(firebaseReady
            ? ['ALL', 'PENDING_STORE_REVIEW', 'AWAITING_CUSTOMER_CONFIRMATION', 'PROPOSAL_SENT', 'CONFIRMED', 'PREPARING', 'READY_FOR_PICKUP', 'COMPLETED']
            : ['ALL', 'PENDING', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'COMPLETED']
          ).map((st) => (
            <Pressable
              key={st}
              style={[styles.outlineBtn, orderFilter === st && { backgroundColor: COLORS.shop, borderColor: COLORS.shop }]}
              onPress={() => setOrderFilter(st)}
            >
              <Text style={[styles.outlineText, orderFilter === st && { color: '#FFFFFF' }]}>
                {st === 'ALL' ? `All (${shopOrders.length})` : st.replace(/_/g, ' ')}
              </Text>
            </Pressable>
          ))}
        </ScrollView>

        <Text style={styles.sectionTitle}>Incoming Orders ({filteredOrders.length})</Text>
        {filteredOrders.map((ord) => {
          const next = nextStatusFor(ord);
          const paymentStatus = ord.payment_status.trim().toLowerCase();
          const isPaid = [
            'verified_paid',
            'upi marked paid (demo)',
            'cash paid (demo)',
            'paid via upi (demo)',
            'paid via cash (demo)',
          ].includes(paymentStatus);
          return (
            <View key={ord.id} style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>{ord.order_number} · {ord.customer_name}</Text>
                <Text style={styles.priceText}>{formatPaise(ord.total_paise)}</Text>
              </View>
              <Text style={styles.metaText}>
                {ord.status.replace(/_/g, ' ')} · {ord.fulfillment_type} · {ord.payment_status}
              </Text>
              {ord.items.map((it) => (
                <Text key={it.id} style={styles.itemLine}>
                  • {it.product_name_snapshot} ({it.quantity} {it.unit_snapshot}) — {formatPaise(it.line_total_paise)}
                </Text>
              ))}
              <View style={[styles.rowGap, { marginTop: 10, flexWrap: 'wrap' }]}>
                {firebaseReady ? (
                  <Pressable
                    style={[styles.actionBtn, { backgroundColor: COLORS.shop }]}
                    onPress={() => {
                      const found = firebaseOrders.find((f) => f.id === ord.id);
                      if (found) setSelectedFbOrder(found);
                    }}
                  >
                    <Check size={14} color="#FFFFFF" />
                    <Text style={styles.actionBtnText}>Review / Receipt / Pay</Text>
                  </Pressable>
                ) : (
                  <>
                    {next && (
                      <Pressable
                        style={[styles.actionBtn, { backgroundColor: COLORS.shop }]}
                        onPress={() => void advance(ord.id, next.status)}
                      >
                        <Check size={14} color="#FFFFFF" />
                        <Text style={styles.actionBtnText}>{next.label}</Text>
                      </Pressable>
                    )}
                    {!isPaid && ord.status !== 'REJECTED' && ord.status !== 'CANCELLED' && (
                      <Pressable style={styles.outlineBtn} onPress={() => void markPaid(ord.id)}>
                        <Text style={styles.outlineText}>Mark paid (Demo)</Text>
                      </Pressable>
                    )}
                    {ord.status === 'PENDING' && (
                      <Pressable
                        style={styles.dangerBtn}
                        onPress={() =>
                          Alert.alert('Reject Order?', `Reject ${ord.order_number}?`, [
                            { text: 'Cancel', style: 'cancel' },
                            { text: 'Reject', style: 'destructive', onPress: () => void advance(ord.id, 'REJECTED') },
                          ])
                        }
                      >
                        <X size={14} color={COLORS.danger} />
                        <Text style={{ color: COLORS.danger, fontWeight: '700', fontSize: 13 }}>Reject</Text>
                      </Pressable>
                    )}
                  </>
                )}
                <Pressable style={styles.outlineBtn} onPress={() => speakOrder(ord)}>
                  <Volume2 size={14} color={COLORS.ink} />
                  <Text style={styles.outlineText}>Read aloud</Text>
                </Pressable>
              </View>
            </View>
          );
        })}
        <OrderWorkflowModal
          visible={Boolean(selectedFbOrder)}
          order={selectedFbOrder ? firebaseOrders.find((f) => f.id === selectedFbOrder.id) ?? selectedFbOrder : null}
          authUser={authUser}
          onClose={() => setSelectedFbOrder(null)}
        />
      </ScrollView>
    );
  }

  async function matchTranscript(text: string) {
    if (!text.trim()) return;
    setBusy(true);
    setSemanticNotes([]);
    setUnmatchedItems([]);
    try {
      if (firebaseReady) {
        const res = matchMobileVoiceTranscript(text, products);
        setSemanticNotes(res.semanticNotes);
        setUnmatchedItems(res.unmatchedItems);
        if (/deliver|ghar|home|घर/i.test(text)) setFulfillment('DELIVERY');

        const byId = new Map(products.map((p) => [p.id, p]));
        const merged = new Map(cart.map((c) => [c.product.id, c]));
        for (const m of res.matchedItems) {
          const prod = byId.get(m.productId);
          if (!prod) continue;
          const prev = merged.get(prod.id)?.quantity ?? 0;
          merged.set(prod.id, { product: prod, quantity: Math.min(prod.available_quantity, prev + m.quantity) });
        }
        const nextCart = Array.from(merged.values());
        setCartItems(nextCart);
        setStatusNote(
          res.matchedItems.length > 0
            ? `Matched ${res.matchedItems.length} item(s) against live Firestore shelf prices.`
            : 'No products matched in the selected store.'
        );
        if (nextCart.length > 0) {
          const shopName = shops.find((s) => s.id === selectedShopId)?.name ?? 'your kirana store';
          const itemsStr = nextCart.map((c) => `${c.quantity} ${c.product.unit} ${c.product.name}`).join(', ');
          const total = nextCart.reduce((s, c) => s + Math.round(c.quantity * c.product.price_paise), 0);
          Speech.speak(
            `${shopName} se aapka order: ${itemsStr}. Total ${formatPaise(total)}. Kya main ye order shopkeeper ko bhej doon?`,
            { language: lang }
          );
        }
        return;
      }

      const res = await apiFetch<{
        matchedItems: Array<{ productId: string; quantity: number }>;
        unmatchedItems?: string[];
        semanticNotes?: string[];
        assistantReply: string;
        fulfillmentPreference: FulfillmentType | null;
      }>(apiUrl, '/api/voice/interpret-order', {
        method: 'POST',
        role: 'CUSTOMER',
        body: JSON.stringify({ transcript: text, shopId: selectedShopId }),
      });
      setStatusNote(res.assistantReply);
      setSemanticNotes(res.semanticNotes || []);
      setUnmatchedItems(res.unmatchedItems || []);
      if (res.fulfillmentPreference) setFulfillment(res.fulfillmentPreference);

      const byId = new Map(products.map((p) => [p.id, p]));
      const merged = new Map(cart.map((c) => [c.product.id, c]));
      for (const m of res.matchedItems) {
        const prod = byId.get(m.productId);
        if (!prod) continue;
        const prev = merged.get(prod.id)?.quantity ?? 0;
        merged.set(prod.id, { product: prod, quantity: Math.min(prod.available_quantity, prev + m.quantity) });
      }
      const nextCart = Array.from(merged.values());
      setCartItems(nextCart);
      if (nextCart.length > 0) {
        const shopName = shops.find((s) => s.id === selectedShopId)?.name ?? 'your kirana store';
        const itemsStr = nextCart.map((c) => `${c.quantity} ${c.product.unit} ${c.product.name}`).join(', ');
        const total = nextCart.reduce((s, c) => s + Math.round(c.quantity * c.product.price_paise), 0);
        Speech.speak(
          `${shopName} se aapka order: ${itemsStr}. Total ${formatPaise(total)}. Kya main ye order shopkeeper ko bhej doon?`,
          { language: lang }
        );
      }
    } catch (e) {
      setStatusNote(e instanceof Error ? e.message : 'Parser error');
    } finally {
      setBusy(false);
    }
  }

  async function placeOrder() {
    if (cart.length === 0 || busy) return;
    setBusy(true);
    try {
      if (firebaseReady && authUser) {
        const fbStore = firebaseStores.find((s) => s.id === selectedShopId);
        if (!fbStore) throw new Error('Selected store is still syncing.');
        const created = await createMobileFirebaseOrder(authUser, fbStore, {
          items: cart.map((c) => ({ productId: c.product.id, quantity: c.quantity })),
          fulfillmentType: fulfillment,
          paymentMethod: fbPayMethod,
          deliveryAddress: customer?.delivery_address || authUser.deliveryAddress || 'Neighbourhood Pickup',
          customerNote: transcript.trim() ? `Voice: ${transcript.trim()}` : 'Voice Order',
          idempotencyKey: checkoutKeyRef.current,
        });
        checkoutKeyRef.current = makeMobileCheckoutKey('mob_voice');
        setCartItems([]);
        setTranscript('');
        Alert.alert(
          'Order Sent for Store Review',
          `Order ${created.order_number} submitted (${formatPaise(created.total_paise)}). Payment remains UNPAID until shopkeeper verification.`
        );
        return;
      }

      const res = await apiFetch<{ order: Order }>(apiUrl, '/api/orders', {
        method: 'POST',
        role: 'CUSTOMER',
        body: JSON.stringify({
          shopId: selectedShopId,
          items: cart.map((c) => ({ productId: c.product.id, quantity: c.quantity })),
          fulfillmentType: fulfillment,
          paymentMethod,
          source: 'VOICE',
          deliveryAddress: customer?.delivery_address || 'Flat 302, Green Park Residency',
          idempotencyKey: `mob_${Date.now()}`,
        }),
      });
      setCartItems([]);
      setTranscript('');
      await refreshAll();
      Alert.alert('Order Sent', `Order ${res.order.order_number} placed (${formatPaise(res.order.total_paise)}).`);
    } catch (e) {
      Alert.alert('Order Failed', e instanceof Error ? e.message : 'Could not place order');
    } finally {
      setBusy(false);
    }
  }

  const totalPaise = cart.reduce((s, c) => s + Math.round(c.quantity * c.product.price_paise), 0);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.cardTitle}>Bolkar Order (7-Language STT + TTS)</Text>
          <Text style={styles.metaText}>{sttAvailable ? 'STT Ready' : 'Text Fallback'}</Text>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
          {VOICE_LANGS.map((item) => (
            <Pressable
              key={item.code}
              style={[styles.outlineBtn, lang === item.code && { borderColor: COLORS.customer, backgroundColor: COLORS.customerSoft }]}
              onPress={() => setLang(item.code)}
            >
              <Text style={styles.outlineText}>{item.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
        <Pressable
          style={[styles.actionBtn, { backgroundColor: isListening ? COLORS.danger : COLORS.customer }]}
          onPress={() => void toggleNativeMic()}
        >
          {isListening ? <MicOff size={18} color="#FFFFFF" /> : <Mic size={18} color="#FFFFFF" />}
          <Text style={styles.actionBtnText}>
            {isListening ? 'Listening… Tap to stop' : 'Tap microphone to speak order'}
          </Text>
        </Pressable>
        <TextInput
          style={styles.input}
          placeholder="Or edit / type: 2 kilo atta, 1 kilo chini, 2 packet doodh..."
          placeholderTextColor={COLORS.inkMuted}
          value={transcript}
          onChangeText={setTranscript}
        />
        <Pressable
          style={[styles.outlineBtn, { justifyContent: 'center' }]}
          disabled={busy || !transcript.trim()}
          onPress={() => void matchTranscript(transcript)}
        >
          <Text style={styles.outlineText}>{busy ? 'Matching...' : 'Match to store shelf'}</Text>
        </Pressable>
        <Text style={styles.metaText}>{statusNote}</Text>
        {semanticNotes.map((n) => (
          <Text key={n} style={styles.semanticBanner}>{n}</Text>
        ))}
        {unmatchedItems.length > 0 && (
          <Text style={styles.errorBanner}>Not available in store: {unmatchedItems.join(', ')}</Text>
        )}
      </View>

      <Text style={styles.sectionTitle}>Quick Sample Phrases (8 Variants)</Text>
      {SAMPLE_PHRASES.map((p) => (
        <Pressable
          key={p}
          style={styles.phraseChip}
          onPress={() => {
            setTranscript(p);
            void matchTranscript(p);
          }}
        >
          <Text style={{ color: COLORS.ink, fontSize: 13 }}>“{p}”</Text>
        </Pressable>
      ))}

      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.cardTitle}>Basket Confirmation ({cart.length})</Text>
          <Text style={styles.priceText}>{formatPaise(totalPaise)}</Text>
        </View>
        {cart.length === 0 ? (
          <Text style={styles.metaText}>Add items from Shop or match a spoken list above.</Text>
        ) : (
          <>
            {cart.map(({ product, quantity }) => (
              <View key={product.id} style={styles.basketItemRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.itemLine}>
                    {product.name} ({product.local_name})
                  </Text>
                  <Text style={styles.metaText}>
                    {formatPaise(product.price_paise)}/{product.unit} · Line: {formatPaise(Math.round(quantity * product.price_paise))}
                  </Text>
                </View>
                <View style={styles.rowGap}>
                  <Pressable style={styles.stepBtn} onPress={() => updateCart(product, -1)}>
                    <Minus size={13} color={COLORS.ink} />
                  </Pressable>
                  <Text style={{ fontWeight: '800', fontSize: 12 }}>{quantity} {product.unit}</Text>
                  <Pressable
                    style={styles.stepBtn}
                    disabled={quantity >= product.available_quantity}
                    onPress={() => updateCart(product, 1)}
                  >
                    <Plus size={13} color={COLORS.ink} />
                  </Pressable>
                  <Pressable onPress={() => removeFromCart(product.id)}>
                    <Trash2 size={14} color={COLORS.danger} />
                  </Pressable>
                </View>
              </View>
            ))}
            <View style={[styles.rowGap, { marginTop: 8 }]}>
              {(['PICKUP', 'DELIVERY'] as const).map((ft) => (
                <Pressable
                  key={ft}
                  onPress={() => setFulfillment(ft)}
                  style={[styles.outlineBtn, fulfillment === ft && { borderColor: COLORS.customer, backgroundColor: COLORS.customerSoft }]}
                >
                  <Text style={styles.outlineText}>{ft === 'PICKUP' ? 'Self Pickup' : 'Home Delivery'}</Text>
                </Pressable>
              ))}
            </View>
            <View style={[styles.rowGap, { marginTop: 6, flexWrap: 'wrap' }]}>
              {firebaseReady
                ? (
                    [
                      { id: 'PAY_AT_PICKUP', label: 'Pay at Pickup' },
                      { id: 'CASH_ON_DELIVERY', label: 'Cash on Delivery' },
                      { id: 'UPI', label: 'UPI' },
                      { id: 'UDHAAR', label: 'Udhaar / Khata' },
                    ] as const
                  ).map((pm) => (
                    <Pressable
                      key={pm.id}
                      onPress={() => setFbPayMethod(pm.id)}
                      style={[styles.outlineBtn, fbPayMethod === pm.id && { borderColor: COLORS.customer, backgroundColor: COLORS.customerSoft }]}
                    >
                      <Text style={styles.outlineText}>{pm.label}</Text>
                    </Pressable>
                  ))
                : ['Pay at Pickup (Demo)', 'Udhaar / Khata (Demo)'].map((pm) => (
                    <Pressable
                      key={pm}
                      onPress={() => setPaymentMethod(pm)}
                      style={[styles.outlineBtn, paymentMethod === pm && { borderColor: COLORS.customer, backgroundColor: COLORS.customerSoft }]}
                    >
                      <Text style={styles.outlineText}>{pm.replace(' (Demo)', '')}</Text>
                    </Pressable>
                  ))}
            </View>
            <Pressable
              style={[styles.actionBtn, { backgroundColor: COLORS.customer, marginTop: 10 }]}
              disabled={busy}
              onPress={() => void placeOrder()}
            >
              <Check size={16} color="#FFFFFF" />
              <Text style={styles.actionBtnText}>Yes, confirm &amp; send order ({formatPaise(totalPaise)})</Text>
            </Pressable>
          </>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.canvas },
  content: { padding: SPACING.md, gap: SPACING.sm, paddingBottom: 32 },
  card: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.md, padding: 14, gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: COLORS.ink },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: COLORS.ink, marginTop: 4 },
  metaText: { fontSize: 12.5, color: COLORS.inkMuted },
  priceText: { fontSize: 15, fontWeight: '800', color: COLORS.ink },
  itemLine: { fontSize: 13, color: COLORS.ink, fontWeight: '600' },
  semanticBanner: { backgroundColor: COLORS.successSoft, color: COLORS.success, padding: 8, borderRadius: 8, fontSize: 12, fontWeight: '600' },
  errorBanner: { backgroundColor: COLORS.dangerSoft, color: COLORS.danger, padding: 8, borderRadius: 8, fontSize: 12, fontWeight: '600' },
  input: { backgroundColor: COLORS.canvas, borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.sm, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: COLORS.ink },
  phraseChip: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.sm, padding: 11 },
  actionBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 11, paddingHorizontal: 14, borderRadius: RADIUS.sm },
  actionBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  outlineBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.sm, paddingHorizontal: 11, paddingVertical: 7 },
  outlineText: { color: COLORS.ink, fontWeight: '600', fontSize: 12.5 },
  dangerBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderColor: COLORS.danger, borderRadius: RADIUS.sm, paddingHorizontal: 12, paddingVertical: 8 },
  basketItemRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  stepBtn: { borderWidth: 1, borderColor: COLORS.border, borderRadius: 6, padding: 4 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 7 },
});
