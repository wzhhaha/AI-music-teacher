import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/noto-sans-sc'
import '@fontsource-variable/noto-serif-sc'
import '@fontsource/zcool-xiaowei'
import '@fontsource/marcellus'
import './styles/base.css'
import './styles/apple.css'
import './styles/qq.css'
import './styles/lol.css'
import './styles/genshin.css'
import './styles/mobile.css'
import './store'
import './shell'
import { App } from './App'
import { Oops } from './ui/Oops'

if (window.native) document.documentElement.classList.add(window.native.phone ? 'phone' : 'native')
createRoot(document.getElementById('root')!).render(<Oops><App /></Oops>)
