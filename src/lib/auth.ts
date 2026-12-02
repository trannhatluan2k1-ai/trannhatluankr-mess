import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const TOKEN_KEY = 'user_token';
const DEPT_KEY = 'user_department';
const USERNAME_KEY = 'user_username';
const ROLE_KEY = 'user_role';

export async function saveAuthSession(
  token: string,
  department: string,
  username?: string,
  role?: string
) {
  if (Platform.OS === 'web') {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(DEPT_KEY, department);
    if (username !== undefined) {
      localStorage.setItem(USERNAME_KEY, username.trim().toLowerCase());
    }
    if (role !== undefined) {
      localStorage.setItem(ROLE_KEY, role.trim().toLowerCase());
    }
  } else {
    await SecureStore.setItemAsync(TOKEN_KEY, token);
    await SecureStore.setItemAsync(DEPT_KEY, department);
    if (username !== undefined) {
      await SecureStore.setItemAsync(USERNAME_KEY, username.trim().toLowerCase());
    }
    if (role !== undefined) {
      await SecureStore.setItemAsync(ROLE_KEY, role.trim().toLowerCase());
    }
  }
}

export async function getAuthToken(): Promise<string | null> {
  if (Platform.OS === 'web') {
    return localStorage.getItem(TOKEN_KEY);
  }
  return await SecureStore.getItemAsync(TOKEN_KEY);
}

export async function getUserDepartment(): Promise<string | null> {
  if (Platform.OS === 'web') {
    return localStorage.getItem(DEPT_KEY);
  }
  return await SecureStore.getItemAsync(DEPT_KEY);
}

export async function getUserUsername(): Promise<string | null> {
  if (Platform.OS === 'web') {
    return localStorage.getItem(USERNAME_KEY);
  }
  return await SecureStore.getItemAsync(USERNAME_KEY);
}

export async function getUserRole(): Promise<string | null> {
  let role: string | null;
  if (Platform.OS === 'web') {
    role = localStorage.getItem(ROLE_KEY);
  } else {
    role = await SecureStore.getItemAsync(ROLE_KEY);
  }
  if (role) return role;
  const username = await getUserUsername();
  return (username || '').trim().toLowerCase() === 'trannhatluan' ? 'admin' : 'user';
}

export async function clearAuthSession() {
  if (Platform.OS === 'web') {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(DEPT_KEY);
    localStorage.removeItem(USERNAME_KEY);
    localStorage.removeItem(ROLE_KEY);
  } else {
    await SecureStore.deleteItemAsync(TOKEN_KEY);
    await SecureStore.deleteItemAsync(DEPT_KEY);
    await SecureStore.deleteItemAsync(USERNAME_KEY);
    await SecureStore.deleteItemAsync(ROLE_KEY);
  }
}