import { clearAuthSession } from '@/lib/auth';
import { useRouter } from 'expo-router';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

export default function ChatLuongMoiEpScreen() {
  const router = useRouter();

  const handleLogout = async () => {
    await clearAuthSession();
    router.replace('/login');
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Chất lượng - Mối ép</Text>
      <Text style={styles.sub}>Khu vực làm việc của bộ phận Chất lượng - Mối ép.</Text>

      <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout}>
        <Text style={styles.logoutText}>Đăng xuất</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, backgroundColor: '#fff' },
  title: { fontSize: 26, fontWeight: 'bold', marginBottom: 8 },
  sub: { fontSize: 15, color: '#6b7280', marginBottom: 24 },
  logoutBtn: { backgroundColor: '#ef4444', paddingHorizontal: 20, paddingVertical: 12, borderRadius: 8 },
  logoutText: { color: '#fff', fontWeight: '600' },
});