import { useState } from 'react';
import { ScrollView, View, Text, Pressable, Modal, Alert, StyleSheet } from 'react-native';
import { TextInput } from '../../src/components/TextInput';
import { Plus, Minus, ReceiptText, X, Pencil, Search } from 'lucide-react-native';
import { useBolKirana } from '../../src/store';
import { apiFetch, formatPaise, type Order, type Product } from '../../src/api';
import {
  addMobileFirebaseProduct,
  updateMobileFirebaseProduct,
  customerReplyMobileReceipt,
  type MobileFirebaseOrder,
} from '../../src/firebaseService';
import { OrderWorkflowModal } from '../../src/components/OrderWorkflowModal';
import { COLORS, RADIUS, SPACING } from '../../src/theme';

const STEPS = ['Placed', 'Confirmed', 'Packing', 'Ready', 'Done'];

function stepIndex(status: string): number {
  switch (status) {
    case 'PENDING':
    case 'PENDING_STORE_REVIEW':
      return 0;
    case 'ACCEPTED':
    case 'AWAITING_CUSTOMER_CONFIRMATION':
    case 'CONFIRMED':
      return 1;
    case 'PREPARING':
    case 'PACKING':
      return 2;
    case 'READY_FOR_PICKUP':
    case 'READY':
    case 'OUT_FOR_DELIVERY':
      return 3;
    case 'COMPLETED':
      return 4;
    default:
      return -1;
  }
}

export default function OrdersOrStockScreen() {
  const {
    firebaseReady,
    authUser,
    apiUrl,
    role,
    shopkeeperShopId,
    customerOrders,
    firebaseOrders,
    shopProducts,
    refreshAll,
  } = useBolKirana();

  // Shopkeeper state
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [newName, setNewName] = useState('');
  const [newLocal, setNewLocal] = useState('');
  const [newUnit, setNewUnit] = useState('kg');
  const [newPrice, setNewPrice] = useState('');
  const [newStock, setNewStock] = useState('20');
  const [editProd, setEditProd] = useState<Product | null>(null);
  const [editPriceInr, setEditPriceInr] = useState('');

  // Customer receipt modal state
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);
  const [selectedFbOrder, setSelectedFbOrder] = useState<MobileFirebaseOrder | null>(null);

  if (role === 'SHOPKEEPER') {
    async function adjust(product: Product, action: 'ADD' | 'SUBTRACT', qty: number) {
      try {
        if (firebaseReady) {
          const nextStock =
            action === 'ADD'
              ? Number((product.stock_quantity + qty).toFixed(2))
              : Math.max(0, Number((product.stock_quantity - qty).toFixed(2)));
          await updateMobileFirebaseProduct(product.id, { stockQuantity: nextStock });
          return;
        }
        await apiFetch(apiUrl, `/api/products/${product.id}/stock-adjustments`, {
          method: 'POST',
          role: 'SHOPKEEPER',
          body: JSON.stringify({ action, quantity: qty, note: 'Mobile counter adjustment' }),
        });
        await refreshAll();
      } catch (e) {
        Alert.alert('Stock error', e instanceof Error ? e.message : 'Failed');
      }
    }

    async function handleAddProduct() {
      if (!newName.trim() || !Number(newPrice)) {
        Alert.alert('Missing Fields', 'Enter product name and price.');
        return;
      }
      try {
        if (firebaseReady && authUser) {
          await addMobileFirebaseProduct(authUser, {
            name: newName.trim(),
            localName: (newLocal || newName).trim(),
            category: 'Staples',
            unit: newUnit.trim() || 'kg',
            priceInr: Number(newPrice),
            stockQuantity: Number(newStock) || 10,
          });
          setNewName('');
          setNewLocal('');
          setNewPrice('');
          setShowAdd(false);
          return;
        }
        await apiFetch(apiUrl, `/api/shops/${shopkeeperShopId}/products`, {
          method: 'POST',
          role: 'SHOPKEEPER',
          body: JSON.stringify({
            name: newName.trim(),
            local_name: (newLocal || newName).trim(),
            unit: newUnit.trim() || 'kg',
            price_inr: Number(newPrice),
            stock_quantity: Number(newStock) || 10,
          }),
        });
        setNewName('');
        setNewLocal('');
        setNewPrice('');
        setShowAdd(false);
        await refreshAll();
      } catch (e) {
        Alert.alert('Add failed', e instanceof Error ? e.message : 'Error');
      }
    }

    async function handleSavePrice() {
      if (!editProd || !Number(editPriceInr)) return;
      try {
        if (firebaseReady) {
          await updateMobileFirebaseProduct(editProd.id, {
            pricePaise: Math.round(Number(editPriceInr) * 100),
          });
          setEditProd(null);
          return;
        }
        await apiFetch(apiUrl, `/api/products/${editProd.id}`, {
          method: 'PATCH',
          role: 'SHOPKEEPER',
          body: JSON.stringify({ price_inr: Number(editPriceInr) }),
        });
        setEditProd(null);
        await refreshAll();
      } catch (e) {
        Alert.alert('Update failed', e instanceof Error ? e.message : 'Error');
      }
    }

    const filtered = shopProducts.filter(
      (p) =>
        !search.trim() ||
        p.name.toLowerCase().includes(search.toLowerCase()) ||
        p.local_name.toLowerCase().includes(search.toLowerCase())
    );

    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>Inventory Ledger ({filtered.length})</Text>
          <Pressable style={styles.addProdBtn} onPress={() => setShowAdd((v) => !v)}>
            <Plus size={14} color="#FFFFFF" />
            <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 12 }}>Add item</Text>
          </Pressable>
        </View>

        {showAdd && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Add New Store Product</Text>
            <TextInput style={styles.input} placeholder="Product name (e.g. Poha)" value={newName} onChangeText={setNewName} />
            <TextInput style={styles.input} placeholder="Local name (e.g. पोहे)" value={newLocal} onChangeText={setNewLocal} />
            <View style={styles.rowGap}>
              <TextInput style={[styles.input, { flex: 1 }]} placeholder="Unit (kg/packet)" value={newUnit} onChangeText={setNewUnit} />
              <TextInput style={[styles.input, { flex: 1 }]} placeholder="Price ₹" keyboardType="numeric" value={newPrice} onChangeText={setNewPrice} />
              <TextInput style={[styles.input, { flex: 1 }]} placeholder="Stock" keyboardType="numeric" value={newStock} onChangeText={setNewStock} />
            </View>
            <Pressable style={styles.saveShopBtn} onPress={() => void handleAddProduct()}>
              <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>Save to shelf</Text>
            </Pressable>
          </View>
        )}

        <View style={styles.searchWrap}>
          <Search size={15} color={COLORS.inkMuted} />
          <TextInput
            style={{ flex: 1, fontSize: 14, color: COLORS.ink }}
            placeholder="Search stock items..."
            placeholderTextColor={COLORS.inkMuted}
            value={search}
            onChangeText={setSearch}
          />
        </View>

        {filtered.map((p) => (
          <View key={p.id} style={styles.card}>
            <View style={styles.rowBetween}>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTitle}>{p.name}</Text>
                <Text style={styles.metaText}>{p.local_name}</Text>
              </View>
              <Text style={styles.priceText}>{formatPaise(p.price_paise)}/{p.unit}</Text>
            </View>
            <View style={[styles.rowBetween, { marginTop: 8 }]}>
              <Text style={styles.metaText}>
                Avail: {p.available_quantity} {p.unit} (Res {p.reserved_quantity})
              </Text>
              <View style={styles.rowGap}>
                <Pressable
                  style={styles.stepBtn}
                  onPress={() => {
                    setEditProd(p);
                    setEditPriceInr(String(p.price_paise / 100));
                  }}
                >
                  <Pencil size={13} color={COLORS.ink} />
                </Pressable>
                <Pressable style={styles.stepBtn} onPress={() => void adjust(p, 'SUBTRACT', 1)}>
                  <Minus size={14} color={COLORS.ink} />
                  <Text style={styles.stepText}>1</Text>
                </Pressable>
                <Pressable style={styles.stepBtn} onPress={() => void adjust(p, 'ADD', 5)}>
                  <Plus size={14} color={COLORS.shop} />
                  <Text style={[styles.stepText, { color: COLORS.shop }]}>5</Text>
                </Pressable>
              </View>
            </View>
          </View>
        ))}

        <Modal visible={Boolean(editProd)} transparent animationType="fade" onRequestClose={() => setEditProd(null)}>
          <View style={styles.modalBackdrop}>
            <View style={styles.modalCard}>
              <Text style={styles.cardTitle}>Update Price — {editProd?.name}</Text>
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                value={editPriceInr}
                onChangeText={setEditPriceInr}
                placeholder="Price in ₹"
              />
              <View style={styles.rowGap}>
                <Pressable style={[styles.saveShopBtn, { flex: 1 }]} onPress={() => void handleSavePrice()}>
                  <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>Save price</Text>
                </Pressable>
                <Pressable style={styles.stepBtn} onPress={() => setEditProd(null)}>
                  <Text style={styles.stepText}>Cancel</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>
        {/* Firebase Interactive Order Workflow, Receipt Reply & Payment Modal */}
      <OrderWorkflowModal
        visible={Boolean(selectedFbOrder)}
        order={selectedFbOrder ? firebaseOrders.find((f) => f.id === selectedFbOrder.id) ?? selectedFbOrder : null}
        authUser={authUser}
        onClose={() => setSelectedFbOrder(null)}
      />
    </ScrollView>
    );
  }

  async function cancelOrder(orderId: string, orderNum: string) {
    Alert.alert('Cancel Order?', `Cancel pending order ${orderNum}?`, [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Cancel Order',
        style: 'destructive',
        onPress: async () => {
          try {
            if (firebaseReady && authUser) {
              const firebaseOrder = firebaseOrders.find((order) => order.id === orderId);
              if (!firebaseOrder) throw new Error('Order is still syncing. Refresh and try again.');
              await customerReplyMobileReceipt(authUser, firebaseOrder, 'CANCEL_ORDER', 'Cancelled in the mobile app.');
            } else {
              await apiFetch(apiUrl, `/api/orders/${orderId}/status`, {
                method: 'PATCH', role: 'CUSTOMER',
                body: JSON.stringify({ status: 'CANCELLED', note: 'Cancelled on mobile app' }),
              });
            }
            await refreshAll();
          } catch (error) {
            Alert.alert('Could not cancel order', error instanceof Error ? error.message : 'Please retry.');
          }
        },
      },
    ]);
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.sectionTitle}>My Orders &amp; Live Tracking ({customerOrders.length})</Text>
      {customerOrders.map((ord) => {
        const curStep = stepIndex(ord.status);
        return (
          <View key={ord.id} style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>{ord.order_number}</Text>
              <Text style={styles.statusPill}>{ord.status.replace(/_/g, ' ')}</Text>
            </View>
            <Text style={styles.metaText}>{ord.shop_name} · {ord.fulfillment_type} · Source: {ord.source}</Text>

            {curStep >= 0 && (
              <View style={styles.trackerRow}>
                {STEPS.map((lbl, idx) => (
                  <View key={lbl} style={styles.trackerCol}>
                    <View style={[styles.trackerDot, curStep >= idx && styles.trackerDotDone]} />
                    <Text style={[styles.trackerLbl, curStep >= idx && styles.trackerLblDone]}>{lbl}</Text>
                  </View>
                ))}
              </View>
            )}

            {ord.items.map((it) => (
              <Text key={it.id} style={styles.itemLine}>
                • {it.product_name_snapshot} ({it.quantity} {it.unit_snapshot}) — {formatPaise(it.line_total_paise)}
              </Text>
            ))}

            <View style={[styles.rowBetween, { marginTop: 8 }]}>
              <Text style={styles.priceText}>{formatPaise(ord.total_paise)}</Text>
              <View style={styles.rowGap}>
                {(['PENDING', 'PENDING_STORE_REVIEW', 'AWAITING_CUSTOMER_CONFIRMATION', 'PROPOSAL_SENT'].includes(ord.status)) && (
                  <Pressable style={styles.cancelBtn} onPress={() => void cancelOrder(ord.id, ord.order_number)}>
                    <Text style={{ color: COLORS.danger, fontSize: 12, fontWeight: '700' }}>Cancel</Text>
                  </Pressable>
                )}
                <Pressable
                  style={styles.stepBtn}
                  onPress={() => {
                    if (firebaseReady) {
                      const found = firebaseOrders.find((f) => f.id === ord.id);
                      if (found) {
                        setSelectedFbOrder(found);
                        return;
                      }
                    }
                    setReceiptOrder(ord);
                  }}
                >
                  <ReceiptText size={13} color={COLORS.ink} />
                  <Text style={styles.stepText}>
                    {firebaseReady && ord.status === 'AWAITING_CUSTOMER_CONFIRMATION'
                      ? 'Review & Reply'
                      : 'Kirana Parchi'}
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>
        );
      })}

      {/* Kirana Parchi Digital Receipt Modal */}
      <Modal visible={Boolean(receiptOrder)} transparent animationType="fade" onRequestClose={() => setReceiptOrder(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>Kirana Parchi — {receiptOrder?.order_number}</Text>
              <Pressable onPress={() => setReceiptOrder(null)}>
                <X size={18} color={COLORS.ink} />
              </Pressable>
            </View>
            <Text style={styles.metaText}>{receiptOrder?.shop_name}</Text>
            <Text style={styles.metaText}>
              Status: {receiptOrder?.status.replace(/_/g, ' ')} · {receiptOrder?.payment_status}
            </Text>
            {receiptOrder?.items.map((it) => (
              <View key={it.id} style={styles.rowBetween}>
                <Text style={styles.itemLine}>
                  {it.product_name_snapshot} × {it.quantity} {it.unit_snapshot}
                </Text>
                <Text style={styles.itemLine}>{formatPaise(it.line_total_paise)}</Text>
              </View>
            ))}
            <View style={[styles.rowBetween, { borderTopWidth: 1, borderTopColor: COLORS.border, paddingTop: 8, marginTop: 4 }]}>
              <Text style={styles.cardTitle}>Total Bill</Text>
              <Text style={styles.priceText}>{receiptOrder ? formatPaise(receiptOrder.total_paise) : ''}</Text>
            </View>
            <Text style={styles.noticeSmall}>
              Hackathon demo receipt — no live payment gateway was charged.
            </Text>
          </View>
        </View>
      </Modal>
      {/* Firebase Interactive Order Workflow, Receipt Reply & Payment Modal */}
      <OrderWorkflowModal
        visible={Boolean(selectedFbOrder)}
        order={selectedFbOrder ? firebaseOrders.find((f) => f.id === selectedFbOrder.id) ?? selectedFbOrder : null}
        authUser={authUser}
        onClose={() => setSelectedFbOrder(null)}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.canvas },
  content: { padding: SPACING.md, gap: SPACING.sm, paddingBottom: 32 },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: COLORS.ink },
  card: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.md, padding: 14, gap: 6 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: COLORS.ink },
  metaText: { fontSize: 12.5, color: COLORS.inkMuted },
  priceText: { fontSize: 15, fontWeight: '800', color: COLORS.ink },
  itemLine: { fontSize: 13, color: COLORS.ink },
  statusPill: { fontSize: 11, fontWeight: '700', color: COLORS.shop, backgroundColor: COLORS.shopSoft, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  stepBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderColor: COLORS.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  stepText: { fontWeight: '700', fontSize: 12.5, color: COLORS.ink },
  cancelBtn: { borderWidth: 1, borderColor: COLORS.danger, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  addProdBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: COLORS.shop, borderRadius: 8, paddingHorizontal: 11, paddingVertical: 7 },
  saveShopBtn: { backgroundColor: COLORS.shop, borderRadius: RADIUS.sm, paddingVertical: 11, alignItems: 'center' },
  searchWrap: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.sm, paddingHorizontal: 12, paddingVertical: 8 },
  input: { backgroundColor: COLORS.canvas, borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.sm, paddingHorizontal: 11, paddingVertical: 9, fontSize: 14, color: COLORS.ink },
  trackerRow: { flexDirection: 'row', justifyContent: 'space-between', marginVertical: 6 },
  trackerCol: { alignItems: 'center', flex: 1, gap: 3 },
  trackerDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: COLORS.border },
  trackerDotDone: { backgroundColor: COLORS.shop },
  trackerLbl: { fontSize: 10, color: COLORS.inkMuted },
  trackerLblDone: { color: COLORS.shop, fontWeight: '700' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(28,25,21,0.55)', justifyContent: 'center', padding: 18 },
  modalCard: { backgroundColor: COLORS.surface, borderRadius: RADIUS.lg, padding: 18, gap: 8 },
  noticeSmall: { fontSize: 11, color: COLORS.inkMuted, backgroundColor: COLORS.well, padding: 8, borderRadius: 6 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
