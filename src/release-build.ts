import { info } from '@actions/core'
import { Bunny, BunnyErrorType } from './sdk.js'

export async function releaseBuild(
  bunny: Bunny,
  buildDir: string,
  zoneName: string
) {
  const [pullZone, err] = await bunny.getPullZone(zoneName)
  if (err) {
    if (err.type != BunnyErrorType.NotFound) throw err
    info(`Pull zone ${zoneName} not found, creating...`)
  }
}
