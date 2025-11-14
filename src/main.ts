import { getBooleanInput, getInput, info } from '@actions/core'
import { Bunny } from './sdk.js'
import * as github from '@actions/github'
import { destroyBuild } from './destroy-build.js'
import { releaseBuild } from './release-build.js'

/**
 * The main function for the action.
 *
 * @returns Resolves when the action is complete.
 */
export async function run(): Promise<void> {
  const apiKey = getInput('api_key', { required: true })
  const buildDir = getInput('build_dir', { required: true })
  const previewName = getInput('preview_name')
  const previewDestroy = getBooleanInput('preview_destroy')

  const repoName = github.context.repo.repo
  const zoneName = `gazelle-${repoName}${previewName ? '-' + previewName : ''}`

  const bunny = new Bunny(apiKey)

  if (previewDestroy) {
    await destroyBuild(bunny, zoneName)
  } else {
    await releaseBuild(bunny, buildDir, zoneName)
  }
}
