/**
 * 落库前把 Vue 的响应式对象（Proxy）转成纯对象。
 *
 * 为什么必须转：IndexedDB 用结构化克隆算法存值，Proxy 不在可克隆类型里，
 * 直接 put 会抛 DataCloneError（Dexie 表现为 DexieError），而且在生产构建里
 * 报错信息会被压缩成一个字母，很难查。
 *
 * 限制：只支持 JSON 可表达的值（本项目的记录全是 string / number / boolean /
 * 数组 / 普通对象，日期一律是字符串），不使用 Date / Map / Set 作为字段值。
 */
export function toPlain<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  return JSON.parse(JSON.stringify(value)) as T
}

/** 深拷贝 + 保类型，用于把响应式列表转成可安全写入的数组 */
export function toPlainList<T>(values: T[]): T[] {
  return values.map((v) => toPlain(v))
}
