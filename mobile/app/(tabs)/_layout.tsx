import { Tabs } from 'expo-router';
import { Pressable, Text, View, StyleSheet } from 'react-native';
import { Home, Mic, ClipboardList, CalendarDays, User, LayoutDashboard, Package, BookOpen, Sparkles } from 'lucide-react-native';
import { useBolKirana, APP_ROLE_LOCKED } from '../../src/store';
import { COLORS } from '../../src/theme';

export default function TabsLayout() {
  const { role, switchRole, cart, shopOrders, customerOrders, unreadNotifications, firebaseReady } = useBolKirana();
  const accent = role === 'CUSTOMER' ? COLORS.customer : COLORS.shop;
  const pendingCount = shopOrders.filter(
    (o) => o.status === 'PENDING' || o.status === 'PENDING_STORE_REVIEW' || o.status === 'AWAITING_CUSTOMER_CONFIRMATION'
  ).length;
  const customerActionCount = customerOrders.filter(
    (o) => o.status === 'AWAITING_CUSTOMER_CONFIRMATION'
  ).length;

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: accent,
        tabBarInactiveTintColor: COLORS.inkMuted,
        tabBarStyle: {
          backgroundColor: COLORS.surface,
          borderTopColor: COLORS.border,
          height: 64,
          paddingBottom: 8,
          paddingTop: 6,
        },
        headerStyle: { backgroundColor: COLORS.surface },
        headerTitleStyle: { fontWeight: '700', color: COLORS.ink },
        headerRight: APP_ROLE_LOCKED
          ? () => (
              <View style={styles.switchWrap}>
                <View style={[styles.rolePill, { backgroundColor: accent }]}>
                  <Text style={styles.roleText}>
                    {role === 'CUSTOMER' ? 'Customer' : 'Dukaan'}
                  </Text>
                </View>
              </View>
            )
          : () => (
              <View style={styles.switchWrap}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void switchRole(role === 'CUSTOMER' ? 'SHOPKEEPER' : 'CUSTOMER')}
                  style={[styles.rolePill, { backgroundColor: accent }]}
                >
                  <Text style={styles.roleText}>
                    {role === 'CUSTOMER' ? 'Switch: Shop' : 'Switch: Buyer'}
                  </Text>
                </Pressable>
              </View>
            ),
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: role === 'CUSTOMER' ? 'BolKirana' : 'Dukaan Counter',
          tabBarLabel: role === 'CUSTOMER' ? 'Shop' : 'Counter',
          tabBarIcon: ({ color, size }) =>
            role === 'CUSTOMER' ? <Home color={color} size={size} /> : <LayoutDashboard color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="speak"
        options={{
          title: role === 'CUSTOMER' ? 'Bolkar Order' : 'Orders Inbox',
          tabBarLabel: role === 'CUSTOMER' ? 'Speak' : 'Orders',
          tabBarBadge: role === 'CUSTOMER' ? (cart.length || undefined) : (pendingCount || undefined),
          tabBarIcon: ({ color, size }) =>
            role === 'CUSTOMER' ? <Mic color={color} size={size} /> : <ClipboardList color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="orders"
        options={{
          title: role === 'CUSTOMER' ? 'My Orders' : 'Stock Ledger',
          tabBarLabel: role === 'CUSTOMER' ? 'Orders' : 'Stock',
          tabBarBadge: role === 'CUSTOMER' ? (customerActionCount || undefined) : undefined,
          tabBarIcon: ({ color, size }) =>
            role === 'CUSTOMER' ? <ClipboardList color={color} size={size} /> : <Package color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="ration"
        options={{
          title: role === 'CUSTOMER' ? 'Ration & Budget' : 'Udhaar & Khata',
          tabBarLabel: role === 'CUSTOMER' ? 'Ration' : 'Khata',
          tabBarIcon: ({ color, size }) =>
            role === 'CUSTOMER' ? <CalendarDays color={color} size={size} /> : <BookOpen color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: role === 'CUSTOMER' ? (firebaseReady ? 'Profile & Alerts' : 'Profile & Server') : 'Ops & Account',
          tabBarLabel: role === 'CUSTOMER' ? 'Profile' : 'Account',
          tabBarBadge: firebaseReady && unreadNotifications > 0 ? unreadNotifications : undefined,
          tabBarIcon: ({ color, size }) =>
            role === 'CUSTOMER' ? <User color={color} size={size} /> : <Sparkles color={color} size={size} />,
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  switchWrap: { marginRight: 12 },
  rolePill: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10 },
  roleText: { color: '#FFFFFF', fontWeight: '700', fontSize: 12 },
});
