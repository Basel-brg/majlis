import { build, Platform, Arch } from 'electron-builder'
import { execFileSync } from 'node:child_process'
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  existsSync,
  copyFileSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join, dirname } from 'node:path'
import { downloadArtifact } from '@electron/get'
import { createHash } from 'node:crypto'
import { getCurrentFuseWire, FuseState, FuseV1Options } from '@electron/fuses'
import { Resvg } from '@resvg/resvg-js'
const run = (bin, ...args) => execFileSync(bin, args, { stdio: 'inherit' })
const json = (p) => JSON.parse(readFileSync(p))
const meta = json('package.json'),
  version = json('node_modules/electron/package.json').version
const checksums = json('node_modules/electron/checksums.json')
mkdirSync('dist', { recursive: true })
// Build outside synced folders: iCloud/File Provider tags bundles with xattrs that codesign rejects.
const dir = mkdtempSync(join(tmpdir(), 'majlis-build-'))
const dmg = resolve('dist', 'Majlis-' + meta.version + '-universal.dmg')
const stagedDmg = join(dir, 'Majlis.dmg')
const icon = join(dir, 'Majlis.iconset')
mkdirSync(icon)
for (const size of [16, 32, 128, 256, 512])
  for (const scale of [1, 2]) {
    const res = new Resvg(readFileSync('src/renderer/mark.svg'), {
      fitTo: { mode: 'width', value: size * scale },
    })
    writeFileSync(
      join(icon, 'icon_' + size + 'x' + size + (scale === 2 ? '@2x' : '') + '.png'),
      res.render().asPng(),
    )
  }
run('/usr/bin/iconutil', '-c', 'icns', icon)
let notices = ''
for (const [path, mod] of Object.entries(json('package-lock.json').packages)) {
  if (!path || mod.dev || !existsSync(path)) continue
  const file = readdirSync(path).find((f) => /^licen[cs]e(\.md|\.txt)?$/i.test(f))
  notices +=
    path +
    ' ' +
    mod.version +
    ' ' +
    mod.license +
    '\n' +
    (file ? readFileSync(join(path, file), 'utf8') : '') +
    '\n\n'
}
notices += readFileSync('THIRD_PARTY.md', 'utf8') + '\n' + readFileSync('LICENSE.md', 'utf8')
writeFileSync(join(dir, 'Notices.txt'), notices)
let electronDist
for (const arch of ['arm64', 'x64']) {
  const zip = await downloadArtifact({
    version,
    artifactName: 'electron',
    arch,
    platform: 'darwin',
    checksums,
  })
  const hash = createHash('sha256').update(readFileSync(zip)).digest('hex')
  if (hash !== checksums['electron-v' + version + '-darwin-' + arch + '.zip'])
    throw new Error('Electron checksum mismatch')

  electronDist = dirname(zip)
}
await build({
  targets: Platform.MAC.createTarget(['dir'], Arch.universal),
  publish: 'never',
  config: {
    productName: 'Majlis',
    appId: 'org.majlis.local.mac',
    electronDist,
    electronVersion: version,
    directories: { output: dir },
    npmRebuild: false,
    asar: true,
    files: ['out/**/*', 'package.json', '!node_modules/**/*'],
    extraResources: [{ from: join(dir, 'Notices.txt'), to: 'Notices.txt' }],
    mac: {
      identity: '-',
      hardenedRuntime: false,
      icon: join(dir, 'Majlis.icns'),
      category: 'public.app-category.developer-tools',
    },
    electronFuses: {
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
    },
  },
})
const app = join(dir, 'mac-universal/Majlis.app')
run('/usr/bin/codesign', '--verify', '--strict', '--deep', app)
run('/usr/bin/lipo', join(app, 'Contents/MacOS/Majlis'), '-verify_arch', 'arm64', 'x86_64')
run(
  '/usr/bin/plutil',
  '-extract',
  'ElectronAsarIntegrity',
  'json',
  '-o',
  '-',
  join(app, 'Contents/Info.plist'),
)
const wire = await getCurrentFuseWire(app)
for (const option of [
  'RunAsNode',
  'EnableNodeOptionsEnvironmentVariable',
  'EnableNodeCliInspectArguments',
  'EnableEmbeddedAsarIntegrityValidation',
  'OnlyLoadAppFromAsar',
]) {
  const flag = FuseV1Options[option]
  if (wire[flag] !== (flag < 4 ? FuseState.DISABLE : FuseState.ENABLE))
    throw Error('Incorrect fuse ' + option)
}
const stage = join(dir, 'mac-universal')
run('/bin/ln', '-s', '/Applications', join(stage, 'Applications'))
run(
  '/usr/bin/hdiutil',
  'create',
  '-volname',
  'Majlis',
  '-srcfolder',
  stage,
  '-format',
  'UDZO',
  '-ov',
  stagedDmg,
)
run('/usr/bin/hdiutil', 'verify', stagedDmg)
copyFileSync(stagedDmg, dmg)
rmSync(dir, { recursive: true, force: true })
console.log(dmg)
