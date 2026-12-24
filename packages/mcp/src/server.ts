import { createRequire } from 'node:module'
import { createBridgeClient, type BridgeClient } from './bridgeClient'
import { executeMcpTool, McpToolResultError, MCP_TOOLS } from './tools'
import { loadWorkspaceScope, type WorkspaceScope, type WorkspaceScopeOptions } from './scope'

const require = createRequire(import.meta.url)
const mcpPackageJson = require('../package.json') as { version?: string }
const MCP_SERVER_VERSION =
  typeof mcpPackageJson.version === 'string' && mcpPackageJson.version.length > 0
    ? mcpPackageJson.version
    : '0.1.0'

export interface JsonRpcRequest {
  jsonrpc?: string
  id?: string | number | null
  method: string
  params?: Record<string, unknown>
}

export interface JsonRpcResponse {
  jsonrpc: '2.0'
  id: string | number | null
  result?: unknown
  error?: {
    code: number
    message: string
  }
}

export interface McpServerOptions {
  rootDir: string
  allow?: string | string[]
  deny?: string | string[]
  scope?: WorkspaceScope
  bridgeClient?: BridgeClient
  lockFilePath?: string
  userDataPath?: string
  clientId?: string
  stdin?: NodeJS.ReadableStream
  stdout?: NodeJS.WritableStream
  stderr?: NodeJS.WritableStream
}

export interface McpHandlerOptions {
  allow?: string | string[]
  deny?: string | string[]
  scope?: WorkspaceScope
  bridgeClient?: BridgeClient
  lockFilePath?: string
  userDataPath?: string
  clientId?: string
}

export const createMcpRequestHandler = (
  rootDir: string,
  handlerOptions?: McpHandlerOptions
) => {
  const bridgeClient =
    handlerOptions?.bridgeClient ??
    createBridgeClient({
      lockFilePath: handlerOptions?.lockFilePath,
      userDataPath: handlerOptions?.userDataPath
    })
  let cachedScope: Promise<WorkspaceScope> | null = null
  const getScope = (): Promise<WorkspaceScope> => {
    if (handlerOptions?.scope) return Promise.resolve(handlerOptions.scope)
    if (!cachedScope) {
      const scopeOpts: WorkspaceScopeOptions = {
        allow: handlerOptions?.allow,
        deny: handlerOptions?.deny
      }
      cachedScope = loadWorkspaceScope(rootDir, scopeOpts)
    }
    return cachedScope
  }

  return async(req: JsonRpcRequest): Promise<JsonRpcResponse | null> => {
    const hasId = req.id !== undefined && req.id !== null
    const id = hasId ? req.id! : null

    if (req.method === 'notifications/initialized' || req.method.startsWith('notifications/')) {
      return null
    }

    try {
      switch (req.method) {
        case 'initialize':
          return {
            jsonrpc: '2.0',
            id,
            result: {
              protocolVersion: '2024-11-05',
              capabilities: {
                tools: {}
              },
              serverInfo: {
                name: 'inkiva-mcp',
                version: MCP_SERVER_VERSION
              }
            }
          }

        case 'ping':
          return { jsonrpc: '2.0', id, result: {} }

        case 'tools/list':
          return {
            jsonrpc: '2.0',
            id,
            result: {
              tools: MCP_TOOLS
            }
          }

        case 'tools/call': {
          const toolName = String(req.params?.name ?? '')
          const toolArgs =
            req.params?.arguments && typeof req.params.arguments === 'object'
              ? (req.params.arguments as Record<string, unknown>)
              : {}
          try {
            const scope = await getScope()
            const output = await executeMcpTool(rootDir, toolName, toolArgs, {
              scope,
              bridgeClient,
              clientId: handlerOptions?.clientId
            })
            return {
              jsonrpc: '2.0',
              id,
              result: {
                content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
                isError: false
              }
            }
          } catch (err) {
            if (err instanceof McpToolResultError) {
              return {
                jsonrpc: '2.0',
                id,
                result: {
                  content: [{ type: 'text', text: JSON.stringify(err.payload, null, 2) }],
                  isError: true
                }
              }
            }
            const message = err instanceof Error ? err.message : String(err)
            return {
              jsonrpc: '2.0',
              id,
              result: {
                content: [{ type: 'text', text: message }],
                isError: true
              }
            }
          }
        }

        default:
          return {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32601,
              message: `Method not found: ${req.method}`
            }
          }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32603,
          message
        }
      }
    }
  }
}

export const runStdioServer = (options: McpServerOptions): Promise<void> => {
  const stdin = options.stdin ?? process.stdin
  const stdout = options.stdout ?? process.stdout
  const stderr = options.stderr ?? process.stderr
  const ownsBridgeClient = !options.bridgeClient
  const bridgeClient =
    options.bridgeClient ??
    createBridgeClient({
      lockFilePath: options.lockFilePath,
      userDataPath: options.userDataPath
    })
  const handleRequest = createMcpRequestHandler(options.rootDir, {
    allow: options.allow,
    deny: options.deny,
    scope: options.scope,
    bridgeClient,
    lockFilePath: options.lockFilePath,
    userDataPath: options.userDataPath,
    clientId: options.clientId
  })

  let buffer = Buffer.alloc(0)
  let inFlight = Promise.resolve()

  const writeMessage = (payload: JsonRpcResponse, useContentLength: boolean): void => {
    const json = JSON.stringify(payload)
    if (useContentLength) {
      const byteLen = Buffer.byteLength(json, 'utf8')
      stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`)
    } else {
      stdout.write(`${json}\n`)
    }
  }

  const processMessage = (rawJson: string, useContentLength: boolean): void => {
    inFlight = inFlight.then(async() => {
      try {
        const parsed = JSON.parse(rawJson) as JsonRpcRequest
        const res = await handleRequest(parsed)
        if (res) writeMessage(res, useContentLength)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        stderr.write(`[inkiva-mcp] parse error: ${msg}\n`)
        writeMessage(
          {
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: `Parse error: ${msg}` }
          },
          useContentLength
        )
      }
    })
  }

  const drainBuffer = (): void => {
    while (buffer.length > 0) {
      const textStart = buffer.toString('utf8', 0, Math.min(buffer.length, 32))
      if (/^Content-Length:\s*\d+/i.test(textStart)) {
        const sepIdx = buffer.indexOf('\r\n\r\n')
        const altSepIdx = sepIdx === -1 ? buffer.indexOf('\n\n') : -1
        const headerEnd = sepIdx !== -1 ? sepIdx : altSepIdx
        const sepLen = sepIdx !== -1 ? 4 : 2
        if (headerEnd === -1) break

        const header = buffer.toString('utf8', 0, headerEnd)
        const match = header.match(/Content-Length:\s*(\d+)/i)
        if (!match) {
          buffer = buffer.subarray(headerEnd + sepLen)
          continue
        }
        const contentLength = Number.parseInt(match[1], 10)
        const totalLen = headerEnd + sepLen + contentLength
        if (buffer.length < totalLen) break

        const body = buffer.toString('utf8', headerEnd + sepLen, totalLen)
        buffer = buffer.subarray(totalLen)
        processMessage(body, true)
        continue
      }

      const nlIdx = buffer.indexOf('\n')
      if (nlIdx === -1) break
      const line = buffer.toString('utf8', 0, nlIdx).trim()
      buffer = buffer.subarray(nlIdx + 1)
      if (line.length > 0) {
        processMessage(line, false)
      }
    }
  }

  return new Promise<void>((resolve) => {
    let finished = false
    const finish = (): void => {
      if (finished) return
      finished = true
      void inFlight.finally(() => {
        if (ownsBridgeClient) bridgeClient.close()
        resolve()
      })
    }

    stdin.on('data', (chunk: Buffer | string) => {
      const next = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
      buffer = Buffer.concat([buffer, next])
      drainBuffer()
    })
    stdin.once('end', finish)
    stdin.once('close', finish)
  })
}
