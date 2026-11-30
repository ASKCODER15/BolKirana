import { useEffect, useState } from 'react';
import { View, Text, Pressable, Alert, StyleSheet } from 'react-native';
import { TextInput } from './TextInput';
import { Server, Wifi, CheckCircle2, AlertTriangle, RefreshCw } from 'lucide-react-native';
import { useBolKirana } from '../store';
import { testBackendConnection, type ConnectionTestResult } from '../api';
import { normalizeServerUrl } from '../serverStorage';
import { COLORS, RADIUS } from '../theme';

export function ServerSettingsCard({ accentColor }: { accentColor: string }) {
  const { apiUrl, suggestedLanUrl, setApiUrl, refreshAll } = useBolKirana();
  const [urlDraft, setUrlDraft] = useState(apiUrl);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [showTech, setShowTech] = useState(false);

  useEffect(() => {
    setUrlDraft(apiUrl);
  }, [apiUrl]);

  async function runConnectionTest(targetUrl?: string) {
    const candidate = normalizeServerUrl(targetUrl ?? urlDraft) || apiUrl;
    if (!candidate) {
      Alert.alert('Invalid URL', 'Enter a URL starting with http:// or https://');
      return;
    }
    setTesting(true);
    try {
      const result = await testBackendConnection(candidate);
      setTestResult(result);
    } finally {
      setTesting(false);
    }
  }

  async function handleSave() {
    const clean = normalizeServerUrl(urlDraft);
    if (!clean) {
      Alert.alert(
        'Invalid Server URL',
        'Please enter a complete URL starting with http:// (LAN demo) or https:// (deployed server).'
      );
      return;
    }
    setUrlDraft(clean);
    setApiUrl(clean);
    setTesting(true);
    try {
      await refreshAll(clean);
      const result = await testBackendConnection(clean);
      setTestResult(result);
    } finally {
      setTesting(false);
    }
  }

  const lanPreset = suggestedLanUrl || 'http://192.168.1.100:3000';

  return (
    <View style={styles.card}>
      <View style={styles.rowGap}>
        <Server size={16} color={accentColor} />
        <Text style={styles.cardTitle}>Backend Server URL</Text>
      </View>

      <Text style={styles.metaText}>
        Active saved URL: <Text style={styles.urlValue}>{apiUrl}</Text>
      </Text>

      <Text style={styles.hintText}>
        Quick presets (tap to prefill input, then press Save &amp; Test):
      </Text>

      <View style={styles.presetRow}>
        <Pressable
          style={styles.presetChip}
          onPress={() => setUrlDraft(lanPreset)}
        >
          <Text style={styles.presetText}>Wi-Fi LAN</Text>
        </Pressable>
        <Pressable
          style={styles.presetChip}
          onPress={() => setUrlDraft('http://10.0.2.2:3000')}
        >
          <Text style={styles.presetText}>Emulator</Text>
        </Pressable>
        <Pressable
          style={styles.presetChip}
          onPress={() => setUrlDraft('https://')}
        >
          <Text style={styles.presetText}>HTTPS Cloud</Text>
        </Pressable>
      </View>

      <TextInput
        style={styles.input}
        value={urlDraft}
        onChangeText={setUrlDraft}
        placeholder="http://192.168.x.x:3000 or https://..."
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
      />

      <View style={styles.btnRow}>
        <Pressable
          style={[styles.primaryBtn, { backgroundColor: accentColor }]}
          disabled={testing}
          onPress={() => void handleSave()}
        >
          <Text style={styles.primaryBtnText}>{testing ? 'Saving…' : 'Save URL'}</Text>
        </Pressable>
        <Pressable
          style={[styles.secondaryBtn, { borderColor: accentColor }]}
          disabled={testing}
          onPress={() => void runConnectionTest()}
        >
          <Wifi size={15} color={accentColor} />
          <Text style={[styles.secondaryBtnText, { color: accentColor }]}>
            {testing ? 'Testing…' : 'Test Connection'}
          </Text>
        </Pressable>
      </View>

      {testResult && testResult.ok && (
        <View style={styles.okBox}>
          <View style={styles.rowGap}>
            <CheckCircle2 size={16} color={COLORS.success} />
            <Text style={styles.okTitle}>Connected ({testResult.latencyMs} ms)</Text>
          </View>
          <Text style={styles.okLine}>• Server reachable at {testResult.url}</Text>
          <Text style={styles.okLine}>• Database ready ({testResult.health.database})</Text>
          <Text style={styles.okLine}>
            • Shop data available ({testResult.health.shopsSeeded} demo stores seeded)
          </Text>
        </View>
      )}

      {testResult && !testResult.ok && (
        <View style={styles.errBox}>
          <View style={styles.rowGap}>
            <AlertTriangle size={16} color={COLORS.danger} />
            <Text style={styles.errTitle}>Disconnected</Text>
          </View>
          <Text style={styles.errLine}>{testResult.friendlyMessage}</Text>
          <Text style={styles.errUrl}>Configured URL: {testResult.url}</Text>
          <View style={styles.errActions}>
            <Pressable
              style={styles.retryBtn}
              disabled={testing}
              onPress={() => void runConnectionTest(testResult.url)}
            >
              <RefreshCw size={13} color={COLORS.danger} />
              <Text style={styles.retryText}>Retry test</Text>
            </Pressable>
            <Pressable onPress={() => setShowTech((v) => !v)}>
              <Text style={styles.diagToggle}>
                {showTech ? 'Hide technical diagnostics' : 'Technical diagnostics'}
              </Text>
            </Pressable>
          </View>
          {showTech && <Text style={styles.techText}>{testResult.technicalDetails}</Text>}
        </View>
      )}

      <Text style={styles.securityNote}>
        Demo security note: HTTP LAN URLs are for controlled local demo Wi-Fi testing with fictional data only. Always use HTTPS for public deployments.
      </Text>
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
    gap: 8,
  },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: COLORS.ink },
  metaText: { fontSize: 12.5, color: COLORS.inkMuted },
  urlValue: { fontWeight: '700', color: COLORS.ink },
  hintText: { fontSize: 11.5, color: COLORS.inkMuted },
  presetRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  presetChip: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 99,
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: COLORS.well,
  },
  presetText: { fontSize: 11.5, fontWeight: '700', color: COLORS.ink },
  input: {
    backgroundColor: COLORS.canvas,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 14,
    color: COLORS.ink,
  },
  btnRow: { flexDirection: 'row', gap: 8 },
  primaryBtn: {
    flex: 1,
    borderRadius: RADIUS.sm,
    paddingVertical: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13.5 },
  secondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    gap: 5,
    borderRadius: RADIUS.sm,
    borderWidth: 1.5,
    backgroundColor: COLORS.canvas,
    paddingVertical: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: { fontWeight: '700', fontSize: 13.5 },
  okBox: {
    backgroundColor: COLORS.successSoft,
    borderRadius: RADIUS.sm,
    padding: 10,
    gap: 3,
    borderWidth: 1,
    borderColor: COLORS.success,
  },
  okTitle: { fontSize: 13.5, fontWeight: '800', color: COLORS.success },
  okLine: { fontSize: 12.5, color: COLORS.ink },
  errBox: {
    backgroundColor: COLORS.dangerSoft,
    borderRadius: RADIUS.sm,
    padding: 10,
    gap: 4,
    borderWidth: 1,
    borderColor: COLORS.danger,
  },
  errTitle: { fontSize: 13.5, fontWeight: '800', color: COLORS.danger },
  errLine: { fontSize: 12.5, color: COLORS.ink },
  errUrl: { fontSize: 12, fontWeight: '700', color: COLORS.inkMuted },
  errActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.danger,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  retryText: { fontSize: 12, fontWeight: '700', color: COLORS.danger },
  diagToggle: { fontSize: 11.5, fontWeight: '700', color: COLORS.inkMuted, textDecorationLine: 'underline' },
  techText: {
    fontSize: 11,
    color: COLORS.inkMuted,
    backgroundColor: COLORS.surface,
    padding: 8,
    borderRadius: 6,
    marginTop: 4,
  },
  securityNote: { fontSize: 11.5, color: COLORS.inkMuted, lineHeight: 16 },
});
