import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
// Astryx's precompiled styles precede SAYVIS's unlayered visual overrides.
import '@astryxdesign/core/astryx.css'
import './styles.css'
import './circuit-theme.css'
import './voice-extras.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>,
)
