import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

type PermissionAction =
  | 'add'
  | 'edit'
  | 'delete'
  | 'delete_old'
  | 'scan_layout'
  | 'delete_layout_history'
  | 'scan_hq'
  | 'scan_hq_complete'
  | 'delete_hq'
  | 'move_unplanned_in'
  | 'move_unplanned_out'
  | 'move_defective_in'
  | 'move_defective_out'
  | 'delete_unplanned'
  | 'delete_defective'
  | 'edit_orders'
  | 'delete_orders'
  | 'xoan_scan_in'
  | 'xoan_scan_out'
  | 'xoan_delete_history'
  | 'xoan_edit_groups';
type PermissionResource = 'lenh-san-xuat' | 'layout-tong-btp' | 'layout-xoan-day';
type PermissionUser = {
  username: string;
  isAdmin: boolean;
  actions: PermissionAction[];
};

const RESOURCE_OPTIONS: { key: PermissionResource; label: string }[] = [
  { key: 'lenh-san-xuat', label: 'Lệnh sản xuất' },
  { key: 'layout-tong-btp', label: 'Layout tổng BTP' },
  { key: 'layout-xoan-day', label: 'Layout Xoắn dây' },
];

const ACTION_OPTIONS: Record<
  PermissionResource,
  { key: PermissionAction; label: string; description: string }[]
> = {
  'lenh-san-xuat': [
    { key: 'add', label: 'Quét / thêm', description: 'Lưu mã QR vào lệnh sản xuất' },
    { key: 'edit', label: 'Sửa', description: 'Dành cho chức năng sửa dữ liệu khi được triển khai' },
    { key: 'delete', label: 'Xóa tháng này', description: 'Xóa phiếu được tạo trong tháng hiện tại' },
    {
      key: 'delete_old',
      label: 'Xóa tháng cũ',
      description: 'Chỉ xóa phiếu từ tháng trước; không cấp quyền xóa trong tháng này',
    },
  ],
  'layout-tong-btp': [
    {
      key: 'scan_layout',
      label: 'Quét phiếu chờ vào Layout BTP',
      description: 'Ghi lịch sử Layout, cập nhật tồn kho và xóa khỏi phiếu chờ',
    },
    {
      key: 'delete_layout_history',
      label: 'Xóa lịch sử quét Layout',
      description: 'Xóa liên kết tồn kho và khôi phục phiếu chờ; cần thêm quyền xóa vị trí nếu mã đang ở vị trí đặc biệt',
    },
    {
      key: 'scan_hq',
      label: 'Thêm mã vào BTP HQ',
      description: 'Cho phép quét mã mới vào tồn kho BTP HQ',
    },
    {
      key: 'scan_hq_complete',
      label: 'Quét BTP HQ hoàn thành',
      description: 'Thêm mã mới vào BTP HQ với trạng thái Hoàn thành',
    },
    {
      key: 'delete_hq',
      label: 'Xóa mã khỏi BTP HQ',
      description: 'Xóa riêng mã được chọn khỏi tồn kho BTP HQ',
    },
    {
      key: 'move_unplanned_in',
      label: 'Chuyển tồn vào Không có kế hoạch',
      description: 'Đổi vị trí mã tồn kho sang Không có kế hoạch',
    },
    {
      key: 'move_unplanned_out',
      label: 'Chuyển tồn ra khỏi Không có kế hoạch',
      description: 'Chỉ áp dụng khi quét mã đang ở vị trí Không có kế hoạch vào Layout BTP',
    },
    {
      key: 'delete_unplanned',
      label: 'Xóa tồn Không có kế hoạch',
      description: 'Cho phép xóa mã khỏi vị trí này khi xóa lịch sử Layout',
    },
    {
      key: 'move_defective_in',
      label: 'Chuyển tồn vào Sản phẩm lỗi',
      description: 'Đổi vị trí mã tồn kho sang Sản phẩm lỗi',
    },
    {
      key: 'move_defective_out',
      label: 'Chuyển tồn ra khỏi Sản phẩm lỗi',
      description: 'Chỉ áp dụng khi quét mã đang ở vị trí Sản phẩm lỗi vào Layout BTP',
    },
    {
      key: 'delete_defective',
      label: 'Xóa tồn Sản phẩm lỗi',
      description: 'Cho phép xóa mã khỏi vị trí này khi xóa lịch sử Layout',
    },
    {
      key: 'edit_orders',
      label: 'Thay thế đơn kế hoạch',
      description: 'Lưu danh sách mã sản phẩm và số lượng mới',
    },
    {
      key: 'delete_orders',
      label: 'Xóa toàn bộ đơn kế hoạch',
      description: 'Xóa danh sách đơn đã lưu; không ảnh hưởng tồn kho',
    },
  ],
  'layout-xoan-day': [
    {
      key: 'xoan_scan_in',
      label: 'Quét nhập xoắn dây',
      description: 'Chuyển mã tồn Layout BTP vào tồn Layout Xoắn dây',
    },
    {
      key: 'xoan_scan_out',
      label: 'Quét xuất xoắn dây',
      description: 'Hoàn thành gia công xoắn dây và trừ mã khỏi tồn xoắn dây',
    },
    {
      key: 'xoan_delete_history',
      label: 'Xóa lịch sử xoắn dây',
      description: 'Xóa nhật ký nhập/xuất và xử lý đồng bộ tồn theo quy tắc xuất nhập',
    },
    {
      key: 'xoan_edit_groups',
      label: 'Tạo/sửa nhóm xoắn dây',
      description: 'Quản lý mã sản phẩm, mã dây và thành viên trong từng nhóm',
    },
  ],
};

export default function PermissionPanel() {
  const [users, setUsers] = useState<PermissionUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingUsername, setSavingUsername] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [resource, setResource] = useState<PermissionResource>('lenh-san-xuat');

  useEffect(() => {
    let active = true;
    authenticatedFetch(`/api/admin/permissions?resource=${resource}`, { cache: 'no-store' })
      .then(async (response) => {
        const data = await response.json();
        if (!active) return;
        if (!response.ok) {
          setError(data.error || 'Không tải được danh sách phân quyền');
          return;
        }
        setUsers(Array.isArray(data.users) ? data.users : []);
      })
      .catch(() => {
        if (active) setError('Lỗi kết nối khi tải danh sách phân quyền');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [resource]);

  const toggleAction = (username: string, action: PermissionAction) => {
    setUsers((current) =>
      current.map((user) => {
        if (user.username !== username || user.isAdmin) return user;
        const actions = user.actions.includes(action)
          ? user.actions.filter((item) => item !== action)
          : [...user.actions, action];
        return { ...user, actions };
      })
    );
    setNotice('');
  };

  const saveUser = async (user: PermissionUser) => {
    setSavingUsername(user.username);
    setError('');
    setNotice('');
    try {
      const response = await authenticatedFetch('/api/admin/permissions', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: user.username,
          resource,
          actions: user.actions,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || `Không lưu được quyền của ${user.username}`);
        return;
      }
      setNotice(`Đã lưu quyền cho tài khoản ${user.username}`);
    } catch {
      setError(`Lỗi kết nối khi lưu quyền cho ${user.username}`);
    } finally {
      setSavingUsername(null);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.intro}>
        <Text style={styles.title}>
          Phân quyền {RESOURCE_OPTIONS.find((option) => option.key === resource)?.label}
        </Text>
        <Text style={styles.description}>
          Mỗi thao tác quét, chuyển vị trí hoặc xóa nhật ký được cấp riêng. Admin có toàn quyền.
        </Text>
      </View>

      <View style={styles.resourceTabs}>
        {RESOURCE_OPTIONS.map((option) => (
          <Pressable
            key={option.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: resource === option.key }}
            disabled={savingUsername !== null}
            onPress={() => {
              if (resource === option.key) return;
              setLoading(true);
              setUsers([]);
              setError('');
              setNotice('');
              setResource(option.key);
            }}
            style={[
              styles.resourceTab,
              resource === option.key && styles.resourceTabActive,
              savingUsername !== null && styles.resourceTabDisabled,
            ]}
          >
            <Text
              style={[
                styles.resourceTabText,
                resource === option.key && styles.resourceTabTextActive,
              ]}
            >
              {option.label}
            </Text>
          </Pressable>
        ))}
      </View>

      {error ? <Text style={styles.error}>{error}</Text> : null}
      {notice ? <Text style={styles.notice}>{notice}</Text> : null}

      {loading ? (
        <ActivityIndicator size="large" color="#2563eb" />
      ) : users.length === 0 ? (
        <Text style={styles.empty}>Chưa có tài khoản thuộc bộ phận Sản Xuất - Cắt ép.</Text>
      ) : (
        <ScrollView contentContainerStyle={styles.userList}>
          {users.map((user) => (
            <View key={user.username} style={styles.userCard}>
              <View style={styles.userHeader}>
                <View style={styles.userIdentity}>
                  <Text style={styles.username}>{user.username}</Text>
                  <Text style={user.isAdmin ? styles.adminBadge : styles.userBadge}>
                    {user.isAdmin ? 'ADMIN · TOÀN QUYỀN' : 'TÀI KHOẢN'}
                  </Text>
                </View>
                {!user.isAdmin && (
                  <Pressable
                    accessibilityRole="button"
                    disabled={savingUsername !== null}
                    onPress={() => saveUser(user)}
                    style={({ pressed }) => [
                      styles.saveButton,
                      (pressed || savingUsername === user.username) && styles.buttonPressed,
                    ]}
                  >
                    <Text style={styles.saveButtonText}>
                      {savingUsername === user.username ? 'Đang lưu...' : 'Lưu quyền'}
                    </Text>
                  </Pressable>
                )}
              </View>

              {user.isAdmin ? (
                <Text style={styles.adminNote}>Admin mặc định có tất cả quyền, không thể chỉnh sửa.</Text>
              ) : (
                <View style={styles.actionList}>
                  {ACTION_OPTIONS[resource].map((option) => {
                    const selected = user.actions.includes(option.key);
                    return (
                      <Pressable
                        key={option.key}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: selected }}
                        onPress={() => toggleAction(user.username, option.key)}
                        style={styles.actionItem}
                      >
                        <View style={[styles.checkbox, selected && styles.checkboxSelected]}>
                          {selected ? <Text style={styles.checkmark}>✓</Text> : null}
                        </View>
                        <View style={styles.actionCopy}>
                          <Text style={styles.actionLabel}>{option.label}</Text>
                          <Text style={styles.actionDescription}>{option.description}</Text>
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 14,
  },
  intro: {
    gap: 5,
  },
  title: {
    color: '#0f172a',
    fontSize: 18,
    fontWeight: '700',
  },
  description: {
    color: '#64748b',
    fontSize: 13,
    lineHeight: 19,
  },
  resourceTabs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  resourceTab: {
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 13,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 9,
    backgroundColor: '#ffffff',
  },
  resourceTabActive: {
    borderColor: '#2563eb',
    backgroundColor: '#eff6ff',
  },
  resourceTabDisabled: {
    opacity: 0.6,
  },
  resourceTabText: {
    color: '#475569',
    fontSize: 12,
    fontWeight: '600',
  },
  resourceTabTextActive: {
    color: '#1d4ed8',
    fontWeight: '700',
  },
  error: {
    color: '#991b1b',
    backgroundColor: '#fee2e2',
    borderRadius: 8,
    padding: 10,
  },
  notice: {
    color: '#166534',
    backgroundColor: '#dcfce7',
    borderRadius: 8,
    padding: 10,
  },
  empty: {
    color: '#64748b',
    paddingVertical: 20,
  },
  userList: {
    gap: 10,
    paddingBottom: 16,
  },
  userCard: {
    gap: 12,
    padding: 14,
    backgroundColor: '#ffffff',
    borderColor: '#e2e8f0',
    borderWidth: 1,
    borderRadius: 12,
  },
  userHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  userIdentity: {
    flex: 1,
    gap: 4,
  },
  username: {
    color: '#0f172a',
    fontSize: 15,
    fontWeight: '700',
  },
  adminBadge: {
    color: '#7c2d12',
    fontSize: 10,
    fontWeight: '700',
  },
  userBadge: {
    color: '#64748b',
    fontSize: 10,
    fontWeight: '700',
  },
  saveButton: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 12,
    backgroundColor: '#2563eb',
    borderRadius: 8,
  },
  saveButtonText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
  },
  buttonPressed: {
    opacity: 0.7,
  },
  adminNote: {
    color: '#475569',
    fontSize: 12,
  },
  actionList: {
    gap: 5,
  },
  actionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
  },
  checkbox: {
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#94a3b8',
    borderRadius: 5,
    backgroundColor: '#ffffff',
  },
  checkboxSelected: {
    borderColor: '#2563eb',
    backgroundColor: '#2563eb',
  },
  checkmark: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 17,
  },
  actionCopy: {
    flex: 1,
    gap: 2,
  },
  actionLabel: {
    color: '#0f172a',
    fontSize: 13,
    fontWeight: '600',
  },
  actionDescription: {
    color: '#64748b',
    fontSize: 11,
  },
});
