import { Slot } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import Sidebar from '../san-xuat-cat-ep/Sidebar';

export default function ChatLuongMoiEpLayout() {
  return (
    <View style={styles.wrapper}>
      <Sidebar />
      <View style={styles.content}>
        <Slot />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: '#f8fafc',
  },
  content: {
    flex: 1,
    height: '100%',
    overflow: 'scroll',
  },
});
