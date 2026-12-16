import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BottomTabInset, MaxContentWidth } from '@/constants/theme';
import { fetchReports, getUploadedImageUrl, type WaterAnalysisReport } from '@/lib/api';

function getBadgeStyle(level: string) {
  switch (level.toLowerCase()) {
    case 'low':
      return { bg: '#DCFCE7', text: '#166534' };
    case 'moderate':
      return { bg: '#FEF9C3', text: '#854D0E' };
    case 'high':
      return { bg: '#FFEDD5', text: '#9A3412' };
    case 'critical':
      return { bg: '#FEE2E2', text: '#991B1B' };
    default:
      return { bg: '#E0F2FE', text: '#075985' };
  }
}

export default function ReportsScreen() {
  const [reports, setReports] = useState<WaterAnalysisReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadReports = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const data = await fetchReports();
      setReports(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch saved reports');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  return (
    <SafeAreaView style={styles.safeArea}>
      <FlatList
        data={reports}
        keyExtractor={(item) => item.report_id}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void loadReports(true)} />
        }
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          <View style={styles.headerCard}>
            <Text style={styles.title}>Saved Water Reports</Text>
            <Text style={styles.subtitle}>
              Uploaded images and AI analyses stored locally in backend/uploads/. Pull down to
              refresh.
            </Text>
            {error ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator size="small" style={styles.loader} />
          ) : (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyText}>
                No reports saved yet. Analyze a water image on the Analyze tab first.
              </Text>
            </View>
          )
        }
        renderItem={({ item }) => {
          const badge = getBadgeStyle(item.severity_level);
          return (
            <View style={styles.reportCard}>
              <Image
                source={{ uri: getUploadedImageUrl(item.image_path) }}
                style={styles.thumbnail}
                resizeMode="cover"
              />
              <View style={styles.reportBody}>
                <View style={styles.topRow}>
                  <Text style={styles.waterType}>{item.water_body_type}</Text>
                  <View style={[styles.badge, { backgroundColor: badge.bg }]}>
                    <Text style={[styles.badgeText, { color: badge.text }]}>
                      {item.severity_level}
                    </Text>
                  </View>
                </View>
                <Text style={styles.scoreLine}>
                  Score: {item.cleanliness_score}/100 • {item.cleanliness_category}
                </Text>
                <Text style={styles.gpsLine}>
                  GPS: {item.latitude.toFixed(4)}, {item.longitude.toFixed(4)}
                </Text>
                {item.observations?.[0] ? (
                  <Text style={styles.obsLine} numberOfLines={2}>
                    {item.observations[0]}
                  </Text>
                ) : null}
              </View>
            </View>
          );
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F4F8FB',
  },
  listContent: {
    padding: 16,
    paddingBottom: BottomTabInset + 24,
    gap: 12,
    maxWidth: MaxContentWidth,
    width: '100%',
    alignSelf: 'center',
  },
  headerCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 6,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    color: '#0F172A',
  },
  subtitle: {
    fontSize: 13,
    lineHeight: 19,
    color: '#64748B',
  },
  errorBox: {
    marginTop: 6,
    backgroundColor: '#FEF2F2',
    borderRadius: 10,
    padding: 10,
  },
  errorText: {
    color: '#B91C1C',
    fontSize: 13,
  },
  loader: {
    marginTop: 24,
  },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
  },
  emptyText: {
    color: '#64748B',
    fontSize: 14,
    textAlign: 'center',
  },
  reportCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  thumbnail: {
    width: '100%',
    height: 170,
    backgroundColor: '#E2E8F0',
  },
  reportBody: {
    padding: 14,
    gap: 5,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  waterType: {
    fontSize: 17,
    fontWeight: '700',
    color: '#0F172A',
  },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  badgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  scoreLine: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0284C7',
  },
  gpsLine: {
    fontSize: 12,
    color: '#64748B',
  },
  obsLine: {
    fontSize: 13,
    color: '#334155',
    marginTop: 2,
  },
});
