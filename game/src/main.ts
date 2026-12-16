import './style.css'
import { Engine } from './engine/Engine'
import { EditorApp } from './editor/EditorApp'

const params = new URLSearchParams(window.location.search)
if (params.get('mode') === 'play') {
  const engine = new Engine({ initialMode: 'play', showHud: true })
  engine.start().catch((err) => {
    console.error('Failed to initialize meruem engine:', err)
  })
} else {
  const app = new EditorApp(document.body)
  app.start().catch((err) => {
    console.error('Failed to initialize meruem studio:', err)
  })
}
