// Puts this platform's Solo native addon from the Solo GitHub release beside
// the @solo/native loader in node_modules, as Solo's README describes under
// "Using a release instead of a checkout". `bun install` runs it after every
// install, because a reinstall replaces node_modules/@solo/native.
//
//   bun scripts/fetch-solo-native.ts           automation addon (development, tests)
//   bun scripts/fetch-solo-native.ts --lean    lean addon (release packaging)

import { createHash } from "node:crypto"
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"

const SOLO_VERSION = "0.5.0"
const RELEASE = `https://github.com/octacity-org/solo/releases/download/v${SOLO_VERSION}`

// SHA-256 digests from the v0.5.0 release assets.
const DIGESTS: Record<string, string> = {
  "solo-native.darwin-arm64.node": "c839c10faa9f968362277546e209b222b29592d3e689d3f6479185d70671019c",
  "solo-native.darwin-x64.node": "e6db1dc8c88234a96081a99cc8750562670ff54bb52abc059f5f619313ae5bdb",
  "solo-native.linux-arm64-gnu.node": "f9016210b0d0f84432594625a5ddc0a686aa18c12fd292358cc300d5151de059",
  "solo-native.linux-x64-gnu.node": "04133b816767303bda939b1a3b3320d34a463e2f5a542ae01ba54fe44584ba51",
  "solo-native.win32-arm64-msvc.node": "d9cfe4848615cc654e9cdce8ca5a2873a169e6f154082cdbe8d6eeeb5510f82f",
  "solo-native.win32-x64-msvc.node": "af0e73999001599d7fdf8764e252314070975014edf5e170960cbe440f9d7fe2",
  "solo-native-automation.darwin-arm64.node": "616d3db9c8831f44601b8b2b17f1baf805a2b017a7c300a6c1d063bf895fc9ee",
  "solo-native-automation.darwin-x64.node": "dbd80206bfb8913ea889ba1ccccc624bdb117bc4116a73dbb4afe8fb24e805f4",
  "solo-native-automation.linux-arm64-gnu.node": "2e817160eb58961d48bf3e55b3b7c4ac214bd9114f01f662f8256405b01fab3b",
  "solo-native-automation.linux-x64-gnu.node": "833e404cfd92e4993489311955932efec010f4f1ce4fcec0c9fbfb872803bbe7",
  "solo-native-automation.win32-arm64-msvc.node": "18850060f75b4848880409d6d57925d2242d994d0a398f44ae9ec6cf7cdb466c",
  "solo-native-automation.win32-x64-msvc.node": "7a13e503ec9bcc6e0514e4e71f2db940ea7466874a69ca5b76e4cd69355dcdf1",
  "solo-context-menu.darwin-arm64": "d2ba3b33fa7e17697797a3fb39222159e9bc5c6a57c672b1fbabae8e58683f69",
  "solo-context-menu.darwin-x64": "d10554fd39a79eda605d96d56ad7124282e7e2cfd2a4030a5b28586eae2321fe",
}

// Node's platform and arch, as named in the release assets.
const TARGETS: Record<string, string> = {
  "darwin-arm64": "darwin-arm64",
  "darwin-x64": "darwin-x64",
  "linux-arm64": "linux-arm64-gnu",
  "linux-x64": "linux-x64-gnu",
  "win32-arm64": "win32-arm64-msvc",
  "win32-x64": "win32-x64-msvc",
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")

async function fetchAsset(asset: string, dest: string) {
  const digest = DIGESTS[asset]
  if (existsSync(dest) && sha256(readFileSync(dest)) === digest) {
    console.log(`${dest} is up to date`)
    return
  }
  console.log(`Downloading ${asset} from Solo v${SOLO_VERSION}...`)
  const response = await fetch(`${RELEASE}/${asset}`)
  if (!response.ok) throw new Error(`${asset}: HTTP ${response.status}`)
  const bytes = new Uint8Array(await response.arrayBuffer())
  const actual = sha256(bytes)
  if (actual !== digest) throw new Error(`${asset}: SHA-256 ${actual}, expected ${digest}`)
  writeFileSync(dest, bytes)
}

const target = TARGETS[`${process.platform}-${process.arch}`]
if (!target) throw new Error(`Solo has no native addon for ${process.platform}-${process.arch}`)

// Find the loader the same way @solo/solid's Vite plugin does: through
// @solo/solid's own dependency on @solo/native.
const appRequire = createRequire(join(import.meta.dir, "../packages/app/package.json"))
const soloSolid = dirname(dirname(appRequire.resolve("@solo/solid")))
const nativeDir = dirname(createRequire(join(soloSolid, "package.json")).resolve("@solo/native/package.json"))

const flavour = process.argv.includes("--lean") ? "solo-native" : "solo-native-automation"
await fetchAsset(`${flavour}.${target}.node`, join(nativeDir, `solo-native.${target}.node`))

if (process.platform === "darwin") {
  const helper = `solo-context-menu.${target}`
  const dest = join(nativeDir, helper)
  await fetchAsset(helper, dest)
  chmodSync(dest, 0o755)
}
