import { withoutUndefined } from './util.js'

export interface StorageZone {
  Id: number
  Name: string
  StorageHostname: string
  PullZones: PullZone[]
  Password: string
  ReadOnlyPassword: string
}

export interface PullZone {
  Id: number
  Name: string
  StorageZoneId: number
  EnableSmartCache: boolean
  EdgeRules: EdgeRule[]
  CacheControlMaxAgeOverride: number
  CacheControlPublicMaxAgeOverride: number
}

export interface EdgeRule {
  Guid: string
  ActionType: EdgeRuleActionType
  ActionParameter1: string
  Triggers: EdgeRuleTrigger[]
  TriggerMatchingType: EdgeRuleTriggerMatchingType
  Description: string
  Enabled: boolean
  OrderIndex: number
}

export interface EdgeRuleTrigger {
  Type: EdgeRuleTriggerType
  PatternMatchingType: EdgeRulePatternMatchingType
  PatternMatches: string[]
  Parameter1: string
}

export enum EdgeRulePatternMatchingType {
  Any = 0
}

export enum EdgeRuleTriggerType {
  RequestURL = 0,
  ResponseHeader = 2
}

export enum EdgeRuleTriggerMatchingType {
  Any = 0
}

export enum EdgeRuleActionType {
  OverrideBrowserCacheHeader = 25,
  OverrideBrowserCacheTime = 16
}

export enum StorageZoneTier {
  Standard = 0,
  Edge = 1
}

export enum PullZoneOriginType {
  StorageZone = 'StorageZone'
}

export type ListPullZoneParams = {
  limit?: number
  search?: string
  page?: number
  includeCertificate?: boolean
}

export type AddStorageZoneParams = {
  Name: string
  Region: string
  ReplicationRegions?: string[]
  ZoneTier?: StorageZoneTier
}

export type AddPullZoneParams = {
  Name: string
  OriginType: PullZoneOriginType.StorageZone
  StorageZoneId: number
  CacheControlMaxAgeOverride?: number
  CacheControlPublicMaxAgeOverride?: number
  EnableSmartCache?: boolean
  EdgeRules?: AddOrUpdateEdgeRuleParams[]
}

export type AddOrUpdateEdgeRuleParams = Omit<
  EdgeRule,
  'Guid' | 'OrderIndex'
> & {
  Guid?: string
}

export type Result<T> = Promise<[T, null] | [null, BunnyError]>

export class Bunny {
  private apiKey: string
  private baseUrl = 'https://api.bunny.net/'

  constructor(apiKey: string) {
    this.apiKey = apiKey
  }

  private async get<T>(
    path: string,
    params: Record<string, string | undefined>
  ): Result<T> {
    let url = new URL(path, this.baseUrl)
    url.search = new URLSearchParams(withoutUndefined(params)).toString()

    try {
      const response = await fetch(url, {
        headers: {
          AccessKey: this.apiKey
        }
      })

      if (response.status >= 400 && response.status < 500) {
        return [
          null,
          new BunnyError(BunnyErrorType.BadRequest, await response.text())
        ]
      } else if (!response.ok) {
        return [
          null,
          new BunnyError(BunnyErrorType.ServerError, await response.text())
        ]
      }

      return [(await response.json()) as T, null]
    } catch (err) {
      return [null, new BunnyError(BunnyErrorType.RequestFailed, err)]
    }
  }

  private async post<T>(path: string, body: unknown): Result<T> {
    let url = new URL(path, this.baseUrl)

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          AccessKey: this.apiKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
      })

      if (response.status >= 400 && response.status < 500) {
        return [
          null,
          new BunnyError(BunnyErrorType.BadRequest, await response.text())
        ]
      } else if (!response.ok) {
        return [
          null,
          new BunnyError(BunnyErrorType.ServerError, await response.text())
        ]
      }

      return [(await response.json()) as T, null]
    } catch (err) {
      return [null, new BunnyError(BunnyErrorType.RequestFailed, err)]
    }
  }

  async listPullZones(params: ListPullZoneParams = {}) {
    return this.get<PullZone[]>('/pull-zones', {
      perPage: params.limit?.toString(),
      search: params.search,
      page: params.page?.toString(),
      includeCertificate: params.includeCertificate ? 'true' : 'false'
    })
  }

  async getPullZone(name: string): Result<PullZone> {
    const [pullZone, err] = await this.listPullZones({ limit: 1, search: name })
    if (err) return [null, err]
    if (pullZone.length === 0)
      return [null, new BunnyError(BunnyErrorType.NotFound)]
    return [pullZone[0], null]
  }

  async addStorageZone(params: AddStorageZoneParams): Result<StorageZone> {
    return this.post<StorageZone>('/storagezone', params)
  }

  async getStorageZone(id: number): Result<StorageZone> {
    return this.get<StorageZone>(`/storagezone/${id}`, {})
  }

  async uploadStorageZoneFile(
    storageZoneName: string,
    filePath: string,
    fileData:
      | Uint8Array
      | ArrayBuffer
      | Buffer
      | Blob
      | ReadableStream<Uint8Array>,
    storagePassword: string
  ): Result<true> {
    const url = `https://storage.bunnycdn.com/${storageZoneName}/${filePath}`

    try {
      const response = await fetch(url, {
        method: 'PUT',
        headers: {
          AccessKey: storagePassword,
          'Content-Type': 'application/octet-stream',
          accept: 'application/json'
        },
        body: fileData
      })

      if (response.status >= 400 && response.status < 500) {
        return [
          null,
          new BunnyError(BunnyErrorType.BadRequest, await response.text())
        ]
      } else if (!response.ok) {
        return [
          null,
          new BunnyError(BunnyErrorType.ServerError, await response.text())
        ]
      }

      return [true, null]
    } catch (err) {
      return [null, new BunnyError(BunnyErrorType.RequestFailed, err)]
    }
  }

  /**
   * Add or update an edge rule for a pull zone.
   * If Guid is provided in the params, the edge rule will be updated.
   * If Guid is omitted, a new edge rule will be added.
   */
  async addOrUpdateEdgeRule(
    pullZoneId: number,
    rule: AddOrUpdateEdgeRuleParams
  ): Result<EdgeRule> {
    return this.post<EdgeRule>(
      `/pullzone/${pullZoneId}/edgerules/addOrUpdate`,
      rule
    )
  }

  async addPullZone(params: AddPullZoneParams): Result<PullZone> {
    const { EdgeRules, ...requestBody } = params

    const [pullZone, err] = await this.post<PullZone>('/pullzone', {
      ...requestBody,
      PreloadingScreenShowOnFirstVisit: false,
      PreloadingScreenEnabled: false
    })

    if (err) return [null, err]

    if (EdgeRules && EdgeRules.length > 0) {
      for (const rule of EdgeRules) {
        const [_, ruleErr] = await this.addOrUpdateEdgeRule(pullZone.Id, rule)
        if (ruleErr) return [null, ruleErr]
      }
    }

    return [pullZone, null]
  }
}

export class BunnyError extends Error {
  public readonly type: BunnyErrorType

  constructor(type: BunnyErrorType, cause?: unknown) {
    const errorMessages: Record<BunnyErrorType, string> = {
      [BunnyErrorType.RequestFailed]: 'API request failed',
      [BunnyErrorType.BadRequest]: 'Bad request',
      [BunnyErrorType.ServerError]: 'Server error',
      [BunnyErrorType.NotFound]: 'Not found'
    }

    super(errorMessages[type], { cause })
    this.type = type
  }
}

export enum BunnyErrorType {
  RequestFailed,
  BadRequest,
  ServerError,
  NotFound
}
