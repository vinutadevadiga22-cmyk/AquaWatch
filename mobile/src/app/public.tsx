import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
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

function getStatusStyle(status: string) {
  switch (status) {
    case 'Resolved':
      return { bg: '#DCFCE7', text: '#166534' };
    case 'In Progress':
      return { bg: '#DBEAFE', text: '#1E40AF' };
    case 'Rejected':
      return { bg: '#FEE2E2', text: '#991B1B' };
    default:
      return { bg: '#FEF3C7', text: '#92400E' };
  }
}

export default function PublicViewScreen() {
  const [reports, setReports] = useState<WaterAnalysisReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAllTickets = useCallback(async (isRefresh = false) => {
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
      setError(err instanceof Error ? err.message : 'Unable to fetch public reports');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadAllTickets();
    }, [loadAllTickets]),
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <FlatList
        data={reports}
        keyExtractor={(item) => item.report_id}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void loadAllTickets(true)} />
        }
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          <View style={styles.headerCard}>
            <Text style={styles.title}>Public Community Feed</Text>
            <Text style={styles.subtitle}>
              Water quality reports uploaded by all community members. Pull down to refresh.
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
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color="#0D9488" />
              <Text style={styles.emptyText}>Loading community reports...</Text>
            </View>
          ) : (
            <View style={styles.centerBox}>
              <Text style={styles.emptyTitle}>No public reports yet</Text>
              <Text style={styles.emptyText}>
                Uploaded reports from all users will appear here.
              </Text>
            </View>
          )
        }
        renderItem={({ item }) => {
          const statusStyle = getStatusStyle(item.status);
          return (
            <View style={styles.card}>
              <Image
                source={{ uri: getUploadedImageUrl(item.image_path) }}
                style={styles.cardImage}
                resizeMode="cover"
              />
              <View style={styles.cardBody}>
                <View style={styles.rowBetween}>
                  <Text style={styles.waterType}>{item.water_body_type}</Text>
                  <View style={[styles.badge, { backgroundColor: statusStyle.bg }]}>
                    <Text style={[styles.badgeText, { color: statusStyle.text }]}>
                      {item.status || 'Pending'}
                    </Text>
                  </View>
                </View>

                <Text style={styles.reporterText}>
                  Reported by: {item.user_name || 'Community Member'}
                </Text>

                <Text style={styles.scoreLine}>
                  Score: {item.cleanliness_score}/100 · {item.cleanliness_category} ({item.severity_level})
                </Text>

                <Text style={styles.metaText}>
                  Location: {Number(item.latitude).toFixed(5)}, {Number(item.longitude).toFixed(5)}
                </Text>
                <Text style={styles.metaText}>
                  Date: {new Date(item.created_at).toLocaleString()}
                </Text>

                {item.observations?.[0] ? (
                  <Text style={styles.obsText} numberOfLines={2}>
                    • {item.observations[0]}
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
    backgroundColor: '#F3F7F6',
  },
  listContent: {
    padding: 16,
    paddingBottom: BottomTabInset + 72,
    gap: 14,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  headerCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0F172A',
  },
  subtitle: {
    marginTop: 4,
    fontSize: 13,
    color: '#64748B',
  },
  errorBox: {
    marginTop: 12,
    backgroundColor: '#FEF2F2',
    borderRadius: 10,
    padding: 10,
  },
  errorText: {
    color: '#991B1B',
    fontSize: 12,
  },
  centerBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 28,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 6,
  },
  emptyText: {
    marginTop: 6,
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  cardImage: {
    width: '100%',
    height: 170,
    backgroundColor: '#E2E8F0',
  },
  cardBody: {
    padding: 14,
    gap: 6,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  waterType: {
    fontSize: 17,
    fontWeight: '700',
    color: '#0F172A',
    flex: 1,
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
  reporterText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#334155',
  },
  scoreLine: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0D9488',
  },
  metaText: {
    fontSize: 12,
    color: '#64748B',
  },
  obsText: {
    fontSize: 13,
    color: '#334155',
    marginTop: 2,
  },
});
