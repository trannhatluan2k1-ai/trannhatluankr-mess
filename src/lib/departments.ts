export const DEPARTMENTS = [
  {
    value: 'san-xuat-cat-ep',
    label: 'Sản Xuất - Cắt ép',
    route: '/san-xuat-cat-ep',
  },
  {
    value: 'chat-luong-moi-ep',
    label: 'Chất lượng - Mối ép',
    route: '/chat-luong-moi-ep',
  },
] as const;

export type DepartmentId = (typeof DEPARTMENTS)[number]['value'];

export function isDepartmentId(value: string): value is DepartmentId {
  return DEPARTMENTS.some((department) => department.value === value);
}
