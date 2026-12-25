// 打包安卓版：npm run apk（测试用）或 npm run apk -- release（正式版）。需要 Android Studio 自带的 Java 和 SDK。
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const stop = (why) => (console.error(why), process.exit(1))
const find = (what, list) => list.filter(Boolean).find((p) => existsSync(p)) ?? stop(`没有找到 ${what}。请先安装 Android Studio。`)
const home = process.env.LOCALAPPDATA ?? ''
const java = find('Java', [process.env.JAVA_HOME, 'D:/android studio/jbr', 'C:/Program Files/Android/Android Studio/jbr'])
const sdk = find('安卓 SDK', [process.env.ANDROID_HOME, join(home, 'Android/Sdk')])
const run = (cmd, args, cwd = root) => {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: true, env: { ...process.env, JAVA_HOME: java, ANDROID_HOME: sdk } })
  if (r.status) process.exit(r.status)
}
const [kind = 'debug', ...more] = process.argv.slice(2)
const release = kind === 'release'
if (release && !existsSync(join(root, 'android/key.properties'))) stop('正式版要用签名。没有找到 android/key.properties。')

// 本机听写的运行库有 40 MB，不放进 git，第一次打包时下载
const AAR = { url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-static-link-onnxruntime-2.0.4.aar', sha256: '0a8a733aeec4da28f0a22375606ee1c7d8b9c7125babd707a9a0d4e3a3975087' }
const aar = join(root, 'android/app/libs/sherpa-onnx.aar')
const right = () => existsSync(aar) && createHash('sha256').update(readFileSync(aar)).digest('hex') === AAR.sha256
if (!right()) {
  mkdirSync(join(aar, '..'), { recursive: true })
  console.log('正在下载本机听写的运行库（42 MB）…')
  run('curl', ['-fL', '--retry', '5', '--retry-all-errors', '-o', `"${aar}"`, AAR.url])
  if (!right()) stop('下载的运行库不完整，请再试一次。')
}

run('npx', ['vite', 'build', '--mode', 'phone', '--logLevel', 'warn'])
run('npx', ['cap', 'copy', 'android'])
// Java 不认系统的代理设置，要单独告诉它
const proxy = process.env.HTTPS_PROXY ?? process.env.https_proxy
const via = proxy ? ['https', 'http'].flatMap((s) => [`-D${s}.proxyHost=${new URL(proxy).hostname}`, `-D${s}.proxyPort=${new URL(proxy).port}`]) : []
run(`"${join(root, 'android/gradlew.bat')}"`, [release ? 'assembleRelease' : 'assembleDebug', '--console=plain', ...via, ...more], join(root, 'android'))

const out = join(root, `android/app/build/outputs/apk/${kind}/app-${kind}.apk`)
if (release) {
  const to = join(root, 'release/AI-SING 安卓版.apk')
  mkdirSync(join(root, 'release'), { recursive: true })
  copyFileSync(out, to)
  writeFileSync(1, `已生成 ${to}，${(statSync(to).size / 1e6).toFixed(1)} MB\n`)
}
