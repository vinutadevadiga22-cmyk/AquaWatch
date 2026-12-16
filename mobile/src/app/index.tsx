import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BottomTabInset, MaxContentWidth } from '@/constants/theme';
import { useAuth } from '@/context/AuthContext';
import {
  analyzeWaterImage,
  fetchBackendStatus,
  getApiBaseUrl,
  getUploadedImageUrl,
  type WaterAnalysisReport,
} from '@/lib/api';

function getSeverityColors(level: string) {
  switch (level.toLowerCase()) {
    case 'low':
      return { bg: '#DCFCE7', text: '#166534', bar: '#16A34A' };
    case 'moderate':
      return { bg: '#FEF9C3', text: '#854D0E', bar: '#CA8A04' };
    case 'high':
      return { bg: '#FFEDD5', text: '#9A3412', bar: '#EA580C' };
    case 'critical':
      return { bg: '#FEE2E2', text: '#991B1B', bar: '#DC2626' };
    default:
      return { bg: '#E0F2FE', text: '#075985', bar: '#0284C7' };
  }
}

export default function AnalyzeScreen() {
  const { user, signOut } = useAuth();
  const [backendOnline, setBackendOnline] = useState<boolean | null>(null);
  const [selectedImage, setSelectedImage] = useState<{
    uri: string;
    mimeType: string;
    width: number;
    height: number;
  } | null>(null);
  const [locationLabel, setLocationLabel] = useState<string>('Not fetched yet');
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [debugLogs, setDebugLogs] = useState<string[]>([]);
  const [result, setResult] = useState<WaterAnalysisReport | null>(null);

  const appendLog = useCallback((entry: string) => {
    const time = new Date().toLocaleTimeString();
    setDebugLogs((prev) => [`[${time}] ${entry}`, ...prev].slice(0, 20));
  }, []);

  const checkBackend = useCallback(async () => {
    const baseUrl = getApiBaseUrl();
    try {
      const status = await fetchBackendStatus();
      setBackendOnline(true);
      appendLog(`Backend OK (${baseUrl}/) -> groq_key=${String(status.groq_key_configured)}`);
    } catch (err) {
      setBackendOnline(false);
      const msg = err instanceof Error ? err.message : String(err);
      appendLog(`Backend check FAILED (${baseUrl}/): ${msg}`);
    }
  }, [appendLog]);

  useEffect(() => {
    void checkBackend();
  }, [checkBackend]);

  const convertToJpeg = async (asset: ImagePicker.ImagePickerAsset) => {
    appendLog(
      `Picked image: mime=${asset.mimeType ?? 'unknown'}, size=${asset.width}x${asset.height}`,
    );

    const actions: ImageManipulator.Action[] =
      asset.width && asset.width > 1280 ? [{ resize: { width: 1280 } }] : [];

    const converted = await ImageManipulator.manipulateAsync(asset.uri, actions, {
      compress: 0.82,
      format: ImageManipulator.SaveFormat.JPEG,
    });

    appendLog(
      `Converted to JPEG: ${converted.width}x${converted.height} -> ${converted.uri.slice(-36)}`,
    );

    setSelectedImage({
      uri: converted.uri,
      mimeType: 'image/jpeg',
      width: converted.width,
      height: converted.height,
    });
    setResult(null);
  };

  const handleCaptureImage = async () => {
    setError(null);
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        const msg = 'Camera permission denied. Enable camera access in settings.';
        setError(msg);
        appendLog(`ERROR: ${msg}`);
        return;
      }

      const picked = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        quality: 0.9,
      });

      if (!picked.canceled && picked.assets[0]) {
        await convertToJpeg(picked.assets[0]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(`Camera/Conversion Error: ${msg}`);
      appendLog(`ERROR (Camera): ${msg}`);
    }
  };

  const handlePickFromGallery = async () => {
    setError(null);
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        const msg = 'Gallery permission denied. Enable photo access in settings.';
        setError(msg);
        appendLog(`ERROR: ${msg}`);
        return;
      }

      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.9,
      });

      if (!picked.canceled && picked.assets[0]) {
        await convertToJpeg(picked.assets[0]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(`Gallery/Conversion Error: ${msg}`);
      appendLog(`ERROR (Gallery): ${msg}`);
    }
  };

  const handleAnalyze = async () => {
    if (!selectedImage) {
      setError('Please capture or choose a water image first.');
      return;
    }

    setAnalyzing(true);
    setError(null);

    try {
      appendLog('Requesting GPS permission...');
      const locPermission = await Location.requestForegroundPermissionsAsync();
      if (locPermission.status !== 'granted') {
        const msg =
          'Location permission denied. Please enable GPS permission in your phone settings and retry.';
        setError(msg);
        appendLog(`ERROR (GPS): status=${locPermission.status}`);
        setAnalyzing(false);
        return;
      }

      appendLog('Fetching current GPS coordinates...');
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const { latitude, longitude } = position.coords;
      setLocationLabel(`${latitude.toFixed(5)}, ${longitude.toFixed(5)}`);
      appendLog(`GPS OK: lat=${latitude.toFixed(5)}, lon=${longitude.toFixed(5)}`);

      const targetUrl = `${getApiBaseUrl()}/analyze-water`;
      appendLog(`Uploading JPEG (${selectedImage.width}x${selectedImage.height}) to ${targetUrl}`);

      const report = await analyzeWaterImage({
        imageUri: selectedImage.uri,
        mimeType: selectedImage.mimeType,
        latitude,
        longitude,
        user,
      });

      appendLog(`Analysis OK: report_id=${report.report_id}, score=${report.cleanliness_score}`);
      setResult(report);
      setBackendOnline(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(`Analysis Failed:\n${msg}`);
      appendLog(`ERROR (Analyze): ${msg}`);
    } finally {
      setAnalyzing(false);
    }
  };

  const handleReset = () => {
    setSelectedImage(null);
    setResult(null);
    setError(null);
    setLocationLabel('Not fetched yet');
  };

  if (result) {
    const severity = getSeverityColors(result.severity_level);
    const clampedScore = Math.max(0, Math.min(100, Number(result.cleanliness_score) || 0));

    return (
      <SafeAreaView style={styles.safeArea}>
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <View style={styles.headerCard}>
            <Text style={styles.brandTitle}>AquaWatch Report</Text>
            <Text style={styles.brandSubtitle}>AI Visual Water Quality Assessment</Text>
          </View>

          <View style={styles.card}>
            <Image
              source={{ uri: getUploadedImageUrl(result.image_path) }}
              style={styles.previewImage}
              resizeMode="cover"
            />

            <View style={styles.metaRow}>
              <View style={styles.metaBox}>
                <Text style={styles.metaLabel}>Water Body</Text>
                <Text style={styles.metaValue}>{result.water_body_type}</Text>
              </View>
              <View style={styles.metaBox}>
                <Text style={styles.metaLabel}>Severity</Text>
                <View style={[styles.severityBadge, { backgroundColor: severity.bg }]}>
                  <Text style={[styles.severityText, { color: severity.text }]}>
                    {result.severity_level}
                  </Text>
                </View>
              </View>
            </View>

            <View style={styles.scoreSection}>
              <View style={styles.scoreHeader}>
                <Text style={styles.sectionTitle}>Visual Cleanliness Score</Text>
                <Text style={styles.scoreNumber}>{clampedScore}/100</Text>
              </View>
              <View style={styles.progressTrack}>
                <View
                  style={[
                    styles.progressFill,
                    { width: `${clampedScore}%`, backgroundColor: severity.bar },
                  ]}
                />
              </View>
              <Text style={styles.categoryText}>{result.cleanliness_category}</Text>
            </View>

            <Text style={styles.gpsText}>
              GPS Coordinates: {result.latitude.toFixed(5)}, {result.longitude.toFixed(5)}
            </Text>
          </View>

          <ResultListCard title="Visible Observations" items={result.observations} />
          <ResultListCard title="Possible Causes" items={result.possible_causes} />
          <ResultListCard title="Recommended Remedies" items={result.recommended_remedies} />
          <ResultListCard
            title="Additional Recommendations"
            items={result.additional_recommendations}
          />

          <View style={styles.disclaimerCard}>
            <Text style={styles.disclaimerTitle}>Scientific Testing Disclaimer</Text>
            <Text style={styles.disclaimerText}>{result.limitations}</Text>
          </View>

          <Pressable style={styles.primaryButton} onPress={handleReset}>
            <Text style={styles.primaryButtonText}>Analyze Another Image</Text>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.headerCard}>
          <View style={styles.headerTopRow}>
            <Text style={styles.brandTitle}>AquaWatch</Text>
            <Pressable
              onPress={() => void checkBackend()}
              style={[
                styles.statusPill,
                { backgroundColor: backendOnline ? '#DCFCE7' : '#FEE2E2' },
              ]}>
              <Text
                style={[
                  styles.statusText,
                  { color: backendOnline ? '#166534' : '#991B1B' },
                ]}>
                {backendOnline === null
                  ? 'Checking...'
                  : backendOnline
                    ? 'Backend Online'
                    : 'Backend Offline'}
              </Text>
            </Pressable>
          </View>
          <Text style={styles.brandSubtitle}>
            Signed in as {user?.name ?? 'User'} ({user?.phone ?? ''})
          </Text>
          <Text style={styles.description}>
            Capture or upload a photo of a lake, river, pond, or stream. Images are automatically
            converted to JPEG and analyzed with Groq AI.
          </Text>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
            <Text style={styles.apiUrlText}>API: {getApiBaseUrl()}</Text>
            <Pressable
              onPress={() => void signOut()}
              style={{ backgroundColor: '#FEE2E2', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 }}>
              <Text style={{ color: '#991B1B', fontSize: 12, fontWeight: '700' }}>Log Out</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>1. Select Water Body Photo</Text>
          <View style={styles.buttonRow}>
            <Pressable style={styles.primaryButtonHalf} onPress={() => void handleCaptureImage()}>
              <Text style={styles.primaryButtonText}>Capture Water Image</Text>
            </Pressable>
            <Pressable
              style={styles.secondaryButtonHalf}
              onPress={() => void handlePickFromGallery()}>
              <Text style={styles.secondaryButtonText}>Choose from Gallery</Text>
            </Pressable>
          </View>

          {selectedImage ? (
            <View style={styles.previewWrapper}>
              <Image
                source={{ uri: selectedImage.uri }}
                style={styles.previewImage}
                resizeMode="cover"
              />
              <Text style={styles.helperText}>
                Ready: {selectedImage.mimeType} ({selectedImage.width}x{selectedImage.height})
              </Text>
            </View>
          ) : (
            <View style={styles.emptyPreview}>
              <Text style={styles.emptyPreviewText}>No image selected yet</Text>
            </View>
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>2. GPS &amp; AI Analysis</Text>
          <Text style={styles.helperText}>
            GPS coordinates are automatically fetched when you submit. Last GPS: {locationLabel}
          </Text>

          {error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorTitle}>Debug Error Details</Text>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <Pressable
            style={[styles.analyzeButton, analyzing && styles.disabledButton]}
            disabled={analyzing}
            onPress={() => void handleAnalyze()}>
            {analyzing ? (
              <View style={styles.loadingRow}>
                <ActivityIndicator color="#FFFFFF" size="small" />
                <Text style={styles.primaryButtonText}>Analyzing Water Quality...</Text>
              </View>
            ) : (
              <Text style={styles.primaryButtonText}>Analyze Water Quality</Text>
            )}
          </Pressable>
        </View>

        <View style={styles.debugCard}>
          <View style={styles.debugHeader}>
            <Text style={styles.debugTitle}>Developer Debug Log</Text>
            <Pressable onPress={() => setDebugLogs([])}>
              <Text style={styles.clearLogText}>Clear</Text>
            </Pressable>
          </View>
          {debugLogs.length > 0 ? (
            debugLogs.map((log, idx) => (
              <Text key={`log-${idx}`} style={styles.debugLine}>
                {log}
              </Text>
            ))
          ) : (
            <Text style={styles.debugLine}>No logs yet.</Text>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function ResultListCard({ title, items }: { title: string; items: string[] }) {
  return (
    <View style={styles.card}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {items && items.length > 0 ? (
        items.map((entry, idx) => (
          <Text key={`${title}-${idx}`} style={styles.bulletItem}>
            • {entry}
          </Text>
        ))
      ) : (
        <Text style={styles.helperText}>None reported.</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F4F8FB',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: BottomTabInset + 24,
    gap: 14,
    maxWidth: MaxContentWidth,
    width: '100%',
    alignSelf: 'center',
  },
  headerCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 6,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  brandTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: '#0F172A',
  },
  brandSubtitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#0284C7',
  },
  description: {
    fontSize: 14,
    lineHeight: 20,
    color: '#475569',
    marginTop: 4,
  },
  apiUrlText: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  statusPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '600',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 12,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 10,
  },
  primaryButtonHalf: {
    flex: 1,
    backgroundColor: '#0284C7',
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: 12,
    alignItems: 'center',
  },
  secondaryButtonHalf: {
    flex: 1,
    backgroundColor: '#E0F2FE',
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: 12,
    alignItems: 'center',
  },
  primaryButton: {
    backgroundColor: '#0284C7',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  analyzeButton: {
    backgroundColor: '#0369A1',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  disabledButton: {
    opacity: 0.7,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
    textAlign: 'center',
  },
  secondaryButtonText: {
    color: '#0369A1',
    fontWeight: '700',
    fontSize: 14,
    textAlign: 'center',
  },
  previewWrapper: {
    gap: 6,
  },
  previewImage: {
    width: '100%',
    height: 220,
    borderRadius: 12,
    backgroundColor: '#E2E8F0',
  },
  emptyPreview: {
    height: 150,
    borderRadius: 12,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyPreviewText: {
    color: '#64748B',
    fontSize: 14,
  },
  helperText: {
    fontSize: 13,
    color: '#64748B',
    lineHeight: 19,
  },
  errorBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    padding: 12,
    gap: 4,
  },
  errorTitle: {
    color: '#991B1B',
    fontSize: 13,
    fontWeight: '700',
  },
  errorText: {
    color: '#B91C1C',
    fontSize: 12,
    lineHeight: 18,
  },
  debugCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    gap: 6,
  },
  debugHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  debugTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
  },
  clearLogText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0284C7',
  },
  debugLine: {
    fontSize: 11,
    color: '#475569',
    fontFamily: 'monospace',
  },
  metaRow: {
    flexDirection: 'row',
    gap: 12,
  },
  metaBox: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    padding: 12,
    borderRadius: 12,
    gap: 4,
  },
  metaLabel: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '600',
  },
  metaValue: {
    fontSize: 16,
    color: '#0F172A',
    fontWeight: '700',
  },
  severityBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  severityText: {
    fontSize: 13,
    fontWeight: '700',
  },
  scoreSection: {
    gap: 8,
  },
  scoreHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  scoreNumber: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0F172A',
  },
  progressTrack: {
    height: 12,
    borderRadius: 999,
    backgroundColor: '#E2E8F0',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
  },
  categoryText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#334155',
  },
  gpsText: {
    fontSize: 13,
    color: '#64748B',
  },
  bulletItem: {
    fontSize: 14,
    lineHeight: 20,
    color: '#334155',
  },
  disclaimerCard: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 14,
    padding: 14,
    gap: 4,
  },
  disclaimerTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#1E40AF',
  },
  disclaimerText: {
    fontSize: 13,
    lineHeight: 19,
    color: '#1E3A8A',
  },
});
