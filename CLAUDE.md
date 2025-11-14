# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is a GitHub Action called "Bunny Static Site Deploy" (code name: Gazelle) that deploys static sites to Bunny.net CDN with support for preview environments. It is built using TypeScript and transpiled to JavaScript for distribution.

## Architecture

### Core Components

- **src/main.ts**: Entry point that orchestrates the deployment workflow. Reads action inputs, determines if this is a preview or production deployment, and delegates to either `releaseBuild()` or `destroyBuild()`
- **src/sdk.ts**: Bunny.net API client wrapper that handles HTTP requests and provides typed interfaces for Bunny API resources (Pull Zones, Storage Zones, Edge Rules)
- **src/release-build.ts**: Handles building and deploying a site to Bunny.net
- **src/destroy-build.ts**: Handles tearing down preview environments
- **src/index.ts**: Action entrypoint that calls `run()` from main.ts
- **src/util.ts**: Shared utility functions

### Build System

The action uses a dual-source architecture:
- **TypeScript sources** in `src/` are the canonical source of truth
- **Generated JavaScript** in `dist/` is what GitHub Actions actually executes
- Rollup bundles all TypeScript code and dependencies into a single `dist/index.js` file
- A CI workflow (`check-dist.yml`) validates that `dist/` is up-to-date with `src/`

### Naming Convention

Zone naming follows the pattern: `gazelle-{repo-name}` for production or `gazelle-{repo-name}-{preview-name}` for preview environments (e.g., PR number).

## SDK Architecture (src/sdk.ts)

The SDK is the core component for interacting with the Bunny.net API. Understanding its structure is critical for extending functionality.

### Type System

#### API Response Types

All Bunny.net API resource types use **PascalCase** property names to match the Bunny API response format:

```typescript
export interface PullZone {
  Id: string                              // PascalCase matches Bunny API
  Name: string
  StorageZoneId: string
  EnableSmartCache: boolean
  EdgeRules: EdgeRule[]
  CacheControlMaxAgeOverride: number
  CacheControlPublicMaxAgeOverride: number
}
```

**Important**: When adding new API resource types, always use PascalCase for properties to match Bunny's API responses exactly.

#### Parameter Types

Function parameter types use **camelCase** for a more idiomatic TypeScript experience:

```typescript
export type ListPullZoneParams = {
  limit?: number              // camelCase for TypeScript parameters
  search?: string
  page?: number
  includeCertificate?: boolean
}
```

#### Enums

Enums represent Bunny API constants and use numeric values that match the API:

```typescript
export enum EdgeRuleActionType {
  OverrideBrowserCacheHeader = 25,
  OverrideBrowserCacheTime = 16
}

export enum EdgeRuleTriggerType {
  RequestURL = 0,
  ResponseHeader = 2
}
```

When adding new enums, verify the numeric values against Bunny's API documentation.

### Result Type Pattern

The SDK uses a **Result type** for error handling inspired by Rust/Go patterns:

```typescript
export type Result<T> = Promise<[T, null] | [null, BunnyError]>
```

This provides compile-time safety and explicit error handling without exceptions.

#### Using Result Types

Always destructure and check for errors before using results:

```typescript
const [pullZone, err] = await bunny.getPullZone(zoneName)
if (err) {
  // Handle error - err is BunnyError
  if (err.type === BunnyErrorType.NotFound) {
    // Specific error handling
  }
  throw err  // or handle appropriately
}
// pullZone is guaranteed to be PullZone here (not null)
```

**Never** skip the error check - the TypeScript compiler won't enforce it, but it's critical for correctness.

### Error Handling

#### BunnyError Class

```typescript
export class BunnyError extends Error {
  public readonly type: BunnyErrorType
  constructor(type: BunnyErrorType, cause?: unknown)
}
```

Errors have a `type` field for programmatic handling and a `cause` field containing the underlying error (HTTP response text or exception).

#### BunnyErrorType Enum

```typescript
export enum BunnyErrorType {
  RequestFailed,    // Network/fetch errors
  BadRequest,       // 4xx status codes
  ServerError,      // 5xx status codes
  NotFound          // Resource not found (semantic, not just 404)
}
```

**When to use NotFound**: Use `BunnyErrorType.NotFound` when a resource doesn't exist (e.g., empty array from search), not just for HTTP 404 responses.

### HTTP Method Patterns

The SDK uses **private generic HTTP methods** that return Result types:

```typescript
private async get<T>(
  path: string,
  params: Record<string, string | undefined>
): Result<T> {
  // Build URL with query parameters
  let url = new URL(path, this.baseUrl)
  url.search = new URLSearchParams(withoutUndefined(params)).toString()

  try {
    const response = await fetch(url, {
      headers: { AccessKey: this.apiKey }
    })

    // 4xx errors
    if (response.status >= 400 && response.status < 500) {
      return [null, new BunnyError(BunnyErrorType.BadRequest, await response.text())]
    }

    // 5xx errors
    if (!response.ok) {
      return [null, new BunnyError(BunnyErrorType.ServerError, await response.text())]
    }

    // Success
    return [(await response.json()) as T, null]
  } catch (err) {
    // Network/parsing errors
    return [null, new BunnyError(BunnyErrorType.RequestFailed, err)]
  }
}
```

#### Key Patterns to Follow

1. **Generic type parameter** `<T>` for the expected response type
2. **URL construction** using `new URL(path, this.baseUrl)`
3. **Query parameter cleaning** via `withoutUndefined()` to remove undefined values
4. **Authentication** via `AccessKey` header (Bunny.net standard)
5. **Error response bodies** captured with `await response.text()` before returning error
6. **Try-catch** wraps the entire operation to catch network/JSON parsing errors

#### When Adding New HTTP Methods

Follow this template when adding `post`, `put`, `delete`, etc.:

```typescript
private async post<T>(
  path: string,
  body: unknown,
  params: Record<string, string | undefined> = {}
): Result<T> {
  let url = new URL(path, this.baseUrl)
  url.search = new URLSearchParams(withoutUndefined(params)).toString()

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        AccessKey: this.apiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    })

    // Same error handling as get()...
  } catch (err) {
    return [null, new BunnyError(BunnyErrorType.RequestFailed, err)]
  }
}
```

### Public API Methods

Public methods expose Bunny API endpoints with clean TypeScript interfaces:

```typescript
async listPullZones(params: ListPullZoneParams = {}) {
  return this.get<PullZone[]>('/pull-zones', {
    perPage: params.limit?.toString(),           // camelCase -> API param mapping
    search: params.search,
    page: params.page?.toString(),
    includeCertificate: params.includeCertificate ? 'true' : 'false'
  })
}
```

#### Patterns for Public Methods

1. **Parameter objects** with optional properties and defaults
2. **Parameter mapping** from camelCase TypeScript to Bunny API names (e.g., `limit` → `perPage`)
3. **Type conversion** using `.toString()` for numbers, explicit `'true'`/`'false'` for booleans
4. **Return type inference** from the private HTTP method's generic parameter

#### Convenience Methods

Higher-level methods can be built on top of base API methods:

```typescript
async getPullZone(name: string): Result<PullZone> {
  const [pullZone, err] = await this.listPullZones({ limit: 1, search: name })
  if (err) return [null, err]
  if (pullZone.length === 0)
    return [null, new BunnyError(BunnyErrorType.NotFound)]
  return [pullZone[0], null]
}
```

This demonstrates:
- Using existing methods as building blocks
- Propagating errors with `return [null, err]`
- Semantic error types (NotFound for empty results)
- Extracting single results from arrays

### Adding New API Endpoints

When adding support for new Bunny.net API endpoints:

1. **Define the response interface** in PascalCase matching the API:
   ```typescript
   export interface StorageZone {
     Id: number
     Name: string
     StorageHostname: string
     PullZones: PullZone[]
   }
   ```

2. **Create parameter type** if needed (camelCase):
   ```typescript
   export type CreateStorageZoneParams = {
     name: string
     region?: string
   }
   ```

3. **Add the HTTP method** if not already present (get, post, put, delete)

4. **Implement the public method**:
   ```typescript
   async createStorageZone(params: CreateStorageZoneParams): Result<StorageZone> {
     return this.post<StorageZone>('/storage-zones', {
       Name: params.name,              // Map to PascalCase for API
       Region: params.region
     })
   }
   ```

5. **Add tests** in `__tests__/` for the new functionality

### Code Style Conventions

- **Private methods**: Start with lowercase, use `private` keyword
- **Public methods**: Start with lowercase, async by default
- **Interfaces**: PascalCase, export all
- **Enums**: PascalCase names, export all
- **Type aliases**: PascalCase, export if used in public API
- **Indentation**: 2 spaces (enforced by Prettier)
- **Semicolons**: Not used (enforced by Prettier)
- **Quotes**: Single quotes (enforced by Prettier)
- **Import extensions**: Always use `.js` extension even for `.ts` files (ESM requirement)

### Utility Functions

The SDK uses helper functions from `src/util.ts`:

#### withoutUndefined

Removes undefined values from objects before serializing to query parameters:

```typescript
export function withoutUndefined<T>(
  obj: Record<string, T | undefined>
): Record<string, T> {
  return Object.fromEntries(
    Object.entries(obj).filter(([_, value]) => value !== undefined)
  ) as Record<string, T>
}
```

This prevents `?param=undefined` in URLs. Always use this when building query parameters.

## Common Development Commands

### Setup
```bash
npm install
```

### Testing
```bash
# Run all tests with coverage
npm test

# Run tests in CI mode
npm run ci-test
```

Tests use Jest with TypeScript support. Test files live in `__tests__/` and fixtures in `__fixtures__/`.

### Building/Bundling
```bash
# Bundle TypeScript to JavaScript (REQUIRED after any src/ changes)
npm run bundle

# Or just package without formatting
npm run package

# Watch mode for development
npm run package:watch
```

**CRITICAL**: Always run `npm run bundle` after modifying files in `src/`. The `dist/` directory must be kept in sync with source changes or the action will fail in CI.

### Linting & Formatting
```bash
# Format code
npm run format:write

# Check formatting
npm run format:check

# Lint code
npm run lint
```

### Complete Build Pipeline
```bash
# Run format, lint, test, coverage, and bundle in one command
npm run all
```

This is the recommended command before committing changes.

### Local Testing
```bash
# Test the action locally (requires .env file)
npm run local-action
```

Create a `.env` file based on `.env.example` to set action inputs and environment variables for local testing.

### Coverage Badge
```bash
# Generate coverage badge for README
npm run coverage
```

## TypeScript Configuration

- **Module system**: ES Modules (NodeNext)
- **Target**: ES2022
- **Strict mode**: Enabled with null checks
- **Import style**: Use `.js` extensions in imports even for `.ts` files (e.g., `import { Bunny } from './sdk.js'`)

## Logging

Use `@actions/core` functions (`info`, `warning`, `error`, `setFailed`) instead of `console.log` for all logging to ensure proper GitHub Actions integration.

## Copilot Guidelines Summary

Key points from `.github/copilot-instructions.md`:

- **Do not review `dist/` changes** - it's auto-generated and expected to mirror `src/`
- Use JSDoc comments for functions and complex logic (explain "why", not "what")
- Maintain test coverage when refactoring
- Follow DRY principles and keep code maintainable
- Consider edge cases when writing tests
- Update `package.json` version following Semantic Versioning when making changes
- Keep PRs focused and minimal
- Ensure formatting, linting, and tests pass before committing
- Update README.md if functionality/usage changes

## GitHub Actions Versioning

This action is versioned using Git tags and branches:
- Use `script/release` helper to create new releases
- Semantic versioning (vX.X.X) for tags
- Major version branches (e.g., `releases/v1`) for previous versions
- Main branch is `main`
- always use PascalCase for request bodies