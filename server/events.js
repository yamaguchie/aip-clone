// Lightweight event bus to avoid circular imports
const handlers = {}

export function on(event, fn) {
  if (!handlers[event]) handlers[event] = []
  handlers[event].push(fn)
}

export function emit(event, data) {
  for (const fn of (handlers[event] || [])) {
    try { fn(data) } catch (e) { console.error(`[events] ${event}:`, e.message) }
  }
}