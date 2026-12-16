import './style.css'
import { Engine } from './engine/Engine'

const engine = new Engine()
engine.start().catch((err) => {
  console.error('Failed to initialize meruem engine:', err)
})
