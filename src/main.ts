import { mount } from 'svelte'
import './app.css'
import App from './App.svelte'
import { isNativeApp } from './lib/native'

// Lets the stylesheet drop a few browser habits inside the iPhone app.
if (isNativeApp) document.documentElement.classList.add('native')

const app = mount(App, {
  target: document.getElementById('app')!,
})

export default app
