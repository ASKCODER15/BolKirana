import { useEffect, useState } from 'react';
import {
  ScrollView,
  View,
  Text,
  Pressable,
  Image,
  Modal,
  Alert,
  RefreshControl,
  StyleSheet,
} from 'react-native';
import { TextInput } from '../../src/components/TextInput';
import * as Speech from 'expo-speech';
import Animated, { useSharedValue, useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { router } from 'expo-router';
import {
  Mic,
  Plus,
  Minus,
  Store,
  AlertTriangle,
  ShoppingBag,
  Trash2,
  Check,
  X,
  Truck,
  Package,
  BookOpen,
  ReceiptText,
  WifiOff,
  RefreshCw,
  Settings,
  Volume2,
  Square,
  Pause,
  Play,
} from 'lucide-react-native';
import { useBolKirana } from '../../src/store';
import { apiFetch, formatPaise, type FulfillmentType, type Order } from '../../src/api';
import {
  createMobileFirebaseOrder,
  makeMobileCheckoutKey,
  rotateMobileCheckoutKey,
  type MobileFirebaseOrder,
  type MobilePaymentMethod,
} from '../../src/firebaseService';
import { OrderWorkflowModal } from '../../src/components/OrderWorkflowModal';
import { COLORS, RADIUS, SPACING } from '../../src/theme';

const PROMO_CARDS = [
  {
    id: 'staples',
    tag: 'Illustrative Highlight (Demo)',
    title: 'Fresh Chakki Atta, Aged Basmati & Dal',
    sub: 'Live shelf prices from your kirana',
    category: 'Staples',
    bg: '#1F3A2C',
    img: require('../../assets/promo-staples.jpg'),
  },
  {
    id: 'dairy',
    tag: 'Morning Highlight (Demo)',
    title: 'Chilled Milk, Paneer & Chai Essentials',
    sub: 'Order morning dairy by voice in seconds',
    category: 'Dairy',
    bg: '#163B63',
    img: require('../../assets/promo-dairy.jpg'),
  },
  {
    id: 'spices',
    tag: 'Masala & Snacks (Demo)',
    title: 'Aromatic Haldi, Tea & Evening Snacks',
    sub: 'Real store stock & instant checkout',
    category: 'Spices',
    bg: '#5C2610',
    img: require('../../assets/promo-spices.jpg'),
  },
];

function shopSignboardStyle(shopId: string, name: string) {
  const s = `${shopId} ${name}`.toLowerCase();
  if (s.includes('patel') || s.includes('dairy') || s.includes('doodh')) {
    return { bg: '#164E87', badge: 'Demo Dairy', hi: 'ताज़ा दूध व डेअरी' };
  }
  if (s.includes('gupta') || s.includes('provision') || s.includes('mart')) {
    return { bg: '#7C2D12', badge: 'Demo Provision', hi: 'थोक किराणा व धान्य' };
  }
  return { bg: '#0F5438', badge: 'Demo Kirana', hi: 'किराणा व घरगुती सामान' };
}

function SpringActionButton({
  label,
  color,
  onPress,
}: {
  label: string;
  color: string;
  onPress: () => void;
}) {
  const scale = useSharedValue(1);
  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <Animated.View style={animStyle}>
      <Pressable
        onPressIn={() => {
          scale.value = withSpring(0.96, { damping: 18, stiffness: 360 });
        }}
        onPressOut={() => {
          scale.value = withSpring(1, { damping: 18, stiffness: 360 });
        }}
        onPress={onPress}
        style={[styles.primaryBtn, { backgroundColor: color }]}
      >
        <Mic size={18} color="#FFFFFF" />
        <Text style={styles.primaryBtnText}>{label}</Text>
      </Pressable>
    </Animated.View>
  );
}

function DisconnectedBanner({
  error,
  errorDetails,
  apiUrl,
  accentColor,
  onRetry,
}: {
  error: string;
  errorDetails: string;
  apiUrl: string;
  accentColor: string;
  onRetry: () => void;
}) {
  const [showTech, setShowTech] = useState(false);
  if (!error) return null;
  return (
    <View style={styles.offlineBanner}>
      <View style={styles.rowGap}>
        <WifiOff size={16} color={COLORS.danger} />
        <Text style={styles.offlineTitle}>Cannot reach BolKirana server</Text>
      </View>
      <Text style={styles.offlineMsg}>{error}</Text>
      <Text style={styles.offlineUrl}>Configured URL: {apiUrl}</Text>
      <View style={styles.rowGap}>
        <Pressable style={[styles.offlineBtn, { borderColor: accentColor }]} onPress={onRetry}>
          <RefreshCw size={13} color={accentColor} />
          <Text style={[styles.offlineBtnText, { color: accentColor }]}>Retry</Text>
        </Pressable>
        <Pressable
          style={[styles.offlineBtn, { backgroundColor: accentColor, borderColor: accentColor }]}
          onPress={() => router.push('/(tabs)/profile')}
        >
          <Settings size={13} color="#FFFFFF" />
          <Text style={[styles.offlineBtnText, { color: '#FFFFFF' }]}>Server Settings</Text>
        </Pressable>
      </View>
      {errorDetails ? (
        <Pressable onPress={() => setShowTech((v) => !v)}>
          <Text style={styles.techToggle}>
            {showTech ? 'Hide technical details' : 'Show technical details'}
          </Text>
        </Pressable>
      ) : null}
      {showTech && errorDetails ? <Text style={styles.techBox}>{errorDetails}</Text> : null}
    </View>
  );
}

export default function HomeOrCounterScreen() {
  const {
    firebaseReady,
    authUser,
    apiUrl,
    role,
    loading,
    error,
    errorDetails,
    customer,
    shops,
    firebaseStores,
    selectedShopId,
    shopkeeperShopId,
    selectShop,
    products,
    cart,
    updateCart,
    removeFromCart,
    setCartItems,
    shopOrders,
    firebaseOrders,
    shopInsights,
    refreshAll,
  } = useBolKirana();

  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [basketOpen, setBasketOpen] = useState(false);
  const [fulfillment, setFulfillment] = useState<FulfillmentType>('PICKUP');
  const [paymentMethod, setPaymentMethod] = useState('Pay at Pickup (Demo)');
  const [fbPayMethod, setFbPayMethod] = useState<MobilePaymentMethod>('PAY_AT_PICKUP');
  const [placing, setPlacing] = useState(false);
  const [basketSpeaking, setBasketSpeaking] = useState(false);
  const [basketSpeechPaused, setBasketSpeechPaused] = useState(false);
  const [basketSpeechNote, setBasketSpeechNote] = useState('');
  const [selectedFbOrder, setSelectedFbOrder] = useState<MobileFirebaseOrder | null>(null);

  if (role === 'SHOPKEEPER') {
    const myShop = shops.find((s) => s.id === shopkeeperShopId) ?? shops[0];
    const theme = shopSignboardStyle(myShop?.id ?? '', myShop?.name ?? '');
    const activeOrders = shopOrders.filter((o) =>
      [
        'PENDING',
        'ACCEPTED',
        'PREPARING',
        'READY_FOR_PICKUP',
        'OUT_FOR_DELIVERY',
        'PENDING_STORE_REVIEW',
        'AWAITING_CUSTOMER_CONFIRMATION',
        'CONFIRMED',
        'PACKING',
        'READY',
      ].includes(o.status)
    );
    const maxRev = Math.max(1, ...(shopInsights?.topProducts.map((t) => t.revenuePaise) ?? [1]));
    const pendingBadgeCount =
      (shopInsights?.statusCounts['PENDING'] ?? 0) +
      (shopInsights?.statusCounts['PENDING_STORE_REVIEW'] ?? 0);

    return (
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void refreshAll()} />}
      >
        {/* Dynamic Indian Retail Signboard Dukaan Header */}
        <View style={[styles.dukaanHeader, { backgroundColor: theme.bg, borderBottomColor: COLORS.brass }]}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1, gap: 4 }}>
              <View style={styles.badgePill}>
                <Text style={styles.badgePillText}>{theme.badge}</Text>
              </View>
              <Text style={styles.bannerTitle}>{myShop?.name ?? 'BolKirana Dukaan'}</Text>
              <Text style={styles.bannerSub}>{theme.hi}</Text>
              <Text style={styles.bannerMeta}>
                {myShop?.owner_name ?? 'Proprietor'} · {myShop?.address ?? 'Neighbourhood Counter'}
              </Text>
              {myShop?.phone ? <Text style={styles.bannerMeta}>{myShop.phone}</Text> : null}
            </View>
            <Image source={require('../../assets/kirana-hero.jpg')} style={styles.dukaanThumb} />
          </View>

          <View style={styles.quickActionRow}>
            <Pressable style={styles.quickPill} onPress={() => router.push('/(tabs)/speak')}>
              <ReceiptText size={13} color="#FFFFFF" />
              <Text style={styles.quickPillText}>Orders ({activeOrders.length})</Text>
            </Pressable>
            <Pressable style={styles.quickPill} onPress={() => router.push('/(tabs)/orders')}>
              <Package size={13} color="#FFFFFF" />
              <Text style={styles.quickPillText}>Stock</Text>
            </Pressable>
            <Pressable style={styles.quickPill} onPress={() => router.push('/(tabs)/ration')}>
              <BookOpen size={13} color="#FFFFFF" />
              <Text style={styles.quickPillText}>Khata</Text>
            </Pressable>
          </View>
        </View>

        <DisconnectedBanner
          error={error}
          errorDetails={errorDetails}
          apiUrl={apiUrl}
          accentColor={COLORS.shop}
          onRetry={() => void refreshAll()}
        />

        {shopInsights && (
          <View style={styles.kpiRow}>
            <View style={[styles.kpiCard, { borderTopColor: COLORS.shop, borderTopWidth: 3 }]}>
              <Text style={styles.kpiLabel}>Today Completed Gross</Text>
              <Text style={styles.kpiValue}>{formatPaise(shopInsights.todayGrossSalesPaise)}</Text>
            </View>
            <View style={[styles.kpiCard, { borderTopColor: COLORS.brass, borderTopWidth: 3 }]}>
              <Text style={styles.kpiLabel}>Monthly Completed Gross</Text>
              <Text style={styles.kpiValue}>{formatPaise(shopInsights.monthlyGrossSalesPaise)}</Text>
            </View>
            <View style={[styles.kpiCard, { borderTopColor: COLORS.customer, borderTopWidth: 3 }]}>
              <Text style={styles.kpiLabel}>Pending</Text>
              <Text style={styles.kpiValue}>{pendingBadgeCount}</Text>
            </View>
          </View>
        )}

        {shopInsights && (
          <Text style={styles.metaText}>
            Completed gross this month {formatPaise(shopInsights.monthlyGrossSalesPaise)}: verified paid {formatPaise(shopInsights.paidCompletedSalesPaise ?? 0)} · pending verification {formatPaise(shopInsights.pendingVerificationSalesPaise ?? 0)} · unpaid {formatPaise(shopInsights.unpaidCompletedSalesPaise ?? 0)} · refunded {formatPaise(shopInsights.refundedCompletedSalesPaise ?? 0)} · unclassified {formatPaise(shopInsights.unclassifiedCompletedSalesPaise ?? 0)}.
          </Text>
        )}

        {shopInsights && shopInsights.topProducts.length > 0 && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Top Moving Staples</Text>
            {shopInsights.topProducts.slice(0, 4).map((tp) => (
              <View key={tp.name} style={{ gap: 4, marginTop: 4 }}>
                <View style={styles.rowBetween}>
                  <Text style={styles.metaText}>{tp.name} ({tp.unitsSold} {tp.unit})</Text>
                  <Text style={styles.priceText}>{formatPaise(tp.revenuePaise)}</Text>
                </View>
                <View style={styles.barTrack}>
                  <View style={[styles.barFill, { width: `${Math.max(12, Math.round((tp.revenuePaise / maxRev) * 100))}%` }]} />
                </View>
              </View>
            ))}
          </View>
        )}

        {shopInsights && shopInsights.lowStockProducts.length > 0 && (
          <View style={styles.alertCard}>
            <View style={styles.rowGap}>
              <AlertTriangle size={16} color={COLORS.warning} />
              <Text style={styles.sectionTitle}>Low-stock alerts ({shopInsights.lowStockProducts.length})</Text>
            </View>
            {shopInsights.lowStockProducts.slice(0, 4).map((p) => (
              <Text key={p.id} style={styles.metaText}>
                • {p.name} ({p.localName}): {p.available} {p.unit} left
              </Text>
            ))}
          </View>
        )}

        <Text style={styles.sectionTitle}>Active Order Queue ({activeOrders.length})</Text>
        {activeOrders.length === 0 ? (
          <View style={styles.card}>
            <Text style={styles.metaText}>No active orders right now. Orders placed by customers appear here live.</Text>
          </View>
        ) : (
          activeOrders.slice(0, 5).map((ord) => (
            <Pressable
              key={ord.id}
              style={styles.card}
              onPress={() => {
                if (firebaseReady) {
                  const found = firebaseOrders.find((f) => f.id === ord.id);
                  if (found) {
                    setSelectedFbOrder(found);
                    return;
                  }
                }
                router.push('/(tabs)/speak');
              }}
            >
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>{ord.order_number} · {ord.customer_name}</Text>
                <Text style={styles.priceText}>{formatPaise(ord.total_paise)}</Text>
              </View>
              <Text style={styles.metaText}>
                {ord.status.replace(/_/g, ' ')} · {ord.fulfillment_type} · {ord.items.length} item(s)
              </Text>
            </Pressable>
          ))
        )}
        <OrderWorkflowModal
          visible={Boolean(selectedFbOrder)}
          order={selectedFbOrder ? firebaseOrders.find((f) => f.id === selectedFbOrder.id) ?? selectedFbOrder : null}
          authUser={authUser}
          onClose={() => setSelectedFbOrder(null)}
        />
      </ScrollView>
    );
  }

  // CUSTOMER STOREFRONT (WEB-PARITY MOBILE EXPERIENCE)
  const selectedShop = shops.find((s) => s.id === selectedShopId) ?? shops[0];
  const categories = ['All', ...Array.from(new Set(products.map((p) => p.category)))];
  const catCounts = new Map<string, number>();
  for (const p of products) catCounts.set(p.category, (catCounts.get(p.category) ?? 0) + 1);

  const filtered = products.filter((p) => {
    if (selectedCategory !== 'All' && p.category !== selectedCategory) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      p.name.toLowerCase().includes(q) ||
      p.local_name.toLowerCase().includes(q) ||
      (p.aliases || '').toLowerCase().includes(q)
    );
  });

  const cartMap = new Map(cart.map((c) => [c.product.id, c.quantity]));
  const totalCartUnits = cart.reduce((s, c) => s + c.quantity, 0);
  const totalCartPaise = cart.reduce((s, c) => s + Math.round(c.quantity * c.product.price_paise), 0);
  const deliveryChargeEstimatePaise = fulfillment === 'DELIVERY' ? 2000 : 0;
  const estimatedBasketTotalPaise = totalCartPaise + deliveryChargeEstimatePaise;
  const basketFingerprint = cart.map(({ product, quantity }) => `${product.id}:${quantity}`).sort().join('|');

  useEffect(() => {
    void Speech.stop();
    setBasketSpeaking(false);
    setBasketSpeechPaused(false);
    return () => { void Speech.stop(); };
  }, [basketFingerprint, fulfillment, fbPayMethod, paymentMethod]);

  async function speakBasketSummary() {
    if (!cart.length) return;
    await Speech.stop();
    const preferred = (authUser?.preferredLanguage || customer?.preferred_language || 'HINGLISH').toUpperCase();
    const locales: Record<string, string> = {
      HINDI: 'hi-IN', HINGLISH: 'en-IN', MARATHI: 'mr-IN', TAMIL: 'ta-IN',
      TELUGU: 'te-IN', KANNADA: 'kn-IN', MALAYALAM: 'ml-IN', ENGLISH: 'en-IN',
    };
    const requestedLocale = locales[preferred] || 'en-IN';
    let speechLocale = requestedLocale;
    let speechVoice: string | undefined;
    try {
      const voices = await Speech.getAvailableVoicesAsync();
      const voice = voices.find((item) => item.language.toLowerCase() === requestedLocale.toLowerCase())
        || voices.find((item) => item.language.toLowerCase().startsWith(requestedLocale.slice(0, 2).toLowerCase()));
      if (voice) speechVoice = voice.identifier;
      else {
        const fallback = voices.find((item) => item.language.toLowerCase() === 'en-in')
          || voices.find((item) => item.language.toLowerCase().startsWith('en'));
        speechLocale = fallback?.language || 'en-US';
        speechVoice = fallback?.identifier;
      }
    } catch {
      setBasketSpeechNote('Using your device’s default voice. Voice availability varies by device.');
    }
    const languageCopy: Record<string, { intro: string; total: string; delivery: string; pickup: string; payment: string }> = {
      hi: { intro: 'आपकी टोकरी में', total: 'कुल अनुमानित राशि', delivery: 'होम डिलीवरी', pickup: 'दुकान से पिकअप', payment: 'भुगतान का तरीका' },
      mr: { intro: 'तुमच्या टोपलीमध्ये', total: 'अंदाजे एकूण रक्कम', delivery: 'घरपोच डिलिव्हरी', pickup: 'दुकानातून पिकअप', payment: 'पेमेंट पद्धत' },
      ta: { intro: 'உங்கள் கூடையில்', total: 'மதிப்பிடப்பட்ட மொத்தம்', delivery: 'வீட்டு விநியோகம்', pickup: 'கடையில் பெற்றுக்கொள்ளுதல்', payment: 'கட்டண முறை' },
      te: { intro: 'మీ బుట్టలో', total: 'అంచనా మొత్తం', delivery: 'ఇంటి డెలివరీ', pickup: 'దుకాణం నుండి తీసుకోవడం', payment: 'చెల్లింపు విధానం' },
      kn: { intro: 'ನಿಮ್ಮ ಬುಟ್ಟಿಯಲ್ಲಿ', total: 'ಅಂದಾಜು ಒಟ್ಟು ಮೊತ್ತ', delivery: 'ಮನೆಗೆ డెలివరీ', pickup: 'ಅಂಗಡಿಯಿಂದ ಪಡೆದುಕೊಳ್ಳಿ', payment: 'ಪಾವತಿ ವಿಧಾನ' },
      ml: { intro: 'നിങ്ങളുടെ ബാസ്കറ്റിൽ', total: 'ഏകദേശ മൊത്തം', delivery: 'ഹോം ഡെലിവറി', pickup: 'കടയിൽ നിന്ന് വാങ്ങുക', payment: 'പണമടയ്ക്കുന്ന രീതി' },
    };
    const lang = speechLocale.slice(0, 2).toLowerCase();
    const copy = languageCopy[lang] || { intro: 'Your basket has', total: 'Estimated order total', delivery: 'Home delivery', pickup: 'Self pickup', payment: 'Payment method' };
    const money = (paise: number) => `${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })} rupees`;
    const itemSummary = cart.map(({ product, quantity }) => {
      const name = lang === 'en' ? product.name : (product.local_name || product.name);
      return `${name}, ${quantity} ${product.unit}, ${money(product.price_paise)} per ${product.unit}, line total ${money(Math.round(quantity * product.price_paise))}.`;
    }).join(' ');
    const paymentLabel = firebaseReady ? fbPayMethod.replace(/_/g, ' ').toLowerCase() : paymentMethod.replace(' (Demo)', '');
    const summary = `${copy.intro}: ${itemSummary} ${copy.total}: ${money(estimatedBasketTotalPaise)}. ${fulfillment === 'DELIVERY' ? copy.delivery : copy.pickup}. ${copy.payment}: ${paymentLabel}. Prices and delivery fee are estimates until the store confirms the order.`;
    const hasRequestedVoice = speechLocale.toLowerCase().startsWith(requestedLocale.slice(0, 2).toLowerCase());
    setBasketSpeechNote(hasRequestedVoice ? `Using an available ${requestedLocale} device voice.` : `No ${requestedLocale} voice is installed. Using ${speechLocale} voice and English guidance.`);
    setBasketSpeaking(true);
    setBasketSpeechPaused(false);
    Speech.speak(summary, {
      language: speechLocale,
      ...(speechVoice ? { voice: speechVoice } : {}),
      onDone: () => setBasketSpeaking(false),
      onStopped: () => setBasketSpeaking(false),
      onError: () => { setBasketSpeaking(false); setBasketSpeechNote('Speech could not start. Check your device text-to-speech settings.'); },
    });
  }

  async function stopBasketSpeech() {
    await Speech.stop();
    setBasketSpeaking(false);
    setBasketSpeechPaused(false);
  }

  async function toggleBasketSpeechPause() {
    if (basketSpeechPaused) { await Speech.resume(); setBasketSpeechPaused(false); }
    else { await Speech.pause(); setBasketSpeechPaused(true); }
  }

  async function checkoutFromDrawer() {
    if (!selectedShop || cart.length === 0 || placing) return;
    if (fulfillment === 'DELIVERY' && !selectedShop.delivery_enabled) {
      Alert.alert('Pickup Only', `${selectedShop.name} supports Self Pickup only.`);
      return;
    }
    setPlacing(true);
    try {
      const checkoutFingerprint = `${selectedShop.id}:${basketFingerprint}:${fulfillment}:${firebaseReady ? fbPayMethod : paymentMethod}`;
      if (firebaseReady && authUser) {
        const fbStore = firebaseStores.find((s) => s.id === selectedShop.id);
        if (!fbStore) throw new Error('Selected store is still syncing. Please retry.');
        const created = await createMobileFirebaseOrder(authUser, fbStore, {
          items: cart.map((c) => ({ productId: c.product.id, quantity: c.quantity })),
          fulfillmentType: fulfillment,
          paymentMethod: fbPayMethod,
          deliveryAddress: customer?.delivery_address || authUser.deliveryAddress || 'Neighbourhood Pickup',
          customerNote: '',
          idempotencyKey: makeMobileCheckoutKey('mob_basket', checkoutFingerprint),
        });
        rotateMobileCheckoutKey('mob_basket', checkoutFingerprint);
        setCartItems([]);
        setBasketOpen(false);
        Alert.alert(
          'Order Submitted for Store Review',
          `Order ${created.order_number} sent to ${created.shop_name} (${formatPaise(created.total_paise)}).\n\nPayment status: UNPAID until shopkeeper verification.`
        );
        router.push('/(tabs)/orders');
        return;
      }

      const res = await apiFetch<{ order: Order }>(apiUrl, '/api/orders', {
        method: 'POST',
        role: 'CUSTOMER',
        body: JSON.stringify({
          shopId: selectedShop.id,
          items: cart.map((c) => ({ productId: c.product.id, quantity: c.quantity })),
          fulfillmentType: fulfillment,
          paymentMethod,
          source: 'MANUAL',
          deliveryAddress: customer?.delivery_address || 'Flat 302, Green Park Residency',
          idempotencyKey: `mob_basket_${Date.now()}`,
        }),
      });
      setCartItems([]);
      setBasketOpen(false);
      await refreshAll();
      Alert.alert('Order Sent!', `Order ${res.order.order_number} sent to ${res.order.shop_name} (${formatPaise(res.order.total_paise)}).`);
      router.push('/(tabs)/orders');
    } catch (e) {
      Alert.alert('Checkout Failed', e instanceof Error ? e.message : 'Could not place order');
    } finally {
      setPlacing(false);
    }
  }

  return (
    <View style={styles.screen}>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={[styles.content, cart.length > 0 && { paddingBottom: 100 }]}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void refreshAll()} />}
      >
        {/* Warm Storefront Hero Card with Bundled Kirana Photography */}
        <View style={styles.heroCard}>
          <Image source={require('../../assets/kirana-hero.jpg')} style={styles.heroImage} />
          <View style={styles.heroBody}>
            {selectedShop && (
              <View style={styles.rowBetween}>
                <Text style={styles.heroShopTag}>
                  {selectedShop.name} · ~{selectedShop.prep_time_minutes} min
                </Text>
                <Text style={styles.openPill}>Open</Text>
              </View>
            )}
            <Text style={styles.heroTitle}>
              Namaste {customer?.display_name?.split(' ')[0] || 'friend'}, bolkar ration mangwayein
            </Text>
            <Text style={styles.metaText}>
              Speak in 7 Indian languages + Hinglish. Live store prices &amp; verified checkout.
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
              <View style={{ flex: 1 }}>
                <SpringActionButton
                  label="Speak order now"
                  color={COLORS.customer}
                  onPress={() => router.push('/(tabs)/speak')}
                />
              </View>
              {cart.length > 0 && (
                <Pressable style={styles.openBasketBtn} onPress={() => setBasketOpen(true)}>
                  <ShoppingBag size={16} color={COLORS.customer} />
                  <Text style={styles.openBasketText}>{formatPaise(totalCartPaise)}</Text>
                </Pressable>
              )}
            </View>
          </View>
        </View>

        <DisconnectedBanner
          error={error}
          errorDetails={errorDetails}
          apiUrl={apiUrl}
          accentColor={COLORS.customer}
          onRetry={() => void refreshAll()}
        />

        {/* Editorial Market Promotional Strip */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.promoRow}>
          {PROMO_CARDS.map((p) => (
            <Pressable
              key={p.id}
              style={[styles.promoCard, { backgroundColor: p.bg }]}
              onPress={() => {
                if (categories.includes(p.category)) setSelectedCategory(p.category);
              }}
            >
              <Image source={p.img} style={styles.promoImg} />
              <View style={styles.promoCopy}>
                <Text style={styles.promoEyebrow}>{p.tag}</Text>
                <Text style={styles.promoTitle}>{p.title}</Text>
                <Text style={styles.promoSub}>{p.sub}</Text>
              </View>
            </Pressable>
          ))}
        </ScrollView>

        {/* Indian Retail Signboard Store Discovery */}
        <Text style={styles.sectionTitle}>Neighbourhood Dukaans</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.storeRow}>
          {shops.map((s) => {
            const active = s.id === selectedShopId;
            const theme = shopSignboardStyle(s.id, s.name);
            return (
              <Pressable
                key={s.id}
                onPress={() => void selectShop(s.id)}
                style={[styles.signboardCard, active && styles.signboardActive]}
              >
                <View style={[styles.signboardHead, { backgroundColor: theme.bg, borderBottomColor: COLORS.brass }]}>
                  <Text style={styles.signboardBadge}>{theme.badge}</Text>
                  <Text style={styles.signboardTitle}>{s.name}</Text>
                </View>
                <View style={styles.signboardFoot}>
                  <Text style={styles.metaText} numberOfLines={1}>{s.address}</Text>
                  <Text style={styles.metaText}>
                    ~{s.prep_time_minutes} min · {s.delivery_enabled ? 'Pickup & Delivery' : 'Pickup only'}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Visual Aisle Category Filter */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.aisleRow}>
          {categories.map((cat) => {
            const active = selectedCategory === cat;
            const cnt = cat === 'All' ? products.length : catCounts.get(cat) ?? 0;
            return (
              <Pressable
                key={cat}
                style={[styles.aisleChip, active && styles.aisleChipActive]}
                onPress={() => setSelectedCategory(cat)}
              >
                <Text style={[styles.aisleChipText, active && styles.aisleChipTextActive]}>
                  {cat} ({cnt})
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <TextInput
          style={styles.searchInput}
          placeholder="Search rice, atta, chini, साखर, तांदूळ..."
          placeholderTextColor={COLORS.inkMuted}
          value={search}
          onChangeText={setSearch}
        />

        <Text style={styles.sectionTitle}>Store Shelf ({filtered.length})</Text>
        {filtered.map((prod) => {
          const qty = cartMap.get(prod.id) ?? 0;
          const out = !prod.is_available || prod.available_quantity <= 0;
          const atLimit = qty >= prod.available_quantity;
          return (
            <View key={prod.id} style={styles.card}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <View style={styles.rowGap}>
                    <Text style={styles.categoryTag}>{prod.category}</Text>
                    {out ? (
                      <Text style={styles.outTag}>Out of stock</Text>
                    ) : prod.is_low_stock ? (
                      <Text style={styles.lowTag}>Few left ({prod.available_quantity} {prod.unit})</Text>
                    ) : (
                      <Text style={styles.metaText}>{prod.available_quantity} {prod.unit} avail</Text>
                    )}
                  </View>
                  <Text style={[styles.cardTitle, { marginTop: 4 }]}>{prod.name}</Text>
                  <Text style={styles.metaText}>{prod.local_name}</Text>
                </View>
                <Text style={styles.priceText}>
                  {formatPaise(prod.price_paise)}/{prod.unit}
                </Text>
              </View>

              <View style={[styles.rowBetween, { marginTop: 10 }]}>
                <Text style={styles.metaText}>
                  {qty > 0 ? `In basket: ${formatPaise(Math.round(qty * prod.price_paise))}` : 'Live shelf price'}
                </Text>
                {qty === 0 ? (
                  <Pressable
                    disabled={out}
                    onPress={() => updateCart(prod, 1)}
                    style={[styles.addBtn, out && { opacity: 0.4 }]}
                  >
                    <Plus size={14} color={COLORS.customer} />
                    <Text style={styles.addBtnText}>{out ? 'Out' : 'Add'}</Text>
                  </Pressable>
                ) : (
                  <View style={styles.stepper}>
                    <Pressable onPress={() => updateCart(prod, -1)} style={styles.stepBtn}>
                      <Minus size={14} color={COLORS.ink} />
                    </Pressable>
                    <Text style={styles.stepQty}>{qty} {prod.unit}</Text>
                    <Pressable
                      disabled={atLimit}
                      onPress={() => updateCart(prod, 1)}
                      style={[styles.stepBtn, atLimit && { opacity: 0.35 }]}
                    >
                      <Plus size={14} color={COLORS.ink} />
                    </Pressable>
                  </View>
                )}
              </View>
            </View>
          );
        })}
      </ScrollView>

      {/* Sticky Floating Basket Bar */}
      {cart.length > 0 && !basketOpen && (
        <View style={styles.floatingBar}>
          <Pressable style={styles.floatingInfo} onPress={() => setBasketOpen(true)}>
            <View style={styles.floatingBadge}>
              <ShoppingBag size={14} color="#FFFFFF" />
              <Text style={styles.floatingBadgeText}>{totalCartUnits}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.floatingTotal} numberOfLines={1}>
                {formatPaise(totalCartPaise)} · View Basket
              </Text>
              <Text style={styles.floatingSub} numberOfLines={1}>
                {selectedShop?.name ?? 'Kirana store'} · Tap to edit
              </Text>
            </View>
          </Pressable>
          <Pressable style={styles.floatingCta} onPress={() => setBasketOpen(true)}>
            <Text style={styles.floatingCtaText}>Checkout</Text>
          </Pressable>
        </View>
      )}

      {/* Rich Native Bottom-Sheet Basket Drawer */}
      <Modal visible={basketOpen} transparent animationType="slide" onRequestClose={() => setBasketOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.drawerSheet}>
            <View style={styles.rowBetween}>
              <View>
                <Text style={styles.drawerTitle}>Your Grocery Basket ({cart.length})</Text>
                <Text style={styles.metaText}>{selectedShop?.name}</Text>
              </View>
              <Pressable style={styles.closeBtn} onPress={() => setBasketOpen(false)}>
                <X size={18} color={COLORS.ink} />
              </Pressable>
            </View>

            {cart.length > 0 && (
              <View style={{ gap: 5 }}>
                <View style={styles.rowGap}>
                  <Pressable accessibilityRole="button" accessibilityLabel="Listen to my basket" style={[styles.voiceBasketBtn, { flex: 1 }]} onPress={() => void speakBasketSummary()}>
                    <Volume2 size={16} color={COLORS.customer} />
                    <Text style={styles.voiceBasketText}>{basketSpeaking && !basketSpeechPaused ? 'Replay basket' : 'Listen to my basket'}</Text>
                  </Pressable>
                  {basketSpeaking && (
                    <>
                      <Pressable accessibilityRole="button" accessibilityLabel={basketSpeechPaused ? 'Resume basket speech' : 'Pause basket speech'} style={styles.voiceControlBtn} onPress={() => void toggleBasketSpeechPause()}>
                        {basketSpeechPaused ? <Play size={16} color={COLORS.customer} /> : <Pause size={16} color={COLORS.customer} />}
                      </Pressable>
                      <Pressable accessibilityRole="button" accessibilityLabel="Stop basket speech" style={styles.voiceControlBtn} onPress={() => void stopBasketSpeech()}>
                        <Square size={15} color={COLORS.danger} />
                      </Pressable>
                    </>
                  )}
                </View>
                {basketSpeechNote ? <Text accessibilityLiveRegion="polite" style={styles.metaText}>{basketSpeechNote}</Text> : null}
              </View>
            )}

            <ScrollView style={{ maxHeight: 280 }} contentContainerStyle={{ gap: 8 }}>
              {cart.map(({ product, quantity }) => (
                <View key={product.id} style={styles.drawerItem}>
                  <View style={styles.rowBetween}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.cardTitle}>{product.name}</Text>
                      <Text style={styles.metaText}>
                        {product.local_name} · {formatPaise(product.price_paise)}/{product.unit}
                      </Text>
                    </View>
                    <Text style={styles.priceText}>{formatPaise(Math.round(quantity * product.price_paise))}</Text>
                  </View>
                  <View style={[styles.rowBetween, { marginTop: 6 }]}>
                    <View style={styles.stepper}>
                      <Pressable onPress={() => updateCart(product, -1)} style={styles.stepBtn}>
                        <Minus size={14} color={COLORS.ink} />
                      </Pressable>
                      <Text style={styles.stepQty}>{quantity} {product.unit}</Text>
                      <Pressable
                        disabled={quantity >= product.available_quantity}
                        onPress={() => updateCart(product, 1)}
                        style={styles.stepBtn}
                      >
                        <Plus size={14} color={COLORS.ink} />
                      </Pressable>
                    </View>
                    <Pressable style={styles.removeBtn} onPress={() => removeFromCart(product.id)}>
                      <Trash2 size={14} color={COLORS.danger} />
                      <Text style={{ color: COLORS.danger, fontSize: 12, fontWeight: '700' }}>Remove</Text>
                    </Pressable>
                  </View>
                </View>
              ))}
            </ScrollView>

            <View style={{ gap: 8 }}>
              <View style={styles.rowGap}>
                <Pressable
                  style={[styles.modeChip, fulfillment === 'PICKUP' && styles.modeChipActive]}
                  onPress={() => setFulfillment('PICKUP')}
                >
                  <Store size={14} color={fulfillment === 'PICKUP' ? '#FFFFFF' : COLORS.ink} />
                  <Text style={[styles.modeText, fulfillment === 'PICKUP' && { color: '#FFFFFF' }]}>Self Pickup</Text>
                </Pressable>
                <Pressable
                  disabled={!selectedShop?.delivery_enabled}
                  style={[
                    styles.modeChip,
                    fulfillment === 'DELIVERY' && styles.modeChipActive,
                    !selectedShop?.delivery_enabled && { opacity: 0.4 },
                  ]}
                  onPress={() => setFulfillment('DELIVERY')}
                >
                  <Truck size={14} color={fulfillment === 'DELIVERY' ? '#FFFFFF' : COLORS.ink} />
                  <Text style={[styles.modeText, fulfillment === 'DELIVERY' && { color: '#FFFFFF' }]}>Home Delivery</Text>
                </Pressable>
              </View>

              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
                {firebaseReady
                  ? (
                      [
                        { id: 'PAY_AT_PICKUP', label: 'Pay at Pickup' },
                        { id: 'CASH_ON_DELIVERY', label: 'Cash on Delivery' },
                        { id: 'UPI', label: 'UPI (Manual Verify)' },
                        { id: 'UDHAAR', label: 'Udhaar / Khata' },
                      ] as const
                    ).map((pm) => (
                      <Pressable
                        key={pm.id}
                        style={[styles.modeChip, fbPayMethod === pm.id && styles.modeChipActive]}
                        onPress={() => setFbPayMethod(pm.id)}
                      >
                        <Text style={[styles.modeText, fbPayMethod === pm.id && { color: '#FFFFFF' }]}>
                          {pm.label}
                        </Text>
                      </Pressable>
                    ))
                  : ['Pay at Pickup (Demo)', 'Cash on Delivery (Demo)', 'UPI Marked Paid (Demo)', 'Udhaar / Khata (Demo)'].map((pm) => (
                      <Pressable
                        key={pm}
                        style={[styles.modeChip, paymentMethod === pm && styles.modeChipActive]}
                        onPress={() => setPaymentMethod(pm)}
                      >
                        <Text style={[styles.modeText, paymentMethod === pm && { color: '#FFFFFF' }]}>
                          {pm.replace(' (Demo)', '')}
                        </Text>
                      </Pressable>
                    ))}
              </ScrollView>

              <View style={styles.totalRow}>
                <Text style={styles.cardTitle}>Estimated total</Text>
                <Text style={styles.drawerTotal}>{formatPaise(estimatedBasketTotalPaise)}</Text>
              </View>
              <Text style={styles.metaText}>
                Subtotal {formatPaise(totalCartPaise)}{fulfillment === 'DELIVERY' ? ` · delivery estimate ${formatPaise(deliveryChargeEstimatePaise)}` : ''}. Final price is confirmed by the store.
              </Text>

              <Pressable
                style={[styles.primaryBtn, { backgroundColor: COLORS.customer }]}
                disabled={placing}
                onPress={() => void checkoutFromDrawer()}
              >
                <Check size={16} color="#FFFFFF" />
                <Text style={styles.primaryBtnText}>
                  {placing ? 'Checking price and stock…' : `Confirm & Send Order (${formatPaise(estimatedBasketTotalPaise)})`}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.canvas },
  content: { padding: SPACING.md, gap: SPACING.sm, paddingBottom: 32 },
  heroCard: { backgroundColor: COLORS.surface, borderRadius: RADIUS.lg, overflow: 'hidden', borderWidth: 1, borderColor: COLORS.border },
  heroImage: { width: '100%', height: 150, resizeMode: 'cover' },
  heroBody: { padding: SPACING.md, gap: 8 },
  heroShopTag: { fontSize: 12, fontWeight: '700', color: COLORS.shop },
  openPill: { fontSize: 11, fontWeight: '800', color: COLORS.success, backgroundColor: COLORS.successSoft, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 99 },
  heroTitle: { fontSize: 21, fontWeight: '800', color: COLORS.ink },
  openBasketBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1.5, borderColor: COLORS.customer, backgroundColor: COLORS.customerSoft, paddingHorizontal: 12, borderRadius: RADIUS.sm, justifyContent: 'center' },
  openBasketText: { color: COLORS.customer, fontWeight: '800', fontSize: 13 },
  promoRow: { gap: 10 },
  promoCard: { width: 270, borderRadius: RADIUS.md, overflow: 'hidden' },
  promoImg: { width: '100%', height: 110, resizeMode: 'cover' },
  promoCopy: { padding: 12, gap: 3 },
  promoEyebrow: { fontSize: 10, fontWeight: '700', color: '#F6D899', textTransform: 'uppercase' },
  promoTitle: { fontSize: 14, fontWeight: '800', color: '#FFFFFF' },
  promoSub: { fontSize: 12, color: 'rgba(255,255,255,0.82)' },
  signboardCard: { width: 240, borderRadius: RADIUS.md, overflow: 'hidden', borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.surface },
  signboardActive: { borderColor: COLORS.customer, borderWidth: 2 },
  signboardHead: { padding: 10, borderBottomWidth: 3 },
  signboardBadge: { fontSize: 10, fontWeight: '700', color: '#F6D899', textTransform: 'uppercase' },
  signboardTitle: { fontSize: 14, fontWeight: '800', color: '#FFFFFF', marginTop: 2 },
  signboardFoot: { padding: 10, gap: 3 },
  aisleRow: { gap: 8, paddingVertical: 2 },
  aisleChip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 99, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.surface },
  aisleChipActive: { backgroundColor: COLORS.ink, borderColor: COLORS.ink },
  aisleChipText: { fontSize: 12, fontWeight: '700', color: COLORS.ink },
  aisleChipTextActive: { color: '#FFFFFF' },
  dukaanHeader: { borderRadius: RADIUS.lg, padding: SPACING.md, borderBottomWidth: 4, gap: 12 },
  dukaanThumb: { width: 84, height: 84, borderRadius: RADIUS.md, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.35)' },
  badgePill: { alignSelf: 'flex-start', backgroundColor: 'rgba(255,255,255,0.18)', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 99 },
  badgePillText: { color: '#F6D899', fontSize: 11, fontWeight: '700' },
  bannerTitle: { color: '#FFFFFF', fontSize: 19, fontWeight: '800' },
  bannerSub: { color: 'rgba(255,255,255,0.9)', fontSize: 13 },
  bannerMeta: { color: 'rgba(255,255,255,0.8)', fontSize: 12 },
  quickActionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  quickPill: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(255,255,255,0.16)', paddingHorizontal: 11, paddingVertical: 7, borderRadius: RADIUS.sm },
  quickPillText: { color: '#FFFFFF', fontWeight: '700', fontSize: 12 },
  barTrack: { height: 7, backgroundColor: COLORS.well, borderRadius: 99, overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: COLORS.shop, borderRadius: 99 },
  primaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 13, borderRadius: RADIUS.sm },
  primaryBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: COLORS.ink, marginTop: 4 },
  storeRow: { gap: 10 },
  searchInput: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.sm, paddingHorizontal: 14, paddingVertical: 11, fontSize: 14, color: COLORS.ink },
  card: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.md, padding: 14 },
  alertCard: { backgroundColor: COLORS.warningSoft, borderRadius: RADIUS.md, padding: 14, gap: 4 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: COLORS.ink },
  metaText: { fontSize: 12.5, color: COLORS.inkMuted },
  priceText: { fontSize: 15, fontWeight: '800', color: COLORS.ink },
  categoryTag: { fontSize: 11, fontWeight: '700', color: COLORS.inkMuted, backgroundColor: COLORS.well, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  lowTag: { fontSize: 11, fontWeight: '700', color: COLORS.warning, backgroundColor: COLORS.warningSoft, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  outTag: { fontSize: 11, fontWeight: '700', color: COLORS.danger, backgroundColor: COLORS.dangerSoft, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1.5, borderColor: COLORS.customer, backgroundColor: COLORS.customerSoft, borderRadius: 8, paddingHorizontal: 13, paddingVertical: 7 },
  addBtnText: { color: COLORS.customer, fontWeight: '800', fontSize: 13 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: COLORS.customerSoft, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5, borderWidth: 1, borderColor: COLORS.customer },
  stepBtn: { padding: 4 },
  stepQty: { fontWeight: '800', color: COLORS.ink, minWidth: 46, textAlign: 'center', fontSize: 13 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  kpiRow: { flexDirection: 'row', gap: 8 },
  kpiCard: { flex: 1, backgroundColor: COLORS.surface, borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border, padding: 11 },
  kpiLabel: { fontSize: 11, color: COLORS.inkMuted, fontWeight: '600' },
  kpiValue: { fontSize: 16, fontWeight: '800', color: COLORS.ink, marginTop: 2 },
  errorBox: { backgroundColor: COLORS.dangerSoft, color: COLORS.danger, padding: 12, borderRadius: RADIUS.sm, fontSize: 13 },
  offlineBanner: { backgroundColor: COLORS.dangerSoft, borderWidth: 1, borderColor: COLORS.danger, borderRadius: RADIUS.md, padding: 13, gap: 6 },
  offlineTitle: { fontSize: 14, fontWeight: '800', color: COLORS.danger },
  offlineMsg: { fontSize: 12.5, color: COLORS.ink, lineHeight: 18 },
  offlineUrl: { fontSize: 12, fontWeight: '700', color: COLORS.inkMuted },
  offlineBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1.5, borderRadius: 8, paddingHorizontal: 11, paddingVertical: 6, backgroundColor: COLORS.surface },
  offlineBtnText: { fontSize: 12.5, fontWeight: '700' },
  techToggle: { fontSize: 11.5, fontWeight: '700', color: COLORS.inkMuted, textDecorationLine: 'underline', marginTop: 2 },
  techBox: { fontSize: 11, color: COLORS.inkMuted, backgroundColor: COLORS.surface, padding: 8, borderRadius: 6 },
  floatingBar: { position: 'absolute', bottom: 10, left: 12, right: 12, backgroundColor: '#1C1915', borderRadius: RADIUS.md, padding: 10, flexDirection: 'row', alignItems: 'center', gap: 10, elevation: 6 },
  floatingInfo: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  floatingBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: COLORS.customer, paddingHorizontal: 8, paddingVertical: 5, borderRadius: 8 },
  floatingBadgeText: { color: '#FFFFFF', fontWeight: '800', fontSize: 12 },
  floatingTotal: { color: '#FFFFFF', fontWeight: '800', fontSize: 14 },
  floatingSub: { color: 'rgba(255,255,255,0.75)', fontSize: 11 },
  floatingCta: { backgroundColor: '#F6D899', paddingHorizontal: 14, paddingVertical: 9, borderRadius: 8 },
  floatingCtaText: { color: '#1C1915', fontWeight: '800', fontSize: 13 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(28,25,21,0.55)', justifyContent: 'flex-end' },
  drawerSheet: { backgroundColor: COLORS.surface, borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: SPACING.md, gap: 12 },
  drawerTitle: { fontSize: 18, fontWeight: '800', color: COLORS.ink },
  voiceBasketBtn: { minHeight: 44, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: COLORS.customer, backgroundColor: COLORS.customerSoft, borderRadius: RADIUS.sm, paddingHorizontal: 12 },
  voiceBasketText: { color: COLORS.customer, fontWeight: '800', fontSize: 13 },
  voiceControlBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.canvas, borderRadius: RADIUS.sm },
  closeBtn: { padding: 6, backgroundColor: COLORS.well, borderRadius: 99 },
  drawerItem: { backgroundColor: COLORS.canvas, borderRadius: RADIUS.sm, padding: 10, borderWidth: 1, borderColor: COLORS.border },
  removeBtn: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  modeChip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 11, paddingVertical: 8, borderRadius: 99, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.canvas },
  modeChipActive: { backgroundColor: COLORS.ink, borderColor: COLORS.ink },
  modeText: { fontSize: 12, fontWeight: '700', color: COLORS.ink },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: COLORS.well, padding: 10, borderRadius: RADIUS.sm },
  drawerTotal: { fontSize: 19, fontWeight: '800', color: COLORS.ink },
});
