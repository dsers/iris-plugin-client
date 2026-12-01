/** 由宿主实现；插件勿依赖除 useChat 所需之外的字段。 */
export type ChatConnection = {
  readonly __brand?: "iris-chat-connection"
}

export type ChatConnectionOptions = {
  threadId?: string
}

export type Chat = {
  connection(options?: ChatConnectionOptions): ChatConnection
}