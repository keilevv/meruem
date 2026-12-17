import type { LevelDocument } from './engine/LevelSchema'

const PLAY_SESSION_PREFIX = 'meruem_play_session_v1_'

export function storePlaySession(level: LevelDocument): string {
  const sessionId = crypto.randomUUID()
  localStorage.setItem(`${PLAY_SESSION_PREFIX}${sessionId}`, JSON.stringify(level))
  return sessionId
}

export function discardPlaySession(sessionId: string): void {
  localStorage.removeItem(`${PLAY_SESSION_PREFIX}${sessionId}`)
}

export function consumePlaySession(sessionId: string): LevelDocument {
  const key = `${PLAY_SESSION_PREFIX}${sessionId}`
  const raw = localStorage.getItem(key)
  discardPlaySession(sessionId)
  if (!raw) throw new Error('The editor scene snapshot for this game window was not found.')

  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch (error) {
    throw new Error('The editor scene snapshot for this game window is invalid.', { cause: error })
  }

  if (!isLevelDocument(value)) {
    throw new Error('The editor scene snapshot for this game window has an unsupported format.')
  }
  return value
}

function isLevelDocument(value: unknown): value is LevelDocument {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<LevelDocument>
  return candidate.version === 1 &&
    typeof candidate.meta === 'object' &&
    candidate.meta !== null &&
    typeof candidate.tileLayers === 'object' &&
    candidate.tileLayers !== null &&
    Array.isArray(candidate.entities)
}
