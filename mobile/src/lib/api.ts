import Constants from 'expo-constants';
import { Platform } from 'react-native';

export interface BackendStatus {
  status: string;
  app: string;
  provider?: string;
  groq_model?: string;
  groq_key_configured?: boolean;
}

export interface UserProfile {
  id: number;
  phone: string;
  name: string;
  created_at: string;
}

export type TicketStatus = 'Pending' | 'In Progress' | 'Resolved' | 'Rejected' | string;

export interface WaterAnalysisReport {
  report_id: string;
  user_id?: number | null;
  user_name: string;
  user_phone: string;
  created_at: string;
  updated_at?: string;
  latitude: number;
  longitude: number;
  image_filename: string;
  image_path: string;
  water_body_type: string;
  cleanliness_score: number;
  cleanliness_category: string;
  severity_level: 'Low' | 'Moderate' | 'High' | 'Critical' | string;
  status: TicketStatus;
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

async function parseErrorDetail(response: Response, fallback: string): Promise<string> {
  const rawBody = await response.text();
  try {
    const parsed = JSON.parse(rawBody) as { detail?: string };
    if (parsed.detail) return parsed.detail;
  } catch {
    // ignore JSON parse error
  }
  return rawBody || `${fallback} (${response.status})`;
}

export async function fetchBackendStatus(): Promise<BackendStatus> {
  const response = await fetch(`${getApiBaseUrl()}/`);
  if (!response.ok) {
    throw new Error(`Backend status error (${response.status})`);
  }
  return (await response.json()) as BackendStatus;
}

export async function registerUser(params: {
  phone: string;
  name: string;
  pin: string;
}): Promise<UserProfile> {
  const response = await fetch(`${getApiBaseUrl()}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Registration failed'));
  }
  const data = (await response.json()) as { user: UserProfile };
  return data.user;
}

export async function loginUser(params: {
  phone: string;
  pin: string;
}): Promise<UserProfile> {
  const response = await fetch(`${getApiBaseUrl()}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Login failed'));
  }
  const data = (await response.json()) as { user: UserProfile };
  return data.user;
}

export async function fetchReports(userId?: number): Promise<WaterAnalysisReport[]> {
  const query = userId !== undefined ? `?user_id=${encodeURIComponent(String(userId))}` : '';
  const response = await fetch(`${getApiBaseUrl()}/reports${query}`);
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Failed to load tickets'));
  }
  return (await response.json()) as WaterAnalysisReport[];
}

export async function deleteTicket(reportId: string): Promise<void> {
  const response = await fetch(`${getApiBaseUrl()}/tickets/${encodeURIComponent(reportId)}`, {
    method: 'DELETE',
  });
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response, 'Failed to delete ticket'));
  }
}

export async function analyzeWaterImage(params: {
  imageUri: string;
  mimeType?: string;
  latitude: number;
  longitude: number;
  user?: UserProfile | null;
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

  if (params.user) {
    formData.append('user_id', String(params.user.id));
    formData.append('user_name', params.user.name);
    formData.append('user_phone', params.user.phone);
  }

  const url = `${getApiBaseUrl()}/analyze-water`;

  return await new Promise<WaterAnalysisReport>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as WaterAnalysisReport);
        } catch {
          reject(new Error(`Invalid JSON response from server: ${xhr.responseText}`));
        }
      } else {
        let detail = xhr.responseText;
        try {
          const parsed = JSON.parse(xhr.responseText) as { detail?: string };
          if (parsed.detail) detail = parsed.detail;
        } catch {
          // ignore
        }
        reject(new Error(detail || `Analysis failed (${xhr.status})`));
      }
    };

    xhr.onerror = () => {
      reject(new Error(`Network error uploading to ${url}`));
    };

    xhr.send(formData);
  });
}
