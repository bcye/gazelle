import { info } from '@actions/core'
import { createReadStream } from 'fs'
import { readdir } from 'fs/promises'
import { join, relative } from 'path'
import { Readable } from 'stream'
import {
  Bunny,
  BunnyErrorType,
  EdgeRuleActionType,
  EdgeRulePatternMatchingType,
  EdgeRuleTriggerMatchingType,
  EdgeRuleTriggerType,
  PullZone,
  PullZoneOriginType,
  StorageZone
} from './sdk.js'

export async function releaseBuild(
  bunny: Bunny,
  buildDir: string,
  zoneName: string
) {
  const [getPull, err] = await bunny.getPullZone(zoneName)

  // assert, it will be an object first time it is read.
  let pullZone = getPull as PullZone
  let storageZone = null as unknown as StorageZone

  // Handle errors and setup zones if first deployment
  if (err) {
    if (err.type != BunnyErrorType.NotFound) throw err
    info(`Zone ${zoneName} not found, creating new deployment zones`)
    info(
      `If something goes wrong during this process, please manually clean up any created pull or storage zones named ${zoneName}`
    )

    const [addStorageZone, storageErr] = await bunny.addStorageZone({
      ReplicationRegions: ['DE', 'NY', 'LA', 'SG', 'SYD'],
      Name: zoneName,
      Region: 'DE'
    })
    if (storageErr) throw storageErr
    storageZone = addStorageZone

    const [addPull, pullErr] = await bunny.addPullZone({
      // max CDN cache. It is manually invalidated via purge on new pushes
      CacheControlMaxAgeOverride: 31919000,
      // 1 hour cache on browsers fallback for static assets that are not hash-versioned
      CacheControlPublicMaxAgeOverride: 3600,
      StorageZoneId: addStorageZone.Id,
      OriginType: PullZoneOriginType.StorageZone,
      EnableSmartCache: true,
      Name: zoneName,
      EdgeRules: [
        {
          ActionType: EdgeRuleActionType.OverrideBrowserCacheHeader,
          ActionParameter1: 'public, max-age=31536000, immutable',
          TriggerMatchingType: EdgeRuleTriggerMatchingType.Any,
          Description: 'gazelle-cache-versioned-assets',
          Enabled: true,
          Triggers: [
            {
              Type: EdgeRuleTriggerType.RequestURL,
              PatternMatches: ['*/_astro/*'],
              PatternMatchingType: EdgeRulePatternMatchingType.Any,
              Parameter1: ''
            }
          ]
        },
        {
          ActionType: EdgeRuleActionType.OverrideBrowserCacheTime,
          ActionParameter1: '0',
          TriggerMatchingType: EdgeRuleTriggerMatchingType.Any,
          Description: 'gazelle-cache-unset-html',
          Enabled: true,
          Triggers: [
            {
              Type: EdgeRuleTriggerType.ResponseHeader,
              PatternMatches: ['text/html'],
              PatternMatchingType: EdgeRulePatternMatchingType.Any,
              Parameter1: 'content-type'
            }
          ]
        }
      ]
    })
    if (pullErr) throw pullErr
    pullZone = addPull
  } else {
    const [getStorageZone, storageErr] = await bunny.getStorageZone(
      pullZone.StorageZoneId
    )
    if (storageErr) throw storageErr
    storageZone = getStorageZone
  }

  const allFiles: string[] = []
  const entries = await readdir(buildDir, {
    withFileTypes: true,
    recursive: true
  })
  for (const entry of entries) {
    if (entry.isFile()) {
      // With recursive: true, entry.name includes the relative path from dir
      allFiles.push(join(buildDir, entry.name))
    }
  }

  // Separate HTML files from other files
  const htmlFiles: string[] = []
  const otherFiles: string[] = []

  for (const file of allFiles) {
    if (file.endsWith('.html')) {
      htmlFiles.push(file)
    } else {
      otherFiles.push(file)
    }
  }

  // Concurrency limiter that allows up to maxConcurrent operations
  async function withConcurrencyLimit<T>(
    items: T[],
    maxConcurrent: number,
    fn: (item: T) => Promise<void>
  ): Promise<void> {
    let active = 0
    let index = 0
    const errors: Error[] = []

    return new Promise((resolve, reject) => {
      function processNext() {
        // If we've processed all items and nothing is active, we're done
        if (index >= items.length && active === 0) {
          if (errors.length > 0) {
            reject(errors[0])
          } else {
            resolve()
          }
          return
        }

        // Start new tasks while we have capacity and items remaining
        while (active < maxConcurrent && index < items.length) {
          const item = items[index++]
          active++

          fn(item)
            .catch((err) => {
              errors.push(err)
            })
            .finally(() => {
              active--
              processNext()
            })
        }
      }

      processNext()
    })
  }

  // Helper function to upload files with proper concurrency control
  async function uploadFiles(
    files: string[],
    maxParallel: number
  ): Promise<void> {
    await withConcurrencyLimit(files, maxParallel, async (file) => {
      const filePath = relative(buildDir, file)
      // Use streams so reading and uploading happen concurrently
      const nodeStream = createReadStream(file)
      const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>

      const [_, err] = await bunny.uploadStorageZoneFile(
        storageZone.Name,
        filePath,
        webStream,
        storageZone.Password
      )
      if (err) throw err
      info(`Uploaded: ${filePath}`)
    })
  }

  // Upload non-HTML files first
  if (otherFiles.length > 0) {
    info(`Uploading ${otherFiles.length} non-HTML files`)
    await uploadFiles(otherFiles, 10)
  }

  // Upload HTML files last
  if (htmlFiles.length > 0) {
    info(`Uploading ${htmlFiles.length} HTML files`)
    await uploadFiles(htmlFiles, 10)
  }

  info('Deployment complete')
}
