import { StyleSheet, Text, View } from 'react-native';

export default function ChatLuongMoiEpScreen() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Chất lượng - Mối ép</Text>
      <Text style={styles.sub}>Khu vực làm việc của bộ phận Chất lượng - Mối ép.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  title: { fontSize: 26, fontWeight: 'bold', marginBottom: 8 },
  sub: { fontSize: 15, color: '#6b7280' },
});