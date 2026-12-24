import axios from 'axios';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { exportBlockedReason } from './lib/logic';

// Point this at your server: EXPO_PUBLIC_API_URL in .env, or `extra.apiUrl` in app.json.
// A physical device cannot reach "localhost" - use your machine's LAN IP.
export const BASE_URL =
    process.env.EXPO_PUBLIC_API_URL ||
    Constants.expoConfig?.extra?.apiUrl ||
    'http://localhost:8000';

export const TOKEN_KEY = 'token';

const api = axios.create({
    baseURL: BASE_URL,
    timeout: 15000,
    headers: { Accept: 'application/json' },
});

api.interceptors.request.use(async (config) => {
    const token = await AsyncStorage.getItem(TOKEN_KEY);
    if (token) config.headers.Authorization = `Bearer ${token}`;
    return config;
});

// A 401 anywhere (other than the sign-in call itself) means the session is gone: the auth layer listens.
let onSessionExpired = () => {};
export const setSessionExpiredHandler = (fn) => { onSessionExpired = fn; };
api.interceptors.response.use((r) => r, (error) => {
    if (error.response?.status === 401 && error.config?.url !== API_PATHS.LOGIN) onSessionExpired();
    return Promise.reject(error);
});

export const API_PATHS = {
    LOGIN: '/api/auth/login',
    PROFILE: '/api/auth/profile',
    TASKS: '/api/tasks',
    TASK: (id) => `/api/tasks/${id}`,
    TODO: (id) => `/api/tasks/${id}/todo`,
    STATUS: (id) => `/api/tasks/${id}/status`,
    REVIEW: (id) => `/api/tasks/${id}/review`,
    COMMENTS: (id) => `/api/tasks/${id}/comments`,
    WATCH: (id) => `/api/tasks/${id}/watch`,
    SUBTASKS: (id) => `/api/tasks/${id}/subtasks`,
    SUBTASK: (id, sub) => `/api/tasks/${id}/subtasks/${sub}`,
    TIME: (id) => `/api/tasks/${id}/time`,
    TIMER_START: (id) => `/api/tasks/${id}/timer/start`,
    TIMER_STOP: (id) => `/api/tasks/${id}/timer/stop`,
    UPLOAD: '/api/tasks/upload',
    ATTACH: (id) => `/api/tasks/${id}/attachments`,
    FILE_LINK: (fileId) => `/api/files/${fileId}/link`,
    CATEGORIES: '/api/tasks/categories',
    TAGS: '/api/tasks/tags',
    ANALYTICS: '/api/tasks/analytics',
    REPORT: (kind) => `/api/reports/${kind}`,
    MY_DASHBOARD: '/api/tasks/my-dashboard',
    MANAGER_DASHBOARD: '/api/tasks/manager-dashboard',
    COMPANY_DASHBOARD: '/api/tasks/company-dashboard',
    PROJECTS: '/api/projects',
    PROJECT: (id) => `/api/projects/${id}`,
    CALENDAR: '/api/calendar',
    USERS: '/api/users',
    NOTIFICATIONS: '/api/notifications',
    MARK_READ: (id) => `/api/notifications/${id}/read`,
    MARK_ALL_READ: '/api/notifications/read-all',
    PREFERENCES: '/api/notifications/preferences',
    PUSH_TOKEN: '/api/notifications/push-token',
    WHATSAPP: '/api/whatsapp/me',
    WHATSAPP_PAIR: '/api/whatsapp/me/pair',
    WHATSAPP_UNLINK: '/api/whatsapp/me/unlink',
};

export const uploadForm = async (url, field, assets, timeout = 120000) => {
    const form = new FormData();
    for (const asset of assets) {
        const name = asset.name || asset.fileName || `photo-${Date.now()}.jpg`;
        const type = asset.mimeType || asset.type || 'image/jpeg';
        if (Platform.OS === 'web') {
            // The browser needs a real Blob; React Native takes the { uri, name, type } shape.
            form.append(field, await (await fetch(asset.uri)).blob(), name);
        } else {
            form.append(field, { uri: asset.uri, name, type });
        }
    }
    const { data } = await api.post(url, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout,
        transformRequest: (body) => body, // keep RN's FormData intact
    });
    return data;
};

/**
 * Uploads picked files (camera shots, gallery photos or documents) and returns their urls.
 * Each asset is { uri, name, mimeType } from expo-image-picker / expo-document-picker.
 */
export const uploadFiles = async (assets) => (await uploadForm(API_PATHS.UPLOAD, 'files', assets)).urls;

/** Uploads one picked file and attaches it to a task. */
export const uploadAndAttach = async (taskId, asset) => {
    const urls = await uploadFiles([asset]);
    const attached = await api.post(API_PATHS.ATTACH(taskId), { urls });
    return attached.data.attachments;
};

/**
 * Downloads a file the server builds (CSV / Excel) and opens the share sheet for it.
 * Throws an Error with a readable message on any failure; a 401 also signs the user out.
 */
export const downloadAndShare = async (path, params, fileName) => {
    const blocked = exportBlockedReason(Platform.OS, Platform.OS !== 'web' && await Sharing.isAvailableAsync());
    if (blocked) throw new Error(blocked);
    const token = await AsyncStorage.getItem(TOKEN_KEY);
    const query = new URLSearchParams(params).toString();
    const target = `${FileSystem.cacheDirectory}${fileName}`;
    const result = await FileSystem.downloadAsync(`${BASE_URL}${path}?${query}`, target, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (result.status !== 200) {
        // The body is the server's JSON error, not a report: never share it.
        let message = 'Could not download the report.';
        try { message = JSON.parse(await FileSystem.readAsStringAsync(result.uri)).message || message; } catch { /* not JSON */ }
        await FileSystem.deleteAsync(result.uri, { idempotent: true });
        if (result.status === 401) onSessionExpired();
        throw new Error(message);
    }
    await Sharing.shareAsync(result.uri);
};

export default api;
