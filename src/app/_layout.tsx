import { getAuthToken, getUserDepartment } from '@/lib/auth';
import { Stack, useRootNavigationState, useRouter, useSegments } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

function getDeptRoute(dept: string | null) {
  if (dept === 'chat-luong-moi-ep') return '/chat-luong-moi-ep';
  return '/san-xuat-cat-ep';
}

export default function RootLayout() {
  const router = useRouter();
  const segments = useSegments();
  const navigationState = useRootNavigationState();
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    if (!navigationState?.key) return;

    const checkAuth = async () => {
      try {
        const token = await getAuthToken();
        const dept = await getUserDepartment();
        const hasValidToken = Boolean(token && token !== 'null' && token !== 'undefined');
        const inLoginScreen = segments[0] === 'login';

        if (!hasValidToken && !inLoginScreen) {
          router.replace('/login');
        } else if (hasValidToken && inLoginScreen) {
          router.replace(getDeptRoute(dept));
        }
      } finally {
        setChecking(false);
      }
    };

    checkAuth();
  }, [navigationState?.key, segments]);

  if (!navigationState?.key || checking) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color="#007AFF" />
      </View>
    );
  }

  return <Stack screenOptions={{ headerShown: false }} />;
}