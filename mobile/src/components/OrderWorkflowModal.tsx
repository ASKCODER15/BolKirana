import { useEffect, useState } from 'react';
import { Modal, ScrollView, View, Text, Pressable, Alert, StyleSheet } from 'react-native';
import { TextInput } from './TextInput';
import { X, CheckCircle2, ShieldCheck, AlertTriangle, Clock } from 'lucide-react-native';
import { formatPaise, type Order } from '../api';
import {
  subscribeMobileOrderAudit,
  shopkeeperProposeMobileOrder,
  shopkeeperRejectMobileOrder,
  customerReplyMobileReceipt,
  shopkeeperAdvanceMobileFulfillment,
  customerMarkMobileUpiSent,
  shopkeeperVerifyMobilePayment,
  type MobileFirebaseOrder,
  type MobileOrderEvent,
  type MobilePaymentRecord,
  type MobileReceipt,
} from '../firebaseService';
import type { MobileAuthProfile } from '../firebaseAuth';
import { COLORS, RADIUS, SPACING } from '../theme';

const UPI_PAYMENT_STATUSES = ['CONFIRMED', 'PREPARING', 'READY_FOR_PICKUP', 'OUT_FOR_DELIVERY', 'COMPLETED'];

function canCustomerReportUpi(order: MobileFirebaseOrder): boolean {
  return order.payment_method === 'UPI' && UPI_PAYMENT_STATUSES.includes(order.status);
}

function canShopkeeperVerifyPayment(order: MobileFirebaseOrder): boolean {
  if (order.payment_method === 'UPI') return UPI_PAYMENT_STATUSES.includes(order.status);
  if (order.payment_method === 'PAY_AT_PICKUP') return ['READY_FOR_PICKUP', 'COMPLETED'].includes(order.status);
  return order.payment_method === 'CASH_ON_DELIVERY' && order.status === 'COMPLETED';
}

export function OrderWorkflowModal({
  visible,
  order,
  authUser,
  onClose,
}: {
  visible: boolean;
  order: MobileFirebaseOrder | null;
  authUser: MobileAuthProfile | null;
  onClose: () => void;
}) {
  const [receipts, setReceipts] = useState<MobileReceipt[]>([]);
  const [payment, setPayment] = useState<MobilePaymentRecord | null>(null);
  const [events, setEvents] = useState<MobileOrderEvent[]>([]);
  const [draftItems, setDraftItems] = useState<Order['items']>([]);
  const [proposalNote, setProposalNote] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [replyNote, setReplyNote] = useState('');
  const [upiRef, setUpiRef] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible || !order) return;
    setDraftItems(order.items.map((it) => ({ ...it })));
    setProposalNote(order.proposal_note || '');
    setRejectReason('');
    setReplyNote('');
    return subscribeMobileOrderAudit(order.id, (b) => {
      setReceipts(b.receipts);
      setPayment(b.payment);
      setEvents(b.events);
    });
  }, [visible, order?.id, order?.revision_count]);

  async function advanceFulfillment(nextStatus: string) {
    if (!order || !authUser) return;
    setBusy(true);
    try {
      await shopkeeperAdvanceMobileFulfillment(authUser, order, nextStatus);
      onClose();
    } catch (error) {
      Alert.alert('Order was not updated', error instanceof Error ? error.message : 'Refresh the order and try again.');
    } finally {
      setBusy(false);
    }
  }

  if (!order || !authUser) return null;
  const isShop = authUser.role === 'SHOPKEEPER';
  const latestReceipt = receipts[0] ?? null;
  const payStatus = payment?.paymentStatus || order.payment_status;

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Kirana Parchi · {order.order_number}</Text>
              <Text style={styles.meta}>
                {order.shop_name} · {order.status.replace(/_/g, ' ')}
              </Text>
            </View>
            <Pressable style={styles.closeBtn} onPress={onClose}>
              <X size={18} color={COLORS.ink} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={{ gap: 10, paddingBottom: 24 }}>
            {order.proposal_note ? (
              <View style={styles.proposalBanner}>
                <AlertTriangle size={15} color={COLORS.warning} />
                <Text style={styles.proposalText}>Store note: {order.proposal_note}</Text>
              </View>
            ) : null}

            {/* Shopkeeper Proposal / Revision Editor */}
            {isShop && order.status === 'PENDING_STORE_REVIEW' ? (
              <View style={styles.box}>
                <Text style={styles.sectionTitle}>Review &amp; Revise Items</Text>
                {draftItems.map((it, idx) => (
                  <View key={`${it.id}_${idx}`} style={styles.revRow}>
                    <Text style={styles.itemTitle}>
                      {it.product_name_snapshot} ({it.unit_snapshot})
                    </Text>
                    <View style={styles.rowGap}>
                      <TextInput
                        style={[styles.input, { width: 72 }]}
                        keyboardType="decimal-pad"
                        value={String(it.quantity)}
                        onChangeText={(v) => {
                          const q = Math.max(0.5, Number(v) || 0.5);
                          setDraftItems((prev) =>
                            prev.map((r, i) =>
                              i === idx
                                ? { ...r, quantity: q, line_total_paise: Math.round(q * (r.unit_price_paise_snapshot || 0)) }
                                : r
                            )
                          );
                        }}
                      />
                      <TextInput
                        style={[styles.input, { width: 84 }]}
                        keyboardType="numeric"
                        value={String((it.unit_price_paise_snapshot || 0) / 100)}
                        onChangeText={(v) => {
                          const paise = Math.max(100, Math.round((Number(v) || 1) * 100));
                          setDraftItems((prev) =>
                            prev.map((r, i) =>
                              i === idx
                                ? { ...r, unit_price_paise_snapshot: paise, line_total_paise: Math.round(r.quantity * paise) }
                                : r
                            )
                          );
                        }}
                      />
                      <Text style={styles.price}>{formatPaise(it.line_total_paise)}</Text>
                    </View>
                  </View>
                ))}
                <TextInput
                  style={styles.input}
                  placeholder="Revision note for customer..."
                  value={proposalNote}
                  onChangeText={setProposalNote}
                />
                <Pressable
                  style={[styles.btn, { backgroundColor: COLORS.shop }]}
                  disabled={busy}
                  onPress={async () => {
                    setBusy(true);
                    try {
                      await shopkeeperProposeMobileOrder(authUser, order, {
                        mode: 'ACCEPT_AS_REQUESTED',
                        items: order.items,
                        deliveryChargePaise: order.delivery_charge_paise,
                        note: proposalNote || 'Accepted as requested.',
                      });
                      Alert.alert('Receipt Sent', 'Sent to customer for explicit confirmation.');
                      onClose();
                    } catch (e) {
                      Alert.alert('Error', e instanceof Error ? e.message : 'Failed');
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <Text style={styles.btnText}>Accept As Requested &amp; Send Receipt</Text>
                </Pressable>
                <Pressable
                  style={[styles.btn, { backgroundColor: COLORS.customer }]}
                  disabled={busy}
                  onPress={async () => {
                    setBusy(true);
                    try {
                      await shopkeeperProposeMobileOrder(authUser, order, {
                        mode: 'REVISE',
                        items: draftItems,
                        deliveryChargePaise: order.delivery_charge_paise,
                        note: proposalNote || 'Revised based on live stock.',
                      });
                      Alert.alert('Proposal Sent', 'Revised Kirana Parchi sent to customer.');
                      onClose();
                    } catch (e) {
                      Alert.alert('Error', e instanceof Error ? e.message : 'Failed');
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <Text style={styles.btnText}>Send Revised Proposal &amp; Receipt</Text>
                </Pressable>
                <View style={styles.rowGap}>
                  <TextInput
                    style={[styles.input, { flex: 1 }]}
                    placeholder="Rejection reason..."
                    value={rejectReason}
                    onChangeText={setRejectReason}
                  />
                  <Pressable
                    style={[styles.btn, { backgroundColor: COLORS.danger, paddingHorizontal: 14 }]}
                    disabled={busy || !rejectReason.trim()}
                    onPress={async () => {
                      setBusy(true);
                      try {
                        await shopkeeperRejectMobileOrder(authUser, order, rejectReason);
                        onClose();
                      } catch (e) {
                        Alert.alert('Error', e instanceof Error ? e.message : 'Failed');
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    <Text style={styles.btnText}>Reject</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <View style={styles.box}>
                <Text style={styles.sectionTitle}>Itemized Bill</Text>
                {(latestReceipt?.items || order.items).map((it, idx) => (
                  <View key={`${it.id}_${idx}`} style={styles.rowBetween}>
                    <Text style={styles.meta}>
                      {it.product_name_snapshot} ({it.quantity} {it.unit_snapshot})
                    </Text>
                    <Text style={styles.price}>{formatPaise(it.line_total_paise)}</Text>
                  </View>
                ))}
                <View style={styles.totalRow}>
                  <Text style={styles.sectionTitle}>Final Total</Text>
                  <Text style={styles.totalVal}>{formatPaise(order.total_paise)}</Text>
                </View>
              </View>
            )}

            {/* Customer Explicit Reply Box */}
            {!isShop &&
              (order.status === 'AWAITING_CUSTOMER_CONFIRMATION' || order.status === 'PROPOSAL_SENT') && (
                <View style={styles.box}>
                  <Text style={styles.sectionTitle}>Confirm or Reply to Receipt</Text>
                  <Text style={styles.meta}>
                    Viewing this receipt does not confirm the order until you choose an action below.
                  </Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Optional note or requested changes..."
                    value={replyNote}
                    onChangeText={setReplyNote}
                  />
                  <Pressable
                    style={[styles.btn, { backgroundColor: COLORS.shop }]}
                    disabled={busy}
                    onPress={async () => {
                      setBusy(true);
                      try {
                        await customerReplyMobileReceipt(
                          authUser,
                          order,
                          order.status === 'PROPOSAL_SENT' ? 'ACCEPT_PROPOSED_CHANGES' : 'CONFIRM_ORDER',
                          replyNote
                        );
                        Alert.alert('Confirmed', 'Order confirmed and sent to store for packing.');
                        onClose();
                      } catch (e) {
                        Alert.alert('Error', e instanceof Error ? e.message : 'Failed');
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    <CheckCircle2 size={15} color="#FFFFFF" />
                    <Text style={styles.btnText}>
                      {order.status === 'PROPOSAL_SENT' ? 'Accept Proposed Changes & Confirm' : 'Confirm Order'}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.btn, { backgroundColor: COLORS.inkMuted }]}
                    disabled={busy}
                    onPress={async () => {
                      setBusy(true);
                      try {
                        await customerReplyMobileReceipt(authUser, order, 'REQUEST_CHANGES', replyNote || 'Please revise');
                        onClose();
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    <Text style={styles.btnText}>Request Changes</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.btn, { backgroundColor: COLORS.danger }]}
                    disabled={busy}
                    onPress={async () => {
                      setBusy(true);
                      try {
                        await customerReplyMobileReceipt(authUser, order, 'CANCEL_ORDER', replyNote);
                        onClose();
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    <Text style={styles.btnText}>Cancel Order</Text>
                  </Pressable>
                </View>
              )}

            {/* Shopkeeper Fulfillment Stepper */}
            {isShop && ['CONFIRMED', 'PREPARING', 'READY_FOR_PICKUP', 'OUT_FOR_DELIVERY'].includes(order.status) && (
              <View style={styles.box}>
                <Text style={styles.sectionTitle}>Fulfillment Progress</Text>
                {order.status === 'CONFIRMED' && (
                  <Pressable
                    style={[styles.btn, { backgroundColor: COLORS.shop }]}
                    disabled={busy}
                    onPress={() => void advanceFulfillment('PREPARING')}
                  >
                    <Text style={styles.btnText}>Start Packing</Text>
                  </Pressable>
                )}
                {order.status === 'PREPARING' && (
                  <Pressable
                    style={[styles.btn, { backgroundColor: COLORS.shop }]}
                    disabled={busy}
                    onPress={() => void advanceFulfillment('READY_FOR_PICKUP')}
                  >
                    <Text style={styles.btnText}>Mark Ready for Pickup / Dispatch</Text>
                  </Pressable>
                )}
                {(order.status === 'READY_FOR_PICKUP' || order.status === 'OUT_FOR_DELIVERY') && (
                  <Pressable
                    style={[styles.btn, { backgroundColor: COLORS.customer }]}
                    disabled={busy}
                    onPress={() => void advanceFulfillment('COMPLETED')}
                  >
                    <Text style={styles.btnText}>Complete Order</Text>
                  </Pressable>
                )}
              </View>
            )}

            {/* Payment Section (COD / Manual UPI Verification) */}
            <View style={styles.box}>
              <View style={styles.rowBetween}>
                <Text style={styles.sectionTitle}>
                  Payment ({String(order.payment_method || 'COD').replace(/_/g, ' ')})
                </Text>
                <Text style={styles.payBadge}>{payStatus.replace(/_/g, ' ')}</Text>
              </View>
              {!isShop && order.payment_method === 'UPI' && payStatus === 'UNPAID' && canCustomerReportUpi(order) && (
                <>
                  <Text style={styles.meta}>
                    Store UPI ID: {payment?.upiId || 'Ask shopkeeper'} · Amount: {formatPaise(order.total_paise)}
                  </Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Optional UPI UTR / reference"
                    value={upiRef}
                    onChangeText={setUpiRef}
                  />
                  <Pressable
                    style={[styles.btn, { backgroundColor: COLORS.customer }]}
                    disabled={busy}
                    onPress={async () => {
                      setBusy(true);
                      try {
                        await customerMarkMobileUpiSent(authUser, order, upiRef);
                        Alert.alert('Verification Requested', 'Shopkeeper must verify receipt before marking paid.');
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    <Text style={styles.btnText}>I Have Sent UPI (Request Verification)</Text>
                  </Pressable>
                </>
              )}
              {!isShop && order.payment_method === 'UPI' && payStatus === 'UNPAID' && !canCustomerReportUpi(order) && (
                <Text style={styles.meta}>Wait for the store receipt, then accept the final total before sending UPI.</Text>
              )}
              {isShop && payStatus !== 'VERIFIED_PAID' && canShopkeeperVerifyPayment(order) && (
                <Pressable
                  style={[styles.btn, { backgroundColor: COLORS.shop }]}
                  disabled={busy}
                  onPress={async () => {
                    setBusy(true);
                    try {
                      await shopkeeperVerifyMobilePayment(authUser, order, payment?.gatewayReference || '');
                      Alert.alert('Payment Verified', 'Payment recorded as VERIFIED PAID.');
                    } catch (error) {
                      Alert.alert('Payment was not verified', error instanceof Error ? error.message : 'Refresh the order and try again.');
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <ShieldCheck size={15} color="#FFFFFF" />
                  <Text style={styles.btnText}>
                    {order.payment_method === 'UPI' ? 'Verify UPI Payment Received' : 'Mark Cash Collected'}
                  </Text>
                </Pressable>
              )}
              {isShop && payStatus !== 'VERIFIED_PAID' && !canShopkeeperVerifyPayment(order) && (
                <Text style={styles.meta}>
                  {order.payment_method === 'UDHAAR'
                    ? 'Udhaar is store credit; do not mark it as collected in the order payment flow.'
                    : ['PENDING_STORE_REVIEW', 'PROPOSAL_SENT', 'AWAITING_CUSTOMER_CONFIRMATION'].includes(order.status)
                      ? 'Payment can be verified after the customer accepts the final receipt.'
                      : order.payment_method === 'CASH_ON_DELIVERY'
                        ? 'Mark cash collected after delivery is complete.'
                        : 'Mark cash collected when the customer picks up the order.'}
                </Text>
              )}
            </View>

            {/* Audit Timeline */}
            {events.length > 0 && (
              <View style={styles.box}>
                <View style={styles.rowGap}>
                  <Clock size={14} color={COLORS.shop} />
                  <Text style={styles.sectionTitle}>Order Timeline</Text>
                </View>
                {events.map((ev) => (
                  <Text key={ev.id} style={styles.meta}>
                    • {ev.eventType.replace(/_/g, ' ')} ({ev.actorRole}): {ev.note}
                  </Text>
                ))}
              </View>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(28,25,21,0.55)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: COLORS.surface, borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: SPACING.md, maxHeight: '88%', gap: 10 },
  title: { fontSize: 17, fontWeight: '800', color: COLORS.ink },
  sectionTitle: { fontSize: 14.5, fontWeight: '800', color: COLORS.ink },
  meta: { fontSize: 12.5, color: COLORS.inkMuted },
  price: { fontSize: 13.5, fontWeight: '800', color: COLORS.ink },
  closeBtn: { padding: 6, backgroundColor: COLORS.well, borderRadius: 99 },
  box: { backgroundColor: COLORS.canvas, borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border, padding: 12, gap: 8 },
  revRow: { gap: 4, paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  itemTitle: { fontSize: 13, fontWeight: '700', color: COLORS.ink },
  input: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: RADIUS.sm, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13.5, color: COLORS.ink },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: RADIUS.sm, paddingVertical: 11 },
  btnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13.5 },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', paddingTop: 6, borderTopWidth: 1, borderTopColor: COLORS.border },
  totalVal: { fontSize: 16, fontWeight: '800', color: COLORS.ink },
  proposalBanner: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: COLORS.warningSoft, padding: 10, borderRadius: RADIUS.sm },
  proposalText: { flex: 1, fontSize: 12.5, fontWeight: '700', color: COLORS.warning },
  payBadge: { fontSize: 11.5, fontWeight: '800', color: COLORS.shop, backgroundColor: COLORS.shopSoft, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 99 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
