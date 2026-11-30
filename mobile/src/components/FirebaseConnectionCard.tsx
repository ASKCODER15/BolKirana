import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Cloud, CloudOff, RefreshCw } from 'lucide-react-native';
import { checkMobileFirebaseConnection } from '../firebaseService';
import { COLORS, RADIUS } from '../theme';

type CheckState = 'CHECKING' | 'CONNECTED' | 'DISCONNECTED';

export function FirebaseConnectionCard({ uid }: { uid: string }) {
  const [state, setState] = useState<CheckState>('CHECKING');
  const [detail, setDetail] = useState('Checking the live cloud database…');
  const [checkedAt, setCheckedAt] = useState('');

  const runCheck = useCallback(async () => {
    setState('CHECKING');
    setDetail('Checking the live cloud database…');
    try {
      const result = await checkMobileFirebaseConnection(uid);
      setState('CONNECTED');
      setDetail(`Firestore replied and your signed-in profile was read successfully. Project: ${result.projectId}`);
      setCheckedAt(new Date(result.checkedAt).toLocaleTimeString());
    } catch (error) {
      setState('DISCONNECTED');
      setDetail(error instanceof Error ? error.message : 'Could not reach Firebase. Check your internet and sign in again.');
      setCheckedAt('');
    }
  }, [uid]);

  useEffect(() => {
    void runCheck();
  }, [runCheck]);

  const connected = state === 'CONNECTED';
  const checking = state === 'CHECKING';
  const tint = connected ? COLORS.success : state === 'DISCONNECTED' ? COLORS.danger : COLORS.warning;

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.titleGroup}>
          {connected ? <Cloud size={18} color={tint} /> : <CloudOff size={18} color={tint} />}
          <Text style={styles.title}>Cloud connection</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Check Firebase connection again"
          disabled={checking}
          onPress={() => void runCheck()}
          style={styles.refresh}
        >
          <RefreshCw size={15} color={COLORS.inkMuted} />
          <Text style={styles.refreshText}>{checking ? 'Checking…' : 'Check again'}</Text>
        </Pressable>
      </View>
      <Text style={[styles.status, { color: tint }]}>
        {checking ? 'Checking Firebase…' : connected ? 'Connected' : 'Not connected'}
      </Text>
      <Text style={styles.detail}>{detail}</Text>
      {!!checkedAt && <Text style={styles.time}>Last checked at {checkedAt}</Text>}
      <Text style={styles.note}>This checks the actual Firestore cloud database—not your laptop or local Wi-Fi server.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    padding: 14,
    gap: 7,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  titleGroup: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { color: COLORS.ink, fontSize: 14, fontWeight: '700' },
  status: { fontSize: 13, fontWeight: '800' },
  detail: { color: COLORS.ink, fontSize: 12, lineHeight: 18 },
  time: { color: COLORS.inkMuted, fontSize: 11 },
  note: { color: COLORS.inkMuted, fontSize: 11, lineHeight: 16 },
  refresh: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 5, paddingHorizontal: 7 },
  refreshText: { color: COLORS.inkMuted, fontSize: 11, fontWeight: '600' },
});
