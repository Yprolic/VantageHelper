/**
 * Quick map node marker presets for ISSUES.md #9.
 */
export const QUICK_MARKERS = [
  { id: 'building', tag: '构筑物', icon: '🏛', color: '#0d9488', placeholder: '构筑物卡号（如 1296）' },
  { id: 'merchant', tag: '商人', icon: '🛒', color: '#d97706', placeholder: '商品或备注' },
  { id: 'mission', tag: '使命点', icon: '★', color: '#2563eb', placeholder: '使命线索说明' },
  { id: 'need_item', tag: '缺道具', icon: '🔑', color: '#9333ea', placeholder: '所需道具/卡号' },
  { id: 'danger', tag: '危险', icon: '⚠', color: '#dc2626', placeholder: '障碍或危险说明' },
  { id: 'shortcut', tag: '捷径', icon: '✦', color: '#16a34a', placeholder: '传送/隐藏路径说明' },
];

export function markerIconForTags(tags = []) {
  for (const m of QUICK_MARKERS) {
    if (tags.some((t) => t === m.tag || t.startsWith(m.tag + ':') || t.includes(m.tag))) {
      return m.icon;
    }
  }
  return '⚑';
}

export function markerBadgeText(tags = [], note = '') {
  if (tags.length > 0) {
    const first = tags[0];
    const icon = markerIconForTags(tags);
    const label = first.length > 9 ? first.slice(0, 9) : first;
    return `${icon} ${label}`;
  }
  if (note) {
    return `⚑ ${note.slice(0, 8)}`;
  }
  return '';
}
