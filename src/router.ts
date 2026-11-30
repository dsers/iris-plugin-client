import type { Dispose } from "./dispose.ts"

export interface RouterNavigateOptions {
  replace?: boolean
}

/** 插件内路由。pathname 总是以 `/` 开头；根为 `/`。 */
export interface Router {
  readonly pathname: string
  navigate(to: string, opts?: RouterNavigateOptions): void
  listen(handler: (pathname: string) => void): Dispose
}