// コネクタ: CSV(取込済みデータ) / REST API / SQLite DB からデータを取得
import { DatabaseSync } from 'node:sqlite'

function coerce(v) {
  if (v === '' || v === null || v === undefined) return v
  const n = Number(v)
  return Number.isFinite(n) && String(v).trim() !== '' ? n : v
}

export async function getConnectorRows(connector, limit = 1000) {
  const config = typeof connector.config === 'string' ? JSON.parse(connector.config) : connector.config

  if (connector.kind === 'csv') {
    return (config.rows || []).slice(0, limit)
  }

  if (connector.kind === 'api') {
    const res = await fetch(config.url, { headers: config.headers || {} })
    if (!res.ok) throw new Error(`API応答エラー: ${res.status}`)
    let data = await res.json()
    if (!Array.isArray(data)) {
      // よくあるラッパー ({data:[...]}, {items:[...]}) から配列を探す
      data = data[config.path] ?? Object.values(data).find(Array.isArray) ?? []
    }
    return data.slice(0, limit)
  }

  if (connector.kind === 'sqlite') {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(config.table)) throw new Error('不正なテーブル名です')
    const ext = new DatabaseSync(config.path, { readOnly: true })
    try {
      return ext.prepare(`SELECT * FROM ${config.table} LIMIT ?`).all(limit)
        .map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, coerce(v)])))
    } finally { ext.close() }
  }

  throw new Error(`未対応のコネクタ種別: ${connector.kind}`)
}
