import { clearAuthSession, getUserDepartment } from '@/lib/auth';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

export default function HomeScreen() {
  const [dept, setDept] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    getUserDepartment().then(setDept);
  }, []);

  const handleLogout = async () => {
    await clearAuthSession();
    router.replace('/login');
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Trang Chủ Hệ Thống</Text>
      <Text style={styles.sub}>Bộ phận tài khoản: {dept || 'Đang tải...'}</Text>

      <TouchableOpacity style={styles.cardBtn} onPress={() => router.push('/san-xuat')}>
        <Text style={styles.cardBtnText}>Vào Bộ phận Sản xuất →</Text>
      </TouchableOpacity>

      <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout}>
        <Text style={styles.logoutText}>Đăng xuất</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24, justifyContent: 'center', backgroundColor: '#fff' },
  title: { fontSize: 26, fontWeight: 'bold', marginBottom: 8 },
  sub: { fontSize: 15, color: '#666', marginBottom: 24 },
  cardBtn: { backgroundColor: '#007AFF', padding: 16, borderRadius: 10, marginBottom: 16 },
  cardBtnText: { color: '#fff', fontSize: 16, fontWeight: '600', textAlign: 'center' },
  logoutBtn: { padding: 12, alignItems: 'center' },
  logoutText: { color: '#d9534f', fontSize: 15 },
});