import './style.css'
import { Engine } from './engine/Engine'
import { EditorApp } from './editor/EditorApp'
import { consumePlaySession } from './playSession'

const params = new URLSearchParams(window.location.search)
if (params.get('mode') === 'play') {
  const engine = new Engine({ initialMode: 'play', showHud: true })
  const sessionId = params.get('session')
  try {
    const level = sessionId ? consumePlaySession(sessionId) : undefined
    engine.start(level).catch((err) => {
      console.error('Failed to initialize meruem engine:', err)
    })
  } catch (err) {
    console.error('Failed to initialize meruem game window:', err)
    document.body.textContent = 'Could not load the scene snapshot. Return to the editor and try again.'
  }
} else {
  const app = new EditorApp(document.body)
  app.start().catch((err) => {
    console.error('Failed to initialize meruem studio:', err)
  })
}
