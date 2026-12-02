import { StyleSheet, Text, View } from 'react-native';

export default function TongQuanScreen() {
  return (
    <View style={styles.container}>
      <Text style={styles.heading}>Tổng quan — Sản Xuất - Cắt ép</Text>
      <Text style={styles.sub}>Chọn các mục trên thanh bên trái để chuyển nhanh giữa các phân khu và chức năng.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24 },
  heading: { fontSize: 22, fontWeight: '700', color: '#0f172a', marginBottom: 8 },
  sub: { fontSize: 14, color: '#64748b' },
});
