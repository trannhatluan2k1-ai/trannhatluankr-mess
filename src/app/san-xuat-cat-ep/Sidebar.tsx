import { clearAuthSession, getUserDepartment, getUserRole } from '@/lib/auth';
import { DEPARTMENTS } from '@/lib/departments';
import { usePathname, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

export type NavItem = {
  label: string;
  route: string;
  badge: string;
  section?: 'main' | 'layout' | 'utility';
};

const PRODUCTION_NAV_ITEMS: NavItem[] = [
  { label: 'Tổng quan', route: '/san-xuat-cat-ep', badge: 'TQ', section: 'main' },
  { label: 'Kế hoạch', route: '/san-xuat-cat-ep/ke-hoach', badge: 'KH', section: 'main' },
  { label: 'Lệnh sản xuất', route: '/san-xuat-cat-ep/lenh-san-xuat', badge: 'LSX', section: 'main' },
  { label: 'Bản vẽ', route: '/san-xuat-cat-ep/ban-ve', badge: 'BV', section: 'main' },

  { label: 'Layout Tổng (BTP)', route: '/san-xuat-cat-ep/layout-tong-btp', badge: 'BTP', section: 'layout' },
  { label: 'Layout BTĐ', route: '/san-xuat-cat-ep/layout-btd', badge: 'BTĐ', section: 'layout' },
  { label: 'Layout Grommet', route: '/san-xuat-cat-ep/layout-grommet', badge: 'GRM', section: 'layout' },
  { label: 'Layout Xoắn dây', route: '/san-xuat-cat-ep/layout-xoan-day', badge: 'XĐ', section: 'layout' },
  { label: 'Layout Vật tư', route: '/san-xuat-cat-ep/layout-vat-tu', badge: 'VT', section: 'layout' },

  { label: 'Đã giao QC', route: '/san-xuat-cat-ep/da-giao-qc', badge: 'QC', section: 'main' },
  { label: 'Co nhiệt', route: '/san-xuat-cat-ep/co-nhiet', badge: 'CN', section: 'main' },
  { label: 'Rework', route: '/san-xuat-cat-ep/rework', badge: 'RW', section: 'main' },
  { label: 'Báo cáo', route: '/san-xuat-cat-ep/bao-cao', badge: 'BC', section: 'main' },
  { label: 'Chấm công', route: '/san-xuat-cat-ep/cham-cong', badge: 'CC', section: 'main' },
  { label: 'Thông tin cá nhân', route: '/san-xuat-cat-ep/thong-tin-ca-nhan', badge: 'CN', section: 'utility' },
];

const QUALITY_NAV_ITEMS: NavItem[] = [
  { label: 'Tổng quan', route: '/chat-luong-moi-ep', badge: 'TQ', section: 'main' },
  { label: 'Thông tin cá nhân', route: '/chat-luong-moi-ep/thong-tin-ca-nhan', badge: 'CN', section: 'utility' },
];

const ADMIN_ROUTE = '/san-xuat-cat-ep/admin';
const LAYOUT_TONG_BTP_ROUTE = '/san-xuat-cat-ep/layout-tong-btp';

export default function Sidebar() {
  const [collapsed, setCollapsed] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [department, setDepartment] = useState<string | null>(null);
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    Promise.all([getUserRole(), getUserDepartment()]).then(([role, dept]) => {
      setIsAdmin((role || '').trim().toLowerCase() === 'admin');
      setDepartment(dept);
    });
  }, [pathname]);

  const navItems =
    department === null
      ? []
      : department === 'chat-luong-moi-ep'
        ? QUALITY_NAV_ITEMS
        : PRODUCTION_NAV_ITEMS;
  const departmentLabel =
    DEPARTMENTS.find((item) => item.value === department)?.label || 'Bộ phận';

  const handleNavigate = (route: string) => {
    if (route === LAYOUT_TONG_BTP_ROUTE && department === 'san-xuat-cat-ep') {
      if (pathname === route) {
        router.setParams({ panel: 'history', q: undefined });
      } else {
        router.push({
          pathname: LAYOUT_TONG_BTP_ROUTE,
          params: { panel: 'history', q: undefined },
        });
      }
      return;
    }
    if (pathname === route) return;
    router.push(route as any);
  };

  const handleLogout = async () => {
    await clearAuthSession();
    router.replace('/login');
  };

  const adminActive = pathname === ADMIN_ROUTE;

  return (
    <View style={[styles.sidebar, collapsed ? styles.sidebarCollapsed : styles.sidebarExpanded]}>
      {/* Header + Nút thu gọn / mở rộng */}
      <View style={styles.header}>
        {!collapsed && (
          <View style={styles.brandWrap}>
            <View style={styles.brandDot} />
            <View>
              <Text style={styles.brandTitle} numberOfLines={1}>
                {department === 'chat-luong-moi-ep' ? 'Mối ép' : 'Cắt Ép'}
              </Text>
              <Text style={styles.brandSub} numberOfLines={1}>
                {department === 'chat-luong-moi-ep' ? 'Chất lượng' : departmentLabel}
              </Text>
            </View>
          </View>
        )}

        <TouchableOpacity
          style={styles.toggleBtn}
          onPress={() => setCollapsed((prev) => !prev)}
          activeOpacity={0.75}
          accessibilityLabel={collapsed ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'}
        >
          <Text style={styles.toggleIcon}>{collapsed ? '»' : '«'}</Text>
        </TouchableOpacity>
      </View>

      {/* Danh sách mục điều hướng */}
      <ScrollView
        style={styles.menuScroll}
        contentContainerStyle={styles.menuContent}
        showsVerticalScrollIndicator={false}
      >
        {navItems.map((item) => {
          const isActive =
            pathname === item.route ||
            (item.route === '/san-xuat-cat-ep' && pathname === '/san-xuat-cat-ep/');

          return (
            <TouchableOpacity
              key={item.route}
              style={[
                styles.menuItem,
                isActive && styles.menuItemActive,
                collapsed && styles.menuItemCollapsed,
              ]}
              onPress={() => handleNavigate(item.route)}
              activeOpacity={0.75}
            >
              <View style={[styles.badge, isActive && styles.badgeActive]}>
                <Text style={[styles.badgeText, isActive && styles.badgeTextActive]} numberOfLines={1}>
                  {item.badge}
                </Text>
              </View>

              {!collapsed && (
                <Text
                  style={[styles.menuLabel, isActive && styles.menuLabelActive]}
                  numberOfLines={1}
                >
                  {item.label}
                </Text>
              )}
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* Khu vực chân: Nút Admin + Đăng xuất */}
      <View style={styles.footer}>
        {isAdmin && (
          <TouchableOpacity
            style={[
              styles.adminBtn,
              adminActive && styles.adminBtnActive,
              collapsed && styles.menuItemCollapsed,
            ]}
            onPress={() => handleNavigate(ADMIN_ROUTE)}
            activeOpacity={0.75}
          >
            <View style={[styles.adminBadge, adminActive && styles.adminBadgeActive]}>
              <Text style={styles.adminBadgeText}>ADM</Text>
            </View>
            {!collapsed && <Text style={styles.adminText}>Admin</Text>}
          </TouchableOpacity>
        )}

        <TouchableOpacity
          style={[styles.logoutBtn, collapsed && styles.menuItemCollapsed]}
          onPress={handleLogout}
          activeOpacity={0.75}
        >
          <View style={styles.logoutBadge}>
            <Text style={styles.logoutBadgeText}>OUT</Text>
          </View>
          {!collapsed && <Text style={styles.logoutText}>Đăng xuất</Text>}
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sidebar: {
    height: '100%',
    backgroundColor: '#0f172a',
    borderRightWidth: 1,
    borderRightColor: '#1e293b',
    flexDirection: 'column',
    justifyContent: 'space-between',
    ...(Platform.OS === 'web'
      ? {
          transition: 'width 0.2s ease',
          userSelect: 'none',
        }
      : {}),
  },
  sidebarExpanded: {
    width: 248,
  },
  sidebarCollapsed: {
    width: 72,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#1e293b',
    minHeight: 68,
  },
  brandWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  brandDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#38bdf8',
  },
  brandTitle: {
    color: '#f8fafc',
    fontSize: 15,
    fontWeight: '700',
  },
  brandSub: {
    color: '#94a3b8',
    fontSize: 11,
    marginTop: 1,
  },
  toggleBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#1e293b',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 'auto',
  },
  toggleIcon: {
    color: '#e2e8f0',
    fontSize: 15,
    fontWeight: '700',
  },
  menuScroll: {
    flex: 1,
  },
  menuContent: {
    padding: 10,
    gap: 4,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 10,
    gap: 10,
  },
  menuItemCollapsed: {
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  menuItemActive: {
    backgroundColor: '#1d4ed8',
  },
  badge: {
    minWidth: 34,
    height: 26,
    paddingHorizontal: 6,
    borderRadius: 7,
    backgroundColor: '#1e293b',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
  },
  badgeText: {
    color: '#94a3b8',
    fontSize: 10,
    fontWeight: '700',
  },
  badgeTextActive: {
    color: '#ffffff',
  },
  menuLabel: {
    color: '#cbd5e1',
    fontSize: 14,
    fontWeight: '500',
    flex: 1,
  },
  menuLabelActive: {
    color: '#ffffff',
    fontWeight: '600',
  },
  footer: {
    padding: 10,
    gap: 6,
    borderTopWidth: 1,
    borderTopColor: '#1e293b',
  },
  adminBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 10,
    gap: 10,
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.35)',
  },
  adminBtnActive: {
    backgroundColor: '#d97706',
    borderColor: '#f59e0b',
  },
  adminBadge: {
    minWidth: 34,
    height: 26,
    paddingHorizontal: 6,
    borderRadius: 7,
    backgroundColor: 'rgba(245, 158, 11, 0.28)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  adminBadgeActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
  },
  adminBadgeText: {
    color: '#fde68a',
    fontSize: 10,
    fontWeight: '700',
  },
  adminText: {
    color: '#fcd34d',
    fontSize: 14,
    fontWeight: '700',
  },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 10,
    gap: 10,
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
  },
  logoutBadge: {
    minWidth: 34,
    height: 26,
    paddingHorizontal: 6,
    borderRadius: 7,
    backgroundColor: 'rgba(239, 68, 68, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoutBadgeText: {
    color: '#fca5a5',
    fontSize: 10,
    fontWeight: '700',
  },
  logoutText: {
    color: '#fca5a5',
    fontSize: 14,
    fontWeight: '600',
  },
});