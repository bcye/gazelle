import { ExitCode, info } from '@actions/core'
import {
  Bunny,
  BunnyErrorType,
  EdgeRuleActionType,
  EdgeRulePatternMatchingType,
  EdgeRuleTriggerMatchingType,
  EdgeRuleTriggerType,
  PullZoneOriginType
} from './sdk.js'

export async function releaseBuild(
  bunny: Bunny,
  buildDir: string,
  zoneName: string
) {
  const [pullZone, err] = await bunny.getPullZone(zoneName)

  // Handle errors and setup zones if first deployment
  if (err) {
    if (err.type != BunnyErrorType.NotFound) throw err
    info(`Zone ${zoneName} not found, creating new deployment zones`)

    const [storageZone, storageErr] = await bunny.addStorageZone(zoneName)
    if (storageErr) throw storageErr

    const [pullZone, pullErr] = await bunny.addPullZone({
      // max CDN cache. It is manually invalidated via purge on new pushes
      CacheControlMaxAgeOverride: 31919000,
      // 1 hour cache on browsers fallback for static assets that are not hash-versioned
      CacheControlPublicMaxAgeOverride: 3600,
      StorageZoneId: storageZone.Id,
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
  }
}
