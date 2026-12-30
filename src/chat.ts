export type AguiEvent = { type: string; [key: string]: unknown }

export type ChatConnection = {
  readonly __brand?: "iris-chat-connection"
  send(text: string): Promise<void>
  subscribe(handler: (event: AguiEvent) => void): () => void
  dispose(): void
}

export type ChatConnectionOptions = { threadId?: string }

export type ChatOpenOptions = { draft?: string }

export type Chat = {
  open(options?: ChatOpenOptions): void
  close(): void
}
