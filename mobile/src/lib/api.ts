import Constants from 'expo-constants';
import { Platform } from 'react-native';

export interface BackendStatus {
  status: string;
  app: string;
  gemini_key_configured: boolean;
}

export interface WaterAnalysisReport {
  report_id: string;
  created_at: string;
  latitude: number;
  longitude: number;
  image_filename: string;
  image_path: string;
  water_body_type: string;
  cleanliness_score: number;
  cleanliness_category: string;
  severity_level: 'Low' | 'Moderate' | 'High' | 'Critical' | string;
  observations: string[];
  possible_causes: string[];
  recommended_remedies: string[];
  additional_recommendations: string[];
  limitations: string;
}

export function getApiBaseUrl(): string {
  const envUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (envUrl) {
    return envUrl.replace(/\/+$/, '');
  }

  // In Expo Go on a physical phone, hostUri holds "<PC_LAN_IP>:8081"
  const hostUri = Constants.expoConfig?.hostUri;
  if (hostUri) {
    const host = hostUri.split(':')[0];
    if (host) {
      return `http://${host}:8000`;
    }
  }

  if (Platform.OS === 'android') {
    return 'http://10.0.2.2:8000';
  }

  return 'http://127.0.0.1:8000';
}

export function getUploadedImageUrl(imagePath: string): string {
  if (imagePath.startsWith('http://') || imagePath.startsWith('https://')) {
    return imagePath;
  }
  return `${getApiBaseUrl()}${imagePath}`;
}

export async function fetchBackendStatus(): Promise<BackendStatus> {
  const response = await fetch(`${getApiBaseUrl()}/`);
  if (!response.ok) {
    throw new Error(`Backend status error (${response.status})`);
  }
  return (await response.json()) as BackendStatus;
}

export async function fetchReports(): Promise<WaterAnalysisReport[]> {
  const response = await fetch(`${getApiBaseUrl()}/reports`);
  if (!response.ok) {
    throw new Error(`Failed to load saved reports (${response.status})`);
  }
  return (await response.json()) as WaterAnalysisReport[];
}

export async function analyzeWaterImage(params: {
  imageUri: string;
  mimeType?: string;
  latitude: number;
  longitude: number;
}): Promise<WaterAnalysisReport> {
  const formData = new FormData();
  const safeMimeType = params.mimeType || 'image/jpeg';
  const ext = safeMimeType.split('/')[1] || 'jpg';

  formData.append('image', {
    uri: params.imageUri,
    name: `water_report.${ext}`,
    type: safeMimeType,
  } as unknown as Blob);
  formData.append('latitude', String(params.latitude));
  formData.append('longitude', String(params.longitude));

  const url = `${getApiBaseUrl()}/analyze-water`;
  const response = await fetch(url, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    const rawBody = await response.text();
    let detail = rawBody;
    try {
      const errData = JSON.parse(rawBody) as { detail?: string };
      if (errData.detail) {
        detail = errData.detail;
      }
    } catch {
      // keep rawBody
    }
    throw new Error(`HTTP ${response.status} from ${url}\nDetail: ${detail || 'Empty response'}`);
  }

  return (await response.json()) as WaterAnalysisReport;
}
