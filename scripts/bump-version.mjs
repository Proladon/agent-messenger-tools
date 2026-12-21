// Set the same version on every published package.
// Usage: node scripts/bump-version.mjs <version>   (e.g. 0.2.0, 1.0.0-beta.1)
import { readFileSync, writeFileSync } from 'node:fs'

const packages = ['shared/core', 'shared/platforms/discord', 'sdk-tools/pi', 'sdk-tools/vercel', 'cli']
const version = process.argv[2]

if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error('Usage: node scripts/bump-version.mjs <version>  (semver without leading "v")')
  process.exit(1)
}

for (const dir of packages) {
  const file = `${dir}/package.json`
  const pkg = JSON.parse(readFileSync(file, 'utf8'))
  const from = pkg.version
  pkg.version = version
  writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n')
  console.log(`${pkg.name}: ${from} -> ${version}`)
}
